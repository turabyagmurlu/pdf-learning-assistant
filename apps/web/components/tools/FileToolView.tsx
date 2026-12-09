"use client";
import { useEffect, useRef, useState } from "react";
import { Eraser } from "lucide-react";
import { type OptDef, type Opts, type Result, defaults, canvasBlob } from "@/lib/tools/util";
import { FileDrop, OptionFields, RunButton, ResultList, ErrorNote } from "./shell";
import { takePending } from "@/lib/tools/handoff";

export type FileToolSpec = {
  accept: string; multiple?: boolean; minFiles?: number; drop: string; action: string;
  options?: OptDef[]; signature?: boolean; note?: string;
  run: (files: File[], o: Opts, progress: (s: string) => void, signature?: Blob | null) => Promise<Result[]>;
};

/** İmza kutusu: parmak / kalem / fareyle çizilir; saydam PNG verir. */
function SignaturePad({ onChange }: { onChange: (has: boolean, get: () => Promise<Blob | null>) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false); const has = useRef(false);
  useEffect(() => {
    const c = ref.current!; const r = c.getBoundingClientRect(); const d = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * d); c.height = Math.round(r.height * d);
    const ctx = c.getContext("2d")!; ctx.scale(d, d); ctx.lineWidth = 2.4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#10214d";
  }, []);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
  const emit = () => onChange(has.current, async () => (has.current && ref.current ? canvasBlob(ref.current, "image/png") : null));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs font-medium text-text-secondary">İmzan (parmak, kalem ya da fareyle çiz)</span>
        <button type="button" onClick={() => { const c = ref.current!; c.getContext("2d")!.clearRect(0, 0, c.width, c.height); has.current = false; emit(); }}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs text-text-secondary hover:bg-surface-muted"><Eraser size={13} aria-hidden /> Temizle</button>
      </div>
      <canvas ref={ref} aria-label="İmza alanı" className="h-40 w-full touch-none rounded-xl border-2 border-dashed bg-white"
              onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drawing.current = true; const [x, y] = pos(e); const ctx = ref.current!.getContext("2d")!; ctx.beginPath(); ctx.moveTo(x, y); }}
              onPointerMove={(e) => { if (!drawing.current) return; const [x, y] = pos(e); const ctx = ref.current!.getContext("2d")!; ctx.lineTo(x, y); ctx.stroke(); has.current = true; }}
              onPointerUp={() => { drawing.current = false; emit(); }} onPointerCancel={() => { drawing.current = false; emit(); }} />
    </div>
  );
}

export default function FileToolView({ spec }: { spec: FileToolSpec }) {
  const [files, setFiles] = useState<File[]>([]);
  const [opts, setOpts] = useState(() => defaults(spec.options));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const sig = useRef<() => Promise<Blob | null>>(async () => null);
  const need = spec.minFiles || 1;
  // Bırakma kutusundan gelen dosyalar
  useEffect(() => { const p = takePending(); if (p.length) setFiles(spec.multiple ? p : [p[0]]); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  async function run() {
    setBusy(true); setErr(""); setResults([]); setProgress("");
    try { setResults(await spec.run(files, opts, setProgress, spec.signature ? await sig.current() : null)); }
    catch (e: any) { setErr(e?.message || "İşlem tamamlanamadı; dosyayı kontrol edip tekrar dene."); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <FileDrop files={files} setFiles={(f) => { setFiles(f); setResults([]); setErr(""); }} accept={spec.accept} multiple={spec.multiple} label={spec.drop} />
      {spec.signature && <SignaturePad onChange={(_h, get) => { sig.current = get; }} />}
      <OptionFields defs={spec.options} value={opts} onChange={setOpts} />
      {spec.note && <p className="text-xs text-text-secondary">{spec.note}</p>}
      <RunButton busy={busy} disabled={files.length < need} onClick={run} progress={progress}>{spec.action}</RunButton>
      {files.length > 0 && files.length < need && <p className="text-xs text-text-secondary">En az {need} dosya seç.</p>}
      <ErrorNote text={err} />
      <ResultList results={results} />
    </div>
  );
}
