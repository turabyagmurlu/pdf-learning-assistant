"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import { ChevronLeft, ShieldCheck, Star } from "lucide-react";
import PdfOrganizer from "@/components/tools/PdfOrganizer";
import { touchRecent, useToolFavs } from "@/lib/tools/favs";
import { findTool } from "@/lib/tools/registry";
import { TEXT_TOOLS } from "@/lib/tools/text";
import { PDF_TOOLS } from "@/lib/tools/pdf";
import { IMAGE_TOOLS } from "@/lib/tools/image";
import TextToolView from "@/components/tools/TextToolView";
import FileToolView from "@/components/tools/FileToolView";
import { QrTool, UnitTool } from "@/components/tools/MiscTools";

export default function ToolPage() {
  const params = useParams<{ slug: string }>();
  const slug = String(params?.slug || "");
  const tool = findTool(slug);
  const { favs, toggle } = useToolFavs();
  useEffect(() => { if (tool) touchRecent(tool.slug); }, [tool]);
  if (!tool) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-heading text-2xl">Araç bulunamadı</h1>
        <Link href="/tools" className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border px-4 text-sm">Tüm araçlar</Link>
      </div>
    );
  }
  const text = tool.kind === "text" ? TEXT_TOOLS.find((t) => t.slug === slug) : null;
  const pdf = tool.kind === "pdf" ? PDF_TOOLS.find((t) => t.slug === slug) : null;
  const img = tool.kind === "image" ? IMAGE_TOOLS.find((t) => t.slug === slug) : null;
  return (
    <div className={`mx-auto w-full px-4 py-5 md:px-6 md:py-8 ${tool.kind === "organizer" ? "max-w-6xl" : "max-w-3xl"}`}>
      <Link href="/tools" className="inline-flex min-h-[40px] items-center gap-1 rounded-lg pr-2 text-sm text-text-secondary hover:text-text-primary">
        <ChevronLeft size={16} aria-hidden /> Tüm araçlar
      </Link>
      <div className="mt-1 flex items-start justify-between gap-2">
        <h1 className="font-heading text-3xl">{tool.name}</h1>
        <button type="button" onClick={() => toggle(tool.slug)} aria-pressed={favs.includes(tool.slug)}
                aria-label={favs.includes(tool.slug) ? "Favorilerden çıkar" : "Favorilere ekle"} title={favs.includes(tool.slug) ? "Favorilerden çıkar" : "Favorilere ekle"}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-surface-muted">
          <Star size={20} className={favs.includes(tool.slug) ? "fill-amber-400 text-amber-500" : "text-text-secondary"} />
        </button>
      </div>
      <p className="mt-1 text-sm text-text-secondary">{tool.desc}</p>
      <p className="mb-5 mt-1 flex items-center gap-1.5 text-xs text-text-secondary">
        <ShieldCheck size={13} className="text-accent-purple" aria-hidden /> Cihazında çalışır; hiçbir şey yüklenmez.
      </p>
      {text && <TextToolView key={slug} tool={text} />}
      {pdf && <FileToolView key={slug} spec={pdf} />}
      {img && <FileToolView key={slug} spec={{ ...img, accept: "image/*", multiple: true, drop: "Resimleri seç ya da buraya bırak (birden çok olabilir)" }} />}
      {tool.kind === "organizer" && <PdfOrganizer />}
      {tool.kind === "qr" && <QrTool />}
      {tool.kind === "unit" && <UnitTool />}
    </div>
  );
}
