"use client";
/**
 * Görsel PDF düzenleyici: sayfalar küçük resim olarak görünür; sürükleyerek ya da oklarla sıralanır,
 * döndürülür, silinir; birden çok PDF eklenebilir (birleştirme). Her şey cihazda yapılır.
 */
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FilePlus2, Loader2, RotateCw, Trash2, CheckSquare, Square } from "lucide-react";
import { baseName, downloadBlob, fmtSize } from "@/lib/tools/util";
import { takePending } from "@/lib/tools/handoff";
import { ErrorNote } from "./shell";

type Item = { id: number; src: number; page: number; rot: number; thumb: string; ratio: number; sel: boolean };
const MAX_PAGES = 400;

export default function PdfOrganizer() {
  const files = useRef<File[]>([]);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [done, setDone] = useState("");

  async function addFiles(list: File[]) {
    const pdfs = list.filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
    if (!pdfs.length) { if (list.length) setErr("Yalnız PDF dosyaları eklenebilir."); return; }
    setErr(""); setDone("");
    try {
      const m = await import("@/lib/pdfjs"); m.ensureWorker();
      let total = items.length;
      for (const f of pdfs) {
        const src = files.current.push(f) - 1;
        let doc: any;
        try { doc = await m.pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; }
        catch { setErr(`“${f.name}” açılamadı; şifreli ya da bozuk olabilir.`); continue; }
        for (let i = 1; i <= doc.numPages; i++) {
          if (total >= MAX_PAGES) { setErr(`En fazla ${MAX_PAGES} sayfa düzenlenebilir; kalan sayfalar eklenmedi.`); break; }
          setBusy(`${f.name}: sayfa ${i}/${doc.numPages}`);
          const page = await doc.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const vp = page.getViewport({ scale: 220 / base.width });
          const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
          const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
          await page.render({ canvasContext: ctx, viewport: vp }).promise;
          const it: Item = { id: ++seq.current, src, page: i - 1, rot: 0, thumb: c.toDataURL("image/jpeg", 0.7), ratio: c.height / c.width, sel: false };
          setItems((prev) => [...prev, it]); total++;
          page.cleanup?.(); c.width = c.height = 0;
        }
        try { await doc.destroy(); } catch { /* yok say */ }
      }
    } catch (e: any) { setErr(e?.message || "Sayfalar hazırlanamadı."); }
    finally { setBusy(""); }
  }
  useEffect(() => { const p = takePending(); if (p.length) void addFiles(p); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const selN = items.filter((x) => x.sel).length;
  const move = (i: number, j: number) => setItems((prev) => { if (j < 0 || j >= prev.length || i === j) return prev; const a = [...prev]; const [x] = a.splice(i, 1); a.splice(j, 0, x); return a; });
  const patch = (pred: (x: Item) => boolean, fn: (x: Item) => Item) => setItems((prev) => prev.map((x) => (pred(x) ? fn(x) : x)));
  const rot = (x: Item) => ({ ...x, rot: (x.rot + 90) % 360 });

  async function save(onlySelected: boolean) {
    const list = onlySelected ? items.filter((x) => x.sel) : items;
    if (!list.length) return;
    setBusy("PDF hazırlanıyor…"); setErr(""); setDone("");
    try {
      const { PDFDocument, degrees } = await import("pdf-lib");
      const out = await PDFDocument.create();
      // Aynı kaynaktan gelen sayfalar TEK seferde kopyalanır: yazı tipleri/resimler paylaşılır, dosya şişmez
      const copied = new Map<number, any[]>();
      for (const src of Array.from(new Set(list.map((x) => x.src)))) {
        const doc = await PDFDocument.load(await files.current[src].arrayBuffer());
        const mine = list.filter((x) => x.src === src);
        copied.set(src, await out.copyPages(doc, mine.map((x) => x.page)));
      }
      const cursor = new Map<number, number>();
      for (const it of list) {
        const k = cursor.get(it.src) || 0; cursor.set(it.src, k + 1);
        const p = copied.get(it.src)![k];
        if (it.rot) p.setRotation(degrees((p.getRotation().angle + it.rot) % 360));
        out.addPage(p);
      }
      const bytes = await out.save({ useObjectStreams: true });
      const name = `${baseName(files.current[list[0].src]?.name || "belge")}_${onlySelected ? "secili" : "duzenli"}.pdf`;
      const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
      downloadBlob(blob, name);
      setDone(`${name} indirildi · ${list.length} sayfa · ${fmtSize(blob.size)}`);
    } catch (e: any) { setErr(e?.message || "PDF kaydedilemedi."); }
    finally { setBusy(""); }
  }

  const tb = "inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border bg-surface px-3 text-sm hover:border-accent-purple/50 disabled:opacity-40";
  const ic = "flex h-10 w-10 items-center justify-center rounded-lg hover:bg-surface-muted disabled:opacity-30";
  return (
    <div className="space-y-4">
      <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { void addFiles(Array.from(e.target.files || [])); e.target.value = ""; }} />
      {items.length === 0 && !busy ? (
        <button type="button" onClick={() => input.current?.click()}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(Array.from(e.dataTransfer.files)); }}
                className="flex min-h-[160px] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 text-center text-sm hover:border-accent-purple/50">
          <FilePlus2 size={24} className="text-accent-purple" aria-hidden />
          <span className="font-medium">PDF seç ya da buraya bırak</span>
          <span className="text-xs text-text-secondary">Birden çok PDF eklersen sayfaları tek dosyada birleşir.</span>
        </button>
      ) : (
        <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-2 rounded-xl border bg-surface/95 p-2 backdrop-blur">
          <button type="button" className={tb} onClick={() => input.current?.click()} disabled={!!busy}><FilePlus2 size={15} aria-hidden /> PDF ekle</button>
          <button type="button" className={tb} onClick={() => patch(() => true, (x) => ({ ...x, sel: selN !== items.length }))}>
            {selN === items.length && items.length ? <CheckSquare size={15} aria-hidden /> : <Square size={15} aria-hidden />} {selN === items.length && items.length ? "Seçimi kaldır" : "Tümünü seç"}
          </button>
          {selN > 0 && (<>
            <button type="button" className={tb} onClick={() => patch((x) => x.sel, rot)}><RotateCw size={15} aria-hidden /> Döndür ({selN})</button>
            <button type="button" className={tb} onClick={() => setItems((p) => p.filter((x) => !x.sel))}><Trash2 size={15} aria-hidden /> Sil ({selN})</button>
            <button type="button" className={tb} onClick={() => save(true)} disabled={!!busy}><Download size={15} aria-hidden /> Seçilenleri ayrı kaydet</button>
          </>)}
          <span className="flex-1" />
          <span className="text-xs text-text-secondary">{items.length} sayfa</span>
          <button type="button" onClick={() => save(false)} disabled={!!busy || !items.length}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-accent-purple px-4 text-sm font-semibold text-white disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Download size={15} aria-hidden />} Kaydet
          </button>
        </div>
      )}
      {busy && <p className="flex items-center gap-2 text-sm text-text-secondary" role="status"><Loader2 size={14} className="animate-spin" aria-hidden /> {busy}</p>}
      <ErrorNote text={err} />
      {done && <p role="status" className="rounded-lg border border-green-600/30 bg-green-500/10 px-3 py-2 text-sm text-green-800 dark:text-green-300">{done}</p>}
      {items.length > 0 && (
        <>
          <p className="text-xs text-text-secondary">Sayfaya dokun: seç · oklarla ya da sürükleyerek sırala · ↻ döndür · çöp kutusuyla sil.</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {items.map((it, i) => (
              <li key={it.id} draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = "move"; }}
                  onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDragEnd={() => { setDrag(null); setOver(null); }}
                  onDrop={(e) => { e.preventDefault(); if (drag != null) move(drag, i); setDrag(null); setOver(null); }}
                  className={`rounded-xl border bg-surface p-1.5 ${it.sel ? "border-accent-purple ring-2 ring-accent-purple/30" : ""} ${over === i && drag != null && drag !== i ? "border-accent-purple border-dashed" : ""} ${drag === i ? "opacity-40" : ""}`}>
                <button type="button" onClick={() => patch((x) => x.id === it.id, (x) => ({ ...x, sel: !x.sel }))} aria-pressed={it.sel}
                        aria-label={`Sayfa ${i + 1}${it.sel ? " (seçili)" : ""}`}
                        className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-lg bg-surface-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={it.thumb} alt="" draggable={false} className="max-h-full max-w-full shadow-sm transition-transform"
                       style={{ transform: `rotate(${it.rot}deg)${it.rot % 180 ? ` scale(${Math.min(1, 1 / Math.max(it.ratio, 0.75) * 0.75)})` : ""}` }} />
                </button>
                <div className="mt-1 flex items-center justify-between">
                  <button type="button" className={ic} onClick={() => move(i, i - 1)} disabled={i === 0} aria-label="Bir öne al"><ChevronLeft size={16} /></button>
                  <span className="text-xs font-medium tabular-nums text-text-secondary">{i + 1}</span>
                  <button type="button" className={ic} onClick={() => move(i, i + 1)} disabled={i === items.length - 1} aria-label="Bir sonraya al"><ChevronRight size={16} /></button>
                </div>
                <div className="flex items-center justify-between">
                  <button type="button" className={ic} onClick={() => patch((x) => x.id === it.id, rot)} aria-label="Sağa döndür"><RotateCw size={15} /></button>
                  <button type="button" className={`${ic} hover:text-danger`} onClick={() => setItems((p) => p.filter((x) => x.id !== it.id))} aria-label="Sayfayı sil"><Trash2 size={15} /></button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
