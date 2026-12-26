"use client";
/**
 * Görsel anlatım: bir kaynağın her bölümü için TEK, sade, dokunulabilir şema (tam ekran).
 *
 *   <VisualStudy open docId={id} title={doc.title} onClose={...}
 *                onGoPage={(pg) => ...} onAddNote={async ({ page, title, detail }) => true} />
 *
 * - Üstte bölüm çipleri (analizdeki içindekiler). Hazırlanmamış bölümde "Bu bölümü görsele çevir ⚡1".
 * - Şema türleri: flow (adımlar), hub (merkez + ilişkili ögeler), tree (kök + gruplar + alt maddeler),
 *   compare (iki şeyin ölçüt ölçüt karşılaştırması). Sunucu: /documents/{id}/visuals.
 * - Etkileşim: ögeye dokun → diğerleri solar, açıklama + kaynak sayfası + "Notlarıma ekle";
 *   "Adım adım anlat" (ögeler sırayla belirir); "Kendini dene" (doğru ögeye dokun).
 * - Süs yok: klasik tema (krem zemin, mor vurgu, serif başlık). Bağlantı çizgileri ölçülerek çizilir.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronLeft, ChevronRight, FileDown, Lightbulb, Plus, RotateCcw } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toast } from "@/components/Toast";
import type { El, Visual } from "@/lib/visualPdf";
import { Figure } from "./figures";

type Section = { idx: number; title: string; done: boolean };
type Listing = { ready: boolean; title: string; sections: Section[]; visuals: Record<string, Visual>; cost: number };

export type VisualStudyProps = {
  open: boolean;
  docId: string;
  title: string;
  onClose: () => void;
  /** Kaynakta ilgili sayfaya git (şema kapanır) */
  onGoPage?: (page: number) => void;
  /** Ögeyi nota çevir; başarılıysa true */
  onAddNote?: (n: { page: number | null; title: string; detail: string }) => Promise<boolean>;
};

const top = (id: string) => id.split(".")[0];

export default function VisualStudy({ open, docId, title, onClose, onGoPage, onAddNote }: VisualStudyProps) {
  const [data, setData] = useState<Listing | null>(null);
  const [loadErr, setLoadErr] = useState("");
  const [cur, setCur] = useState(0);
  const [busy, setBusy] = useState<number | null>(null);
  const [genErr, setGenErr] = useState("");
  const [mounted, setMounted] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  useEffect(() => setMounted(true), []);

  const load = useCallback(async () => {
    setLoadErr("");
    try {
      const d = (await api(`/documents/${docId}/visuals`)) as Listing;
      setData(d);
      // ilk açılış: açık bölüm hazır değilse ve hazır bir bölüm varsa onu göster
      const first = d.sections.find((s) => s.done);
      setCur((c) => {
        const ok = c >= 0 && c < d.sections.length;
        if (ok && d.sections[c].done) return c;
        return first ? first.idx : ok ? c : 0;
      });
    } catch (e) {
      setLoadErr(errorMessage(e, "Bölümler yüklenemedi. Birkaç saniye sonra tekrar dene."));
    }
  }, [docId]);

  useEffect(() => { if (open && !data) void load(); }, [open, data, load]);
  useEffect(() => { setData(null); setCur(0); setGenErr(""); }, [docId]);

  // Esc kapatır
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  async function generate(idx: number, force = false) {
    if (busy !== null) return;
    setBusy(idx);
    setGenErr("");
    try {
      const r = (await api(`/documents/${docId}/visuals/${idx}${force ? "?force=1" : ""}`, { method: "POST" }, 0)) as { visual: Visual };
      setData((d) => d && {
        ...d,
        visuals: { ...d.visuals, [String(idx)]: r.visual },
        sections: d.sections.map((s) => (s.idx === idx ? { ...s, done: true } : s)),
      });
    } catch (e) {
      setGenErr(errorMessage(e, "Şema hazırlanamadı. Birkaç saniye sonra tekrar dene."));
    } finally {
      setBusy(null);
    }
  }

  /** Hazır şemaları PDF olarak indir: yalnız açık bölüm ya da hazır bölümlerin hepsi (cihazda üretilir, ⚡ harcamaz) */
  async function exportPdf(all: boolean) {
    if (!data || pdfBusy) return;
    const list = data.sections
      .filter((s) => (all || s.idx === cur) && data.visuals[String(s.idx)] && data.visuals[String(s.idx)].type !== "none")
      .map((s) => ({ no: s.idx + 1, title: s.title, visual: data.visuals[String(s.idx)] }));
    if (!list.length) return;
    setPdfBusy(true);
    try {
      const [{ visualsToPdf, pdfFileName }, { downloadBlob }] = await Promise.all([import("@/lib/visualPdf"), import("@/lib/tools/util")]);
      const blob = await visualsToPdf(title, list);
      downloadBlob(blob, pdfFileName(title, all ? undefined : cur + 1));
      toast(all ? `${list.length} bölüm tek PDF olarak indirildi` : "PDF indirildi");
    } catch (e) {
      toast.error(errorMessage(e, "PDF oluşturulamadı. Bir daha dene."));
    } finally {
      setPdfBusy(false);
    }
  }

  if (!open || !mounted) return null;
  const readyN = data ? data.sections.filter((s) => data.visuals[String(s.idx)] && data.visuals[String(s.idx)].type !== "none").length : 0;
  const sec = data?.sections[cur];
  const visual = data?.visuals[String(cur)];

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Görsel anlatım"
         className="fade-in fixed inset-0 z-[90] flex flex-col bg-background text-text-primary">
      <style>{`@keyframes vsShake{0%,100%{transform:translateX(0)}25%{transform:translateX(-5px)}75%{transform:translateX(5px)}}
.vs-shake{animation:vsShake .32s ease-in-out}
@keyframes vsIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.vs-in{animation:vsIn .35s ease both}
.vs-pop{animation:vsIn .42s ease backwards}
@keyframes vsDrop{0%{transform:translateY(0);opacity:0}15%{opacity:1}85%{opacity:1}100%{transform:translateY(34px);opacity:0}}
.vs-drop{animation:vsDrop 2.2s ease-in-out infinite}
@media (prefers-reduced-motion: reduce){.vs-in,.vs-pop,.vs-drop{animation:none}}`}</style>

      <header className="flex shrink-0 items-center gap-2 border-b bg-surface px-2 pb-1.5"
              style={{ paddingTop: "max(6px, env(safe-area-inset-top))" }}>
        <button type="button" onClick={onClose}
                className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl px-2.5 text-sm font-medium text-accent-purple hover:bg-surface-muted">
          <ChevronLeft size={18} aria-hidden /> Kaynağa dön
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p className="eyebrow">Görsel anlatım</p>
          <p className="truncate text-[13px] text-text-secondary">{title}</p>
        </div>
        <span aria-hidden className="hidden w-[118px] shrink-0 sm:block" />
      </header>

      {data && data.sections.length > 1 && (
        <nav aria-label="Bölümler" className="flex shrink-0 gap-2 overflow-x-auto border-b bg-surface px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {data.sections.map((s) => {
            const on = s.idx === cur;
            return (
              <button key={s.idx} type="button" onClick={() => { setCur(s.idx); setGenErr(""); }}
                      aria-current={on ? "true" : undefined}
                      title={s.title}
                      className={`flex min-h-[40px] max-w-[240px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] transition-colors ${
                        on ? "border-accent-purple bg-accent-purple text-on-accent" : "bg-surface text-text-primary hover:bg-surface-muted"}`}>
                <span className={`tabular-nums ${on ? "opacity-80" : "text-text-secondary"}`}>{s.idx + 1}</span>
                <span className="truncate">{s.title}</span>
                {s.done && <Check size={14} aria-label="hazır" className={on ? "" : "text-accent-purple"} />}
              </button>
            );
          })}
        </nav>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            style={{ paddingBottom: "max(20px, env(safe-area-inset-bottom))" }}>
        {!data && !loadErr && <p className="p-10 text-center text-sm text-text-secondary">Bölümler yükleniyor…</p>}
        {loadErr && (
          <div className="mx-auto max-w-md p-10 text-center">
            <p className="text-sm text-danger">{loadErr}</p>
            <button type="button" onClick={() => void load()}
                    className="btn-vellum mt-4 min-h-[44px] rounded-xl px-4 text-sm font-medium">Tekrar dene</button>
          </div>
        )}
        {data && !data.ready && (
          <p className="mx-auto max-w-md p-10 text-center text-sm text-text-secondary">
            Bu kaynak henüz hazır değil; işlenmesi bitince görsel anlatım hazırlanabilir.
          </p>
        )}

        {data && data.ready && sec && !visual && (
          <div className="vs-in mx-auto max-w-[540px] px-5 py-12 text-center">
            <p className="eyebrow">Bölüm {cur + 1}</p>
            <h2 className="mt-2 font-heading text-[26px] leading-tight">{sec.title}</h2>
            <p className="mx-auto mt-4 max-w-[440px] text-[15px] leading-relaxed text-text-secondary">
              Bu bölümü tek bir sade şemaya çevireyim. Ögelere dokunup açıklamasını okur, adım adım izler,
              sonra kendini denersin. Bir kez hazırlanır ve saklanır; sonra açmak ücretsiz.
            </p>
            <button type="button" disabled={busy !== null} onClick={() => void generate(cur)}
                    className="btn-lapis mt-7 inline-flex min-h-[48px] items-center gap-2 rounded-full px-6 text-[15px] font-semibold disabled:opacity-60">
              {busy === cur ? "Hazırlanıyor…" : <>Bu bölümü görsele çevir <span className="rounded-full bg-on-accent/15 px-2 py-0.5 text-xs">⚡1</span></>}
            </button>
            {busy === cur && <p className="mt-3 text-sm text-text-secondary">10–30 saniye sürebilir; sayfada kal.</p>}
            {genErr && <p role="alert" className="mt-4 text-sm text-danger">{genErr}</p>}
          </div>
        )}

        {data && data.ready && sec && visual && visual.type === "none" && (
          <div className="vs-in mx-auto max-w-[520px] px-5 py-12 text-center">
            <p className="eyebrow">Bölüm {cur + 1}</p>
            <h2 className="mt-2 font-heading text-[24px] leading-tight">{sec.title}</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-text-secondary">
              Bu bölüm için şema çıkarmadım: {visual.reason || "şemaya dökülecek bir yapı taşımıyor."}
            </p>
            <button type="button" disabled={busy !== null} onClick={() => void generate(cur, true)}
                    className="btn-vellum mt-6 min-h-[44px] rounded-full px-5 text-sm font-medium disabled:opacity-60">
              {busy === cur ? "Hazırlanıyor…" : "Yine de bir daha dene ⚡1"}
            </button>
            {genErr && <p role="alert" className="mt-4 text-sm text-danger">{genErr}</p>}
          </div>
        )}

        {data && data.ready && sec && visual && visual.type !== "none" && (
          <Scene key={`${docId}:${cur}:${visual.title || ""}`} visual={visual} sectionNo={cur + 1} sectionTitle={sec.title}
                 onGoPage={onGoPage} onAddNote={onAddNote}
                 onPdf={() => void exportPdf(false)} pdfBusy={pdfBusy}
                 footer={
                   <p className="mt-8 text-center text-xs text-text-secondary">
                     Şema bölümü iyi anlatmıyorsa{" "}
                     <button type="button" disabled={busy !== null} onClick={() => void generate(cur, true)}
                             className="min-h-[32px] font-medium text-accent-purple underline underline-offset-2 disabled:opacity-60">
                       {busy === cur ? "hazırlanıyor…" : "yeniden hazırla ⚡1"}
                     </button>
                     {readyN >= 2 && (
                       <span className="mt-1 block">
                         <button type="button" disabled={pdfBusy} onClick={() => void exportPdf(true)}
                                 className="min-h-[32px] font-medium text-accent-purple underline underline-offset-2 disabled:opacity-60">
                           {pdfBusy ? "PDF hazırlanıyor…" : `Hazır ${readyN} bölümü tek PDF olarak indir`}
                         </button>
                       </span>
                     )}
                     {genErr && <span role="alert" className="mt-2 block text-danger">{genErr}</span>}
                   </p>
                 } />
        )}
      </main>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ sahne */

type Mode = "free" | "steps" | "quiz";

function Scene({ visual, sectionNo, sectionTitle, onGoPage, onAddNote, onPdf, pdfBusy, footer }: {
  visual: Visual; sectionNo: number; sectionTitle: string;
  /** Bu bölümü PDF olarak indir */
  onPdf?: () => void;
  pdfBusy?: boolean;
  onGoPage?: (page: number) => void;
  onAddNote?: (n: { page: number | null; title: string; detail: string }) => Promise<boolean>;
  footer?: ReactNode;
}) {
  const nodes = useMemo(() => visual.nodes || [], [visual]);
  const center = visual.center;
  const kind = visual.type;
  const quiz = visual.quiz || [];

  const byId = useMemo(() => {
    const m: Record<string, El> = {};
    if (center) m[center.id] = center;
    for (const n of nodes) { m[n.id] = n; for (const it of n.items || []) m[it.id] = it; }
    return m;
  }, [center, nodes]);
  /** Adım sırası: (varsa) merkez, sonra ögeler; ağaçta alt maddeler grubuyla birlikte belirir */
  const order = useMemo(() => [...(center ? [center.id] : []), ...nodes.map((n) => n.id)], [center, nodes]);

  const [mode, setMode] = useState<Mode>("free");
  const [sel, setSel] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [qi, setQi] = useState(0);
  const [wrong, setWrong] = useState<string | null>(null);
  const [right, setRight] = useState<string | null>(null);
  const [missed, setMissed] = useState(false);
  const [score, setScore] = useState(0);
  const [added, setAdded] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const hot = mode === "steps" ? order[step] : mode === "free" ? sel : null;
  const quizDone = mode === "quiz" && qi >= quiz.length;

  const visible = useCallback((id: string) => mode !== "steps" || order.indexOf(top(id)) <= step, [mode, order, step]);
  const stateOf = useCallback((id: string) => {
    if (!visible(id)) return "hide";
    if (right === id) return "right";
    if (wrong === id) return "wrong";
    if (!hot) return "idle";
    if (id === hot) return "on";
    // seçili öge bir alt maddeyse grubu, grupsa alt maddeleri tam solmaz
    if (top(id) === top(hot) && (id === top(hot) || hot === top(hot))) return "near";
    return "dim";
  }, [visible, right, wrong, hot]);

  function tap(id: string) {
    if (mode === "steps") { const i = order.indexOf(top(id)); if (i >= 0 && i <= step) setStep(i); return; }
    if (mode === "quiz") {
      if (quizDone || right) return;
      if (id === quiz[qi].answer) {
        setRight(id);
        setWrong(null);
        if (!missed) setScore((s) => s + 1);
        timer.current = setTimeout(() => { setRight(null); setMissed(false); setQi((q) => q + 1); }, 950);
      } else {
        setMissed(true);
        setWrong(id);
        timer.current = setTimeout(() => setWrong(null), 380);
      }
      return;
    }
    setSel((s) => (s === id ? null : id));
  }

  function start(m: Mode) {
    if (timer.current) clearTimeout(timer.current);
    setMode(m); setSel(null); setStep(0); setQi(0); setScore(0); setMissed(false); setWrong(null); setRight(null);
  }

  const shown = hot ? byId[hot] : null;
  const label = (e: El) =>
    e.when ? e.when
      : e.tag ? e.tag
        : e.id === "c" ? (kind === "tree" ? "Ana kavram" : "Merkez")
          : kind === "flow" || kind === "cycle" ? `Adım ${order.indexOf(e.id) + 1}`
            : kind === "compare" ? "Ölçüt"
              : kind === "equation" ? "Terim"
                : e.id.includes(".") ? (byId[top(e.id)]?.title || "Alt madde")
                  : kind === "tree" ? "Grup"
                    : kind === "grid" ? `${order.indexOf(e.id) + 1} / ${nodes.length}` : "Öge";

  async function addNote(e: El) {
    if (!onAddNote || saving) return;
    setSaving(true);
    const detail = kind === "compare" && e.a && e.b && visual.sides
      ? `${e.detail}\n${visual.sides[0]}: ${e.a}\n${visual.sides[1]}: ${e.b}`.trim()
      : e.detail;
    const ok = await onAddNote({ page: e.page, title: e.title, detail });
    setSaving(false);
    if (ok) { setAdded((a) => ({ ...a, [e.id]: true })); toast("Notlarına eklendi"); }
    else toast.error("Not eklenemedi. Birkaç saniye sonra tekrar dene.");
  }


  return (
    <div className="vs-in mx-auto w-full max-w-[1260px] px-4 pt-6 sm:px-6">
      <div className="mx-auto max-w-[720px] text-center">
        <p className="eyebrow">Bölüm {sectionNo} · {sectionTitle}</p>
        <h2 className="mt-2 font-heading text-[26px] leading-tight sm:text-[30px]">{visual.title}</h2>
        {visual.summary && <p className="mx-auto mt-2 max-w-[560px] text-[15px] leading-relaxed text-text-secondary">{visual.summary}</p>}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        {mode === "free" ? (
          <>
            <button type="button" onClick={() => start("steps")}
                    className="btn-vellum min-h-[44px] rounded-full px-4 text-sm font-medium">Adım adım anlat</button>
            {quiz.length >= 2 && (
              <button type="button" onClick={() => start("quiz")}
                      className="btn-vellum min-h-[44px] rounded-full px-4 text-sm font-medium">Kendini dene</button>
            )}
            {onPdf && (
              <button type="button" disabled={pdfBusy} onClick={onPdf}
                      className="btn-vellum flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-sm font-medium disabled:opacity-60">
                <FileDown size={16} aria-hidden /> {pdfBusy ? "Hazırlanıyor…" : "PDF indir"}
              </button>
            )}
          </>
        ) : mode === "steps" ? (
          <>
            <button type="button" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))} aria-label="Önceki adım"
                    className="btn-vellum flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-40"><ChevronLeft size={18} aria-hidden /></button>
            <span className="min-w-[64px] text-center text-sm tabular-nums text-text-secondary">{step + 1} / {order.length}</span>
            {step < order.length - 1 ? (
              <button type="button" onClick={() => setStep((s) => Math.min(order.length - 1, s + 1))}
                      className="btn-lapis flex min-h-[44px] items-center gap-1 rounded-full pl-4 pr-3 text-sm font-semibold">
                İleri <ChevronRight size={18} aria-hidden />
              </button>
            ) : (
              <button type="button" onClick={() => start("free")}
                      className="btn-lapis min-h-[44px] rounded-full px-4 text-sm font-semibold">Bitir</button>
            )}
            <button type="button" onClick={() => start("free")}
                    className="min-h-[44px] rounded-full px-3 text-sm text-text-secondary hover:bg-surface-muted">Kapat</button>
          </>
        ) : (
          <button type="button" onClick={() => start("free")}
                  className="min-h-[44px] rounded-full px-3 text-sm text-text-secondary hover:bg-surface-muted">Şemaya dön</button>
        )}
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <figure className="rounded-[22px] border bg-surface p-4 shadow-[0_1px_2px_rgba(20,25,40,.05),0_10px_30px_-18px_rgba(20,25,40,.25)] sm:p-7">
          <Figure visual={visual} stateOf={stateOf} tap={tap} hot={hot} />
        </figure>

        <section aria-live="polite"
                 className={`rounded-[22px] border bg-surface p-5 lg:sticky lg:top-4 ${
                   shown || mode === "quiz" ? "sticky bottom-3 z-10 shadow-[0_10px_30px_-14px_rgba(20,25,40,.4)] lg:bottom-auto lg:shadow-none" : ""}`}>
          {mode === "quiz" ? (
            quizDone ? (
              <div className="text-center">
                <p className="eyebrow">Bitti</p>
                <p className="mt-2 font-heading text-[22px] leading-snug">
                  {quiz.length} sorunun {score}{"'"}ini ilk denemede bildin.
                </p>
                <p className="mt-2 text-sm text-text-secondary">
                  {score === quiz.length ? "Bu şema sende oturmuş." : "Takıldığın ögelere dokunup açıklamasını bir daha oku."}
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  <button type="button" onClick={() => start("quiz")}
                          className="btn-vellum flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-sm font-medium">
                    <RotateCcw size={15} aria-hidden /> Tekrar
                  </button>
                  <button type="button" onClick={() => start("free")}
                          className="btn-lapis min-h-[44px] rounded-full px-4 text-sm font-semibold">Şemaya dön</button>
                </div>
              </div>
            ) : (
              <div>
                <p className="eyebrow">Soru {qi + 1} / {quiz.length}</p>
                <p className="mt-2 font-heading text-[20px] leading-snug">{quiz[qi].q}</p>
                <p className={`mt-3 text-sm ${right ? "text-success" : missed ? "text-danger" : "text-text-secondary"}`}>
                  {right ? "Doğru." : missed ? "Değil; bir daha dene." : "Şemada doğru ögeye dokun."}
                </p>
              </div>
            )
          ) : shown ? (
            <div key={shown.id} className="vs-in">
              <p className="eyebrow">{label(shown)}</p>
              <h3 className="mt-1.5 font-heading text-[22px] leading-snug">{shown.title}</h3>
              {(shown.detail || shown.short) && <p className="mt-2 text-[15px] leading-relaxed">{shown.detail || shown.short}</p>}
              {shown.link && (kind === "flow" || kind === "cycle" || kind === "hub") && (
                <p className="mt-2 text-sm italic text-text-secondary">
                  {kind === "hub" ? "Merkezle ilişkisi" : "Sonraki adıma"}: {shown.link}
                </p>
              )}
              {kind === "compare" && shown.a && shown.b && visual.sides && (
                <dl className="mt-3 space-y-1.5 text-sm">
                  <div><dt className="inline font-semibold text-accent-purple">{visual.sides[0]}: </dt><dd className="inline">{shown.a}</dd></div>
                  <div><dt className="inline font-semibold text-accent-teal">{visual.sides[1]}: </dt><dd className="inline">{shown.b}</dd></div>
                </dl>
              )}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {shown.page && onGoPage && (
                  <button type="button" onClick={() => onGoPage(shown.page as number)}
                          className="btn-vellum min-h-[44px] rounded-full px-4 text-sm font-medium">
                    Kaynakta gör · s. {shown.page}
                  </button>
                )}
                {onAddNote && (added[shown.id] ? (
                  <span className="flex min-h-[44px] items-center gap-1.5 px-2 text-sm text-success"><Check size={16} aria-hidden /> Notlarında</span>
                ) : (
                  <button type="button" disabled={saving} onClick={() => void addNote(shown)}
                          className="flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-medium text-accent-purple hover:bg-accent-soft disabled:opacity-60">
                    <Plus size={16} aria-hidden /> {saving ? "Ekleniyor…" : "Notlarıma ekle"}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-[15px] leading-relaxed text-text-secondary">
              Bir ögeye dokun: ne olduğunu ve kaynağın hangi sayfasında geçtiğini burada görürsün.
            </p>
          )}
        </section>
      </div>
      {visual.takeaway && mode !== "quiz" && (
        <p className="mx-auto mt-5 flex max-w-[760px] items-start gap-3 rounded-2xl bg-accent-soft px-4 py-3 text-[15px] leading-relaxed">
          <Lightbulb size={18} aria-hidden className="mt-0.5 shrink-0 text-accent-purple" />
          <span><span className="font-semibold text-accent-purple">Akılda tut: </span>{visual.takeaway}</span>
        </p>
      )}
      {footer}
    </div>
  );
}
