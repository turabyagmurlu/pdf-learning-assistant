/** Metin / geliştirici / gündelik araçlar: girdi → çıktı saf işlevler. Tümü cihazda çalışır. */
import type { OptDef, Opts } from "./util";
import { mdToHtml } from "@/lib/markdown";

export type TextTool = {
  slug: string; name: string; desc: string; cat: "text" | "dev" | "util";
  fn: (input: string, o: Opts) => string | Promise<string>;
  options?: OptDef[];
  noInput?: boolean;        // üretici / hesaplayıcı: girdi kutusu yok
  regen?: boolean;          // "Yeniden üret" düğmesi
  html?: boolean;           // çıktı HTML olarak gösterilir (güvenli kaçışlı üretilmeli)
  placeholder?: string;
};

const lines = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");
const tr = "tr";
const coll = new Intl.Collator(tr, { numeric: true, sensitivity: "base" });

function rnd(n: number): Uint32Array { const a = new Uint32Array(n); crypto.getRandomValues(a); return a; }

function csvParse(text: string, delim: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ""; }
    else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const csvCell = (v: unknown, d: string) => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /["\n\r]/.test(s) || s.includes(d) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function lineDiff(a: string[], b: string[]): string {
  const n = a.length, m = b.length;
  if (n * m > 4_000_000) return "Metinler karşılaştırmak için çok uzun (en fazla ~2000 satır).";
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: string[] = []; let i = 0, j = 0, add = 0, del = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push("  " + a[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push("- " + a[i++]); del++; }
    else { out.push("+ " + b[j++]); add++; }
  }
  while (i < n) { out.push("- " + a[i++]); del++; }
  while (j < m) { out.push("+ " + b[j++]); add++; }
  return `${add} satır eklendi, ${del} satır silindi\n(- birinci metinde, + ikinci metinde)\n\n` + out.join("\n");
}

function hexToRgb(h: string): [number, number, number] | null {
  let s = h.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(s)) s = s.split("").map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

const num = (v: any) => { const x = parseFloat(String(v).replace(",", ".")); return isFinite(x) ? x : NaN; };
const f2 = (x: number) => (Math.round(x * 100) / 100).toLocaleString(tr);

export const TEXT_TOOLS: TextTool[] = [
  /* ---------------- Metin ---------------- */
  { slug: "kelime-sayaci", name: "Kelime sayacı", desc: "Kelime, karakter, cümle, paragraf ve okuma süresi", cat: "text",
    fn: (s) => {
      const words = (s.trim().match(/\S+/g) || []).length;
      const sent = (s.match(/[^.!?…]+[.!?…]+/g) || []).length || (s.trim() ? 1 : 0);
      const para = s.split(/\n\s*\n/).filter((p) => p.trim()).length;
      return [`Kelime: ${words}`, `Karakter (boşluklu): ${s.length}`, `Karakter (boşluksuz): ${s.replace(/\s/g, "").length}`,
        `Cümle: ${sent}`, `Paragraf: ${para}`, `Satır: ${s ? lines(s).length : 0}`,
        `Okuma süresi: ~${Math.max(1, Math.round(words / 200))} dk`, `Konuşma süresi: ~${Math.max(1, Math.round(words / 130))} dk`].join("\n");
    } },
  { slug: "buyuk-kucuk-harf", name: "Büyük / küçük harf", desc: "Türkçe’ye uygun (İ/ı) büyük, küçük, baş harfler", cat: "text",
    options: [{ key: "m", label: "Dönüşüm", type: "select", def: "upper", choices: [["upper", "TÜMÜ BÜYÜK"], ["lower", "tümü küçük"], ["title", "Her Kelimenin Baş Harfi"], ["sent", "Cümle başları büyük"]] }],
    fn: (s, o) => o.m === "upper" ? s.toLocaleUpperCase(tr) : o.m === "lower" ? s.toLocaleLowerCase(tr)
      : o.m === "title" ? s.toLocaleLowerCase(tr).replace(/(^|[\s\-(“"'])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase(tr))
      : s.toLocaleLowerCase(tr).replace(/(^\s*|[.!?…]\s+)(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase(tr)) },
  { slug: "metin-temizle", name: "Metin temizleyici", desc: "Fazla boşlukları, boş satırları ve tekrarları temizler", cat: "text",
    options: [{ key: "trim", label: "Satır başı/sonu boşluklarını sil", type: "check", def: true }, { key: "multi", label: "Çoklu boşlukları teke indir", type: "check", def: true },
      { key: "empty", label: "Boş satırları sil", type: "check", def: false }, { key: "join", label: "Satırları tek paragrafa birleştir (PDF’ten kopyalanan metin)", type: "check", def: false }],
    fn: (s, o) => {
      let L = lines(s);
      if (o.trim) L = L.map((l) => l.trim());
      if (o.multi) L = L.map((l) => l.replace(/[ \t]{2,}/g, " "));
      if (o.empty) L = L.filter((l) => l.trim());
      return o.join ? L.join(" ").replace(/-\s+(?=\p{Ll})/gu, "").replace(/\s{2,}/g, " ").trim() : L.join("\n");
    } },
  { slug: "tekrar-satir-sil", name: "Tekrarlanan satırları sil", desc: "Her satırın yalnız ilkini bırakır", cat: "text",
    fn: (s) => { const seen = new Set<string>(); return lines(s).filter((l) => (seen.has(l) ? false : (seen.add(l), true))).join("\n"); } },
  { slug: "satir-sirala", name: "Satırları sırala", desc: "Alfabetik (Türkçe), ters ya da uzunluğa göre", cat: "text",
    options: [{ key: "m", label: "Sıra", type: "select", def: "az", choices: [["az", "A → Z"], ["za", "Z → A"], ["len", "Kısadan uzuna"], ["rev", "Sırayı ters çevir"]] }],
    fn: (s, o) => { const L = lines(s); return (o.m === "az" ? L.sort(coll.compare) : o.m === "za" ? L.sort(coll.compare).reverse() : o.m === "len" ? L.sort((a, b) => a.length - b.length) : L.reverse()).join("\n"); } },
  { slug: "satir-numarala", name: "Satır numarala", desc: "Her satırın başına sıra numarası ekler", cat: "text",
    fn: (s) => lines(s).map((l, i) => `${i + 1}. ${l}`).join("\n") },
  { slug: "bul-degistir", name: "Bul ve değiştir", desc: "Metinde toplu değiştirme (istersen düzenli ifadeyle)", cat: "text",
    options: [{ key: "find", label: "Bul", type: "text" }, { key: "rep", label: "Şununla değiştir", type: "text" },
      { key: "re", label: "Düzenli ifade (regex)", type: "check" }, { key: "cs", label: "Büyük/küçük harfe duyarlı", type: "check" }],
    fn: (s, o) => {
      if (!o.find) return s;
      try { const src = o.re ? o.find : String(o.find).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); return s.replace(new RegExp(src, o.cs ? "gu" : "giu"), o.re ? o.rep : () => o.rep); }
      catch (e: any) { return "Düzenli ifade hatalı: " + e.message; }
    } },
  { slug: "metin-karsilastir", name: "Metin karşılaştır", desc: "İki metin arasındaki satır farklarını gösterir", cat: "text",
    options: [{ key: "b", label: "İkinci metin", type: "textarea" }], placeholder: "Birinci metin…",
    fn: (s, o) => lineDiff(lines(s), lines(String(o.b || ""))) },
  { slug: "baglanti-cikar", name: "Bağlantıları çıkar", desc: "Metindeki tüm web adreslerini listeler", cat: "text",
    fn: (s) => Array.from(new Set(s.match(/https?:\/\/[^\s<>"')\]]+/g) || [])).join("\n") || "Bağlantı bulunamadı." },
  { slug: "eposta-cikar", name: "E-postaları çıkar", desc: "Metindeki tüm e-posta adreslerini listeler", cat: "text",
    fn: (s) => Array.from(new Set(s.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || [])).join("\n") || "E-posta bulunamadı." },
  { slug: "markdown-onizle", name: "Markdown önizleme", desc: "Markdown metnini biçimli olarak gösterir", cat: "text", html: true,
    placeholder: "# Başlık\n\n**kalın**, *italik*, - madde…", fn: (s) => mdToHtml(s) },
  { slug: "url-dostu-ad", name: "URL dostu ad (slug)", desc: "Başlığı bağlantıya uygun hâle getirir", cat: "text",
    fn: (s) => lines(s).map((l) => l.toLocaleLowerCase(tr).replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
      .normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")).join("\n") },

  /* ---------------- Geliştirici / veri ---------------- */
  { slug: "json-bicimle", name: "JSON biçimle", desc: "JSON’u doğrular, güzelleştirir ya da küçültür", cat: "dev",
    options: [{ key: "m", label: "Çıktı", type: "select", def: "2", choices: [["2", "Girintili (2 boşluk)"], ["4", "Girintili (4 boşluk)"], ["0", "Küçültülmüş (tek satır)"]] }],
    fn: (s, o) => { if (!s.trim()) return ""; try { return JSON.stringify(JSON.parse(s), null, parseInt(o.m, 10) || undefined); } catch (e: any) { return "Geçersiz JSON: " + e.message; } } },
  { slug: "csv-json", name: "CSV ↔ JSON", desc: "Tabloyu JSON’a ya da JSON’u tabloya çevirir", cat: "dev",
    options: [{ key: "m", label: "Yön", type: "select", def: "c2j", choices: [["c2j", "CSV → JSON"], ["j2c", "JSON → CSV"]] },
      { key: "d", label: "Ayraç", type: "select", def: ",", choices: [[",", "Virgül (,)"], [";", "Noktalı virgül (;)"], ["\t", "Sekme"]] }],
    fn: (s, o) => {
      if (!s.trim()) return "";
      try {
        if (o.m === "c2j") { const r = csvParse(s, o.d); const h = r.shift() || []; return JSON.stringify(r.filter((x) => x.some((c) => c !== "")).map((x) => Object.fromEntries(h.map((k, i) => [k || `sutun${i + 1}`, x[i] ?? ""]))), null, 2); }
        const a = JSON.parse(s); const arr: any[] = Array.isArray(a) ? a : [a];
        const keys = Array.from(new Set(arr.flatMap((x) => (x && typeof x === "object" ? Object.keys(x) : ["deger"]))));
        return [keys.map((k) => csvCell(k, o.d)).join(o.d), ...arr.map((x) => keys.map((k) => csvCell(x && typeof x === "object" ? x[k] : x, o.d)).join(o.d))].join("\n");
      } catch (e: any) { return "Çevrilemedi: " + e.message; }
    } },
  { slug: "base64", name: "Base64 kodla / çöz", desc: "Metni Base64’e çevirir ya da geri çözer", cat: "dev",
    options: [{ key: "m", label: "İşlem", type: "select", def: "enc", choices: [["enc", "Kodla"], ["dec", "Çöz"]] }],
    fn: (s, o) => { try { return o.m === "enc" ? btoa(String.fromCharCode(...new TextEncoder().encode(s))) : new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), (c) => c.charCodeAt(0))); } catch { return "Geçerli bir Base64 metni değil."; } } },
  { slug: "url-kodla", name: "URL kodla / çöz", desc: "Bağlantılardaki özel karakterleri kodlar ya da çözer", cat: "dev",
    options: [{ key: "m", label: "İşlem", type: "select", def: "enc", choices: [["enc", "Kodla"], ["dec", "Çöz"]] }],
    fn: (s, o) => { try { return o.m === "enc" ? encodeURIComponent(s) : decodeURIComponent(s); } catch { return "Çözülemedi: geçersiz kodlama."; } } },
  { slug: "ozet-hash", name: "Özet (hash) üret", desc: "SHA-256, SHA-1 ve SHA-512 özetleri", cat: "dev",
    fn: async (s) => {
      const out: string[] = [];
      for (const alg of ["SHA-256", "SHA-1", "SHA-512"]) {
        const d = await crypto.subtle.digest(alg, new TextEncoder().encode(s));
        out.push(alg + ":\n" + Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join(""));
      }
      return out.join("\n\n");
    } },
  { slug: "uuid", name: "UUID üret", desc: "Rastgele benzersiz kimlikler (v4)", cat: "dev", noInput: true, regen: true,
    options: [{ key: "n", label: "Adet", type: "number", def: 5, min: 1, max: 100 }],
    fn: (_s, o) => Array.from({ length: Math.min(100, Math.max(1, parseInt(o.n, 10) || 1)) }, () => crypto.randomUUID()).join("\n") },
  { slug: "zaman-damgasi", name: "Zaman damgası çevirici", desc: "Unix zamanı ↔ tarih", cat: "dev", placeholder: "1700000000 ya da 2026-12-09 14:30",
    fn: (s) => {
      const t = s.trim(); const d = !t ? new Date() : /^\d{9,13}$/.test(t) ? new Date(t.length > 10 ? +t : +t * 1000) : new Date(t);
      if (isNaN(d.getTime())) return "Tarih anlaşılamadı.";
      return [`Unix (saniye): ${Math.floor(d.getTime() / 1000)}`, `Unix (milisaniye): ${d.getTime()}`, `ISO 8601: ${d.toISOString()}`,
        `Yerel: ${d.toLocaleString(tr, { dateStyle: "full", timeStyle: "medium" })}`].join("\n");
    } },
  { slug: "renk-cevir", name: "Renk çevirici", desc: "HEX ↔ RGB ↔ HSL", cat: "dev", placeholder: "#5B4BD6 ya da rgb(91, 75, 214)",
    fn: (s) => {
      const t = s.trim(); if (!t) return "";
      let rgb = hexToRgb(t);
      const m = t.match(/(\d{1,3})\D+(\d{1,3})\D+(\d{1,3})/);
      if (!rgb && m) rgb = [Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])];
      if (!rgb) return "Renk anlaşılamadı. Örnek: #5B4BD6 ya da rgb(91, 75, 214)";
      const [h, sa, l] = rgbToHsl(...rgb);
      return [`HEX: #${rgb.map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`, `RGB: rgb(${rgb.join(", ")})`, `HSL: hsl(${h}, ${sa}%, ${l}%)`].join("\n");
    } },

  /* ---------------- Gündelik ---------------- */
  { slug: "sifre-uret", name: "Şifre üretici", desc: "Güçlü, rastgele şifreler (cihazında üretilir)", cat: "util", noInput: true, regen: true,
    options: [{ key: "len", label: "Uzunluk", type: "number", def: 16, min: 6, max: 64 }, { key: "sym", label: "Semboller (!@#…)", type: "check", def: true },
      { key: "amb", label: "Karışan karakterleri çıkar (0/O, 1/l/I)", type: "check", def: true }, { key: "n", label: "Adet", type: "number", def: 5, min: 1, max: 20 }],
    fn: (_s, o) => {
      let chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" + (o.sym ? "!@#$%&*-_+=?" : "");
      if (o.amb) chars = chars.replace(/[0O1lI]/g, "");
      const len = Math.min(64, Math.max(6, parseInt(o.len, 10) || 16)), n = Math.min(20, Math.max(1, parseInt(o.n, 10) || 1));
      return Array.from({ length: n }, () => Array.from(rnd(len), (x) => chars[x % chars.length]).join("")).join("\n");
    } },
  { slug: "yuzde-hesapla", name: "Yüzde hesaplayıcı", desc: "Yüzde, oran ve değişim hesapları", cat: "util", noInput: true,
    options: [{ key: "a", label: "A", type: "number", def: 200 }, { key: "b", label: "B", type: "number", def: 15 }],
    fn: (_s, o) => { const a = num(o.a), b = num(o.b); if (isNaN(a) || isNaN(b)) return "İki sayı gir.";
      return [`A’nın %B’si: ${f2(a * b / 100)}`, `A + %B: ${f2(a * (1 + b / 100))}`, `A − %B: ${f2(a * (1 - b / 100))}`,
        a ? `B, A’nın yüzde kaçı: %${f2(b / a * 100)}` : "", a ? `A’dan B’ye değişim: %${f2((b - a) / a * 100)}` : ""].filter(Boolean).join("\n"); } },
  { slug: "tarih-farki", name: "Tarih farkı", desc: "İki tarih arasındaki gün, hafta ve ay", cat: "util", noInput: true,
    options: [{ key: "a", label: "Başlangıç", type: "date" }, { key: "b", label: "Bitiş", type: "date" }],
    fn: (_s, o) => { if (!o.a || !o.b) return "İki tarih seç.";
      const a = new Date(o.a + "T00:00:00"), b = new Date(o.b + "T00:00:00"); const days = Math.round((b.getTime() - a.getTime()) / 86400000);
      const ad = Math.abs(days); let wd = 0; for (let i = 0, d = new Date(Math.min(+a, +b)); i < ad; i++, d.setDate(d.getDate() + 1)) { const g = d.getDay(); if (g !== 0 && g !== 6) wd++; }
      return [`${days} gün`, `${f2(ad / 7)} hafta`, `~${f2(ad / 30.4375)} ay`, `~${f2(ad / 365.25)} yıl`, `İş günü (Pzt–Cum): ${wd}`].join("\n"); } },
  { slug: "kdv-hesapla", name: "KDV hesaplayıcı", desc: "KDV dahil / hariç tutar", cat: "util", noInput: true,
    options: [{ key: "t", label: "Tutar", type: "number", def: 1000 }, { key: "r", label: "KDV oranı (%)", type: "select", def: "20", choices: [["1", "%1"], ["10", "%10"], ["20", "%20"]] }],
    fn: (_s, o) => { const t = num(o.t), r = num(o.r) / 100; if (isNaN(t)) return "Tutar gir.";
      return [`Tutar KDV HARİÇ ise →  KDV: ${f2(t * r)}  ·  KDV dahil: ${f2(t * (1 + r))}`, `Tutar KDV DAHİL ise →  KDV: ${f2(t - t / (1 + r))}  ·  KDV hariç: ${f2(t / (1 + r))}`].join("\n"); } },
];
