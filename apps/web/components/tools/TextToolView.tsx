"use client";
import { useEffect, useState } from "react";
import { Copy, RefreshCw, Download } from "lucide-react";
import type { TextTool } from "@/lib/tools/text";
import { defaults, downloadBlob } from "@/lib/tools/util";
import { OptionFields } from "./shell";
import { toast } from "@/components/Toast";

export default function TextToolView({ tool }: { tool: TextTool }) {
  const [input, setInput] = useState("");
  const [opts, setOpts] = useState(() => defaults(tool.options));
  const [out, setOut] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try { const r = await tool.fn(input, opts); if (alive) setOut(r); }
      catch (e: any) { if (alive) setOut("Hata: " + (e?.message || "işlenemedi")); }
    }, 120);
    return () => { alive = false; clearTimeout(t); };
  }, [input, opts, tick, tool]);
  const copy = async () => { try { await navigator.clipboard.writeText(out); toast("Kopyalandı"); } catch { toast.error("Kopyalanamadı"); } };
  return (
    <div className="space-y-4">
      {!tool.noInput && (
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-text-secondary">Metin</span>
          <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={8} placeholder={tool.placeholder || "Metni buraya yaz ya da yapıştır…"}
                    className="w-full rounded-xl border bg-surface p-3 text-sm" />
        </label>
      )}
      <OptionFields defs={tool.options} value={opts} onChange={setOpts} />
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-secondary">Sonuç</span>
          <span className="flex gap-1">
            {tool.regen && <button type="button" onClick={() => setTick((x) => x + 1)} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-sm hover:border-accent-purple/50"><RefreshCw size={14} aria-hidden /> Yeniden üret</button>}
            {!tool.html && <button type="button" onClick={copy} disabled={!out} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-sm hover:border-accent-purple/50 disabled:opacity-40"><Copy size={14} aria-hidden /> Kopyala</button>}
            {!tool.html && <button type="button" onClick={() => downloadBlob(new Blob([out], { type: "text/plain;charset=utf-8" }), tool.slug + ".txt")} disabled={!out}
                    aria-label="Sonucu metin dosyası olarak indir" className="flex h-10 w-10 items-center justify-center rounded-lg border hover:border-accent-purple/50 disabled:opacity-40"><Download size={14} /></button>}
          </span>
        </div>
        {tool.html
          ? <div className="chat-answer min-h-[120px] rounded-xl border bg-surface p-4 text-sm leading-relaxed [&_h1]:mb-2 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-5 [&_ol]:list-decimal [&_p]:mb-2 [&_ul]:list-disc" dangerouslySetInnerHTML={{ __html: out }} />
          : <pre className="min-h-[120px] whitespace-pre-wrap break-words rounded-xl border bg-surface-muted/50 p-3 font-mono text-sm" aria-live="polite">{out}</pre>}
      </div>
    </div>
  );
}
