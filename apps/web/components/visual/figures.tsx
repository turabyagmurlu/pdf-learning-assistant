"use client";
/**
 * Görsel anlatım şemaları (ekran). Her tür kendi yerleşimiyle çizilir:
 *   flow (ray üstünde adımlar) · cycle (halka) · timeline (tarih rayı) · hub (merkez + iki yana dallar)
 *   tree (kök + gruplar) · compare (iki sütun) · grid (kart ızgarası) · equation (terimler + işlemler)
 * Kutular bilgi taşır: simge + başlık + tek satır özet. Durum (seçili / soluk / gizli / doğru / yanlış)
 * `stateOf(id)` ile gelir; dokunma `tap(id)`.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RotateCw } from "lucide-react";
import type { El, Visual } from "@/lib/visualPdf";
import { VisualIcon } from "./icons";

export type FigApi = {
  stateOf: (id: string) => string;
  tap: (id: string) => void;
  hot: string | null | undefined;
};

const top = (id: string) => id.split(".")[0];

/** Konu renkleri: mor (merkez/kök) + altı sakin ton (tailwind tokenları) */
type Tone = { chip: string; ink: string; dot: string };
const PURPLE: Tone = { chip: "bg-accent-purple/10 text-accent-purple", ink: "text-accent-purple", dot: "bg-accent-purple" };
const TONES: Tone[] = [
  { chip: "bg-data-1/15 text-data-1", ink: "text-data-1", dot: "bg-data-1" },
  { chip: "bg-data-3/15 text-data-3", ink: "text-data-3", dot: "bg-data-3" },
  { chip: "bg-data-2/15 text-data-2", ink: "text-data-2", dot: "bg-data-2" },
  { chip: "bg-data-4/15 text-data-4", ink: "text-data-4", dot: "bg-data-4" },
  { chip: "bg-data-5/15 text-data-5", ink: "text-data-5", dot: "bg-data-5" },
  { chip: "bg-data-6/15 text-data-6", ink: "text-data-6", dot: "bg-data-6" },
];
const toneOf = (i: number) => TONES[i % TONES.length];

const STATE: Record<string, string> = {
  idle: "border-border bg-surface",
  on: "border-accent-purple bg-accent-soft shadow-[0_0_0_3px_var(--accent-soft)] ring-1 ring-accent-purple",
  near: "border-border bg-surface",
  dim: "border-border bg-surface opacity-60",
  hide: "pointer-events-none invisible opacity-0",
  right: "border-success bg-success-bg",
  wrong: "vs-shake border-danger bg-danger-bg",
};
const fade = (st: string) => (st === "hide" ? "opacity-0" : st === "dim" ? "opacity-60" : "");

function useCalm(): boolean {
  const [calm, setCalm] = useState(true);
  useEffect(() => {
    setCalm(typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);
  return calm;
}

/* ------------------------------------------------------------------ kart */

function Chip({ el, tone, num, small }: { el: El; tone: Tone; num?: number; small?: boolean }) {
  const letter = num !== undefined ? String(num) : (el.title || "•").slice(0, 1).toLocaleUpperCase("tr-TR");
  return (
    <span aria-hidden className={`relative flex shrink-0 items-center justify-center rounded-xl ${small ? "h-8 w-8" : "h-10 w-10"} ${tone.chip}`}>
      <VisualIcon name={el.icon} size={small ? 16 : 20} fallback={letter} />
      {num !== undefined && el.icon && (
        <span className="absolute -left-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border bg-surface px-1 text-[10.5px] font-semibold tabular-nums text-text-secondary">
          {num}
        </span>
      )}
    </span>
  );
}

function Card({ el, st, tap, tone, num, lead, layout = "row", order = 0, noChip, plain, next }: {
  el: El; st: string; tap: (id: string) => void; tone: Tone;
  num?: number;
  /** başlığın üstünde renkli küçük satır (ilişki / tarih) */
  lead?: string;
  layout?: "row" | "stack" | "center";
  /** giriş animasyonu sırası */
  order?: number;
  noChip?: boolean;
  /** grup başlığı: seçili değilken çerçevesiz */
  plain?: boolean;
  /** döngü: bu adımdan sonrakine geçiş (kartın altında "→ …") */
  next?: string;
}) {
  const look = plain && (st === "idle" || st === "near" || st === "dim")
    ? `border-transparent bg-transparent${st === "dim" ? " opacity-60" : ""}`
    : STATE[st] || STATE.idle;
  const shape = layout === "row" ? "items-start gap-3" : layout === "center" ? "flex-col items-center gap-2 text-center" : "flex-col items-start gap-2";
  return (
    <button type="button" data-vid={el.id} onClick={(e) => { e.stopPropagation(); tap(el.id); }}
            aria-pressed={st === "on"} tabIndex={st === "hide" ? -1 : 0}
            style={{ animationDelay: `${Math.min(order, 12) * 55}ms` }}
            className={`vs-pop flex w-full rounded-2xl border text-left transition-all duration-300 ${plain ? "p-2" : "p-3"} ${shape} ${look}`}>
      {!noChip && <Chip el={el} tone={tone} num={num} />}
      <span className="min-w-0 flex-1">
        {lead && <span className={`mb-0.5 block text-[12px] font-medium italic leading-tight ${tone.ink}`}>{lead}</span>}
        <span className="block font-heading text-[16px] leading-snug [overflow-wrap:anywhere]">{el.title}</span>
        {el.short && <span className="mt-0.5 block text-[13px] leading-snug text-text-secondary [overflow-wrap:anywhere]">{el.short}</span>}
        {el.tag && (
          <span className="mt-1.5 inline-block rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[.08em] text-text-secondary">
            {el.tag}
          </span>
        )}
        {next && <span className={`mt-1.5 block text-[12px] font-medium italic leading-tight ${tone.ink}`}>→ {next}</span>}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ akış (ray) */

function FlowFig({ nodes, stateOf, tap, cyclic }: FigApi & { nodes: El[]; cyclic?: boolean }) {
  const calm = useCalm();
  return (
    <div className="mx-auto max-w-[540px]">
      <ol>
        {nodes.map((n, i) => {
          const st = stateOf(n.id);
          const last = i === nodes.length - 1;
          const nextSt = last ? "hide" : stateOf(nodes[i + 1].id);
          return (
            <li key={n.id}>
              <Card el={n} st={st} tap={tap} tone={toneOf(i)} num={i + 1} order={i} />
              {!last && (
                <div aria-hidden className={`relative ml-8 flex h-9 items-center transition-opacity duration-300 ${fade(nextSt)}`}>
                  <span className="absolute left-0 top-0 h-full w-px bg-accent-purple/35" />
                  {!calm && <span className="vs-drop absolute left-[-2.5px] top-0 h-1.5 w-1.5 rounded-full bg-accent-purple" />}
                  <svg width="9" height="6" viewBox="0 0 9 6" className="absolute bottom-0 left-[-4px] text-accent-purple">
                    <path d="M1 1 L4.5 5 L8 1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" opacity=".7" />
                  </svg>
                  {n.link && <span className="ml-4 truncate text-[12.5px] italic text-text-secondary">{n.link}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {cyclic && (
        <p className={`mt-3 flex items-center justify-center gap-1.5 text-xs text-text-secondary transition-opacity duration-300 ${
          stateOf(nodes[nodes.length - 1].id) === "hide" ? "opacity-0" : ""}`}>
          <RotateCw size={13} aria-hidden /> Son adımdan sonra döngü başa döner
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ döngü (halka) */

function CycleFig({ nodes, label, ...api }: FigApi & { nodes: El[]; label?: string }) {
  const calm = useCalm();
  const n = nodes.length;
  const R = 37;
  return (
    <>
      {/* telefon: halka sığmaz → ray + "başa döner" */}
      <div className="sm:hidden"><FlowFig nodes={nodes} cyclic {...api} /></div>
      <div className="relative mx-auto hidden aspect-square w-full max-w-[660px] sm:block">
        <svg viewBox="0 0 100 100" aria-hidden className="absolute inset-0 h-full w-full text-accent-purple">
          <circle cx="50" cy="50" r={R} fill="none" stroke="currentColor" strokeOpacity=".28" strokeWidth=".45" />
          {nodes.map((nd, i) => {
            const a = -90 + (i + 0.5) * (360 / n);
            const rad = (a * Math.PI) / 180;
            const x = 50 + R * Math.cos(rad), y = 50 + R * Math.sin(rad);
            return (
              <path key={nd.id} d="M-1.3 -1.5 L1.3 0 L-1.3 1.5" fill="none" stroke="currentColor" strokeWidth=".5"
                    strokeLinecap="round" strokeLinejoin="round" strokeOpacity=".75"
                    transform={`translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${(a + 90).toFixed(1)})`} />
            );
          })}
          {!calm && (
            <circle r=".95" fill="currentColor">
              <animateMotion dur="10s" repeatCount="indefinite" path={`M50 ${50 - R} A${R} ${R} 0 1 1 49.99 ${50 - R}`} />
            </circle>
          )}
        </svg>
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="max-w-[32%] text-center">
            <RotateCw size={18} className="mx-auto text-accent-purple opacity-70" />
            {label && <p className="mt-1.5 font-heading text-[14px] leading-snug text-text-secondary">{label}</p>}
          </div>
        </div>
        {nodes.map((nd, i) => {
          const rad = ((-90 + i * (360 / n)) * Math.PI) / 180;
          const x = 50 + R * Math.cos(rad), y = 50 + R * Math.sin(rad);
          return (
            <div key={nd.id} style={{ left: `${x}%`, top: `${y}%` }}
                 className="absolute w-[28%] min-w-[132px] max-w-[180px] -translate-x-1/2 -translate-y-1/2">
              <Card el={nd} st={api.stateOf(nd.id)} tap={api.tap} tone={toneOf(i)} num={i + 1} layout="center" order={i} next={nd.link} />
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ zaman çizgisi */

function TimelineFig({ nodes, stateOf, tap }: FigApi & { nodes: El[] }) {
  return (
    <ol className="mx-auto max-w-[580px]">
      {nodes.map((n, i) => {
        const st = stateOf(n.id);
        const first = i === 0, last = i === nodes.length - 1;
        return (
          <li key={n.id} className="grid grid-cols-[76px_20px_minmax(0,1fr)] gap-x-2 sm:grid-cols-[124px_20px_minmax(0,1fr)]">
            <p className={`pt-[13px] text-right font-heading text-[15px] leading-tight text-accent-purple transition-opacity duration-300 [overflow-wrap:anywhere] ${fade(st)}`}>
              {n.when}
            </p>
            <div aria-hidden className="relative flex justify-center">
              <span className={`absolute w-px bg-accent-purple/30 ${first ? "top-5" : "top-0"} ${last ? "h-5" : "bottom-0"}`} />
              <span className={`relative mt-[17px] h-2.5 w-2.5 rounded-full border-2 border-accent-purple transition-colors duration-300 ${
                st === "on" ? "bg-accent-purple" : "bg-surface"} ${st === "hide" ? "opacity-0" : ""}`} />
            </div>
            <div className={last ? "" : "pb-3"}>
              <Card el={n} st={st} tap={tap} tone={toneOf(i)} order={i} noChip={!n.icon} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ------------------------------------------------------------------ merkez + dallar (hub / ağaç) */

type Edge = { id: string; d: string; head: string };

function BranchFig({ nodes, center, tree, stateOf, tap, hot }: FigApi & { nodes: El[]; center: El; tree: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState<Edge[]>([]);
  /** ağaç: yer varsa kök üstte, gruplar altında yan yana (yoksa kök solda / telefonda üstte) */
  const [down, setDown] = useState(false);
  const downRef = useRef(false);
  downRef.current = down;
  const calm = useCalm();
  // hub'da 4+ öge varsa iki yana dağıt (merkez ortada); ağaçta gruplar hep sağda
  const split = !tree && nodes.length >= 4;
  const rightN = split ? Math.ceil(nodes.length / 2) : nodes.length;
  const right = nodes.slice(0, rightN), left = nodes.slice(rightN);

  const measure = useCallback(() => {
    const root = box.current;
    if (!root) return;
    const rb = root.getBoundingClientRect();
    const c = root.querySelector<HTMLElement>('[data-vid="c"]')?.getBoundingClientRect();
    if (!c) return;
    const f = (v: number) => v.toFixed(1);
    const out: Edge[] = [];
    root.querySelectorAll<HTMLElement>("[data-edge]").forEach((n) => {
      const r = n.getBoundingClientRect();
      const y2 = r.top + r.height / 2 - rb.top;
      const cy = c.top + c.height / 2 - rb.top;
      let d: string, head: string;
      if (downRef.current && r.top >= c.bottom - 4) {
        // gruplar kökün altında yan yana: kökün altından grubun üst ortasına
        const x1 = c.left + c.width / 2 - rb.left, y1 = c.bottom - rb.top;
        const x2 = r.left + r.width / 2 - rb.left, yt = r.top - rb.top - 3, my = (y1 + yt) / 2;
        d = `M${f(x1)} ${f(y1)} C${f(x1)} ${f(my)} ${f(x2)} ${f(my)} ${f(x2)} ${f(yt)}`;
        head = `M${f(x2 - 4)} ${f(yt - 6)} L${f(x2)} ${f(yt)} L${f(x2 + 4)} ${f(yt - 6)}`;
      } else if (r.left >= c.right - 4) {
        // dal merkezin sağında
        const x1 = c.right - rb.left, x2 = r.left - rb.left - 3, mx = (x1 + x2) / 2;
        d = `M${f(x1)} ${f(cy)} C${f(mx)} ${f(cy)} ${f(mx)} ${f(y2)} ${f(x2)} ${f(y2)}`;
        head = `M${f(x2 - 6)} ${f(y2 - 4)} L${f(x2)} ${f(y2)} L${f(x2 - 6)} ${f(y2 + 4)}`;
      } else if (r.right <= c.left + 4) {
        // dal merkezin solunda
        const x1 = c.left - rb.left, x2 = r.right - rb.left + 3, mx = (x1 + x2) / 2;
        d = `M${f(x1)} ${f(cy)} C${f(mx)} ${f(cy)} ${f(mx)} ${f(y2)} ${f(x2)} ${f(y2)}`;
        head = `M${f(x2 + 6)} ${f(y2 - 4)} L${f(x2)} ${f(y2)} L${f(x2 + 6)} ${f(y2 + 4)}`;
      } else {
        // alt alta (telefon): merkezin altından inen gövde, dala dirsekle döner
        const x1 = c.left - rb.left + 18, y1 = c.bottom - rb.top, x2 = r.left - rb.left - 3;
        d = `M${f(x1)} ${f(y1)} V${f(y2 - 10)} Q${f(x1)} ${f(y2)} ${f(x1 + 10)} ${f(y2)} H${f(x2)}`;
        head = `M${f(x2 - 6)} ${f(y2 - 4)} L${f(x2)} ${f(y2)} L${f(x2 - 6)} ${f(y2 + 4)}`;
      }
      out.push({ id: n.dataset.edge || "", d, head });
    });
    setEdges((prev) => (prev.length === out.length && prev.every((p, i) => p.id === out[i].id && p.d === out[i].d) ? prev : out));
  }, []);

  useLayoutEffect(() => {
    const fit = () => {
      const w = wrap.current?.clientWidth || 0;
      setDown(tree && nodes.length >= 2 && w >= (nodes.length <= 2 ? 520 : nodes.length === 3 ? 640 : 860));
    };
    fit();
    measure();
    const root = box.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => { fit(); measure(); });
    ro.observe(root);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [measure, nodes, tree, down]);

  const branch = (n: El, i: number) => {
    const st = stateOf(n.id);
    const tone = toneOf(i);
    if (!tree) return <div key={n.id} data-edge={n.id}><Card el={n} st={st} tap={tap} tone={tone} lead={n.link} order={i + 1} /></div>;
    return (
      <div key={n.id} data-edge={n.id}
           className={`rounded-2xl border bg-surface-muted p-1.5 transition-opacity duration-300 ${st === "hide" ? "invisible opacity-0" : ""}`}>
        <Card el={n} st={st} tap={tap} tone={tone} order={i + 1} plain />
        {!!n.items?.length && (
          <div className="mt-1 flex flex-col gap-1.5">
            {n.items.map((it) => {
              const ist = stateOf(it.id);
              return (
                <button key={it.id} type="button" data-vid={it.id} onClick={(e) => { e.stopPropagation(); tap(it.id); }}
                        aria-pressed={ist === "on"} tabIndex={ist === "hide" ? -1 : 0}
                        className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-xl border px-3 py-1.5 text-left transition-all duration-300 ${STATE[ist] || STATE.idle}`}>
                  <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} />
                  <span className="min-w-0">
                    <span className="block text-[14px] leading-snug [overflow-wrap:anywhere]">{it.title}</span>
                    {it.short && <span className="block text-[12.5px] leading-snug text-text-secondary [overflow-wrap:anywhere]">{it.short}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const cols = left.length
    ? "max-w-[820px] sm:grid-cols-[minmax(0,1fr)_minmax(132px,176px)_minmax(0,1fr)] sm:gap-x-12"
    : tree
      ? "max-w-[660px] sm:grid-cols-[minmax(132px,.62fr)_minmax(0,1.6fr)] sm:gap-x-14"
      : "max-w-[600px] sm:grid-cols-[minmax(132px,.8fr)_minmax(0,1.3fr)] sm:gap-x-14";

  const lines = (
    <>
      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full overflow-visible text-accent-purple">
        {edges.map((e) => {
          const st = stateOf(e.id);
          const lit = !hot || hot === "c" || top(hot) === e.id;
          return (
            <g key={e.id} className="transition-opacity duration-300" opacity={st === "hide" ? 0 : lit ? 0.7 : 0.18}>
              <path d={e.d} fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d={e.head} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              {!calm && lit && st !== "hide" && (
                <circle key={e.d} r="2.6" fill="currentColor">
                  <animateMotion dur="2.8s" repeatCount="indefinite" path={e.d} />
                </circle>
              )}
            </g>
          );
        })}
      </svg>
    </>
  );

  if (down) {
    return (
      <div ref={wrap} className="w-full">
        <div ref={box} className={`relative mx-auto flex flex-col items-center gap-y-11 ${
          nodes.length <= 2 ? "max-w-[640px]" : nodes.length === 3 ? "max-w-[920px]" : "max-w-[1120px]"}`}>
          {lines}
          <div className="relative w-[240px] max-w-full">
            <Card el={center} st={stateOf(center.id)} tap={tap} tone={PURPLE} layout="center" />
          </div>
          <div className="relative grid w-full items-start gap-3" style={{ gridTemplateColumns: `repeat(${nodes.length}, minmax(0, 1fr))` }}>
            {nodes.map((n, i) => branch(n, i))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div ref={wrap} className="w-full">
    <div ref={box} className={`relative mx-auto grid grid-cols-1 gap-y-4 sm:items-center sm:gap-y-0 ${cols}`}>
      {lines}
      <div className={`relative ${left.length ? "sm:col-start-2 sm:row-start-1" : ""}`}>
        <Card el={center} st={stateOf(center.id)} tap={tap} tone={PURPLE} layout="center" />
      </div>
      <div className={`relative flex flex-col gap-3 pl-10 sm:pl-0 ${left.length ? "sm:col-start-3 sm:row-start-1" : ""}`}>
        {right.map((n, i) => branch(n, i))}
      </div>
      {left.length > 0 && (
        <div className="relative flex flex-col gap-3 pl-10 sm:col-start-1 sm:row-start-1 sm:pl-0">
          {left.map((n, i) => branch(n, rightN + i))}
        </div>
      )}
    </div>
    </div>
  );
}

/* ------------------------------------------------------------------ karşılaştırma */

function CompareFig({ nodes, sides, stateOf, tap }: FigApi & { nodes: El[]; sides: string[] }) {
  return (
    <div className="mx-auto max-w-[640px]">
      <div className="grid grid-cols-2 gap-2">
        <p className="rounded-xl bg-accent-soft px-3 py-2.5 text-center font-heading text-[16px] leading-snug text-accent-purple [overflow-wrap:anywhere]">{sides[0]}</p>
        <p className="rounded-xl bg-info-bg px-3 py-2.5 text-center font-heading text-[16px] leading-snug text-accent-teal [overflow-wrap:anywhere]">{sides[1]}</p>
      </div>
      {nodes.map((n, i) => {
        const st = stateOf(n.id);
        return (
          <button key={n.id} type="button" data-vid={n.id} onClick={() => tap(n.id)} aria-pressed={st === "on"}
                  tabIndex={st === "hide" ? -1 : 0} style={{ animationDelay: `${i * 55}ms` }}
                  className={`vs-pop mt-2 block w-full rounded-2xl border p-2.5 text-left transition-all duration-300 ${STATE[st] || STATE.idle}`}>
            <span className="block text-center text-[11px] font-semibold uppercase tracking-[.1em] text-text-secondary">{n.title}</span>
            <span className="mt-1.5 grid grid-cols-2 gap-2 text-[14px] leading-snug">
              <span className="rounded-lg bg-accent-soft px-2.5 py-2 [overflow-wrap:anywhere]">{n.a}</span>
              <span className="rounded-lg bg-info-bg px-2.5 py-2 [overflow-wrap:anywhere]">{n.b}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ ızgara */

function GridFig({ nodes, stateOf, tap }: FigApi & { nodes: El[] }) {
  return (
    <div className="mx-auto grid max-w-[760px] grid-cols-2 gap-2.5 sm:grid-cols-3">
      {nodes.map((n, i) => (
        <Card key={n.id} el={n} st={stateOf(n.id)} tap={tap} tone={toneOf(i)} num={i + 1} layout="stack" order={i} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ özdeşlik */

function EquationFig({ nodes, stateOf, tap }: FigApi & { nodes: El[] }) {
  return (
    <div className="mx-auto flex max-w-[820px] flex-wrap items-stretch justify-center gap-x-1 gap-y-3">
      {nodes.map((n, i) => {
        const st = stateOf(n.id);
        return (
          <div key={n.id} className="flex items-stretch">
            {n.op && (
              <span aria-hidden className={`flex w-9 shrink-0 items-center justify-center font-heading text-[30px] leading-none text-accent-purple transition-opacity duration-300 ${fade(st)}`}>
                {n.op}
              </span>
            )}
            <div className="flex w-[148px] sm:w-[176px]">
              <Card el={n} st={st} tap={tap} tone={i === 0 ? PURPLE : toneOf(i - 1)} layout="center" order={i} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ seçici */

export function Figure({ visual, ...api }: FigApi & { visual: Visual }) {
  const nodes = visual.nodes || [];
  const k = visual.type;
  if (k === "cycle") return <CycleFig nodes={nodes} {...api} />;
  if (k === "flow") return <FlowFig nodes={nodes} cyclic={!!visual.cyclic} {...api} />;
  if (k === "timeline") return <TimelineFig nodes={nodes} {...api} />;
  if ((k === "hub" || k === "tree") && visual.center) return <BranchFig nodes={nodes} center={visual.center} tree={k === "tree"} {...api} />;
  if (k === "compare") return <CompareFig nodes={nodes} sides={visual.sides || ["", ""]} {...api} />;
  if (k === "equation") return <EquationFig nodes={nodes} {...api} />;
  return <GridFig nodes={nodes} {...api} />;
}
