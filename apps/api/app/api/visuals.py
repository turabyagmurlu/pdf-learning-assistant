"""Görsel anlatım: bir kaynağın her bölümü için TEK, sade, dokunulabilir şema.

- GET  /documents/{id}/visuals              : bölüm listesi (analizdeki içindekilerden) + daha önce hazırlanmış şemalar (kota 0)
- POST /documents/{id}/visuals/{idx}?force= : idx'inci bölümün şemasını hazırla (⚡1); doc_extracts kind='visual' içinde saklanır

Şema türleri (model seçer; bölüm şemaya uygun değilse dürüstçe "none"):
  flow    : sıralı adımlar / neden-sonuç zinciri (cyclic: son adım başa döner)
  hub     : merkez kavram + onunla ilişkili ögeler (ok etiketi: "arz eder", "belirler" ...)
  tree    : kök kavram + gruplar + alt maddeler (sınıflandırma, türler, bileşenler)
  compare : iki şeyin ölçüt ölçüt karşılaştırması

Her dokunulabilir öge: {id, title, detail (kaynaktan 1-2 cümle), page}. "Kendini dene" soruları ögenin
başlığıyla eşlenir; eşleşmeyen soru atılır. Kullanım sayacını sağlayıcı kendisi tutar.
"""
import asyncio
import hashlib
import json
import re

from fastapi import APIRouter, Depends

from app.ai.factory import get_llm
from app.core.errors import AppError, NotFound
from app.deps import db, current_user
from app.services.analysis_service import _structured, build_sections

router = APIRouter(tags=["visuals"])

VISUAL_VERSION = "v1"
DOC_MISSING = "Kaynak bulunamadı; silinmiş olabilir. Kütüphaneye dön."
NOT_READY = "Bu kaynak henüz hazır değil; işlenmesi bitince görsel anlatım hazırlanabilir."
NO_TEXT = "Bu kaynaktan metin çıkarılamadı; görsel anlatım hazırlanamıyor."
BAD_SECTION = "Bu bölüm bulunamadı; sayfayı yenileyip tekrar dene."
BAD_OUTPUT = "Şema bu kez düzgün oluşmadı; bir daha dene."

SECTION_CHARS = 14000     # bölüm metni bulunduysa modele giden üst sınır
WHOLE_CHARS = 30000       # bölüm metni bulunamadıysa tüm kaynaktan örnek
MAX_SECTIONS = 24

VISUAL_SCHEMA = {
    "name": "visual",
    "schema": {
        "type": "object",
        "properties": {
            "type": {"type": "string", "enum": ["flow", "hub", "tree", "compare", "none"]},
            "title": {"type": "string"},
            "summary": {"type": "string"},
            "reason": {"type": "string"},
            "cyclic": {"type": "boolean"},
            "center": {"type": "object", "properties": {
                "title": {"type": "string"}, "detail": {"type": "string"}, "page": {"type": "integer"}}},
            "nodes": {"type": "array", "items": {"type": "object", "properties": {
                "title": {"type": "string"}, "tag": {"type": "string"}, "link": {"type": "string"},
                "detail": {"type": "string"}, "page": {"type": "integer"},
                "a": {"type": "string"}, "b": {"type": "string"},
                "items": {"type": "array", "items": {"type": "object", "properties": {
                    "title": {"type": "string"}, "detail": {"type": "string"}, "page": {"type": "integer"}}}},
            }}},
            "sides": {"type": "array", "items": {"type": "string"}},
            "quiz": {"type": "array", "items": {"type": "object", "properties": {
                "q": {"type": "string"}, "answer": {"type": "string"}}}},
        },
        "required": ["type", "title", "summary"],
    },
}

_SYSTEM = (
    "Sen bir öğrenme tasarımcısısın. Verilen ders bölümünü, öğrencinin tek bakışta kavrayacağı TEK ve SADE bir şemaya "
    "çeviriyorsun. Şema süs değil: bölümün asıl yapısını (kim/ne, neyle bağlı, hangi sırayla) gösterir.\n\n"
    "ÖNCE bölümün yapısına bak ve EN UYGUN türü seç:\n"
    "- flow: bir süreç, aşamalar, neden-sonuç zinciri ya da döngü anlatılıyorsa. nodes = sırayla adımlar (3-6). "
    "Döngüyse cyclic=true. İstersen her adımda link = bir sonraki adıma geçişi anlatan 1-2 kelime ('bu yüzden', 'sonra').\n"
    "- hub: bir merkez kavram/aktör ve onunla ilişkili ögeler anlatılıyorsa. center = merkez; nodes = ilişkili ögeler (3-6); "
    "her node'da link = merkezle ilişkisini anlatan 1-3 kelime ('arz eder', 'belirler', 'etkiler').\n"
    "- tree: bir sınıflandırma, türler ya da bir bütünün parçaları anlatılıyorsa. center = kök kavram; nodes = gruplar (2-4); "
    "her grubun items listesi = o grubun alt maddeleri (1-4).\n"
    "- compare: iki kavram/yaklaşım/dönem karşılaştırılıyorsa. sides = [birinci, ikinci] adları; nodes = ölçütler (3-6); "
    "her node'da title = ölçüt, a = birincinin durumu, b = ikincinin durumu (her biri en çok 8 kelime).\n"
    "- none: bölüm şemaya dökülecek bir yapı taşımıyorsa (yalnız giriş, kaynakça, dağınık bilgi). O zaman reason alanına "
    "tek cümleyle nedenini yaz ve başka alan doldurma. Zorla şema UYDURMA.\n\n"
    "KURALLAR (kesin):\n"
    "1. Yalnızca Türkçe. Yalnızca verilen metindeki bilgi; metinde olmayan öge, ilişki ya da örnek EKLEME.\n"
    "2. title alanları kısa: en çok 4 kelime (kutuya sığmalı). tag (isteğe bağlı) = ögenin rolünü söyleyen 1-2 kelime "
    "('kilit aktör', 'ortam', 'sonuç').\n"
    "3. Her ögenin detail alanı: metne dayanan 1-2 sade cümle; ögenin NE olduğunu ve şemadaki yerini açıklar. "
    "'Sen' diliyle, jargon yok.\n"
    "4. page: bilginin geçtiği sayfa; metindeki [s.N] etiketinden al, uydurma (bilinmiyorsa 0).\n"
    "5. Şemanın title'ı: bölümün ana fikrini söyleyen kısa bir başlık. summary: şemayı okuma anahtarı olan TEK cümle.\n"
    "6. quiz: 3-5 soru. Her soru şemadaki TEK bir ögeyi sorar ('Hangisi …?', '… kimdir?', '… hangi aşamada olur?'); "
    "answer = o ögenin title'ı, HARFİ HARFİNE. Cevabı soru cümlesinin içinde geçirme.\n"
    "7. Az ve net: toplam öge sayısı 8'i geçmesin (tree'de alt maddelerle birlikte 12).\n\n"
    "ÇIKTI yalnız şu biçimde JSON (kullanmadığın alanı yazma):\n"
    '{"type":"flow|hub|tree|compare|none","title":"","summary":"","reason":"","cyclic":false,'
    '"center":{"title":"","tag":"","detail":"","page":0},"sides":["",""],'
    '"nodes":[{"title":"","tag":"","link":"","detail":"","page":0,"a":"","b":"",'
    '"items":[{"title":"","detail":"","page":0}]}],"quiz":[{"q":"","answer":""}]}'
)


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


def _norm(s: str) -> str:
    s = (s or "").translate(_TR).lower()
    s = re.sub(r"[^0-9a-zçğıöşü]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _clip(s, n: int) -> str:
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    if len(s) <= n:
        return s
    return s[:n].rsplit(" ", 1)[0].rstrip(",;:·-") + "…"


async def _doc(conn, doc_id: str, uid) -> dict:
    row = await conn.fetchrow(
        """SELECT id, title, status, text_md5, outline FROM documents
           WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL""", doc_id, uid)
    if not row:
        raise NotFound(DOC_MISSING)
    return dict(row)


async def _chunks(conn, doc_id: str) -> list[dict]:
    rows = await conn.fetch(
        "SELECT page_number, section_title, content FROM document_chunks WHERE document_id=$1 ORDER BY chunk_index",
        doc_id)
    return [dict(r) for r in rows if (r["content"] or "").strip()]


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


def _tagged(rows: list[dict]) -> str:
    return "\n".join((f"[s.{c['page_number']}] " if c.get("page_number") else "") + (c["content"] or "").strip()
                     for c in rows)


def _sample(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    h = int(limit * 0.6)
    return text[:h].rsplit(" ", 1)[0] + "\n[…]\n" + text[-(limit - h):].split(" ", 1)[-1]


def _locate(titles: list[str], chunks: list[dict]) -> list[int | None]:
    """Her başlığın metinde geçtiği ilk parça (içindekiler sayfası atlanır, sıra korunur). Bulunamayan: None."""
    normed = [_norm(c["content"]) for c in chunks]
    keys = []
    for t in titles:
        n = _norm(t)
        words = n.split()
        keys.append(" ".join(words[:6]) if len(words) > 6 else n)
    hits = [[i for i, txt in enumerate(normed) if k and len(k) >= 6 and k in txt] for k in keys]
    # içindekiler sayfası: tek parçada 3+ farklı başlık geçiyorsa o parça konum sayılmaz
    if len(titles) >= 4:
        count: dict[int, int] = {}
        for h in hits:
            for i in h:
                count[i] = count.get(i, 0) + 1
        toc = {i for i, n in count.items() if n >= 3}
        if toc:
            hits = [[i for i in h if i not in toc] for h in hits]
    pos: list[int | None] = []
    last = 0
    for h in hits:
        p = next((i for i in h if i >= last), None)
        pos.append(p)
        if p is not None:
            last = p
    return pos


def _section_rows(idx: int, titles: list[str], d: dict, chunks: list[dict]) -> tuple[list[dict], bool]:
    """(bölümün metin parçaları, bölüm metni ayrı bulundu mu). Bulunamazsa tüm parçalar + False."""
    outline = _outline(d)
    if len(outline) < 2:
        secs = build_sections(chunks)
        if len(secs) >= 2 and idx < len(secs):
            a = int(secs[idx]["page_start"] or 1)
            b = int(secs[idx]["page_end"] or a)
            rows = [c for c in chunks if c.get("page_number") and a <= int(c["page_number"]) <= b]
            if rows:
                return rows, True
        return chunks, False
    pos = _locate(titles, chunks)
    start = pos[idx] if idx < len(pos) else None
    if start is None:
        return chunks, False
    end = next((p for p in pos[idx + 1:] if p is not None and p > start), None)
    rows = chunks[start:(end + 1 if end is not None else len(chunks))]   # sonraki başlığın parçası da dahil (sınır aynı parçada olabilir)
    if len(_tagged(rows)) < 600:   # çok kısa: bağlam yetersiz → tüm kaynaktan örnek
        return chunks, False
    return rows, True


def _section_text(rows: list[dict], located: bool, chunks: list[dict]) -> tuple[str, set[int]]:
    """(modele gidecek metin, geçerli sayfalar)."""
    pages = {int(c["page_number"]) for c in rows if c.get("page_number")}
    if not pages:
        pages = {int(c["page_number"]) for c in chunks if c.get("page_number")}
    return _sample(_tagged(rows), SECTION_CHARS if located else WHOLE_CHARS), pages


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
    normed = [(_norm(c["content"]), int(c["page_number"])) for c in rows if c.get("page_number")]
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
    title = _clip(raw.get("title"), 46)
    if not title:
        return None
    out = {"id": eid, "title": title, "detail": _clip(raw.get("detail"), 420), "page": _page(raw.get("page"), pages)}
    tag = _clip(raw.get("tag"), 24)
    link = _clip(raw.get("link"), 26)
    if tag:
        out["tag"] = tag
    if link:
        out["link"] = link
    return out


def _clean(raw: dict, pages: set[int]) -> dict:
    """Modelin çıktısını doğrular; yetersizse {type:'none'} döner."""
    kind = str(raw.get("type") or "").strip().lower()
    none = {"type": "none", "reason": _clip(raw.get("reason"), 240)
            or "Bu bölüm şemaya dökülecek bir yapı taşımıyor; kısa özetini okumak daha doğru."}
    if kind not in ("flow", "hub", "tree", "compare"):
        return none
    out: dict = {"type": kind, "title": _clip(raw.get("title"), 80), "summary": _clip(raw.get("summary"), 260)}
    nodes_raw = raw.get("nodes") if isinstance(raw.get("nodes"), list) else []
    nodes: list[dict] = []
    if kind == "compare":
        sides = [_clip(s, 40) for s in (raw.get("sides") or []) if _clip(s, 40)][:2]
        if len(sides) != 2:
            return none
        out["sides"] = sides
        for r in nodes_raw[:6]:
            e = _el(r, f"n{len(nodes)}", pages)
            a, b = _clip((r or {}).get("a") if isinstance(r, dict) else "", 90), _clip((r or {}).get("b") if isinstance(r, dict) else "", 90)
            if e and a and b:
                e["a"], e["b"] = a, b
                nodes.append(e)
        if len(nodes) < 2:
            return none
    else:
        for r in nodes_raw[:7 if kind != "tree" else 4]:
            e = _el(r, f"n{len(nodes)}", pages)
            if not e:
                continue
            if kind == "tree":
                items = []
                for it in ((r.get("items") if isinstance(r.get("items"), list) else []) or [])[:4]:
                    ie = _el(it, f"{e['id']}.{len(items)}", pages)
                    if ie:
                        ie.pop("link", None)
                        items.append(ie)
                e["items"] = items
            nodes.append(e)
        if len(nodes) < (3 if kind in ("flow", "hub") else 2):
            return none
        if kind in ("hub", "tree"):
            c = _el(raw.get("center"), "c", pages)
            if not c:
                return none
            c.pop("link", None)
            out["center"] = c
        if kind == "flow":
            out["cyclic"] = bool(raw.get("cyclic"))
    out["nodes"] = nodes
    if not out["title"]:
        out["title"] = out.get("center", {}).get("title") or nodes[0]["title"]
    # sorular: cevap bir ögenin başlığıyla birebir eşleşmeli
    index: dict[str, str] = {}
    dup: set[str] = set()
    els = ([out["center"]] if out.get("center") else []) + nodes + [it for n in nodes for it in n.get("items", [])]
    for e in els:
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


def make_visual(doc_title: str, section: str, text: str, located: bool, pages: set[int]) -> dict:
    scope = ("Aşağıda bu bölümün metni var." if located else
             "Bölümün metni ayrı bulunamadı; aşağıda kaynağın tamamından bir örnek var. YALNIZ bu bölümün konusuna ait kısmı kullan.")
    messages = [
        {"role": "system", "content": _SYSTEM},
        {"role": "user", "content": f"Kaynak: {doc_title}\nBölüm: {section}\n\n{scope}\n\n{text}"},
    ]
    raw = _structured(get_llm(), messages, VISUAL_SCHEMA, temperature=0.3)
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
    for key, v in done.items():   # eski kayıtlarda eksik sayfa varsa metinden tamamla (model çağrısı yok)
        try:
            rows, located = _section_rows(int(key), titles, d, chunks)
            _fill_pages(v, rows, located)
        except Exception:  # noqa
            pass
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
    rows, located = _section_rows(idx, titles, d, chunks)
    if key in done and not force:
        return {"idx": idx, "visual": _fill_pages(done[key], rows, located), "cached": True}
    text, pages = _section_text(rows, located, chunks)
    try:
        visual = await asyncio.to_thread(make_visual, d["title"] or "Kaynak", titles[idx], text, located, pages)
    except json.JSONDecodeError:
        raise AppError(BAD_OUTPUT)
    visual = _fill_pages(visual, rows, located)
    # üretim sürerken başka bölüm eklenmiş olabilir: en güncel kaydı yeniden oku
    done = await _cached(conn, doc_id, h)
    done[key] = visual
    await conn.execute(
        """INSERT INTO doc_extracts (document_id, kind, input_hash, payload, created_at)
           VALUES ($1,'visual',$2,$3,now())
           ON CONFLICT (document_id, kind) DO UPDATE SET input_hash=EXCLUDED.input_hash, payload=EXCLUDED.payload, created_at=now()""",
        doc_id, h, {"v": VISUAL_VERSION, "sections": done})
    return {"idx": idx, "visual": visual, "cached": False}
