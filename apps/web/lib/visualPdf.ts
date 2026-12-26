/**
 * Görsel anlatım → PDF (A4, yazdırılabilir).
 *
 * Her bölüm: başlık + özet, şema, ögelerin açıklamaları (sayfa atıflı) ve "Kendini dene" soruları.
 * Sayfalar canvas'a çizilip pdf-lib ile PDF'e konur: pdf-lib'in gömülü yazı tipleri Türkçe harfleri
 * (ş, ğ, ı, İ) taşımadığı için metin tarayıcının yazı tipleriyle çizilir. Dosya cihazda üretilir.
 * Bellek: her sayfa bitince hemen JPEG'e çevrilir ve canvas bırakılır (iPad'de çok sayfada şişmesin).
 */
import { canvasBlob } from "@/lib/tools/util";

export type El = {
  id: string; title: string; detail: string; page: number | null;
  /** kutunun içinde görünen tek satır */
  short?: string;
  /** simge anahtarı (components/visual/icons) */
  icon?: string;
  tag?: string; link?: string;
  /** zaman çizgisi: tarih / dönem */
  when?: string;
  /** özdeşlik: bu terimin önündeki işlem (=, +, −, ×, ÷) */
  op?: string;
  a?: string; b?: string; items?: El[];
};
export type Kind = "flow" | "cycle" | "hub" | "tree" | "compare" | "timeline" | "grid" | "equation" | "none";
export type Visual = {
  type: Kind; title?: string; summary?: string; reason?: string;
  /** akılda kalması gereken tek cümle */
  takeaway?: string;
  center?: El; nodes?: El[]; sides?: string[]; cyclic?: boolean;
  quiz?: { q: string; answer: string }[];
};
export type PdfSection = { no: number; title: string; visual: Visual };

const W = 595, H = 842, M = 46, CW = W - 2 * M;
/** İçeriğin inebileceği en alt nokta (altında alt bilgi satırı var) */
const BOTTOM = H - M - 6;
const SCALE = 2.5;
const C = {
  ink: "#1B2233", ink2: "#5B6172", pu: "#5A48D8", puS: "#EEECFB", hair: "#DDD8CE",
  muted: "#F6F4EF", teal: "#17756B", tealS: "#E2F2EF", white: "#FFFFFF",
};

type Ctx = CanvasRenderingContext2D;
type Fonts = { head: string; body: string };
type Box = { h: number; draw: (ctx: Ctx, x: number, y: number) => void };

function families(): Fonts {
  let head = "", body = "";
  try {
    const cs = getComputedStyle(document.body);
    head = cs.getPropertyValue("--font-heading").trim();
    body = cs.getPropertyValue("--font-body").trim();
  } catch { /* yazı tipi değişkeni yok: yedeklere düş */ }
  return {
    head: `${head ? head + ", " : ""}Georgia, "Times New Roman", serif`,
    body: `${body ? body + ", " : ""}system-ui, -apple-system, "Segoe UI", Arial, sans-serif`,
  };
}

function font(ctx: Ctx, F: Fonts, kind: "h" | "b", px: number, weight = 400, italic = false) {
  ctx.font = `${italic ? "italic " : ""}${weight} ${px}px ${kind === "h" ? F.head : F.body}`;
}

/** Satıra böl (yazı tipi önceden ayarlanmış olmalı); sığmayan tek kelime harften bölünür */
function wrap(ctx: Ctx, text: string, maxW: number): string[] {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (let w of words) {
    while (w.length > 1 && ctx.measureText(w).width > maxW) {
      let k = w.length - 1;
      while (k > 1 && ctx.measureText(w.slice(0, k)).width > maxW) k--;
      if (cur) { lines.push(cur); cur = ""; }
      lines.push(w.slice(0, k));
      w = w.slice(k);
    }
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width <= maxW) cur = t;
    else { if (cur) lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines.length ? lines : [""];
}

/** Harf aralıklı BÜYÜK etiket (canvas letterSpacing her tarayıcıda yok) */
function spacedWidth(ctx: Ctx, text: string, ls: number): number {
  let w = 0;
  for (const ch of text) w += ctx.measureText(ch).width + ls;
  return Math.max(0, w - ls);
}
function spaced(ctx: Ctx, text: string, x: number, y: number, ls: number, align: "left" | "center" = "left") {
  let cx = align === "center" ? x - spacedWidth(ctx, text, ls) / 2 : x;
  const prev = ctx.textAlign;
  ctx.textAlign = "left";
  for (const ch of text) { ctx.fillText(ch, cx, y); cx += ctx.measureText(ch).width + ls; }
  ctx.textAlign = prev;
}
function fitSpaced(ctx: Ctx, text: string, ls: number, maxW: number): string {
  if (spacedWidth(ctx, text, ls) <= maxW) return text;
  let t = text;
  while (t.length > 4 && spacedWidth(ctx, t + "…", ls) > maxW) t = t.slice(0, -1);
  return t.trimEnd() + "…";
}
const up = (s: string) => s.toLocaleUpperCase("tr-TR");

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}
function panel(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 0.8; ctx.stroke(); }
}
function arrowHead(ctx: Ctx, x: number, y: number, dir: "right" | "down") {
  ctx.beginPath();
  if (dir === "right") { ctx.moveTo(x - 5, y - 3.2); ctx.lineTo(x, y); ctx.lineTo(x - 5, y + 3.2); }
  else { ctx.moveTo(x - 3.2, y - 5); ctx.lineTo(x, y); ctx.lineTo(x + 3.2, y - 5); }
  ctx.stroke();
}

/* ------------------------------------------------------------------ şema kutuları */

function nodeBox(ctx: Ctx, F: Fonts, el: El, w: number, o: { num?: number; lead?: string; big?: boolean; center?: boolean } = {}): Box {
  const padX = 10, padY = 7;
  const tx = padX + (o.num !== undefined ? 25 : 0);
  const tw = w - tx - padX;
  const px = o.big ? 13 : 11.5, lh = o.big ? 16 : 14.5;
  font(ctx, F, "h", px, 500);
  const lines = wrap(ctx, el.title, tw);
  font(ctx, F, "b", 8.6, 400);
  const shorts = el.short ? wrap(ctx, el.short, tw) : [];
  const leadH = o.lead ? 10.5 : 0;
  const shortH = shorts.length ? shorts.length * 11 + 2 : 0;
  const tagH = el.tag ? 10.5 : 0;
  const inner = leadH + lines.length * lh + shortH + tagH;
  const h = Math.max(o.num !== undefined ? 34 : 30, inner + padY * 2);
  return {
    h,
    draw(c, x, y) {
      panel(c, x, y, w, h, 10, C.white, C.hair);
      if (o.num !== undefined) {
        c.beginPath(); c.arc(x + padX + 9, y + h / 2, 9, 0, Math.PI * 2); c.fillStyle = C.puS; c.fill();
        font(c, F, "b", 9, 600); c.fillStyle = C.pu; c.textAlign = "center";
        c.fillText(String(o.num), x + padX + 9, y + h / 2 + 3.2); c.textAlign = "left";
      }
      const ax = o.center ? x + w / 2 : x + tx;
      c.textAlign = o.center ? "center" : "left";
      let ty = y + (h - inner) / 2;
      if (leadH) { font(c, F, "b", 8, 400, true); c.fillStyle = C.pu; c.fillText(o.lead || "", ax, ty + 7.5); ty += leadH; }
      font(c, F, "h", px, 500); c.fillStyle = C.ink;
      for (const ln of lines) { c.fillText(ln, ax, ty + lh * 0.76); ty += lh; }
      if (shorts.length) {
        font(c, F, "b", 8.6, 400); c.fillStyle = C.ink2; ty += 1;
        for (const ln of shorts) { c.fillText(ln, ax, ty + 8.4); ty += 11; }
        ty += 1;
      }
      c.textAlign = "left";
      if (tagH) {
        font(c, F, "b", 6.8, 600); c.fillStyle = C.ink2;
        const t = fitSpaced(c, up(el.tag || ""), 0.7, tw);
        spaced(c, t, ax, ty + 8, 0.7, o.center ? "center" : "left");
      }
    },
  };
}

function groupBox(ctx: Ctx, F: Fonts, el: El, w: number): Box {
  const pad = 7, tw = w - pad * 2 - 8;
  font(ctx, F, "h", 11.5, 500);
  const head = wrap(ctx, el.title, tw);
  const headH = head.length * 14.5 + 5;
  font(ctx, F, "b", 9.5, 400);
  const items = (el.items || []).map((it) => { const ls = wrap(ctx, it.title, tw - 8); return { ls, h: Math.max(20, ls.length * 12 + 8) }; });
  const h = pad * 2 + headH + items.reduce((s, i) => s + i.h + 5, 0) - (items.length ? 5 : 3);
  return {
    h,
    draw(c, x, y) {
      panel(c, x, y, w, h, 11, C.muted, C.hair);
      let ty = y + pad;
      font(c, F, "h", 11.5, 500); c.fillStyle = C.ink;
      for (const ln of head) { c.fillText(ln, x + pad + 4, ty + 11.5); ty += 14.5; }
      ty += 5;
      for (const it of items) {
        panel(c, x + pad, ty, w - pad * 2, it.h, 10, C.white, C.hair);
        font(c, F, "b", 9.5, 400); c.fillStyle = C.ink;
        let ly = ty + (it.h - it.ls.length * 12) / 2;
        for (const ln of it.ls) { c.fillText(ln, x + pad + 9, ly + 9.2); ly += 12; }
        ty += it.h + 5;
      }
    },
  };
}

function flowFig(ctx: Ctx, F: Fonts, v: Visual, w: number): Box {
  const nodes = v.nodes || [];
  const bw = Math.min(310, w), x0 = (w - bw) / 2, gap = 24;
  const boxes = nodes.map((n, i) => nodeBox(ctx, F, n, bw, { num: i + 1, lead: n.when }));
  const cyclic = !!v.cyclic || v.type === "cycle";
  const h = boxes.reduce((s, b) => s + b.h, 0) + gap * Math.max(0, boxes.length - 1) + (cyclic ? 20 : 0);
  return {
    h,
    draw(c, x, y) {
      let ty = y;
      const cx = x + x0 + bw / 2;
      boxes.forEach((b, i) => {
        if (i > 0) {
          c.strokeStyle = C.pu; c.globalAlpha = 0.65; c.lineWidth = 1; c.lineCap = "round"; c.lineJoin = "round";
          c.beginPath(); c.moveTo(cx, ty - gap + 4); c.lineTo(cx, ty - 4); c.stroke();
          arrowHead(c, cx, ty - 3.5, "down");
          c.globalAlpha = 1;
          const link = nodes[i - 1].link;
          if (link) { font(c, F, "b", 8, 400, true); c.fillStyle = C.ink2; c.fillText(link, cx + 9, ty - gap / 2 + 2.5); }
        }
        b.draw(c, x + x0, ty);
        ty += b.h + gap;
      });
      if (cyclic) {
        font(c, F, "b", 8, 400, true); c.fillStyle = C.ink2; c.textAlign = "center";
        c.fillText("Son adımdan sonra döngü başa döner", cx, y + h - 4); c.textAlign = "left";
      }
    },
  };
}

function branchFig(ctx: Ctx, F: Fonts, v: Visual, w: number, tree: boolean): Box {
  const nodes = v.nodes || [];
  const center = v.center as El;
  const cW = Math.min(140, w * 0.3), gapX = 62;
  const nW = Math.min(tree ? 290 : 250, w - cW - gapX);
  const x0 = (w - (cW + gapX + nW)) / 2, gapY = 9;
  const cb = nodeBox(ctx, F, center, cW, { big: true, center: true });
  const boxes = nodes.map((n) => (tree ? groupBox(ctx, F, n, nW) : nodeBox(ctx, F, n, nW, { lead: n.link })));
  const colH = boxes.reduce((s, b) => s + b.h, 0) + gapY * Math.max(0, boxes.length - 1);
  const h = Math.max(colH, cb.h);
  return {
    h,
    draw(c, x, y) {
      const cy = y + h / 2, cx2 = x + x0 + cW, nx = x + x0 + cW + gapX;
      let ty = y + (h - colH) / 2;
      const tops = boxes.map((b) => { const t = ty; ty += b.h + gapY; return t; });
      c.strokeStyle = C.pu; c.globalAlpha = 0.6; c.lineWidth = 1; c.lineCap = "round"; c.lineJoin = "round";
      boxes.forEach((b, i) => {
        const my = tops[i] + b.h / 2, ex = nx - 3, mx = (cx2 + ex) / 2;
        c.beginPath(); c.moveTo(cx2, cy); c.bezierCurveTo(mx, cy, mx, my, ex, my); c.stroke();
        arrowHead(c, ex, my, "right");
      });
      c.globalAlpha = 1;
      cb.draw(c, x + x0, cy - cb.h / 2);
      boxes.forEach((b, i) => b.draw(c, nx, tops[i]));
    },
  };
}

function compareFig(ctx: Ctx, F: Fonts, v: Visual, w: number): Box {
  const nodes = v.nodes || [];
  const sides = v.sides || ["", ""];
  const cw = Math.min(470, w), x0 = (w - cw) / 2, colW = (cw - 8) / 2;
  font(ctx, F, "h", 12, 500);
  const hs = sides.map((s) => wrap(ctx, s, colW - 18));
  const headH = Math.max(hs[0].length, hs[1].length) * 15 + 13;
  font(ctx, F, "b", 9.5, 400);
  const rows = nodes.map((n) => {
    const a = wrap(ctx, n.a || "", colW - 26), b = wrap(ctx, n.b || "", colW - 26);
    const cellH = Math.max(a.length, b.length) * 12.5 + 10;
    return { n, a, b, cellH, h: 6 + 13 + cellH + 7 };
  });
  const h = headH + rows.reduce((s, r) => s + 6 + r.h, 0);
  return {
    h,
    draw(c, x, y) {
      const lx = x + x0, rx = x + x0 + colW + 8;
      panel(c, lx, y, colW, headH, 9, C.puS);
      panel(c, rx, y, colW, headH, 9, C.tealS);
      font(c, F, "h", 12, 500); c.textAlign = "center";
      [hs[0], hs[1]].forEach((ls, k) => {
        c.fillStyle = k ? C.teal : C.pu;
        let ty = y + (headH - ls.length * 15) / 2;
        for (const ln of ls) { c.fillText(ln, (k ? rx : lx) + colW / 2, ty + 11.5); ty += 15; }
      });
      c.textAlign = "left";
      let ty = y + headH + 6;
      for (const r of rows) {
        panel(c, lx, ty, cw, r.h, 11, C.white, C.hair);
        font(c, F, "b", 6.8, 600); c.fillStyle = C.ink2;
        spaced(c, fitSpaced(c, up(r.n.title), 0.8, cw - 24), lx + cw / 2, ty + 14.5, 0.8, "center");
        const cy = ty + 6 + 13;
        panel(c, lx + 6, cy, colW - 5, r.cellH, 7, C.puS);
        panel(c, rx + 1, cy, colW - 7, r.cellH, 7, C.tealS);
        font(c, F, "b", 9.5, 400); c.fillStyle = C.ink;
        let ly = cy + 5; for (const ln of r.a) { c.fillText(ln, lx + 14, ly + 9.5); ly += 12.5; }
        ly = cy + 5; for (const ln of r.b) { c.fillText(ln, rx + 9, ly + 9.5); ly += 12.5; }
        ty += r.h + 6;
      }
    },
  };
}

function gridFig(ctx: Ctx, F: Fonts, v: Visual, w: number): Box {
  const nodes = v.nodes || [];
  const cols = nodes.length <= 4 ? 2 : 3, gap = 8;
  const colW = (w - gap * (cols - 1)) / cols;
  const boxes = nodes.map((n, i) => nodeBox(ctx, F, n, colW, { num: i + 1 }));
  const rows: number[] = [];
  boxes.forEach((b, i) => { const r = Math.floor(i / cols); rows[r] = Math.max(rows[r] || 0, b.h); });
  const h = rows.reduce((s, r) => s + r, 0) + gap * Math.max(0, rows.length - 1);
  return {
    h,
    draw(c, x, y) {
      let ty = y;
      rows.forEach((rh, r) => {
        for (let k = 0; k < cols; k++) {
          const b = boxes[r * cols + k];
          if (b) b.draw(c, x + k * (colW + gap), ty + (rh - b.h) / 2);
        }
        ty += rh + gap;
      });
    },
  };
}

function equationFig(ctx: Ctx, F: Fonts, v: Visual, w: number): Box {
  const nodes = v.nodes || [];
  const n = nodes.length, opW = 22;
  const bw = Math.min(140, (w - opW * (n - 1)) / n);
  const x0 = (w - (bw * n + opW * (n - 1))) / 2;
  const boxes = nodes.map((nd) => nodeBox(ctx, F, nd, bw, { center: true }));
  const h = Math.max(...boxes.map((b) => b.h));
  return {
    h,
    draw(c, x, y) {
      boxes.forEach((b, i) => {
        const bx = x + x0 + i * (bw + opW);
        if (i > 0) {
          font(c, F, "h", 20, 500); c.fillStyle = C.pu; c.textAlign = "center";
          c.fillText(nodes[i].op || "+", bx - opW / 2, y + h / 2 + 6.5); c.textAlign = "left";
        }
        b.draw(c, bx, y + (h - b.h) / 2);
      });
    },
  };
}

function figure(ctx: Ctx, F: Fonts, v: Visual, w: number): Box | null {
  if (!v.nodes?.length) return null;
  if (v.type === "flow" || v.type === "cycle" || v.type === "timeline") return flowFig(ctx, F, v, w);
  if ((v.type === "hub" || v.type === "tree") && v.center) return branchFig(ctx, F, v, w, v.type === "tree");
  if (v.type === "compare") return compareFig(ctx, F, v, w);
  if (v.type === "equation") return equationFig(ctx, F, v, w);
  if (v.type === "grid") return gridFig(ctx, F, v, w);
  return null;
}

/* ------------------------------------------------------------------ metin blokları */

function explainBox(ctx: Ctx, F: Fonts, el: El, indent: number, extra: string[] = []): Box {
  const x0 = indent + 12, tw = CW - x0;
  const pageW = el.page ? 34 : 0;
  font(ctx, F, "b", 10.5, 600);
  const head = wrap(ctx, (el.when ? `${el.when}  ·  ` : "") + el.title + (el.tag ? `  ·  ${el.tag}` : ""), tw - pageW);
  font(ctx, F, "b", 10, 400);
  const text = el.detail || el.short || "";
  const body = [...extra.flatMap((t) => wrap(ctx, t, tw)), ...(text ? wrap(ctx, text, tw) : [])];
  const h = head.length * 14 + body.length * 14 + 8;
  return {
    h,
    draw(c, x, y) {
      c.beginPath(); c.arc(x + indent + 3, y + 7.5, 2.1, 0, Math.PI * 2); c.fillStyle = C.pu; c.fill();
      font(c, F, "b", 10.5, 600); c.fillStyle = C.ink;
      let ty = y;
      for (const ln of head) { c.fillText(ln, x + x0, ty + 11); ty += 14; }
      if (el.page) {
        font(c, F, "b", 8.5, 500); c.fillStyle = C.pu; c.textAlign = "right";
        c.fillText(`s. ${el.page}`, x + CW, y + 11); c.textAlign = "left";
      }
      font(c, F, "b", 10, 400); c.fillStyle = C.ink2;
      for (const ln of body) { c.fillText(ln, x + x0, ty + 10.5); ty += 14; }
    },
  };
}

function labelBox(ctx: Ctx, F: Fonts, text: string): Box {
  return {
    h: 20,
    draw(c, x, y) {
      font(c, F, "b", 7.6, 600); c.fillStyle = C.pu;
      spaced(c, up(text), x, y + 11, 1.1);
      c.strokeStyle = C.hair; c.lineWidth = 0.6;
      const tw = spacedWidth(c, up(text), 1.1);
      c.beginPath(); c.moveTo(x + tw + 8, y + 8.5); c.lineTo(x + CW, y + 8.5); c.stroke();
    },
  };
}

function paraBox(ctx: Ctx, F: Fonts, text: string, px: number, lh: number, color: string, o: { kind?: "h" | "b"; weight?: number; after?: number } = {}): Box {
  font(ctx, F, o.kind || "b", px, o.weight || 400);
  const lines = wrap(ctx, text, CW);
  return {
    h: lines.length * lh + (o.after || 0),
    draw(c, x, y) {
      font(c, F, o.kind || "b", px, o.weight || 400); c.fillStyle = color;
      let ty = y;
      for (const ln of lines) { c.fillText(ln, x, ty + lh * 0.76); ty += lh; }
    },
  };
}

/* ------------------------------------------------------------------ sayfalama */

/**
 * Bölümleri A4 sayfalara çizer; her biten sayfa `sink`e verilir (sink canvas'ı işleyip bırakabilir).
 * Dönen değer: sayfa sayısı.
 */
export async function renderVisualPages(
  docTitle: string, sections: PdfSection[], sink: (c: HTMLCanvasElement, pageNo: number) => Promise<void>,
): Promise<number> {
  const F = families();
  try {
    await Promise.all([
      document.fonts.load(`500 22px ${F.head}`), document.fonts.load(`400 10px ${F.body}`),
      document.fonts.load(`600 10px ${F.body}`), document.fonts.load(`italic 400 8px ${F.body}`),
    ]);
  } catch { /* yazı tipi yüklenemedi: yedekle çizilir */ }

  let canvas: HTMLCanvasElement | null = null;
  let ctx = null as unknown as Ctx;
  let y = M, pageNo = 0;

  async function flush() {
    if (!canvas) return;
    // alt bilgi
    font(ctx, F, "b", 7.6, 400); ctx.fillStyle = C.ink2; ctx.textAlign = "left";
    let t = docTitle;
    while (t.length > 8 && ctx.measureText(`${t}…  ·  Görsel anlatım`).width > CW - 40) t = t.slice(0, -1);
    ctx.fillText(`${t === docTitle ? t : t.trimEnd() + "…"}  ·  Görsel anlatım`, M, H - M + 14);
    ctx.textAlign = "right"; ctx.fillText(String(pageNo), W - M, H - M + 14); ctx.textAlign = "left";
    const done = canvas;
    canvas = null;
    await sink(done, pageNo);
  }
  async function newPage() {
    await flush();
    canvas = document.createElement("canvas");
    canvas.width = Math.round(W * SCALE); canvas.height = Math.round(H * SCALE);
    const c = canvas.getContext("2d");
    if (!c) throw new Error("Sayfa çizilemedi.");
    ctx = c;
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = C.white; ctx.fillRect(0, 0, W, H);
    ctx.textBaseline = "alphabetic";
    y = M; pageNo += 1;
  }
  async function put(b: Box, gapAfter = 0, x = M) {
    if (y + b.h > BOTTOM && y > M) await newPage();
    b.draw(ctx, x, y);
    y += b.h + gapAfter;
  }

  for (const s of sections) {
    const v = s.visual;
    await newPage();
    // başlık
    font(ctx, F, "b", 7.6, 600); ctx.fillStyle = C.pu;
    spaced(ctx, fitSpaced(ctx, up(`Bölüm ${s.no} · ${s.title}`), 1.1, CW), M, y + 8, 1.1);
    y += 20;
    await put(paraBox(ctx, F, v.title || s.title, 22, 27, C.ink, { kind: "h", weight: 500, after: 5 }));
    if (v.summary) await put(paraBox(ctx, F, v.summary, 10.5, 15.5, C.ink2, { after: 4 }));
    y += 10;

    // şema (kart içinde)
    const fig = figure(ctx, F, v, CW - 36);
    if (fig) {
      const card: Box = {
        h: fig.h + 36,
        draw(c, x, yy) { panel(c, x, yy, CW, fig.h + 36, 15, C.white, C.hair); fig.draw(c, x + 18, yy + 18); },
      };
      await put(card, v.takeaway ? 12 : 20);
    }
    if (v.takeaway) await put(paraBox(ctx, F, `Akılda tut:  ${v.takeaway}`, 10.5, 15.5, C.pu, { weight: 500, after: 0 }), 18);

    // açıklamalar
    const nodes = v.nodes || [];
    if (v.center || nodes.length) {
      // etiket tek başına sayfa sonunda kalmasın
      if (y + 20 + 50 > BOTTOM) await newPage();
      await put(labelBox(ctx, F, "Açıklamalar"), 4);
      if (v.center) await put(explainBox(ctx, F, v.center, 0));
      for (const n of nodes) {
        const extra = v.type === "compare" && v.sides && n.a && n.b
          ? [`${v.sides[0]}: ${n.a}`, `${v.sides[1]}: ${n.b}`] : [];
        await put(explainBox(ctx, F, n, 0, extra));
        for (const it of n.items || []) await put(explainBox(ctx, F, it, 14));
      }
    }

    // kendini dene
    const quiz = v.quiz || [];
    if (quiz.length) {
      const byId: Record<string, string> = {};
      if (v.center) byId[v.center.id] = v.center.title;
      for (const n of nodes) { byId[n.id] = n.title; for (const it of n.items || []) byId[it.id] = it.title; }
      y += 8;
      if (y + 20 + 40 > BOTTOM) await newPage();
      await put(labelBox(ctx, F, "Kendini dene"), 4);
      for (let i = 0; i < quiz.length; i++) await put(paraBox(ctx, F, `${i + 1}. ${quiz[i].q}`, 10, 14.5, C.ink, { after: 3 }));
      const answers = quiz.map((q, i) => `${i + 1}. ${byId[q.answer] || "—"}`).join("   ·   ");
      y += 3;
      await put(paraBox(ctx, F, `Cevaplar:  ${answers}`, 8, 12, C.ink2));
    }
  }
  await flush();
  return pageNo;
}

/** Bölümleri tek PDF dosyasına çevirir. */
export async function visualsToPdf(docTitle: string, sections: PdfSection[]): Promise<Blob> {
  const usable = sections.filter((s) => s.visual && s.visual.type !== "none" && s.visual.nodes?.length);
  if (!usable.length) throw new Error("PDF'e konacak hazır şema yok.");
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${docTitle} · Görsel anlatım`);
  pdf.setCreator("TY PDF");
  await renderVisualPages(docTitle, usable, async (c) => {
    // JPEG: pdf-lib olduğu gibi gömer (PNG'yi çözüp yeniden sıkıştırması sayfa başına saniyeler alıyordu)
    const bytes = new Uint8Array(await (await canvasBlob(c, "image/jpeg", 0.9)).arrayBuffer());
    c.width = 0; c.height = 0;   // belleği hemen bırak
    const img = await pdf.embedJpg(bytes);
    pdf.addPage([595.28, 841.89]).drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
  });
  const out = await pdf.save();
  return new Blob([out as unknown as BlobPart], { type: "application/pdf" });
}

/** Dosya adı için güvenli başlık */
export function pdfFileName(docTitle: string, sectionNo?: number): string {
  const t = docTitle.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Kaynak";
  return `${t} - Görsel anlatım${sectionNo ? ` - Bölüm ${sectionNo}` : ""}.pdf`;
}
