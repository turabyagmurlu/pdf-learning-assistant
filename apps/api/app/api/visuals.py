"""Görsel anlatım: bir kaynağın her bölümü için TEK, dokunulabilir şema.

- GET  /documents/{id}/visuals              : bölüm listesi (analizdeki içindekilerden) + daha önce hazırlanmış şemalar (kota 0)
- POST /documents/{id}/visuals/{idx}?force= : idx'inci bölümün şemasını hazırla (⚡1); doc_extracts kind='visual' içinde saklanır

Şema türleri (model seçer; bölüm şemaya uygun değilse dürüstçe "none"):
  flow     : sıralı adımlar / neden-sonuç zinciri          cycle    : başa dönen döngü
  hub      : merkez kavram + ilişkili ögeler               tree     : kök + gruplar + alt maddeler
  compare  : iki şeyin ölçüt ölçüt karşılaştırması         timeline : tarih/dönem sırası
  grid     : sırasız, eşdüzey kavram/ilke kümesi           equation : özdeşlik / formül (A = B + C)

Her öge: {id, title, short (kutuda görünen tek satır), detail (kaynaktan 1-2 cümle), page, icon ...}.
Bölüm metni KARAKTER düzeyinde kesilir (başlıktan bir sonraki başlığa): komşu bölümlerin içeriği modele gitmez.
Aynı şema başka bir bölümde zaten varsa yenisi kabul edilmez. Kullanım sayacını sağlayıcı kendisi tutar.
"""
import asyncio
import hashlib
import json
import re

from fastapi import APIRouter, Depends

from app.ai.factory import get_llm
from app.core.errors import AppError, NotFound
from app.deps import db, current_user
from app.config import settings
from app.services.analysis_service import build_sections

router = APIRouter(tags=["visuals"])

VISUAL_VERSION = "v2"
DOC_MISSING = "Kaynak bulunamadı; silinmiş olabilir. Kütüphaneye dön."
NOT_READY = "Bu kaynak henüz hazır değil; işlenmesi bitince görsel anlatım hazırlanabilir."
NO_TEXT = "Bu kaynaktan metin çıkarılamadı; görsel anlatım hazırlanamıyor."
BAD_SECTION = "Bu bölüm bulunamadı; sayfayı yenileyip tekrar dene."
BAD_OUTPUT = "Şema bu kez düzgün oluşmadı; bir daha dene."

SECTION_CHARS = 14000     # bölüm metni bulunduysa modele giden üst sınır
WHOLE_CHARS = 30000       # bölüm metni bulunamadıysa tüm kaynaktan örnek
MAX_SECTIONS = 24

KINDS = ("flow", "cycle", "hub", "tree", "compare", "timeline", "grid", "equation")
OPS = {"=": "=", "+": "+", "-": "−", "−": "−", "–": "−", "x": "×", "×": "×", "*": "×", "/": "÷", "÷": "÷"}

# İstemcideki simge sözlüğüyle (components/visual/icons) AYNI anahtarlar
ICONS = (
    "users user building bank globe coins money factory cart scale book idea target clock calendar up down shield "
    "heart brain muscle pulse flask microscope leaf map flag law document calculator chart bars repeat exchange "
    "handshake truck package wallet receipt briefcase education megaphone gear layers link lock key eye search "
    "warning check cross energy fire water sun temperature health pill bone walk timer trophy store tool chip "
    "database network chat star compass puzzle growth recycle percent dollar pay checklist pen scroll crown war "
    "ship food child question history hourglass pin branch box table equal savings card home atom dna vote school "
    "hospital rocket news language"
).split()
_ICON_SET = set(ICONS)

VISUAL_SCHEMA = {
    "name": "visual",
    "schema": {
        "type": "object",
        "properties": {
            "type": {"type": "string", "enum": list(KINDS) + ["none"]},
            "title": {"type": "string"},
            "summary": {"type": "string"},
            "takeaway": {"type": "string"},
            "reason": {"type": "string"},
            "center": {"type": "object"},
            "sides": {"type": "array", "items": {"type": "string"}},
            "nodes": {"type": "array", "items": {"type": "object"}},
            "quiz": {"type": "array", "items": {"type": "object"}},
        },
        "required": ["type", "title", "summary"],
    },
}

_SYSTEM = (
    "Sen bir öğrenme tasarımcısı ve bilgi grafiği (infografik) editörüsün. Verilen ders bölümünü, öğrencinin "
    "tek bakışta kavrayacağı TEK bir şemaya çeviriyorsun.\n\n"
    "İYİ ŞEMA ÖLÇÜTÜ: Şemaya bakan kişi kutulara dokunmadan da bölümün ana fikrini OKUYABİLMELİ. "
    "Boş kutular, tek kelimelik başlıklar ve 'sonra → sonra → sonra' okları şema değildir.\n\n"
    "1) TÜRÜ SEÇ (bölüm BAŞLIĞINDAKİ konuyu en iyi anlatan yapı):\n"
    "- cycle: süreç başa dönüyorsa ya da son adımın sonucu ilk adımı besliyorsa (ör. kalan kâr yeniden kaynağa eklenir). "
    "nodes = sırayla adımlar (3-6).\n"
    "- flow: başa dönmeyen süreç, aşamalar, neden-sonuç zinciri. nodes = sırayla adımlar (3-6).\n"
    "- timeline: tarihler ya da dönemler sırayla anlatılıyorsa. nodes = olaylar (3-7); her birinde when = tarih/dönem "
    "('1494', '1926-1960', 'Cumhuriyet öncesi').\n"
    "- hub: bir merkez kavram/aktör ve onunla İLİŞKİLİ ögeler. center = merkez; nodes = ögeler (3-6); "
    "her node'da link = merkezle ilişkisi (1-3 kelime: 'arz eder', 'vergi öder', 'denetler').\n"
    "- tree: sınıflandırma, türler, bir bütünün parçaları. center = kök; nodes = gruplar (2-4); her grubun items = alt maddeleri (2-4). "
    "Alt madde grubun short'unu TEKRAR etmesin; grupların söyleyecek alt maddesi yoksa tree yerine hub ya da grid seç.\n"
    "- compare: İKİ şey karşılaştırılıyorsa. sides = [birinci, ikinci]; nodes = ölçütler (3-6); "
    "her node'da title = ölçüt, a = birincinin durumu, b = ikincinin durumu (her biri en çok 8 kelime).\n"
    "- grid: sırası ve hiyerarşisi olmayan eşdüzey bir küme (ilkeler, kavramlar, özellikler, kurallar). nodes = ögeler (4-12). "
    "Başlık '12 temel kavram' diyorsa 12'sini de göster.\n"
    "- equation: bir özdeşlik ya da formül varsa (ör. Varlıklar = Yabancı kaynaklar + Öz kaynaklar). nodes = terimler (2-5), "
    "soldan sağa; ilk terim hariç her terimde op = önündeki işlem ('=', '+', '-', 'x', '/').\n"
    "- none: bölüm şemaya dökülecek yapı taşımıyorsa (yalnız giriş, kaynakça, dağınık bilgi). reason'a tek cümle neden yaz. "
    "Zorla şema UYDURMA.\n\n"
    "2) HER ÖGEYİ DOLDUR:\n"
    "- title: somut, bilgi taşıyan ad (2-5 kelime). KÖTÜ: 'Kullan', 'Dağıt', 'Aşama 2', 'Giriş'. "
    "İYİ: 'Kaynağı varlığa çevir', 'Kârı ortaklara dağıt', 'Dönemsellik kavramı'. Kaynaktaki tek kelimelik kutu etiketini "
    "aynen KOPYALAMA; neyin yapıldığını söyleyen adı yaz.\n"
    "- short: kutunun İÇİNDE görünen tek satır (4-10 kelime): ögenin özü, varsa sayı ya da örnek. "
    "Ör. 'Borç + sermaye = toplam kaynak', 'Bina, makine, malzeme alınır'.\n"
    "- detail: metne dayanan 1-2 sade cümle; dokununca açılır. 'Sen' diliyle, jargon yok.\n"
    "- icon: aşağıdaki listeden ögeye EN UYGUN olanı (listede olmayan ad yazma).\n"
    "- tag: YALNIZ gerçek bir rol/kategori varsa (ör. 'kilit aktör', 'temel işlev'). Sıra numarası, 'aşama', 'adım', "
    "'ilk adım', 'sonuç' gibi şeyler YAZMA.\n"
    "- link (flow/cycle): bu adımdan bir SONRAKİNE geçerken NE olduğunu söyleyen 2-3 kelime ('parayı varlığa çevirir', "
    "'satış nakit getirir', 'kârı doğurur'). 'sonra', 'ardından', 've' gibi boş bağlaç ya da 'kullanılır', 'eklenir', "
    "'dağıtılır' gibi tek başına edilgen fiil YAZMA; söyleyecek şey yoksa link yazma.\n"
    "- page: bilginin geçtiği sayfa; metindeki [s.N] etiketinden al, uydurma (bilinmiyorsa 0).\n\n"
    "3) KURALLAR (kesin):\n"
    "- Yalnızca Türkçe. Yalnızca VERİLEN bölümün bilgisi; metinde olmayan öge, ilişki ya da örnek EKLEME.\n"
    "- Diğer bölümlerin konusunu bu şemaya TAŞIMA; daha önce çizilmiş bir şemayı TEKRARLAMA. Bölümde birden fazla yapı "
    "varsa başlıktaki konuyu anlatanı ve daha önce çizilmemiş olanı seç.\n"
    "- Şemanın title'ı: bölümün ana fikrini söyleyen kısa başlık. summary: şemayı okuma anahtarı olan TEK cümle. "
    "takeaway: sınavda/hayatta akılda kalması gereken TEK cümle (metinden).\n"
    "- quiz: 3-5 soru. Her soru şemadaki TEK bir ögeyi sorar; answer = o ögenin title'ı, HARFİ HARFİNE. "
    "Cevabı soru cümlesinin içinde geçirme.\n\n"
    "SİMGE LİSTESİ: " + ", ".join(ICONS) + "\n\n"
    "ÇIKTI yalnız şu biçimde JSON (kullanmadığın alanı yazma):\n"
    '{"type":"flow|cycle|timeline|hub|tree|compare|grid|equation|none","title":"","summary":"","takeaway":"","reason":"",'
    '"center":{"title":"","short":"","icon":"","tag":"","detail":"","page":0},"sides":["",""],'
    '"nodes":[{"title":"","short":"","icon":"","tag":"","link":"","when":"","op":"","detail":"","page":0,"a":"","b":"",'
    '"items":[{"title":"","short":"","detail":"","page":0}]}],"quiz":[{"q":"","answer":""}]}'
)

_EMPTY_LINK = {"sonra", "ardindan", "daha sonra", "ve", "devam", "devam eder", "sonraki adim", "sonrasinda", "sonraki",
               "ardından", "sonrasında", "sonraki adım", "akabinde", "gecis", "geçiş", "ilerler", "sonuc", "sonuç"}
_ORDINAL_TAG = re.compile(r"^(\d+\s*[.)]?\s*)?(asama|aşama|adim|adım|basamak|evre)(\s*\d+)?$|^\d+\s*[.)]?$|^(ilk|son|ikinci|ucuncu|üçüncü)\s+(adim|adım|asama|aşama)$")


def _j(v):
    if isinstance(v, str):
        try:
            return json.loads(v)
        except Exception:  # noqa
            return None
    return v


def _hash(*parts: str) -> str:
    return hashlib.sha256("\x00".join(parts).encode("utf-8")).hexdigest()[:32]


_TR = str.maketrans("İIŞĞÜÖÇÂÎÛâîû", "iışğüöçaiuaiu")


def _norm_map(text: str) -> tuple[str, list[int]]:
    """Küçük harf + noktalama/boşluk tek boşluğa; normalize dizgideki her karakterin özgün konumu da döner."""
    out: list[str] = []
    omap: list[int] = []
    space = True
    for i, ch in enumerate(text or ""):
        for c in ch.translate(_TR).lower():
            if c.isalnum():
                out.append(c)
                omap.append(i)
                space = False
            elif not space:
                out.append(" ")
                omap.append(i)
                space = True
    return "".join(out), omap


def _norm(s: str) -> str:
    return _norm_map(s)[0].strip()


def _clip(s, n: int) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    if len(s) <= n:
        return s
    return s[:n].rsplit(" ", 1)[0].rstrip(",;:·-") + "…"


async def _doc(conn, doc_id: str, uid) -> dict:
    row = await conn.fetchrow(
        """SELECT id, title, status, text_md5, outline, file_path, source_type FROM documents
           WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL""", doc_id, uid)
    if not row:
        raise NotFound(DOC_MISSING)
    return dict(row)


async def _chunks(conn, doc_id: str) -> list[dict]:
    rows = await conn.fetch(
        "SELECT page_number, section_title, content FROM document_chunks WHERE document_id=$1 ORDER BY chunk_index",
        doc_id)
    return [dict(r) for r in rows if (r["content"] or "").strip()]


def _load_pages(file_path: str) -> list[dict]:
    """Sayfa sayfa metin (.pages.json / .ocr.json); yoksa boş. Eşzamanlı (thread içinde çağrılır)."""
    from app.storage.object_store import get_object
    for suffix in (".pages.json", ".ocr.json"):
        try:
            got = json.loads(get_object(file_path + suffix).decode("utf-8"))
        except Exception:  # noqa - dosya yok
            continue
        out = []
        for i, p in enumerate(got if isinstance(got, list) else []):
            if not isinstance(p, dict):
                continue
            text = (p.get("text") or "").strip()
            if not text:
                continue
            try:
                page = int(p.get("page") or p.get("page_number") or (i + 1))
            except Exception:  # noqa
                page = i + 1
            out.append({"page": page, "text": text})
        if out:
            return out
    return []


async def _units(d: dict, chunks: list[dict]) -> list[dict]:
    """Metin birimleri [{page, text}]: PDF'de gerçek sayfalar (sayfa atfı tam olsun), yoksa parçalar."""
    if (d.get("source_type") or "pdf") == "pdf" and d.get("file_path"):
        try:
            pages = await asyncio.to_thread(_load_pages, d["file_path"])
        except Exception:  # noqa
            pages = []
        if pages:
            return pages
    return [{"page": (int(c["page_number"]) if c.get("page_number") else None), "text": c["content"].strip()} for c in chunks]


def _outline(d: dict) -> list[str]:
    raw = _j(d.get("outline")) or []
    out = []
    for x in raw if isinstance(raw, list) else []:
        t = x.get("title") if isinstance(x, dict) else x
        t = re.sub(r"\s+", " ", str(t or "")).strip()
        if t and t not in out:
            out.append(t[:140])
    return out[:MAX_SECTIONS]


def _section_titles(d: dict, chunks: list[dict]) -> list[str]:
    """Bölüm başlıkları: analizdeki içindekiler; yoksa metinden çıkan bölümler; o da yoksa tek bölüm."""
    titles = _outline(d)
    if len(titles) >= 2:
        return titles
    secs = build_sections(chunks) if chunks else []
    if len(secs) >= 2:
        return [s["title"] for s in secs][:MAX_SECTIONS]
    return titles or ["Tüm kaynak"]


def _sample(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    h = int(limit * 0.6)
    return text[:h].rsplit(" ", 1)[0] + "\n[…]\n" + text[-(limit - h):].split(" ", 1)[-1]


def _locate(titles: list[str], norm: str) -> list[int | None]:
    """Her başlığın normalize metindeki konumu. İçindekiler listesi (başlıkların üst üste dizildiği yer) atlanır,
    sıra korunur. Bulunamayan: None."""
    occ: list[list[int]] = []
    for t in titles:
        k = _norm(t)
        words = k.split()
        keys = [k] + ([" ".join(words[:5])] if len(words) > 5 else [])
        found: list[int] = []
        for key in keys:
            if len(key) < 6:
                continue
            start = 0
            while len(found) < 40:
                i = norm.find(key, start)
                if i < 0:
                    break
                found.append(i)
                start = i + 1
            if found:
                break
        occ.append(found)
    n = len(titles)
    if n >= 4:
        # içindekiler: başlıklar arada içerik olmadan art arda dizilir → aralık ≈ başlık uzunluğu
        klen = [len(_norm(t)) for t in titles]
        allpos = sorted((p, ti) for ti, f in enumerate(occ) for p in f)
        drop: set[int] = set()
        run: list[tuple[int, int]] = []
        need = max(3, n // 2)

        def close(r):
            if len({ti for _, ti in r}) >= need:
                drop.update(p for p, _ in r)

        for p, ti in allpos:
            if run and p - run[-1][0] > klen[run[-1][1]] + 90:
                close(run)
                run = []
            run.append((p, ti))
        close(run)
        occ = [[p for p in f if p not in drop] for f in occ]
    pos: list[int | None] = []
    last = 0
    for f in occ:
        p = next((x for x in f if x >= last), None)
        pos.append(p)
        if p is not None:
            last = p + 1
    return pos


def _section_slice(idx: int, titles: list[str], d: dict, chunks: list[dict], units: list[dict]) -> tuple[list[dict], bool]:
    """(bölümün metin dilimleri [{page, text}], bölüm ayrı bulundu mu). Bulunamazsa tüm birimler + False."""
    if len(_outline(d)) < 2:
        secs = build_sections(chunks)
        if len(secs) >= 2 and idx < len(secs):
            a = int(secs[idx]["page_start"] or 1)
            b = int(secs[idx]["page_end"] or a)
            rows = [{"page": int(c["page_number"]), "text": c["content"].strip()} for c in chunks
                    if c.get("page_number") and a <= int(c["page_number"]) <= b]
            if rows:
                return rows, True
        return units, False
    # tüm metin + birim sınırları
    bounds: list[tuple[int, int, int | None]] = []
    parts: list[str] = []
    cur = 0
    for u in units:
        parts.append(u["text"])
        bounds.append((cur, cur + len(u["text"]), u.get("page")))
        cur += len(u["text"]) + 1
    full = "\n".join(parts)
    norm, omap = _norm_map(full)
    pos = _locate(titles, norm)
    start = pos[idx] if idx < len(pos) else None
    if start is None:
        return units, False
    nxt = next((p for p in pos[idx + 1:] if p is not None and p > start), None)
    a = omap[start]
    b = omap[nxt] if nxt is not None else len(full)
    b = min(b, a + SECTION_CHARS)
    rows = []
    for ua, ub, page in bounds:
        lo, hi = max(a, ua), min(b, ub)
        if hi - lo > 0:
            seg = full[lo:hi].strip()
            if seg:
                rows.append({"page": page, "text": seg})
    if sum(len(r["text"]) for r in rows) < 200:   # çok kısa: bağlam yetersiz
        return units, False
    return rows, True


def _tagged(rows: list[dict]) -> str:
    return "\n".join((f"[s.{r['page']}] " if r.get("page") else "") + r["text"] for r in rows)


def _elements(v: dict) -> list[dict]:
    nodes = v.get("nodes") if isinstance(v.get("nodes"), list) else []
    out = ([v["center"]] if isinstance(v.get("center"), dict) else []) + [n for n in nodes if isinstance(n, dict)]
    for n in nodes:
        if isinstance(n, dict):
            out += [it for it in (n.get("items") or []) if isinstance(it, dict)]
    return out


def _fill_pages(v: dict, rows: list[dict], located: bool) -> dict:
    """Model sayfa vermediyse: ögenin başlığı bölüm metninde nerede geçiyorsa o sayfa; geçmiyorsa bölümün ilk sayfası.
    Yalnız bölüm metni ayrı bulunduysa çalışır (tüm kaynakta arama yanlış sayfaya götürebilir)."""
    if not located or not isinstance(v, dict) or v.get("type") in (None, "none"):
        return v
    normed = [(_norm(r["text"]), int(r["page"])) for r in rows if r.get("page")]
    if not normed:
        return v
    first = normed[0][1]
    for e in _elements(v):
        if e.get("page"):
            continue
        k = _norm(e.get("title") or "")
        words = k.split()
        keys = [k] + ([" ".join(words[:2])] if len(words) > 2 else [])
        hit = None
        for key in keys:
            if len(key) < 4:
                continue
            hit = next((pg for txt, pg in normed if key in txt), None)
            if hit:
                break
        e["page"] = hit or first
    return v


def _page(v, pages: set[int]) -> int | None:
    try:
        n = int(v)
    except Exception:  # noqa
        return None
    return n if n > 0 and (not pages or n in pages) else None


def _el(raw, eid: str, pages: set[int]) -> dict | None:
    if not isinstance(raw, dict):
        return None
    title = _clip(raw.get("title"), 52)
    if not title:
        return None
    out = {"id": eid, "title": title, "detail": _clip(raw.get("detail"), 420), "page": _page(raw.get("page"), pages)}
    short = _clip(raw.get("short"), 96)
    if short and _norm(short) != _norm(title):
        out["short"] = short
    tag = _clip(raw.get("tag"), 26)
    if tag and not _ORDINAL_TAG.match(_norm(tag)) and _norm(tag) != _norm(title):
        out["tag"] = tag
    link = _clip(raw.get("link"), 30)
    if link and _norm(link) not in _EMPTY_LINK:
        out["link"] = link
    icon = str(raw.get("icon") or "").strip().lower()
    if icon in _ICON_SET:
        out["icon"] = icon
    when = _clip(raw.get("when"), 26)
    if when:
        out["when"] = when
    return out


def _clean(raw: dict, pages: set[int]) -> dict:
    """Modelin çıktısını doğrular; yetersizse {type:'none'} döner."""
    kind = str(raw.get("type") or "").strip().lower()
    none = {"type": "none", "reason": _clip(raw.get("reason"), 240)
            or "Bu bölüm şemaya dökülecek bir yapı taşımıyor; kısa özetini okumak daha doğru."}
    if kind == "flow" and raw.get("cyclic"):
        kind = "cycle"
    if kind not in KINDS:
        return none
    out: dict = {"type": kind, "title": _clip(raw.get("title"), 80), "summary": _clip(raw.get("summary"), 260)}
    takeaway = _clip(raw.get("takeaway"), 220)
    if takeaway:
        out["takeaway"] = takeaway
    nodes_raw = raw.get("nodes") if isinstance(raw.get("nodes"), list) else []
    nodes: list[dict] = []
    if kind == "compare":
        sides = [_clip(s, 40) for s in (raw.get("sides") or []) if _clip(s, 40)][:2]
        if len(sides) != 2:
            return none
        out["sides"] = sides
        for r in nodes_raw[:6]:
            e = _el(r, f"n{len(nodes)}", pages)
            a = _clip(r.get("a") if isinstance(r, dict) else "", 90)
            b = _clip(r.get("b") if isinstance(r, dict) else "", 90)
            if e and a and b:
                e["a"], e["b"] = a, b
                e.pop("link", None)
                nodes.append(e)
        if len(nodes) < 2:
            return none
    else:
        limit = {"tree": 4, "grid": 12, "timeline": 8, "equation": 5}.get(kind, 7)
        for r in nodes_raw[:limit]:
            e = _el(r, f"n{len(nodes)}", pages)
            if not e:
                continue
            if kind == "tree":
                items = []
                own = {_norm(e["title"]), _norm(e.get("short") or "")}
                for it in ((r.get("items") if isinstance(r.get("items"), list) else []) or [])[:4]:
                    ie = _el(it, f"{e['id']}.{len(items)}", pages)
                    # grubun başlığını/özetini tekrar eden alt madde bilgi taşımaz
                    if ie and (_norm(ie["title"]) in own or _norm(ie.get("short") or "x") in own):
                        ie = None
                    if ie:
                        for k in ("link", "when", "tag", "icon"):
                            ie.pop(k, None)
                        items.append(ie)
                e["items"] = items
            if kind == "equation" and nodes:
                e["op"] = OPS.get(str(r.get("op") or "").strip().lower(), "+")
            if kind not in ("flow", "cycle", "hub"):
                e.pop("link", None)
            elif kind != "hub" and len(_norm(e.get("link") or "").split()) < 2:
                e.pop("link", None)      # akışta tek kelimelik geçiş ("kullanılır", "eklenir") bilgi taşımaz
            if kind != "timeline":
                e.pop("when", None)
            nodes.append(e)
        if kind == "timeline" and sum(1 for n in nodes if n.get("when")) < max(3, len(nodes) - 1):
            kind = out["type"] = "flow"      # tarih yoksa zaman çizgisi olmaz
            for n in nodes:
                n.pop("when", None)
        if kind == "tree" and sum(len(n.get("items") or []) for n in nodes) < 2:
            kind = out["type"] = "hub"       # alt maddesi olmayan "ağaç" aslında merkez + dallardır
            for n in nodes:
                n.pop("items", None)
        need = {"tree": 2, "equation": 2, "grid": 3}.get(kind, 3)
        if len(nodes) < need:
            return none
        if kind == "equation" and not any(n.get("op") == "=" for n in nodes):
            return none
        if kind in ("hub", "tree"):
            c = _el(raw.get("center"), "c", pages)
            if not c:
                return none
            for k in ("link", "when"):
                c.pop(k, None)
            out["center"] = c
    out["nodes"] = nodes
    if not out["title"]:
        out["title"] = out.get("center", {}).get("title") or nodes[0]["title"]
    # sorular: cevap bir ögenin başlığıyla birebir eşleşmeli
    index: dict[str, str] = {}
    dup: set[str] = set()
    for e in _elements(out):
        k = _norm(e["title"])
        if k in index:
            dup.add(k)
        index[k] = e["id"]
    quiz = []
    for q in (raw.get("quiz") if isinstance(raw.get("quiz"), list) else [])[:6]:
        if not isinstance(q, dict):
            continue
        text, ans = _clip(q.get("q"), 200), _norm(str(q.get("answer") or ""))
        if not text or ans not in index or ans in dup:
            continue
        if ans and ans in _norm(text):   # cevap sorunun içinde geçiyorsa soru değersiz
            continue
        quiz.append({"q": text, "answer": index[ans]})
    out["quiz"] = quiz[:5]
    return out


def _signature(v: dict) -> set[str]:
    return {_norm(e.get("title") or "") for e in _elements(v) if _norm(e.get("title") or "")}


def _twin(v: dict, others: dict[str, dict], key: str) -> str | None:
    """Aynı şema başka bir bölümde zaten varsa o bölümün anahtarı (ögelerin çoğu aynıysa)."""
    sig = _signature(v)
    if len(sig) < 3:
        return None
    for k, o in others.items():
        if k == key or not isinstance(o, dict) or o.get("type") in (None, "none"):
            continue
        s2 = _signature(o)
        if len(s2) >= 3 and len(sig & s2) / min(len(sig), len(s2)) >= 0.7:
            return k
    return None


def make_visual(doc_title: str, section: str, text: str, located: bool, pages: set[int],
                other_sections: list[str], drawn: list[str]) -> dict:
    scope = ("Aşağıda YALNIZ bu bölümün metni var." if located else
             "Bölümün metni ayrı bulunamadı; aşağıda kaynağın tamamından bir örnek var. YALNIZ bu bölümün konusuna ait kısmı kullan.")
    extra = ""
    if other_sections:
        extra += "\nKaynağın diğer bölümleri (bunların konusu bu şemaya GİRMEZ): " + " · ".join(other_sections[:MAX_SECTIONS])
    if drawn:
        extra += "\nDaha önce çizilmiş şemalar (TEKRARLAMA): " + " || ".join(drawn[:MAX_SECTIONS])
    messages = [
        {"role": "system", "content": _SYSTEM},
        {"role": "user", "content": f"Kaynak: {doc_title}\nBölüm: {section}{extra}\n\n{scope}\n\n{text}"},
    ]
    # Yapıyı seçmek ve iyi etiket yazmak muhakeme ister: güçlü model önce denenir; kotası doluysa sağlayıcı
    # kendiliğinden havuzdaki hafif modellere düşer.
    llm = get_llm()
    try:
        raw = llm.structured(messages, VISUAL_SCHEMA, model=settings.active_llm_model_strong, temperature=0.35)
    except TypeError:
        raw = llm.structured(messages, VISUAL_SCHEMA, model=settings.active_llm_model_strong)
    raw = (raw or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", raw).strip()
    data = json.loads(raw)
    if isinstance(data, list) and data:
        data = data[0]
    if not isinstance(data, dict):
        raise json.JSONDecodeError("not an object", raw, 0)
    return _clean(data, pages)


async def _cached(conn, doc_id: str, h: str) -> dict:
    row = await conn.fetchrow(
        "SELECT payload, input_hash FROM doc_extracts WHERE document_id=$1 AND kind='visual'", doc_id)
    if not row or row["input_hash"] != h:
        return {}
    p = _j(row["payload"])
    secs = p.get("sections") if isinstance(p, dict) else None
    return secs if isinstance(secs, dict) else {}


def _doc_hash(d: dict, chunks: list[dict], titles: list[str]) -> str:
    base = d.get("text_md5") or hashlib.md5("\n".join(c["content"] for c in chunks).encode("utf-8")).hexdigest()
    return _hash(base, VISUAL_VERSION, "\x01".join(titles))


@router.get("/documents/{doc_id}/visuals")
async def list_visuals(doc_id: str, conn=Depends(db), user=Depends(current_user)):
    d = await _doc(conn, doc_id, user["id"])
    if d["status"] != "ready":
        return {"ready": False, "title": d["title"], "sections": [], "visuals": {}, "cost": 1}
    chunks = await _chunks(conn, doc_id)
    titles = _section_titles(d, chunks)
    done = await _cached(conn, doc_id, _doc_hash(d, chunks, titles)) if chunks else {}
    return {
        "ready": bool(chunks),
        "title": d["title"],
        "sections": [{"idx": i, "title": t, "done": str(i) in done} for i, t in enumerate(titles)],
        "visuals": done,
        "cost": 1,
    }


@router.post("/documents/{doc_id}/visuals/{idx}")
async def make_section_visual(doc_id: str, idx: int, force: bool = False, conn=Depends(db), user=Depends(current_user)):
    d = await _doc(conn, doc_id, user["id"])
    if d["status"] != "ready":
        raise AppError(NOT_READY)
    chunks = await _chunks(conn, doc_id)
    if not chunks:
        raise AppError(NO_TEXT)
    titles = _section_titles(d, chunks)
    if idx < 0 or idx >= len(titles):
        raise AppError(BAD_SECTION)
    h = _doc_hash(d, chunks, titles)
    done = await _cached(conn, doc_id, h)
    key = str(idx)
    if key in done and not force:
        return {"idx": idx, "visual": done[key], "cached": True}
    units = await _units(d, chunks)
    rows, located = await asyncio.to_thread(_section_slice, idx, titles, d, chunks, units)
    pages = {int(r["page"]) for r in rows if r.get("page")}
    text = _sample(_tagged(rows), SECTION_CHARS if located else WHOLE_CHARS)
    others = [t for i, t in enumerate(titles) if i != idx]
    drawn = []
    for k, o in done.items():
        if k != key and isinstance(o, dict) and o.get("type") not in (None, "none"):
            names = [e.get("title") or "" for e in _elements(o)][:8]
            drawn.append(f"{o.get('title') or ''}: {', '.join(names)}")
    try:
        visual = await asyncio.to_thread(make_visual, d["title"] or "Kaynak", titles[idx], text, located, pages, others, drawn)
    except json.JSONDecodeError:
        raise AppError(BAD_OUTPUT)
    visual = _fill_pages(visual, rows, located)
    # üretim sürerken başka bölüm eklenmiş olabilir: en güncel kaydı yeniden oku
    done = await _cached(conn, doc_id, h)
    twin = _twin(visual, done, key)
    if twin is not None:
        try:
            other = titles[int(twin)]
        except Exception:  # noqa
            other = "başka bir bölüm"
        visual = {"type": "none",
                  "reason": f"bu bölüm için çıkan şema “{other}” bölümündekiyle aynı; aynı şeyi iki kez çizmedim."}
    done[key] = visual
    await conn.execute(
        """INSERT INTO doc_extracts (document_id, kind, input_hash, payload, created_at)
           VALUES ($1,'visual',$2,$3,now())
           ON CONFLICT (document_id, kind) DO UPDATE SET input_hash=EXCLUDED.input_hash, payload=EXCLUDED.payload, created_at=now()""",
        doc_id, h, {"v": VISUAL_VERSION, "sections": done})
    return {"idx": idx, "visual": visual, "cached": False}
