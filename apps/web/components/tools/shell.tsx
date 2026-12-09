"use client";
/** Araç sayfalarının ortak parçaları: dosya bırakma alanı, seçenek alanları, sonuç listesi. */
import { useRef, useState } from "react";
import { Download, FileUp, Loader2, X, ArrowUp, ArrowDown } from "lucide-react";
import { type OptDef, type Opts, type Result, downloadBlob, fmtSize } from "@/lib/tools/util";

const inputCls = "min-h-[44px] w-full rounded-lg border bg-surface px-3 text-sm";

export function OptionFields({ defs, value, onChange }: { defs?: OptDef[]; value: Opts; onChange: (o: Opts) => void }) {
  if (!defs?.length) return null;
  const set = (k: string, v: any) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {defs.map((d) => d.type === "check" ? (
        <label key={d.key} className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={!!value[d.key]} onChange={(e) => set(d.key, e.target.checked)} className="h-5 w-5 accent-[var(--accent-purple)]" />
          {d.label}
        </label>
      ) : (
        <label key={d.key} className={`block text-sm ${d.type === "textarea" ? "sm:col-span-2" : ""}`}>
          <span className="mb-1 block text-xs font-medium text-text-secondary">{d.label}</span>
          {d.type === "select" ? (
            <select value={String(value[d.key] ?? "")} onChange={(e) => set(d.key, e.target.value)} className={inputCls}>
              {(d.choices || []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          ) : d.type === "textarea" ? (
            <textarea value={String(value[d.key] ?? "")} onChange={(e) => set(d.key, e.target.value)} rows={6} placeholder={d.placeholder}
                      className="w-full rounded-lg border bg-surface p-3 font-mono text-sm" />
          ) : (
            <input type={d.type === "number" ? "number" : d.type === "date" ? "date" : "text"} value={String(value[d.key] ?? "")}
                   min={d.min} max={d.max} placeholder={d.placeholder} inputMode={d.type === "number" ? "decimal" : undefined}
                   onChange={(e) => set(d.key, e.target.value)} className={inputCls} />
          )}
          {d.hint && <span className="mt-1 block text-xs text-text-secondary">{d.hint}</span>}
        </label>
      ))}
    </div>
  );
}

export function FileDrop({ files, setFiles, accept, multiple, label }: {
  files: File[]; setFiles: (f: File[]) => void; accept: string; multiple?: boolean; label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const arr = Array.from(list);
    setFiles(multiple ? [...files, ...arr] : [arr[0]]);
  };
  const move = (i: number, d: number) => { const a = [...files]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; setFiles(a); };
  return (
    <div>
      <button type="button" onClick={() => ref.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
              className={`flex min-h-[112px] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-5 text-center text-sm ${over ? "border-accent-purple bg-accent-purple/5" : "hover:border-accent-purple/50"}`}>
        <FileUp size={22} className="text-accent-purple" aria-hidden />
        <span className="font-medium">{label}</span>
        <span className="text-xs text-text-secondary">Dosya cihazından çıkmaz; işlem bu sekmede yapılır.</span>
      </button>
      <input ref={ref} type="file" accept={accept} multiple={multiple} hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      {files.length > 0 && (
        <ul className="mt-3 space-y-1">
          {files.map((f, i) => (
            <li key={i + f.name} className="flex items-center gap-1 rounded-lg border bg-surface px-2 text-sm">
              <span className="min-w-0 flex-1 truncate py-2">{multiple && files.length > 1 ? `${i + 1}. ` : ""}{f.name}</span>
              <span className="shrink-0 text-xs text-text-secondary">{fmtSize(f.size)}</span>
              {multiple && files.length > 1 && (<>
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Yukarı taşı" className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface-muted disabled:opacity-30"><ArrowUp size={15} /></button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === files.length - 1} aria-label="Aşağı taşı" className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-surface-muted disabled:opacity-30"><ArrowDown size={15} /></button>
              </>)}
              <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`${f.name} dosyasını kaldır`}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-muted"><X size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RunButton({ busy, disabled, onClick, children, progress }: { busy: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode; progress?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={busy || disabled}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-accent-purple px-5 text-sm font-semibold text-white disabled:opacity-40 sm:w-auto">
      {busy && <Loader2 size={16} className="animate-spin" aria-hidden />}{busy ? (progress || "İşleniyor…") : children}
    </button>
  );
}

export function ResultList({ results }: { results: Result[] }) {
  if (!results.length) return null;
  return (
    <div className="rounded-xl border bg-surface p-3" role="status">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Hazır · {results.length} dosya</h2>
        {results.length > 1 && (
          <button type="button" onClick={() => results.forEach((r, i) => setTimeout(() => downloadBlob(r.blob, r.name), i * 350))}
                  className="min-h-[40px] rounded-lg border px-3 text-sm hover:border-accent-purple/50">Hepsini indir</button>
        )}
      </div>
      <ul className="space-y-1">
        {results.map((r, i) => (
          <li key={i} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-surface-muted/60">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{r.name}</span>
              <span className="block text-xs text-text-secondary">{fmtSize(r.blob.size)}{r.note ? " · " + r.note : ""}</span>
            </span>
            <button type="button" onClick={() => downloadBlob(r.blob, r.name)}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-accent-purple/10 px-3 text-sm font-medium text-accent-purple hover:bg-accent-purple/20">
              <Download size={15} aria-hidden /> İndir
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ErrorNote({ text }: { text: string }) {
  if (!text) return null;
  return <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">{text}</p>;
}
