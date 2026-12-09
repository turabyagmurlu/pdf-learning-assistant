/** PDF araçları: tümü tarayıcıda (pdf-lib + pdf.js). Dosyalar cihazdan çıkmaz. */
import { type OptDef, type Opts, type Result, baseName, parseRanges, canvasBlob } from "./util";

export type PdfTool = {
  slug: string; name: string; desc: string;
  accept: string; multiple?: boolean; minFiles?: number;
  drop: string; action: string;
  options?: OptDef[]; signature?: boolean; note?: string;
  run: (files: File[], o: Opts, progress: (s: string) => void, signature?: Blob | null) => Promise<Result[]>;
};

const PDF = "application/pdf,.pdf";
const IMG = "image/*";
const lib = () => import("pdf-lib");
const blobOf = (b: Uint8Array) => new Blob([b as unknown as BlobPart], { type: "application/pdf" });
const ENC = "Bu PDF şifreli ya da bozuk; açılamadı.";

async function load(f: File) {
  const { PDFDocument } = await lib();
  try { return await PDFDocument.load(await f.arrayBuffer()); }
  catch { throw new Error(`“${f.name}”: ${ENC}`); }
}
async function subset(src: any, idx: number[]) {
  const { PDFDocument } = await lib();
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, idx);
  pages.forEach((p: any) => out.addPage(p));
  return out;
}
async function eachPage(f: File, scale: number, cb: (c: HTMLCanvasElement, i: number, n: number, w: number, h: number) => Promise<void>, max = 300) {
  const m = await import("@/lib/pdfjs"); m.ensureWorker();
  let doc: any;
  try { doc = await m.pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; }
  catch { throw new Error(`“${f.name}”: ${ENC}`); }
  const n = Math.min(doc.numPages, max);
  for (let i = 1; i <= n; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    await cb(c, i, n, base.width, base.height);
    page.cleanup?.(); c.width = c.height = 0;
  }
  try { await doc.destroy(); } catch { /* yok say */ }
}
/** Türkçe karakterli yazıyı PNG'ye çevirir (PDF standart yazı tipleri ğ/ş/ı/İ desteklemez). */
async function textPng(text: string, color: string): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const c = document.createElement("canvas"); const ctx = c.getContext("2d")!;
  const font = "600 96px system-ui, -apple-system, 'Segoe UI', Arial, sans-serif";
  ctx.font = font; const w = Math.ceil(ctx.measureText(text).width) + 24; c.width = w; c.height = 132;
  const x = c.getContext("2d")!; x.font = font; x.fillStyle = color; x.textBaseline = "middle"; x.fillText(text, 12, 66);
  const b = await canvasBlob(c, "image/png");
  return { bytes: new Uint8Array(await b.arrayBuffer()), w, h: 132 };
}
async function imageForPdf(f: File): Promise<{ bytes: Uint8Array; png: boolean }> {
  if (f.type === "image/jpeg" || f.type === "image/png") return { bytes: new Uint8Array(await f.arrayBuffer()), png: f.type === "image/png" };
  const bmp = await createImageBitmap(f);
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0);
  return { bytes: new Uint8Array(await (await canvasBlob(c, "image/jpeg", 0.92)).arrayBuffer()), png: false };
}

const RANGE = (label: string, hint: string): OptDef => ({ key: "pages", label, type: "text", placeholder: "ör. 1-3, 5, 8-10", hint });

export const PDF_TOOLS: PdfTool[] = [
  { slug: "pdf-birlestir", name: "PDF birleştir", desc: "Birden çok PDF’i tek dosyada toplar", accept: PDF, multiple: true, minFiles: 2,
    drop: "PDF’leri seç ya da buraya bırak (sırayı oklarla değiştir)", action: "Birleştir",
    run: async (files, _o, prog) => {
      const { PDFDocument } = await lib(); const out = await PDFDocument.create();
      for (let i = 0; i < files.length; i++) { prog(`${i + 1}/${files.length} ekleniyor…`); const d = await load(files[i]); (await out.copyPages(d, d.getPageIndices())).forEach((p) => out.addPage(p)); }
      return [{ name: "birlesik.pdf", blob: blobOf(await out.save()), note: `${out.getPageCount()} sayfa` }];
    } },
  { slug: "pdf-bol", name: "PDF böl", desc: "Sayfa aralıklarına ya da tek tek sayfalara ayırır", accept: PDF, drop: "Bölünecek PDF’i seç", action: "Böl",
    options: [{ key: "mode", label: "Nasıl bölünsün?", type: "select", def: "ranges", choices: [["ranges", "Yazdığım aralıklara göre"], ["each", "Her sayfa ayrı dosya"], ["n", "Her N sayfada bir"]] },
      RANGE("Aralıklar (her biri ayrı dosya)", "Virgülle ayır: 1-4, 5-9, 10-12"), { key: "n", label: "N (sayfa)", type: "number", def: 5, min: 1 }],
    run: async (files, o, prog) => {
      const d = await load(files[0]); const n = d.getPageCount(); const base = baseName(files[0].name); const groups: number[][] = [];
      if (o.mode === "each") for (let i = 0; i < n; i++) groups.push([i]);
      else if (o.mode === "n") { const k = Math.max(1, parseInt(o.n, 10) || 1); for (let i = 0; i < n; i += k) groups.push(Array.from({ length: Math.min(k, n - i) }, (_, j) => i + j)); }
      else { const toks = String(o.pages || "").split(/[,;]+/).map((x) => x.trim()).filter(Boolean); if (!toks.length) throw new Error("Aralık yaz. Örnek: 1-4, 5-9"); toks.forEach((t) => groups.push(parseRanges(t, n))); }
      if (groups.length > 200) throw new Error("En fazla 200 parça üretilebilir.");
      const out: Result[] = [];
      for (let g = 0; g < groups.length; g++) {
        prog(`${g + 1}/${groups.length} hazırlanıyor…`);
        const idx = groups[g]; const tag = idx.length === 1 ? `s${idx[0] + 1}` : `s${idx[0] + 1}-${idx[idx.length - 1] + 1}`;
        out.push({ name: `${base}_${tag}.pdf`, blob: blobOf(await (await subset(d, idx)).save()), note: `${idx.length} sayfa` });
      }
      return out;
    } },
  { slug: "pdf-sayfa-cikar", name: "Sayfa çıkar (seç)", desc: "Seçtiğin sayfalardan yeni bir PDF yapar", accept: PDF, drop: "PDF’i seç", action: "Seçili sayfaları al",
    options: [RANGE("Alınacak sayfalar", "Yazdığın sırayla alınır")],
    run: async (files, o) => { const d = await load(files[0]); const idx = parseRanges(o.pages, d.getPageCount()); if (!String(o.pages || "").trim()) throw new Error("Alınacak sayfaları yaz. Örnek: 2-5, 9");
      return [{ name: `${baseName(files[0].name)}_secili.pdf`, blob: blobOf(await (await subset(d, idx)).save()), note: `${idx.length} sayfa` }]; } },
  { slug: "pdf-sayfa-sil", name: "Sayfa sil", desc: "İstemediğin sayfaları PDF’ten kaldırır", accept: PDF, drop: "PDF’i seç", action: "Sayfaları sil",
    options: [RANGE("Silinecek sayfalar", "Kalan sayfalar yeni dosyaya yazılır")],
    run: async (files, o) => { const d = await load(files[0]); const n = d.getPageCount(); if (!String(o.pages || "").trim()) throw new Error("Silinecek sayfaları yaz. Örnek: 1, 4-6");
      const del = new Set(parseRanges(o.pages, n)); const keep = Array.from({ length: n }, (_, i) => i).filter((i) => !del.has(i));
      if (!keep.length) throw new Error("Tüm sayfalar silinemez.");
      return [{ name: `${baseName(files[0].name)}_duzenli.pdf`, blob: blobOf(await (await subset(d, keep)).save()), note: `${keep.length} sayfa kaldı` }]; } },
  { slug: "pdf-sirala", name: "Sayfaları yeniden sırala", desc: "Sayfaları istediğin sıraya dizer", accept: PDF, drop: "PDF’i seç", action: "Yeniden sırala",
    options: [RANGE("Yeni sıra", "Örnek: 3, 1, 2, 4-10 · yazmadığın sayfalar çıkar, tekrar yazdığın çoğalır")],
    run: async (files, o) => { const d = await load(files[0]); if (!String(o.pages || "").trim()) throw new Error("Yeni sırayı yaz. Örnek: 3, 1, 2, 4-10");
      const idx = parseRanges(o.pages, d.getPageCount());
      return [{ name: `${baseName(files[0].name)}_sirali.pdf`, blob: blobOf(await (await subset(d, idx)).save()), note: `${idx.length} sayfa` }]; } },
  { slug: "pdf-dondur", name: "Sayfaları döndür", desc: "Yan ya da ters duran sayfaları düzeltir", accept: PDF, drop: "PDF’i seç", action: "Döndür",
    options: [{ key: "angle", label: "Açı", type: "select", def: "90", choices: [["90", "90° sağa"], ["270", "90° sola"], ["180", "180° (ters çevir)"]] }, RANGE("Hangi sayfalar?", "Boş bırakırsan tümü")],
    run: async (files, o) => { const { degrees } = await lib(); const d = await load(files[0]); const set = new Set(parseRanges(o.pages, d.getPageCount()));
      d.getPages().forEach((p, i) => { if (set.has(i)) p.setRotation(degrees((p.getRotation().angle + parseInt(o.angle, 10)) % 360)); });
      return [{ name: `${baseName(files[0].name)}_donuk.pdf`, blob: blobOf(await d.save()) }]; } },
  { slug: "resimden-pdf", name: "Resimlerden PDF", desc: "Fotoğraf ve taramaları tek PDF’te birleştirir", accept: IMG, multiple: true, drop: "Resimleri seç (sıra oklarla değişir)", action: "PDF yap",
    options: [{ key: "size", label: "Sayfa boyutu", type: "select", def: "a4", choices: [["a4", "A4 (kenar boşluklu)"], ["fit", "Resmin kendi boyutu"]] }],
    run: async (files, o, prog) => {
      const { PDFDocument } = await lib(); const out = await PDFDocument.create();
      for (let i = 0; i < files.length; i++) {
        prog(`${i + 1}/${files.length} ekleniyor…`);
        const im = await imageForPdf(files[i]); const img = im.png ? await out.embedPng(im.bytes) : await out.embedJpg(im.bytes);
        if (o.size === "fit") { const p = out.addPage([img.width, img.height]); p.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height }); }
        else { const land = img.width > img.height; const [pw, ph] = land ? [841.89, 595.28] : [595.28, 841.89]; const m = 28;
          const s = Math.min((pw - 2 * m) / img.width, (ph - 2 * m) / img.height); const w = img.width * s, h = img.height * s;
          out.addPage([pw, ph]).drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h }); }
      }
      return [{ name: "resimler.pdf", blob: blobOf(await out.save()), note: `${files.length} sayfa` }];
    } },
  { slug: "pdf-resme", name: "PDF → resim (JPG)", desc: "Her sayfayı ayrı bir resim olarak kaydeder", accept: PDF, drop: "PDF’i seç", action: "Resimlere çevir",
    options: [{ key: "scale", label: "Kalite", type: "select", def: "2", choices: [["1", "Normal"], ["2", "Yüksek"], ["3", "Çok yüksek (büyük dosya)"]] }],
    run: async (files, o, prog) => { const out: Result[] = []; const base = baseName(files[0].name);
      await eachPage(files[0], parseFloat(o.scale) || 2, async (c, i, n) => { prog(`Sayfa ${i}/${n}…`); out.push({ name: `${base}_s${i}.jpg`, blob: await canvasBlob(c, "image/jpeg", 0.9) }); }, 150);
      return out; } },
  { slug: "pdf-metne", name: "PDF → metin", desc: "PDF’in yazısını düz metin dosyasına çıkarır", accept: PDF, drop: "PDF’i seç", action: "Metni çıkar",
    note: "Taranmış (resim) PDF’lerde metin çıkmaz; onları Kütüphane’ye ekle, uygulama yazıyı tanır.",
    run: async (files, _o, prog) => {
      const m = await import("@/lib/pdfjs"); m.ensureWorker();
      let doc: any; try { doc = await m.pdfjs.getDocument({ data: new Uint8Array(await files[0].arrayBuffer()) }).promise; } catch { throw new Error(ENC); }
      const parts: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) { prog(`Sayfa ${i}/${doc.numPages}…`); const tc = await (await doc.getPage(i)).getTextContent();
        let s = ""; for (const it of tc.items as any[]) { s += it.str; s += it.hasEOL ? "\n" : " "; }
        parts.push(`--- Sayfa ${i} ---\n` + s.replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").trim()); }
      const text = parts.join("\n\n");
      if (text.replace(/--- Sayfa \d+ ---/g, "").trim().length < 20) throw new Error("Bu PDF’te seçilebilir metin yok (taranmış olabilir).");
      return [{ name: `${baseName(files[0].name)}.txt`, blob: new Blob([text], { type: "text/plain;charset=utf-8" }), note: `${doc.numPages} sayfa` }];
    } },
  { slug: "pdf-sikistir", name: "PDF sıkıştır", desc: "Dosya boyutunu küçültür", accept: PDF, drop: "PDF’i seç", action: "Sıkıştır",
    options: [{ key: "mode", label: "Yöntem", type: "select", def: "strong", choices: [["strong", "Güçlü: sayfalar resme çevrilir (en çok küçülür)"], ["light", "Hafif: yazı seçilebilir kalır (az küçülür)"]] },
      { key: "q", label: "Güçlü yöntemde kalite", type: "select", def: "mid", choices: [["high", "Yüksek"], ["mid", "Orta"], ["low", "Düşük (en küçük)"]] }],
    note: "Güçlü yöntemde yazı artık seçilemez ve aranamaz; taranmış belgeler için uygundur.",
    run: async (files, o, prog) => {
      const f = files[0]; const { PDFDocument } = await lib(); let bytes: Uint8Array;
      if (o.mode === "light") { const d = await load(f); bytes = await d.save({ useObjectStreams: true }); }
      else { const [scale, q] = o.q === "high" ? [1.8, 0.75] : o.q === "low" ? [1.1, 0.5] : [1.4, 0.62]; const out = await PDFDocument.create();
        await eachPage(f, scale, async (c, i, n, w, h) => { prog(`Sayfa ${i}/${n}…`); const img = await out.embedJpg(new Uint8Array(await (await canvasBlob(c, "image/jpeg", q)).arrayBuffer())); out.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h }); }, 1000);
        bytes = await out.save({ useObjectStreams: true }); }
      const pct = Math.round((1 - bytes.length / f.size) * 100);
      return [{ name: `${baseName(f.name)}_kucuk.pdf`, blob: blobOf(bytes), note: pct > 0 ? `%${pct} küçüldü` : "Bu dosya daha fazla küçülmedi; diğer yöntemi dene" }];
    } },
  { slug: "pdf-filigran", name: "Filigran ekle", desc: "Her sayfaya yarı saydam yazı basar (ör. TASLAK)", accept: PDF, drop: "PDF’i seç", action: "Filigran ekle",
    options: [{ key: "text", label: "Yazı", type: "text", def: "TASLAK" }, { key: "op", label: "Görünürlük", type: "select", def: "0.18", choices: [["0.1", "Çok soluk"], ["0.18", "Soluk"], ["0.3", "Belirgin"]] },
      { key: "pos", label: "Konum", type: "select", def: "diag", choices: [["diag", "Çapraz, ortada"], ["top", "Üstte"], ["bottom", "Altta"]] }],
    run: async (files, o) => {
      const text = String(o.text || "").trim(); if (!text) throw new Error("Filigran yazısını gir.");
      const { degrees } = await lib(); const d = await load(files[0]); const png = await textPng(text, "#444444"); const img = await d.embedPng(png.bytes);
      for (const p of d.getPages()) { const { width: pw, height: ph } = p.getSize(); const op = parseFloat(o.op) || 0.18;
        if (o.pos === "diag") { const w = Math.min(pw, ph) * 0.9, h = w * png.h / png.w, a = Math.atan2(ph, pw), cos = Math.cos(a), sin = Math.sin(a);
          p.drawImage(img, { x: pw / 2 - (w * cos - h * sin) / 2, y: ph / 2 - (w * sin + h * cos) / 2, width: w, height: h, rotate: degrees(a * 180 / Math.PI), opacity: op }); }
        else { const w = pw * 0.45, h = w * png.h / png.w; p.drawImage(img, { x: (pw - w) / 2, y: o.pos === "top" ? ph - h - 18 : 18, width: w, height: h, opacity: op }); } }
      return [{ name: `${baseName(files[0].name)}_filigran.pdf`, blob: blobOf(await d.save()) }];
    } },
  { slug: "pdf-sayfa-no", name: "Sayfa numarası ekle", desc: "Sayfaların altına numara yazar", accept: PDF, drop: "PDF’i seç", action: "Numaraları ekle",
    options: [{ key: "fmt", label: "Biçim", type: "select", def: "n", choices: [["n", "1"], ["of", "1 / 20"]] }, { key: "pos", label: "Konum", type: "select", def: "c", choices: [["c", "Alt orta"], ["r", "Alt sağ"], ["l", "Alt sol"]] },
      { key: "start", label: "İlk numara", type: "number", def: 1, min: 0 }],
    run: async (files, o) => { const { StandardFonts, rgb } = await lib(); const d = await load(files[0]); const font = await d.embedFont(StandardFonts.Helvetica); const pages = d.getPages(); const st = parseInt(o.start, 10) || 1;
      pages.forEach((p, i) => { const t = o.fmt === "of" ? `${i + st} / ${pages.length + st - 1}` : String(i + st); const w = font.widthOfTextAtSize(t, 10); const pw = p.getSize().width;
        p.drawText(t, { x: o.pos === "c" ? (pw - w) / 2 : o.pos === "r" ? pw - w - 36 : 36, y: 22, size: 10, font, color: rgb(0.25, 0.25, 0.25) }); });
      return [{ name: `${baseName(files[0].name)}_numarali.pdf`, blob: blobOf(await d.save()) }]; } },
  { slug: "pdf-imzala", name: "PDF imzala", desc: "İmzanı çiz, istediğin sayfaya yerleştir", accept: PDF, drop: "İmzalanacak PDF’i seç", action: "İmzayı ekle", signature: true,
    options: [{ key: "page", label: "Hangi sayfa?", type: "select", def: "last", choices: [["last", "Son sayfa"], ["first", "İlk sayfa"], ["all", "Tüm sayfalar"], ["custom", "Sayfa numarası yaz"]] },
      { key: "pages", label: "Sayfa numarası (yalnız “yaz” seçiliyse)", type: "text", placeholder: "ör. 3" },
      { key: "pos", label: "Konum", type: "select", def: "br", choices: [["br", "Sağ alt"], ["bc", "Alt orta"], ["bl", "Sol alt"], ["tr", "Sağ üst"], ["tl", "Sol üst"]] },
      { key: "w", label: "Boyut", type: "select", def: "0.28", choices: [["0.18", "Küçük"], ["0.28", "Orta"], ["0.4", "Büyük"]] }],
    note: "Bu, belgeye imza görüntüsü ekler; e-imza (nitelikli elektronik imza) değildir.",
    run: async (files, o, _p, sig) => {
      if (!sig) throw new Error("Önce imzanı kutuya çiz.");
      const d = await load(files[0]); const n = d.getPageCount(); const img = await d.embedPng(new Uint8Array(await sig.arrayBuffer()));
      const idx = o.page === "all" ? Array.from({ length: n }, (_, i) => i) : o.page === "first" ? [0] : o.page === "custom" ? parseRanges(o.pages || "", n) : [n - 1];
      if (o.page === "custom" && !String(o.pages || "").trim()) throw new Error("Sayfa numarasını yaz.");
      for (const i of idx) { const p = d.getPage(i); const { width: pw, height: ph } = p.getSize(); const w = pw * (parseFloat(o.w) || 0.28), h = w * img.height / img.width, m = 36;
        const x = o.pos.endsWith("r") ? pw - w - m : o.pos.endsWith("c") ? (pw - w) / 2 : m; const y = o.pos.startsWith("t") ? ph - h - m : m;
        p.drawImage(img, { x, y, width: w, height: h }); }
      return [{ name: `${baseName(files[0].name)}_imzali.pdf`, blob: blobOf(await d.save()) }];
    } },
];
