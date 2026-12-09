/** Araç kaydı: /tools dizini ve /tools/[slug] sayfası buradan beslenir. Yeni araç = ilgili listeye bir kayıt. */
import { TEXT_TOOLS } from "./text";
import { PDF_TOOLS } from "./pdf";
import { IMAGE_TOOLS } from "./image";

export type ToolCat = "pdf" | "image" | "text" | "dev" | "util";
export type ToolEntry = { slug: string; name: string; desc: string; cat: ToolCat; kind: "pdf" | "image" | "text" | "qr" | "unit" | "organizer" };

export const CATS: { key: ToolCat; label: string; hint: string }[] = [
  { key: "pdf", label: "PDF", hint: "Düzenle, birleştir, böl, sıkıştır, imzala" },
  { key: "image", label: "Resim", hint: "Sıkıştır, boyutlandır, çevir, kırp" },
  { key: "text", label: "Metin", hint: "Say, temizle, sırala, karşılaştır" },
  { key: "util", label: "Gündelik", hint: "QR kod, birim, yüzde, şifre, tarih" },
  { key: "dev", label: "Veri ve kod", hint: "JSON, CSV, Base64, özet, renk" },
];

export const TOOLS: ToolEntry[] = [
  { slug: "pdf-duzenle", name: "PDF düzenle (görsel)", desc: "Sayfaları gör; sürükleyerek sırala, döndür, sil, birkaç PDF’i birleştir", cat: "pdf", kind: "organizer" },
  ...PDF_TOOLS.map((t) => ({ slug: t.slug, name: t.name, desc: t.desc, cat: "pdf" as const, kind: "pdf" as const })),
  ...IMAGE_TOOLS.map((t) => ({ slug: t.slug, name: t.name, desc: t.desc, cat: "image" as const, kind: "image" as const })),
  { slug: "qr-kod", name: "QR kod üret", desc: "Bağlantı ya da metinden QR kod (PNG)", cat: "util", kind: "qr" },
  { slug: "birim-cevir", name: "Birim çevirici", desc: "Uzunluk, ağırlık, alan, hacim, hız, güç, sıcaklık…", cat: "util", kind: "unit" },
  ...TEXT_TOOLS.map((t) => ({ slug: t.slug, name: t.name, desc: t.desc, cat: t.cat as ToolCat, kind: "text" as const })),
];

export const findTool = (slug: string) => TOOLS.find((t) => t.slug === slug) || null;

/** Bırakma kutusu: dosya türüne göre önerilen araçlar. */
export function suggestFor(files: File[]): ToolEntry[] {
  if (!files.length) return [];
  const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
  const isImg = (f: File) => f.type.startsWith("image/");
  let slugs: string[] = [];
  if (files.every(isPdf)) slugs = files.length > 1 ? ["pdf-duzenle", "pdf-birlestir"]
    : ["pdf-duzenle", "pdf-sikistir", "pdf-bol", "pdf-imzala", "pdf-resme", "pdf-metne", "pdf-filigran", "pdf-sayfa-no"];
  else if (files.every(isImg)) slugs = ["resimden-pdf", "resim-sikistir", "resim-boyutlandir", "resim-cevir", "resim-kirp", "resim-dondur", "resim-bilgi-sil"];
  return slugs.map((x) => TOOLS.find((t) => t.slug === x)).filter(Boolean) as ToolEntry[];
}
