/** Araç kaydı: /tools dizini ve /tools/[slug] sayfası buradan beslenir. Yeni araç = ilgili listeye bir kayıt. */
import { TEXT_TOOLS } from "./text";
import { PDF_TOOLS } from "./pdf";
import { IMAGE_TOOLS } from "./image";

export type ToolCat = "pdf" | "image" | "text" | "dev" | "util";
export type ToolEntry = { slug: string; name: string; desc: string; cat: ToolCat; kind: "pdf" | "image" | "text" | "qr" | "unit" };

export const CATS: { key: ToolCat; label: string; hint: string }[] = [
  { key: "pdf", label: "PDF", hint: "Birleştir, böl, sıkıştır, imzala, dönüştür" },
  { key: "image", label: "Resim", hint: "Sıkıştır, boyutlandır, çevir, kırp" },
  { key: "text", label: "Metin", hint: "Say, temizle, sırala, karşılaştır" },
  { key: "util", label: "Gündelik", hint: "QR kod, birim, yüzde, şifre, tarih" },
  { key: "dev", label: "Veri ve kod", hint: "JSON, CSV, Base64, özet, renk" },
];

export const TOOLS: ToolEntry[] = [
  ...PDF_TOOLS.map((t) => ({ slug: t.slug, name: t.name, desc: t.desc, cat: "pdf" as const, kind: "pdf" as const })),
  ...IMAGE_TOOLS.map((t) => ({ slug: t.slug, name: t.name, desc: t.desc, cat: "image" as const, kind: "image" as const })),
  { slug: "qr-kod", name: "QR kod üret", desc: "Bağlantı ya da metinden QR kod (PNG)", cat: "util", kind: "qr" },
  { slug: "birim-cevir", name: "Birim çevirici", desc: "Uzunluk, ağırlık, alan, hacim, hız, güç, sıcaklık…", cat: "util", kind: "unit" },
  ...TEXT_TOOLS.map((t) => ({ slug: t.slug, name: t.name, desc: t.desc, cat: t.cat as ToolCat, kind: "text" as const })),
];

export const findTool = (slug: string) => TOOLS.find((t) => t.slug === slug) || null;
