/** Resim araçları: tarayıcıdaki canvas ile; dosyalar cihazdan çıkmaz. */
import { type OptDef, type Opts, type Result, baseName, canvasBlob } from "./util";

export type ImageTool = { slug: string; name: string; desc: string; action: string; options?: OptDef[]; note?: string;
  run: (files: File[], o: Opts, progress: (s: string) => void) => Promise<Result[]> };

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const FORMAT: OptDef = { key: "fmt", label: "Biçim", type: "select", def: "image/jpeg", choices: [["image/jpeg", "JPG"], ["image/webp", "WebP"], ["image/png", "PNG"]] };
const QUALITY: OptDef = { key: "q", label: "Kalite (%)", type: "number", def: 75, min: 10, max: 100, hint: "PNG’de kalite ayarı etkisizdir" };

async function bitmap(f: File): Promise<ImageBitmap> {
  try { return await createImageBitmap(f); } catch { throw new Error(`“${f.name}” açılamadı; desteklenmeyen bir resim olabilir.`); }
}
function draw(w: number, h: number, type: string, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext("2d")!; ctx.imageSmoothingQuality = "high";
  if (type === "image/jpeg") { ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); }
  paint(ctx); return c;
}
const outType = (f: File, want?: string) => want && EXT[want] ? want : EXT[f.type] ? f.type : "image/png";
async function each(files: File[], prog: (s: string) => void, suffix: string, fn: (bmp: ImageBitmap, f: File) => Promise<{ c: HTMLCanvasElement; type: string; q?: number }>): Promise<Result[]> {
  const out: Result[] = [];
  for (let i = 0; i < files.length; i++) {
    prog(`${i + 1}/${files.length} işleniyor…`);
    const f = files[i]; const bmp = await bitmap(f); const r = await fn(bmp, f); const blob = await canvasBlob(r.c, r.type, r.q);
    const pct = Math.round((1 - blob.size / f.size) * 100);
    out.push({ name: `${baseName(f.name)}${suffix}.${EXT[r.type]}`, blob, note: `${r.c.width}×${r.c.height}${pct > 0 ? ` · %${pct} küçüldü` : ""}` });
    bmp.close?.();
  }
  return out;
}

export const IMAGE_TOOLS: ImageTool[] = [
  { slug: "resim-sikistir", name: "Resim sıkıştır", desc: "Fotoğrafların dosya boyutunu küçültür", action: "Sıkıştır",
    options: [{ ...FORMAT, choices: [["image/jpeg", "JPG"], ["image/webp", "WebP (daha küçük)"]] }, { ...QUALITY, hint: undefined },
      { key: "max", label: "En uzun kenar (piksel, isteğe bağlı)", type: "number", def: "", placeholder: "ör. 1920" } as OptDef],
    run: (files, o, prog) => each(files, prog, "_kucuk", async (b, f) => {
      const mx = parseInt(o.max, 10) || 0; const s = mx > 0 ? Math.min(1, mx / Math.max(b.width, b.height)) : 1; const type = outType(f, o.fmt);
      return { c: draw(b.width * s, b.height * s, type, (ctx) => ctx.drawImage(b, 0, 0, b.width * s, b.height * s)), type, q: Math.min(100, Math.max(10, parseInt(o.q, 10) || 75)) / 100 };
    }) },
  { slug: "resim-boyutlandir", name: "Resim boyutlandır", desc: "Piksel ya da yüzdeyle yeniden boyutlandırır", action: "Boyutlandır",
    options: [{ key: "mode", label: "Ölçü", type: "select", def: "w", choices: [["w", "Genişlik (piksel)"], ["h", "Yükseklik (piksel)"], ["p", "Yüzde (%)"]] }, { key: "v", label: "Değer", type: "number", def: 1200, min: 1 }],
    note: "En-boy oranı korunur.",
    run: (files, o, prog) => each(files, prog, "_boyut", async (b, f) => {
      const v = parseFloat(o.v); if (!(v > 0)) throw new Error("Geçerli bir değer gir.");
      const s = o.mode === "p" ? v / 100 : o.mode === "h" ? v / b.height : v / b.width; if (b.width * s > 12000 || b.height * s > 12000) throw new Error("Sonuç çok büyük olur (en fazla 12000 piksel).");
      const type = outType(f); return { c: draw(b.width * s, b.height * s, type, (ctx) => ctx.drawImage(b, 0, 0, b.width * s, b.height * s)), type, q: 0.92 };
    }) },
  { slug: "resim-cevir", name: "Resim biçimi çevir", desc: "JPG, PNG ve WebP arasında dönüştürür", action: "Çevir", options: [FORMAT, QUALITY],
    run: (files, o, prog) => each(files, prog, "", async (b, f) => { const type = outType(f, o.fmt);
      return { c: draw(b.width, b.height, type, (ctx) => ctx.drawImage(b, 0, 0)), type, q: Math.min(100, Math.max(10, parseInt(o.q, 10) || 90)) / 100 }; }) },
  { slug: "resim-dondur", name: "Resim döndür / çevir", desc: "Döndürür ya da ayna görüntüsü alır", action: "Uygula",
    options: [{ key: "op", label: "İşlem", type: "select", def: "90", choices: [["90", "90° sağa döndür"], ["270", "90° sola döndür"], ["180", "180° döndür"], ["fh", "Yatay çevir (ayna)"], ["fv", "Dikey çevir"]] }],
    run: (files, o, prog) => each(files, prog, "_donuk", async (b, f) => { const type = outType(f); const swap = o.op === "90" || o.op === "270";
      return { c: draw(swap ? b.height : b.width, swap ? b.width : b.height, type, (ctx) => {
        ctx.translate(ctx.canvas.width / 2, ctx.canvas.height / 2);
        if (o.op === "fh") ctx.scale(-1, 1); else if (o.op === "fv") ctx.scale(1, -1); else ctx.rotate(parseInt(o.op, 10) * Math.PI / 180);
        ctx.drawImage(b, -b.width / 2, -b.height / 2); }), type, q: 0.92 }; }) },
  { slug: "resim-kirp", name: "Resim kırp (oran)", desc: "Ortadan, seçtiğin en-boy oranına kırpar", action: "Kırp",
    options: [{ key: "r", label: "Oran", type: "select", def: "1:1", choices: [["1:1", "1:1 (kare)"], ["4:3", "4:3"], ["3:4", "3:4 (dikey)"], ["16:9", "16:9 (geniş)"], ["9:16", "9:16 (hikâye)"], ["3:2", "3:2"]] }],
    run: (files, o, prog) => each(files, prog, "_kirpik", async (b, f) => { const [rw, rh] = String(o.r).split(":").map(Number); const type = outType(f);
      let w = b.width, h = w * rh / rw; if (h > b.height) { h = b.height; w = h * rw / rh; }
      return { c: draw(w, h, type, (ctx) => ctx.drawImage(b, (b.width - w) / 2, (b.height - h) / 2, w, h, 0, 0, w, h)), type, q: 0.92 }; }) },
  { slug: "resim-bilgi-sil", name: "Fotoğraf bilgilerini sil", desc: "Konum (GPS) ve kamera bilgilerini temizler", action: "Temizle",
    note: "Resim yeniden kaydedilir; konum, tarih ve cihaz bilgileri dosyada kalmaz.",
    run: (files, _o, prog) => each(files, prog, "_temiz", async (b, f) => { const type = outType(f); return { c: draw(b.width, b.height, type, (ctx) => ctx.drawImage(b, 0, 0)), type, q: 0.95 }; }) },
];
