/** Araçlar için ortak yardımcılar (her şey tarayıcıda çalışır; dosyalar sunucuya gitmez). */
export type OptDef = {
  key: string; label: string;
  type: "select" | "text" | "number" | "check" | "date" | "textarea";
  choices?: [string, string][]; def?: string | number | boolean;
  min?: number; max?: number; placeholder?: string; hint?: string;
};
export type Opts = Record<string, any>;
export type Result = { name: string; blob: Blob; note?: string };

export function defaults(defs: OptDef[] | undefined): Opts {
  const o: Opts = {};
  for (const d of defs || []) o[d.key] = d.def ?? (d.type === "check" ? false : d.type === "number" ? 0 : d.type === "select" ? d.choices?.[0]?.[0] ?? "" : "");
  return o;
}

export function downloadBlob(blob: Blob, name: string) {
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
}

export function fmtSize(n: number): string {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
  return (n / 1024 / 1024).toFixed(n < 10485760 ? 2 : 1) + " MB";
}

export function baseName(name: string): string {
  return (name || "dosya").replace(/\.[^.\\/]+$/, "");
}

/** "1-3, 5, 8-10" → 0 tabanlı sayfa dizinleri (yazıldığı sırayla). Boş → tüm sayfalar. */
export function parseRanges(s: string, n: number): number[] {
  const t = (s || "").trim();
  if (!t) return Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  for (const tok of t.split(/[,;\s]+/).filter(Boolean)) {
    const m = tok.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!m) throw new Error(`“${tok}” anlaşılamadı. Örnek: 1-3, 5, 8-10`);
    let a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
    if (a < 1 || b < 1 || a > n || b > n) throw new Error(`Sayfa numarası 1 ile ${n} arasında olmalı (“${tok}”).`);
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1);
    else for (let i = a; i >= b; i--) out.push(i - 1);
  }
  return out;
}

export function canvasBlob(c: HTMLCanvasElement, type: string, q?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Görüntü oluşturulamadı."))), type, q));
}
