"use client";
/** Araçlar: PDF, resim, metin ve gündelik araçlar. Hepsi cihazda çalışır; dosyalar sunucuya gitmez, kullanım hakkı harcamaz. */
import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, FileText, Image as ImageIcon, Type, Wrench, Braces, ShieldCheck } from "lucide-react";
import { CATS, TOOLS, type ToolCat } from "@/lib/tools/registry";

const ICON: Record<ToolCat, typeof FileText> = { pdf: FileText, image: ImageIcon, text: Type, util: Wrench, dev: Braces };
const norm = (s: string) => s.toLocaleLowerCase("tr");

export default function ToolsPage() {
  const [q, setQ] = useState("");
  const list = useMemo(() => { const t = norm(q.trim()); return t ? TOOLS.filter((x) => norm(x.name + " " + x.desc).includes(t)) : TOOLS; }, [q]);
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 md:px-6 md:py-8">
      <h1 className="font-heading text-3xl">Araçlar</h1>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-text-secondary">
        <ShieldCheck size={15} className="shrink-0 text-accent-purple" aria-hidden />
        {TOOLS.length} araç · hepsi cihazında çalışır, dosyaların hiçbir yere yüklenmez · ücretsiz
      </p>
      <div className="relative mt-4">
        <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Araç ara… (ör. birleştir, sıkıştır, QR)" aria-label="Araç ara"
               className="min-h-[48px] w-full rounded-xl border bg-surface pl-10 pr-3 text-sm" />
      </div>
      {list.length === 0 && <p className="mt-8 text-center text-sm text-text-secondary">“{q}” ile eşleşen araç yok.</p>}
      {CATS.map((c) => {
        const items = list.filter((t) => t.cat === c.key);
        if (!items.length) return null;
        const I = ICON[c.key];
        return (
          <section key={c.key} className="mt-7" aria-label={c.label}>
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="font-heading text-xl">{c.label}</h2>
              <span className="text-xs text-text-secondary">{items.length} araç · {c.hint}</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((t) => (
                <Link key={t.slug} href={`/tools/${t.slug}`}
                      className="lift flex min-h-[72px] items-start gap-3 rounded-xl border bg-surface p-3 hover:border-accent-purple/50">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-purple/10 text-accent-purple"><I size={17} aria-hidden /></span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-text-primary">{t.name}</span>
                    <span className="mt-0.5 block text-xs text-text-secondary">{t.desc}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
