"use client";
/** Araçlar: PDF, resim, metin ve gündelik araçlar. Hepsi cihazda çalışır; dosyalar sunucuya gitmez, kullanım hakkı harcamaz. */
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, FileText, Image as ImageIcon, Type, Wrench, Braces, ShieldCheck, FileUp, Star, X } from "lucide-react";
import { CATS, TOOLS, suggestFor, type ToolCat, type ToolEntry } from "@/lib/tools/registry";
import { setPending } from "@/lib/tools/handoff";
import { useToolFavs } from "@/lib/tools/favs";

const ICON: Record<ToolCat, typeof FileText> = { pdf: FileText, image: ImageIcon, text: Type, util: Wrench, dev: Braces };
const norm = (s: string) => s.toLocaleLowerCase("tr");

function Card({ t, fav, onFav }: { t: ToolEntry; fav: boolean; onFav: () => void }) {
  const I = ICON[t.cat];
  return (
    <div className="lift relative flex min-h-[72px] rounded-xl border bg-surface hover:border-accent-purple/50">
      <Link href={`/tools/${t.slug}`} className="flex min-w-0 flex-1 items-start gap-3 rounded-xl p-3 pr-1">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-purple/10 text-accent-purple"><I size={17} aria-hidden /></span>
        <span className="min-w-0">
          <span className="block text-sm font-medium text-text-primary">{t.name}</span>
          <span className="mt-0.5 block text-xs text-text-secondary">{t.desc}</span>
        </span>
      </Link>
      <button type="button" onClick={onFav} aria-pressed={fav} aria-label={fav ? `${t.name}: favorilerden çıkar` : `${t.name}: favorilere ekle`}
              className="flex h-11 w-10 shrink-0 items-center justify-center rounded-lg">
        <Star size={16} className={fav ? "fill-amber-400 text-amber-500" : "text-text-secondary/50 hover:text-text-secondary"} />
      </button>
    </div>
  );
}

export default function ToolsPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [dropped, setDropped] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { favs, recent, toggle } = useToolFavs();
  const list = useMemo(() => { const t = norm(q.trim()); return t ? TOOLS.filter((x) => norm(x.name + " " + x.desc).includes(t)) : TOOLS; }, [q]);
  const sugg = useMemo(() => suggestFor(dropped), [dropped]);
  const quick = useMemo(() => {
    const ids = [...favs, ...recent.filter((x) => !favs.includes(x))].slice(0, 6);
    return ids.map((s) => TOOLS.find((t) => t.slug === s)).filter(Boolean) as ToolEntry[];
  }, [favs, recent]);
  const grid = "grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3";
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 md:px-6 md:py-8">
      <h1 className="font-heading text-3xl">Araçlar</h1>
      <p className="mt-1 flex items-center gap-1.5 text-sm text-text-secondary">
        <ShieldCheck size={15} className="shrink-0 text-accent-purple" aria-hidden />
        Hepsi cihazında çalışır, dosyaların hiçbir yere yüklenmez · ücretsiz
      </p>

      {/* Bırakma kutusu: dosyayı bırak, uygun araçları göster */}
      <input ref={input} type="file" multiple hidden accept="application/pdf,.pdf,image/*" onChange={(e) => { setDropped(Array.from(e.target.files || [])); e.target.value = ""; }} />
      <div className="mt-4 rounded-xl border bg-surface p-3">
        <button type="button" onClick={() => input.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); setDropped(Array.from(e.dataTransfer.files)); }}
                className={`flex min-h-[88px] w-full items-center justify-center gap-3 rounded-lg border-2 border-dashed px-4 text-sm ${over ? "border-accent-purple bg-accent-purple/5" : "hover:border-accent-purple/50"}`}>
          <FileUp size={20} className="shrink-0 text-accent-purple" aria-hidden />
          <span className="text-left"><span className="block font-medium">PDF ya da resim seç / buraya bırak</span>
            <span className="block text-xs text-text-secondary">Ne yapabileceğini ben göstereyim.</span></span>
        </button>
        {dropped.length > 0 && (
          <div className="mt-3">
            <div className="mb-2 flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{dropped.length === 1 ? dropped[0].name : `${dropped.length} dosya seçildi`}</span>
              <button type="button" onClick={() => setDropped([])} aria-label="Seçimi temizle" className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary hover:bg-surface-muted"><X size={15} /></button>
            </div>
            {sugg.length ? (
              <div className="flex flex-wrap gap-2">
                {sugg.map((t, i) => (
                  <button key={t.slug} type="button" onClick={() => { setPending(dropped); router.push(`/tools/${t.slug}`); }}
                          className={`min-h-[44px] rounded-full px-4 text-sm font-medium ${i === 0 ? "bg-accent-purple text-white" : "border hover:border-accent-purple/50"}`}>{t.name}</button>
                ))}
              </div>
            ) : <p className="text-sm text-text-secondary">Bu dosya türü için araç yok. PDF ya da resim seç (ikisini karıştırma).</p>}
          </div>
        )}
      </div>

      <div className="relative mt-4">
        <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Araç ara… (ör. birleştir, sıkıştır, QR)" aria-label="Araç ara"
               className="min-h-[48px] w-full rounded-xl border bg-surface pl-10 pr-3 text-sm" />
      </div>

      {!q.trim() && quick.length > 0 && (
        <section className="mt-6" aria-label="Sık kullandıkların">
          <h2 className="mb-2 font-heading text-xl">Sık kullandıkların</h2>
          <div className={grid}>{quick.map((t) => <Card key={t.slug} t={t} fav={favs.includes(t.slug)} onFav={() => toggle(t.slug)} />)}</div>
        </section>
      )}

      {list.length === 0 && <p className="mt-8 text-center text-sm text-text-secondary">“{q}” ile eşleşen araç yok.</p>}
      {CATS.map((c) => {
        const items = list.filter((t) => t.cat === c.key);
        if (!items.length) return null;
        return (
          <section key={c.key} className="mt-7" aria-label={c.label}>
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="font-heading text-xl">{c.label}</h2>
              <span className="text-xs text-text-secondary">{c.hint}</span>
            </div>
            <div className={grid}>{items.map((t) => <Card key={t.slug} t={t} fav={favs.includes(t.slug)} onFav={() => toggle(t.slug)} />)}</div>
          </section>
        );
      })}
    </div>
  );
}
