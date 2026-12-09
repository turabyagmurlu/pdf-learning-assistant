"use client";
/** Özel arayüzlü küçük araçlar: QR kod, birim çevirici. */
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { downloadBlob } from "@/lib/tools/util";

const inputCls = "min-h-[44px] w-full rounded-lg border bg-surface px-3 text-sm";

export function QrTool() {
  const [text, setText] = useState("");
  const [size, setSize] = useState(512);
  const [url, setUrl] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    if (!text.trim()) { setUrl(""); setErr(""); return; }
    (async () => {
      try {
        const QR: any = await import("qrcode");
        const u: string = await (QR.toDataURL || QR.default.toDataURL)(text, { width: size, margin: 2, errorCorrectionLevel: "M" });
        if (alive) { setUrl(u); setErr(""); }
      } catch { if (alive) { setUrl(""); setErr("QR kod oluşturulamadı; metin çok uzun olabilir."); } }
    })();
    return () => { alive = false; };
  }, [text, size]);
  return (
    <div className="space-y-4">
      <label className="block"><span className="mb-1 block text-xs font-medium text-text-secondary">Bağlantı ya da metin</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="https://… ya da herhangi bir metin" className="w-full rounded-xl border bg-surface p-3 text-sm" /></label>
      <label className="block sm:w-56"><span className="mb-1 block text-xs font-medium text-text-secondary">Boyut</span>
        <select value={size} onChange={(e) => setSize(+e.target.value)} className={inputCls}><option value={256}>Küçük (256)</option><option value={512}>Orta (512)</option><option value={1024}>Büyük (1024)</option></select></label>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      {url && (
        <div className="flex flex-col items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Oluşturulan QR kod" className="h-56 w-56 rounded-xl border bg-white p-2" />
          <button type="button" onClick={async () => downloadBlob(await (await fetch(url)).blob(), "qr-kod.png")}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-accent-purple px-4 text-sm font-medium text-white"><Download size={15} aria-hidden /> PNG indir</button>
        </div>
      )}
    </div>
  );
}

type U = Record<string, [string, number]>;
const UNITS: Record<string, { label: string; units: U }> = {
  len: { label: "Uzunluk", units: { mm: ["Milimetre", 0.001], cm: ["Santimetre", 0.01], m: ["Metre", 1], km: ["Kilometre", 1000], inch: ["İnç", 0.0254], ft: ["Fit", 0.3048], yd: ["Yarda", 0.9144], mi: ["Mil", 1609.344] } },
  mass: { label: "Ağırlık", units: { mg: ["Miligram", 1e-6], g: ["Gram", 0.001], kg: ["Kilogram", 1], t: ["Ton", 1000], oz: ["Ons", 0.0283495], lb: ["Libre", 0.453592] } },
  area: { label: "Alan", units: { cm2: ["cm²", 1e-4], m2: ["m²", 1], da: ["Dönüm (1000 m²)", 1000], ha: ["Hektar", 1e4], km2: ["km²", 1e6], ft2: ["ft²", 0.092903], ac: ["Acre", 4046.86] } },
  vol: { label: "Hacim", units: { ml: ["Mililitre", 0.001], l: ["Litre", 1], m3: ["m³", 1000], gal: ["Galon (ABD)", 3.78541], cup: ["Su bardağı (200 ml)", 0.2] } },
  speed: { label: "Hız", units: { ms: ["m/s", 1], kmh: ["km/sa", 1 / 3.6], mph: ["mil/sa", 0.44704], kn: ["Knot", 0.514444] } },
  data: { label: "Veri", units: { B: ["Bayt", 1], KB: ["KB", 1024], MB: ["MB", 1024 ** 2], GB: ["GB", 1024 ** 3], TB: ["TB", 1024 ** 4] } },
  time: { label: "Süre", units: { s: ["Saniye", 1], min: ["Dakika", 60], h: ["Saat", 3600], d: ["Gün", 86400], w: ["Hafta", 604800] } },
  power: { label: "Güç", units: { W: ["Watt", 1], kW: ["Kilowatt", 1000], MW: ["Megawatt", 1e6], hp: ["Beygir (HP)", 745.7], kcalh: ["kcal/sa", 1.163] } },
  temp: { label: "Sıcaklık", units: { C: ["°C", 1], F: ["°F", 1], K: ["Kelvin", 1] } },
};
const fmt = (x: number) => (Math.abs(x) >= 1e9 || (Math.abs(x) < 1e-4 && x !== 0) ? x.toExponential(4) : x.toLocaleString("tr", { maximumFractionDigits: 6 }));
function conv(cat: string, v: number, a: string, b: string): number {
  if (cat === "temp") { const c = a === "C" ? v : a === "F" ? (v - 32) * 5 / 9 : v - 273.15; return b === "C" ? c : b === "F" ? c * 9 / 5 + 32 : c + 273.15; }
  const u = UNITS[cat].units; return v * u[a][1] / u[b][1];
}

export function UnitTool() {
  const [cat, setCat] = useState("len");
  const keys = Object.keys(UNITS[cat].units);
  const [from, setFrom] = useState("m");
  const [val, setVal] = useState("1");
  useEffect(() => { setFrom(Object.keys(UNITS[cat].units)[cat === "len" ? 2 : 0]); }, [cat]);
  const v = parseFloat(val.replace(",", "."));
  const f = keys.includes(from) ? from : keys[0];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Birim türü">
        {Object.entries(UNITS).map(([k, c]) => (
          <button key={k} type="button" role="tab" aria-selected={cat === k} onClick={() => setCat(k)}
                  className={`min-h-[40px] rounded-full border px-3 text-sm ${cat === k ? "border-accent-purple bg-accent-purple/10 font-medium text-accent-purple" : "text-text-secondary hover:border-accent-purple/40"}`}>{c.label}</button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-xs font-medium text-text-secondary">Değer</span>
          <input value={val} onChange={(e) => setVal(e.target.value)} inputMode="decimal" className={inputCls} /></label>
        <label className="block"><span className="mb-1 block text-xs font-medium text-text-secondary">Birim</span>
          <select value={f} onChange={(e) => setFrom(e.target.value)} className={inputCls}>{keys.map((k) => <option key={k} value={k}>{UNITS[cat].units[k][0]}</option>)}</select></label>
      </div>
      <ul className="divide-y rounded-xl border bg-surface" aria-live="polite">
        {keys.filter((k) => k !== f).map((k) => (
          <li key={k} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
            <span className="text-text-secondary">{UNITS[cat].units[k][0]}</span>
            <span className="font-mono font-medium">{isFinite(v) ? fmt(conv(cat, v, f, k)) : "—"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
