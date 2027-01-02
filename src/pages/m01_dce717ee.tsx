import {
  Page, Section, Grid, Text, Toggle, Button, Rows, Table, Callout, Segmented,
  useState, useEffect, useRef, useMemo, useGrokTheme,
} from "grok/canvas";
import type { CSSProperties, ChangeEvent, ReactNode } from "grok/canvas";
import { renderPolysZBuffer, smoothWheelZoom, type ZPoly } from "../render3d";

type V3 = [number, number, number];
type V2 = [number, number];
type ViewId = "iso" | "pr" | "po" | "ps";

interface Angles { g: number; a: number; kr: number; krp: number; lam: number }

interface Face {
  pts: V3[];
  fill: string;
  alpha: number;
  stroke: string;
  sw: number;
  bias: number;
  hatch?: boolean;
  dash?: boolean;
  n?: V3;
  moved?: boolean;
  noCull?: boolean;
  base?: [number, number, number];
  edge?: boolean;
  metal?: "matte" | "shiny" | "shoulder";
  streak?: number;
}
interface Label3 { p: V3; text: string; color: string; dx: number; dy: number; size?: number }
interface Cam { yaw: number; pitch: number; zoom: number }
interface ToolModel {
  faces: Face[];
  T: V3; L: V3; R: V3; M: V3;
  u: V3; nIn: V3;
  kr: number; krp: number; lam: number; g: number; a: number;
}

const D2R = Math.PI / 180;
const DEFAULTS: Angles = { g: 15, a: 8, kr: 75, krp: 15, lam: 5 };
const PRESETS: { label: string; v: Angles }[] = [
  { label: "标准精车", v: { g: 15, a: 10, kr: 75, krp: 8, lam: 5 } },
  { label: "强力粗车", v: { g: -5, a: 6, kr: 60, krp: 12, lam: -6 } },
  { label: "细长轴防振", v: { g: 18, a: 8, kr: 90, krp: 10, lam: 3 } },
];

const C = {
  bg: "#0a1424",
  grid: "rgba(120, 160, 210, 0.10)",
  edgeMain: "#ffd166",
  edgeMinor: "#ff9f6b",
  pr: "#22d3ee",
  ps: "#fbbf24",
  po: "#34d399",
  tip: "#ffffff",
  m: "#ff5d8f",
  work: "#7aa2ff",
  text: "#e6eefb",
  dim: "#9fb3d1",
  gamma: "#34d399",
  alpha: "#f472b6",
  beta: "#c4b5fd",
  kappa: "#22d3ee",
  kappap: "#fbbf24",
  eps: "#fb923c",
  lambda: "#a3e635",
};

const STEEL: [number, number, number] = [118, 138, 170];
const CARBIDE: [number, number, number] = [206, 214, 196];
const CARBIDE_FLANK: [number, number, number] = [176, 190, 178];
const SECTION: [number, number, number] = [36, 150, 112];

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mid = (a: V3, b: V3): V3 => mul(add(a, b), 0.5);
const lerp = (a: V3, b: V3, t: number): V3 => add(a, mul(sub(b, a), t));
const vlen = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const fmtDeg = (v: number): string => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(0) + "°";
const plainDeg = (v: number): string => v.toFixed(0) + "°";

// ---------- convex half-space solid ----------
interface HPlane { n: V3; d: number; tag: string; base: [number, number, number] }
interface SolidFace { pts: V3[]; n: V3; tag: string; base: [number, number, number] }

const EPS = 1e-7;

function cleanPoly(pts: V3[]): V3[] {
  const out: V3[] = [];
  for (const p of pts) {
    if (out.length === 0 || vlen(sub(p, out[out.length - 1])) > 1e-6) out.push(p);
  }
  if (out.length > 1 && vlen(sub(out[0], out[out.length - 1])) < 1e-6) out.pop();
  return out;
}

function boxSolid(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, base: [number, number, number], tagPrefix: string): SolidFace[] {
  const p = (x: number, y: number, z: number): V3 => [x, y, z];
  const mk = (pts: V3[], n: V3, tag: string): SolidFace => ({ pts, n, tag: tagPrefix + tag, base });
  return [
    mk([p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), p(x1, y0, z1)], [1, 0, 0], "right"),
    mk([p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)], [-1, 0, 0], "left"),
    mk([p(x0, y1, z0), p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0)], [0, 1, 0], "front"),
    mk([p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)], [0, -1, 0], "back"),
    mk([p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)], [0, 0, 1], "top"),
    mk([p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), p(x1, y0, z0)], [0, 0, -1], "bottom"),
  ];
}

// Clip a convex solid by the half-space dot(n, p) <= d. Caps the cut with a new planar face.
function clipSolid(faces: SolidFace[], pl: HPlane): SolidFace[] {
  const out: SolidFace[] = [];
  const cap: V3[] = [];
  const sd = (p: V3): number => dot(pl.n, p) - pl.d;
  for (const f of faces) {
    const poly = f.pts;
    const res: V3[] = [];
    const N = poly.length;
    for (let i = 0; i < N; i++) {
      const a = poly[i], b = poly[(i + 1) % N];
      const sa = sd(a), sb = sd(b);
      const ain = sa <= EPS, bin = sb <= EPS;
      if (ain) res.push(a);
      if (ain !== bin) {
        const t = sa / (sa - sb);
        const q = lerp(a, b, t);
        res.push(q);
        cap.push(q);
      } else if (Math.abs(sa) <= EPS) {
        cap.push(a);
      }
    }
    const cleaned = cleanPoly(res);
    if (cleaned.length >= 3) out.push({ ...f, pts: cleaned });
  }
  const uniq: V3[] = [];
  for (const c of cap) if (uniq.every((q) => vlen(sub(c, q)) > 1e-5)) uniq.push(c);
  if (uniq.length >= 3) {
    const cen = mul(uniq.reduce((acc, p) => add(acc, p), [0, 0, 0] as V3), 1 / uniq.length);
    const n = norm(pl.n);
    const helper: V3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const uu = norm(cross(helper, n));
    const vv = cross(n, uu);
    const ang = (p: V3): number => Math.atan2(dot(sub(p, cen), vv), dot(sub(p, cen), uu));
    const ordered = uniq.slice().sort((p, q) => ang(p) - ang(q));
    out.push({ pts: ordered, n, tag: pl.tag, base: pl.base });
  }
  return out;
}

function planeThrough(p0: V3, dir1: V3, dir2: V3, outwardHint: V3, tag: string, base: [number, number, number]): HPlane {
  let n = norm(cross(dir1, dir2));
  if (dot(n, outwardHint) < 0) n = mul(n, -1);
  return { n, d: dot(n, p0), tag, base };
}

interface BuiltHead { faces: SolidFace[]; T: V3; L: V3; R: V3; M: V3; u: V3; nIn: V3 }

function buildHead(an: Angles): BuiltHead {
  const kr = an.kr * D2R, krp = an.krp * D2R, lam = an.lam * D2R, g = an.g * D2R, a = an.a * D2R;
  const ck = Math.cos(kr), sk = Math.sin(kr), cp = Math.cos(krp), sp = Math.sin(krp);
  const tl = Math.tan(lam), tg = Math.tan(g), ta = Math.tan(a);
  const T: V3 = [0, 1.18, 1.34];
  const u: V3 = [-ck, -sk, 0];
  const nIn: V3 = [sk, -ck, 0];
  const nMin: V3 = [-sp, -cp, 0];

  // Main cutting edge: direction in Pr set by κr, inclination set by λs (λs > 0 ⇒ tip is highest).
  const eMain: V3 = [-ck, -sk, -tl];
  // Rake direction inside Po, tilted by γo (γo > 0 ⇒ rake drops going into the tool).
  const rIn: V3 = [nIn[0], nIn[1], -tg];
  const rake = planeThrough(T, eMain, rIn, [0, 0, 1], "rake", CARBIDE);
  // Main flank: contains main edge, tilted inward from Ps by αo.
  const fMain: V3 = [nIn[0] * ta, nIn[1] * ta, -1];
  const flank = planeThrough(T, eMain, fMain, mul(nIn, -1), "flank", CARBIDE_FLANK);
  // Minor cutting edge lies on the rake face; its plan direction is set by κr′.
  const A = tl * ck - tg * sk;
  const B = tl * sk + tg * ck;
  const eMin: V3 = [cp, -sp, A * cp - B * sp];
  const fMin: V3 = [nMin[0] * ta, nMin[1] * ta, -1];
  const mflank = planeThrough(T, eMin, fMin, mul(nMin, -1), "mflank", CARBIDE_FLANK);

  const yJoint = 0.1;
  let solid = boxSolid(-0.62, 0.62, yJoint, 2.4, 0, 2.4, STEEL, "head-");
  solid = clipSolid(solid, rake);
  solid = clipSolid(solid, flank);
  solid = clipSolid(solid, mflank);

  // End points of the cutting edges: vertices lying on the rake and the respective flank, farthest from T.
  const onPlane = (p: V3, pl: HPlane): boolean => Math.abs(dot(pl.n, p) - pl.d) < 1e-5;
  const verts: V3[] = [];
  for (const f of solid) for (const p of f.pts) if (verts.every((q) => vlen(sub(p, q)) > 1e-5)) verts.push(p);
  const far = (pl: HPlane): V3 => {
    let best = T, bd = -1;
    for (const p of verts) {
      if (onPlane(p, rake) && onPlane(p, pl)) {
        const dd = vlen(sub(p, T));
        if (dd > bd) { bd = dd; best = p; }
      }
    }
    return best;
  };
  const L = far(flank);
  const R = far(mflank);
  const M = mid(L, T);
  return { faces: solid, T, L, R, M, u, nIn };
}


// The shank front (y = 0.1) and the head back overlap. Drop the hidden part of the head back
// (below the shank top, z <= 1.12) so the joint has no coincident overlapping faces.
function clipPolyHalf(pts: V3[], keep: (p: V3) => number): V3[] {
  const res: V3[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const sa = keep(a), sb = keep(b);
    if (sa >= -1e-9) res.push(a);
    if ((sa >= -1e-9) !== (sb >= -1e-9)) res.push(lerp(a, b, sa / (sa - sb)));
  }
  return cleanPoly(res);
}

function dropJointOverlap(shank: SolidFace[], head: SolidFace[]): { shank: SolidFace[]; head: SolidFace[] } {
  const outHead: SolidFace[] = [];
  for (const f of head) {
    if (f.tag === "head-back") {
      const kept = clipPolyHalf(f.pts, (p) => p[2] - 1.12);
      if (kept.length >= 3) outHead.push({ ...f, pts: kept });
    } else outHead.push(f);
  }
  return { shank, head: outHead };
}

function solidToFaces(solid: SolidFace[], alpha: number, moved: boolean): Face[] {
  return solid.map((f) => ({
    pts: f.pts, fill: "#888", alpha, stroke: "rgba(8,16,30,0.9)", sw: 1.2, n: f.n, moved, base: f.base, hatch: f.tag === "section", noCull: f.tag === "section", bias: f.tag === "section" ? -0.6 : 0,
  }));
}

function buildTool(an: Angles, cut: number): ToolModel {
  const head = buildHead(an);
  const joined = dropJointOverlap(boxSolid(-0.62, 0.62, -2.6, 0.1, 0, 1.12, STEEL, "shank-"), head.faces);
  const shank = joined.shank;
  const headFaces = joined.head;
  let faces: Face[] = [];
  const { M, u } = head;
  if (cut <= 0.001) {
    faces = solidToFaces(shank, 1, false).concat(solidToFaces(headFaces, 1, false));
  } else {
    // Po through M, perpendicular to the main cutting edge projection on Pr. Tip side is (p − M)·u < 0.
    const tipSide: HPlane = { n: u, d: dot(u, M), tag: "section", base: SECTION };
    const shankSide: HPlane = { n: mul(u, -1), d: -dot(u, M), tag: "section", base: SECTION };
    const shift = mul(u, -1.25 * cut);
    const tipAlpha = 1 - 0.35 * cut;
    const parts: Face[] = [];
    for (const solid of [shank, headFaces]) {
      const back = clipSolid(solid, shankSide);
      const tip = clipSolid(solid, tipSide);
      parts.push(...solidToFaces(back, 1, false));
      parts.push(...solidToFaces(tip, tipAlpha, true).map((f) => ({ ...f, pts: f.pts.map((p) => add(p, shift)) })));
    }
    faces = parts;
  }
  // Highlighted cutting edges
  const edge = (p: V3, q: V3, color: string): Face => ({ pts: [p, q], fill: color, alpha: 1, stroke: color, sw: 3.4, bias: -0.03, edge: true });
  const shift = cut > 0.001 ? mul(u, -1.25 * cut) : ([0, 0, 0] as V3);
  const tipAlpha = cut > 0.001 ? 1 - 0.35 * cut : 1;
  const splitEdge = (p: V3, q: V3, color: string): void => {
    if (cut <= 0.001) { faces.push(edge(p, q, color)); return; }
    const sa = dot(sub(p, M), u), sb = dot(sub(q, M), u);
    const mv = (x: V3): V3 => add(x, shift);
    if (sa <= 0 && sb <= 0) { faces.push({ ...edge(mv(p), mv(q), color), alpha: tipAlpha, moved: true }); return; }
    if (sa >= 0 && sb >= 0) { faces.push(edge(p, q, color)); return; }
    const t = sa / (sa - sb);
    const x = lerp(p, q, t);
    if (sa <= 0) { faces.push({ ...edge(mv(p), mv(x), color), alpha: tipAlpha, moved: true }); faces.push(edge(x, q, color)); }
    else { faces.push(edge(p, x, color)); faces.push({ ...edge(mv(x), mv(q), color), alpha: tipAlpha, moved: true }); }
  };
  splitEdge(head.L, head.T, C.edgeMain);
  splitEdge(head.T, head.R, C.edgeMinor);

  const kr = an.kr * D2R, krp = an.krp * D2R, lam = an.lam * D2R, g = an.g * D2R, a = an.a * D2R;
  return { faces, T: head.T, L: head.L, R: head.R, M: head.M, u: head.u, nIn: head.nIn, kr, krp, lam, g, a };
}

function planeFaces(m: ToolModel, show: { pr: boolean; ps: boolean; po: boolean }): { faces: Face[]; labels: Label3[] } {
  const faces: Face[] = [];
  const labels: Label3[] = [];
  const ez: V3 = [0, 0, 1];
  const ck = Math.cos(m.kr), sk = Math.sin(m.kr), tl = Math.tan(m.lam);
  const quad = (c: V3, d1: V3, h1: number, d2: V3, h2: number): V3[] => [
    add(add(c, mul(d1, -h1)), mul(d2, -h2)),
    add(add(c, mul(d1, h1)), mul(d2, -h2)),
    add(add(c, mul(d1, h1)), mul(d2, h2)),
    add(add(c, mul(d1, -h1)), mul(d2, h2)),
  ];
  const eLen = Math.hypot(ck, sk, tl);
  const eMain: V3 = [-ck / eLen, -sk / eLen, -tl / eLen];
  if (show.pr) {
    const q = quad(m.M, [1, 0, 0], 1.25, [0, 1, 0], 1.35);
    faces.push({ pts: q, fill: C.pr, alpha: 0.16, stroke: C.pr, sw: 1.6, bias: 0.01 });
    labels.push({ p: q[2], text: "基面 Pr", color: C.pr, dx: 6, dy: -8 });
  }
  if (show.ps) {
    const q = quad(m.M, eMain, 1.15, ez, 0.95);
    faces.push({ pts: q, fill: C.ps, alpha: 0.16, stroke: C.ps, sw: 1.6, bias: 0.01 });
    labels.push({ p: q[1], text: "切削平面 Ps", color: C.ps, dx: 6, dy: -8 });
  }
  if (show.po) {
    const q = quad(m.M, m.nIn, 1.05, ez, 0.95);
    faces.push({ pts: q, fill: C.po, alpha: 0.18, stroke: C.po, sw: 1.6, bias: 0.01 });
    labels.push({ p: q[2], text: "正交平面 Po", color: C.po, dx: 6, dy: 14 });
  }
  return { faces, labels };
}

function shoulderStartX(m: ToolModel): number {
  // Where the main cutting edge reaches the unmachined radius Ru (the outer end of the cutting shoulder).
  const Ru = 1.22;
  const cy = m.T[1] + 1.0, cz = m.T[2];
  const e: V3 = [-Math.cos(m.kr), -Math.sin(m.kr), -Math.tan(m.lam)];
  const rad = (t: number): number => Math.hypot(m.T[1] + t * e[1] - cy, m.T[2] + t * e[2] - cz);
  let lo = 0, hi = 3;
  for (let i = 0; i < 50; i++) {
    const mm = (lo + hi) / 2;
    if (rad(mm) < Ru) lo = mm; else hi = mm;
  }
  return m.T[0] + lo * e[0];
}

function workpieceFaces(m: ToolModel, time: number, ghost: boolean, arrows: boolean, labelsOn: boolean): { faces: Face[]; labels: Label3[] } {
  const faces: Face[] = [];
  const labels: Label3[] = [];
  const Rm = 1.0;          // machined radius
  const Ru = 1.22;         // unmachined radius
  const cy = m.T[1] + Rm;  // axis: tool tip touches the machined surface
  const cz = m.T[2];
  const xEnd = 1.75, xStart = -1.75;
  const xM = m.T[0];
  const xU = shoulderStartX(m);
  const N = 72;
  const A = ghost ? 0.34 : 1;
  const P = (x: number, r: number, t: number): V3 => [x, cy + r * Math.cos(t), cz + r * Math.sin(t)];
  const strokeOf = ghost ? "rgba(170,200,255,0.18)" : "rgba(0,0,0,0)";
  const swOf = ghost ? 0.5 : 1;

  // closed cylindrical strip, split axially so depth sorting stays local
  const strip = (x0: number, x1: number, r: number, metal: "matte" | "shiny", segs: number): void => {
    for (let j = 0; j < segs; j++) {
      const xa = x0 + ((x1 - x0) * j) / segs, xb = x0 + ((x1 - x0) * (j + 1)) / segs;
      for (let i = 0; i < N; i++) {
        const t0 = (i / N) * Math.PI * 2, t1 = ((i + 1) / N) * Math.PI * 2;
        const tm = (t0 + t1) / 2 - time * 1.5;
        const nrm: V3 = [0, Math.cos((t0 + t1) / 2), Math.sin((t0 + t1) / 2)];
        const streak = metal === "matte"
          ? 1 + 0.07 * Math.sin(tm * 9 + 0.6) + 0.04 * Math.sin(tm * 23)
          : 1 + 0.035 * Math.sin(tm * 14) + 0.05 * Math.cos((xa + xb) * 26);
        faces.push({ pts: [P(xa, r, t0), P(xb, r, t0), P(xb, r, t1), P(xa, r, t1)], fill: C.work, alpha: A, stroke: strokeOf, sw: swOf, bias: 0, n: nrm, noCull: ghost, metal, streak });
      }
    }
  };
  strip(xM, xEnd, Rm, "shiny", 6);     // 已加工表面
  strip(xStart, xU, Ru, "matte", 6);   // 待加工表面

  // conical cutting shoulder from (xU, Ru) to (xM, Rm)
  {
    const dx = xM - xU, dr = Rm - Ru;
    for (let i = 0; i < N; i++) {
      const t0 = (i / N) * Math.PI * 2, t1 = ((i + 1) / N) * Math.PI * 2;
      const tm = (t0 + t1) / 2;
      const c = Math.cos(tm), sn = Math.sin(tm);
      // generator (dx, dr) in (axial, radial); outward normal ∝ (−dr, dx) with radial part ≥ 0
      let nrm: V3 = Math.abs(dx) < 1e-4 ? [1, 0, 0] : [-dr, dx * c, dx * sn];
      if (Math.abs(dx) >= 1e-4 && dx < 0) nrm = mul(nrm, -1);
      const streak = 1 + 0.05 * Math.sin((tm - time * 1.5) * 11);
      faces.push({ pts: [P(xU, Ru, t0), P(xM, Rm, t0), P(xM, Rm, t1), P(xU, Ru, t1)], fill: C.work, alpha: A, stroke: strokeOf, sw: swOf, bias: 0, n: norm(nrm), noCull: ghost, metal: "shoulder", streak });
    }
  }

  // flat end caps (triangle fans)
  const cap = (x: number, r: number, nx: number, metal: "matte" | "shiny"): void => {
    for (let i = 0; i < N; i++) {
      const t0 = (i / N) * Math.PI * 2, t1 = ((i + 1) / N) * Math.PI * 2;
      const pts: V3[] = nx > 0 ? [[x, cy, cz], P(x, r, t0), P(x, r, t1)] : [[x, cy, cz], P(x, r, t1), P(x, r, t0)];
      faces.push({ pts, fill: C.work, alpha: A, stroke: strokeOf, sw: swOf, bias: 0, n: [nx, 0, 0], noCull: ghost, metal, streak: 0.92 });
    }
  };
  cap(xEnd, Rm, 1, "shiny");
  cap(xStart, Ru, -1, "matte");

  if (arrows) {
    // feed arrow f toward −x, above the unmachined part
    const fy = cy, fz = cz + Ru + 0.3;
    faces.push({ pts: [[-0.35, fy, fz], [-1.35, fy, fz]], fill: C.work, alpha: 0.95, stroke: "#d6e3ff", sw: 2.4, bias: -0.06 });
    faces.push({ pts: [[-1.35, fy, fz], [-1.12, fy, fz + 0.11], [-1.12, fy, fz - 0.11]], fill: "#d6e3ff", alpha: 0.95, stroke: "#d6e3ff", sw: 1, bias: -0.06 });
    if (labelsOn) labels.push({ p: [-0.85, fy, fz], text: "进给 f", color: "#d6e3ff", dx: -10, dy: -12 });
    // rotation arrow n on the machined end: arc in the yz plane
    const xr = xEnd + 0.12;
    const ra = Rm + 0.28;
    const arcPts: V3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = -Math.PI * 0.15 + (i / 14) * Math.PI * 1.15;
      arcPts.push([xr, cy + ra * Math.cos(t), cz + ra * Math.sin(t)]);
    }
    for (let i = 0; i < arcPts.length - 1; i++) faces.push({ pts: [arcPts[i], arcPts[i + 1]], fill: "#ffd9a8", alpha: 0.95, stroke: "#ffd9a8", sw: 2.2, bias: -0.06 });
    const e1 = arcPts[arcPts.length - 1], e0 = arcPts[arcPts.length - 2];
    const tg = norm(sub(e1, e0));
    const sd: V3 = [0, -tg[2], tg[1]];
    faces.push({ pts: [add(e1, mul(tg, 0.12)), add(e1, add(mul(tg, -0.06), mul(sd, 0.08))), add(e1, add(mul(tg, -0.06), mul(sd, -0.08)))], fill: "#ffd9a8", alpha: 0.95, stroke: "#ffd9a8", sw: 1, bias: -0.06 });
    if (labelsOn) {
      labels.push({ p: arcPts[7], text: "旋转 n", color: "#ffd9a8", dx: 8, dy: -6 });
      labels.push({ p: [xStart, cy, cz + Ru], text: "待加工表面", color: "#9db9ff", dx: -20, dy: -10 });
      labels.push({ p: [xEnd - 0.3, cy, cz + Rm], text: "已加工表面", color: "#9db9ff", dx: -10, dy: -10 });
    }
  }
  return { faces, labels };
}

function presetCam(view: ViewId, krDeg: number): Cam {
  const kr = krDeg * D2R;
  if (view === "pr") return { yaw: 0, pitch: Math.PI / 2 - 0.001, zoom: 1 };
  if (view === "po") return { yaw: Math.atan2(-Math.cos(kr), -Math.sin(kr)), pitch: 0, zoom: 1.15 };
  if (view === "ps") return { yaw: Math.atan2(Math.sin(kr), -Math.cos(kr)), pitch: 0, zoom: 1.05 };
  return { yaw: -0.62, pitch: 0.46, zoom: 1 };
}

interface Proj { x: number; y: number; d: number }

function projector(cam: Cam, w: number, h: number, target: V3, scale: number): (p: V3) => Proj {
  const cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const s = scale * cam.zoom;
  return (p: V3): Proj => {
    const x = p[0] - target[0], y = p[1] - target[1], z = p[2] - target[2];
    const x1 = x * cyw - y * syw;
    const y1 = x * syw + y * cyw;
    const sy = y1 * sp + z * cp;
    const d = y1 * cp - z * sp;
    return { x: w / 2 + x1 * s, y: h / 2 - sy * s + h * 0.02, d };
  };
}

function drawHatch(ctx: CanvasRenderingContext2D, poly: V2[], color: string): void {
  if (poly.length < 3) return;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of poly) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  ctx.save();
  ctx.beginPath();
  poly.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
  ctx.closePath();
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  const span = (maxX - minX) + (maxY - minY);
  for (let c = minX - (maxY - minY) - 8; c < maxX + 8; c += 7) {
    ctx.beginPath();
    ctx.moveTo(c, maxY + 4);
    ctx.lineTo(c + (maxY - minY) + 8, minY - 4);
    ctx.stroke();
  }
  void span;
  ctx.restore();
}

function drawLabel(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, size: number): void {
  ctx.font = "600 " + size + "px sans-serif";
  const w = ctx.measureText(text).width;
  ctx.fillStyle = "rgba(8,16,30,0.72)";
  ctx.fillRect(x - 3, y - size + 1, w + 6, size + 5);
  ctx.fillStyle = color;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, y);
}

interface SceneOpts {
  angles: Angles;
  cut: number;
  planes: { pr: boolean; ps: boolean; po: boolean };
  work: boolean;
  view: ViewId;
  cam: Cam;
  parts: boolean;
  angles3d: { on: boolean; pr: boolean; po: boolean; ps: boolean };
  dynamic: boolean;
  time: number;
  edges: boolean;
  ghost: boolean;
}


// ---------- 3D angle annotations, part callouts, dynamic cutting ----------
interface Box2 { x0: number; y0: number; x1: number; y1: number }
interface Placer { boxes: Box2[] }
const overlaps = (a: Box2, b: Box2): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

function rotateAbout(v: V3, axis: V3, ang: number): V3 {
  const c = Math.cos(ang), s = Math.sin(ang);
  return add(add(mul(v, c), mul(cross(axis, v), s)), mul(axis, dot(axis, v) * (1 - c)));
}

// Sample a genuine circular arc in 3D from direction d0 toward d1 around center c.
function arc3(c: V3, d0: V3, d1: V3, r: number, planeN: V3): { pts: V3[]; bis: V3; ang: number } {
  const a = norm(d0), b = norm(d1);
  const ang = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  let axis = cross(a, b);
  if (vlen(axis) < 1e-6) axis = planeN;
  axis = norm(axis);
  const n = Math.max(6, Math.ceil((ang / Math.PI) * 36));
  const pts: V3[] = [];
  for (let i = 0; i <= n; i++) pts.push(add(c, mul(rotateAbout(a, axis, (ang * i) / n), r)));
  let bis = add(a, b);
  if (vlen(bis) < 1e-6) bis = cross(axis, a);
  return { pts, bis: norm(bis), ang };
}

function placeLabel(ctx: CanvasRenderingContext2D, placer: Placer, x: number, y: number, text: string, color: string, size: number, w: number, h: number): V2 {
  ctx.font = "700 " + size + "px sans-serif";
  const tw = ctx.measureText(text).width;
  const bw = tw + 8, bh = size + 6;
  let best: V2 = [x, y];
  let found = false;
  for (let ring = 0; ring < 12 && !found; ring++) {
    const steps = ring === 0 ? 1 : 12;
    for (let k = 0; k < steps; k++) {
      const ang = (k / steps) * Math.PI * 2 - Math.PI / 2;
      const cx = x + Math.cos(ang) * ring * 15;
      const cy = y + Math.sin(ang) * ring * 12;
      let bx = cx - bw / 2, by = cy - bh / 2;
      if (bx < 4 || bx + bw > w - 4 || by < 34 || by + bh > h - 22) continue;
      const box: Box2 = { x0: bx, y0: by, x1: bx + bw, y1: by + bh };
      if (placer.boxes.some((b) => overlaps(b, box))) continue;
      best = [cx, cy];
      found = true;
      break;
    }
  }
  const bx = best[0] - bw / 2, by = best[1] - bh / 2;
  placer.boxes.push({ x0: bx - 3, y0: by - 3, x1: bx + bw + 3, y1: by + bh + 3 });
  ctx.fillStyle = "rgba(8,16,30,0.84)";
  ctx.fillRect(bx, by, bw, bh);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.strokeRect(bx, by, bw, bh);
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, bx + 4, by + bh / 2 + 0.5);
  ctx.textBaseline = "alphabetic";
  return best;
}

function drawSector(
  ctx: CanvasRenderingContext2D, proj: (p: V3) => Proj, placer: Placer, w: number, h: number,
  c: V3, d0: V3, d1: V3, r: number, planeN: V3, color: string, text: string, labelGap: number, ext: number,
): void {
  const arc = arc3(c, d0, d1, r, planeN);
  const pc = proj(c);
  // extension reference rays
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.75;
  ctx.lineWidth = 1.3;
  ctx.setLineDash([5, 4]);
  for (const d of [d0, d1]) {
    const e = proj(add(c, mul(norm(d), r + ext)));
    ctx.beginPath(); ctx.moveTo(pc.x, pc.y); ctx.lineTo(e.x, e.y); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  const sp = arc.pts.map(proj);
  if (arc.ang > 0.012) {
    ctx.beginPath();
    ctx.moveTo(pc.x, pc.y);
    for (const p of sp) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.28;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    sp.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  const lp3 = add(c, mul(arc.bis, r + labelGap));
  const lp = proj(lp3);
  const midArc = sp[Math.floor(sp.length / 2)];
  const placed = placeLabel(ctx, placer, lp.x, lp.y, text, color, 13, w, h);
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(midArc.x, midArc.y); ctx.lineTo(placed[0], placed[1]); ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawAngles3D(
  ctx: CanvasRenderingContext2D, proj: (p: V3) => Proj, placer: Placer, w: number, h: number,
  m: ToolModel, an: Angles, show: { pr: boolean; po: boolean; ps: boolean }, cut: number, view: ViewId,
): void {
  const ez: V3 = [0, 0, 1];
  const shift: V3 = cut > 0.001 ? mul(m.u, -1.25 * cut) : [0, 0, 0];
  const beta = 90 - an.g - an.a;
  const eps = 180 - an.kr - an.krp;
  if (show.po) {
    const horiz: V3 = m.nIn;
    const rakeDir: V3 = norm([m.nIn[0], m.nIn[1], -Math.tan(m.g)]);
    const down: V3 = [0, 0, -1];
    const flankDir: V3 = norm([m.nIn[0] * Math.tan(m.a), m.nIn[1] * Math.tan(m.a), -1]);
    const pn = norm(cross(m.nIn, ez));
    drawSector(ctx, proj, placer, w, h, m.M, horiz, rakeDir, 0.5, pn, C.gamma, "γo " + fmtDeg(an.g), 0.34, 0.22);
    drawSector(ctx, proj, placer, w, h, m.M, rakeDir, flankDir, 0.3, pn, C.beta, "βo " + plainDeg(beta), 0.42, 0.1);
    drawSector(ctx, proj, placer, w, h, m.M, flankDir, down, 0.66, pn, C.alpha, "αo " + plainDeg(an.a), 0.36, 0.2);
  }
  if (show.pr && !(view === "po" && cut > 0.001)) {
    const c: V3 = [m.T[0] + shift[0], m.T[1] + shift[1], m.M[2] + 0.015];
    const feed: V3 = [-1, 0, 0];
    const back: V3 = [1, 0, 0];
    const mainDir: V3 = [m.u[0], m.u[1], 0];
    const minorDir: V3 = [Math.cos(m.krp), -Math.sin(m.krp), 0];
    drawSector(ctx, proj, placer, w, h, c, feed, mainDir, 0.62, ez, C.kappa, "κr " + plainDeg(an.kr), 0.34, 0.3);
    drawSector(ctx, proj, placer, w, h, c, mainDir, minorDir, 0.36, ez, C.eps, "εr " + plainDeg(eps), 0.3, 0.12);
    drawSector(ctx, proj, placer, w, h, c, minorDir, back, 0.84, ez, C.kappap, "κr′ " + plainDeg(an.krp), 0.32, 0.25);
  }
  if (show.ps) {
    const horiz: V3 = m.u;
    const edgeDir: V3 = norm([m.u[0], m.u[1], -Math.tan(m.lam)]);
    const pn = norm(cross(m.u, ez));
    drawSector(ctx, proj, placer, w, h, m.M, horiz, edgeDir, 0.78, pn, C.lambda, "λs " + fmtDeg(an.lam), 0.36, 0.3);
  }
}

function drawPartLabels(
  ctx: CanvasRenderingContext2D, proj: (p: V3) => Proj, placer: Placer, w: number, h: number,
  m: ToolModel, cut: number, view: ViewId,
): void {
  const shift: V3 = cut > 0.001 ? mul(m.u, -1.25 * cut) : [0, 0, 0];
  const A = Math.tan(m.lam) * Math.cos(m.kr) - Math.tan(m.g) * Math.sin(m.kr);
  const B = Math.tan(m.lam) * Math.sin(m.kr) + Math.tan(m.g) * Math.cos(m.kr);
  const rakeC = add(m.M, mul(m.nIn, 0.42));
  rakeC[2] = m.T[2] + A * (rakeC[0] - m.T[0]) + B * (rakeC[1] - m.T[1]) + 0.01;
  const lm = mid(m.L, m.T);
  const flankC: V3 = lerp(lm, [lm[0] + m.nIn[0] * m.M[2] * Math.tan(m.a) * 0.5, lm[1] + m.nIn[1] * m.M[2] * Math.tan(m.a) * 0.5, 0.45], 0.55);
  const mf = mid(m.T, m.R);
  const items: { p: V3; text: string; color: string; ox: number; oy: number }[] = [
    { p: rakeC, text: "前刀面 Aγ", color: "#e8f1ff", ox: 10, oy: -78 },
    { p: flankC, text: "主后刀面 Aα", color: "#f1f6ff", ox: -96, oy: 62 },
    { p: [mf[0] + 0.02, mf[1] - 0.02, mf[2] * 0.45], text: "副后刀面 Aα′", color: "#f1f6ff", ox: 92, oy: 50 },
    { p: mid(m.L, m.M), text: "主切削刃 S", color: C.edgeMain, ox: -104, oy: -30 },
    { p: add(mid(m.T, m.R), shift), text: "副切削刃 S′", color: C.edgeMinor, ox: 96, oy: -34 },
    { p: [0, -1.5, 1.0], text: "刀柄", color: "#dbe6f7", ox: -70, oy: 40 },
  ];
  if (!(view === "po" && cut > 0.001)) items.push({ p: add(m.T, shift), text: "刀尖 T", color: C.tip, ox: -30, oy: 70 });
  items.push({ p: m.M, text: "选定点 M", color: C.m, ox: 60, oy: -64 });
  for (const it of items) {
    const s = proj(it.p);
    const placed = placeLabel(ctx, placer, s.x + it.ox, s.y + it.oy, it.text, it.color, 12.5, w, h);
    ctx.strokeStyle = it.color;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(placed[0], placed[1]); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(s.x, s.y, 2.4, 0, Math.PI * 2); ctx.fillStyle = it.color; ctx.fill();
  }
}

function dynamicFaces(m: ToolModel, time: number, arrows: boolean, labelsOn: boolean): { faces: Face[]; labels: Label3[] } {
  const faces: Face[] = [];
  const labels: Label3[] = [];
  if (!arrows) return { faces, labels };
  const Rm = 1.0, Ru = 1.22;
  const cy = m.T[1] + Rm, cz = m.T[2];
  const xEnd = 1.75;
  const P = (x: number, r: number, t: number): V3 => [x, cy + r * Math.cos(t), cz + r * Math.sin(t)];
  // animated vc arrow: a bright head running along the rotation arc at the machined end
  const xr = xEnd + 0.12, ra = Rm + 0.28;
  const head = -Math.PI * 0.15 + ((time * 0.45) % 1) * Math.PI * 1.15;
  const hp = P(xr, ra, head);
  faces.push({ pts: [hp, add(hp, [0, 0.001, 0])], fill: "#ffffff", alpha: 1, stroke: "#ffffff", sw: 7, bias: -0.1 });
  if (labelsOn) labels.push({ p: P(xr, ra + 0.25, Math.PI * 0.45), text: "切削速度 vc", color: "#ffd9a8", dx: 8, dy: 12 });
  // flowing feed chevrons along f
  const fy = cy, fz = cz + Ru + 0.3;
  for (let k = 0; k < 3; k++) {
    const ph = ((time * 0.55 + k / 3) % 1);
    const x = -0.3 - ph * 1.0;
    const col = "#d6e3ff";
    faces.push({ pts: [[x + 0.1, fy, fz + 0.1], [x, fy, fz], [x + 0.1, fy, fz - 0.1]], fill: col, alpha: 0.95, stroke: col, sw: 2.2, bias: -0.1 });
  }
  return { faces, labels };
}

function drawChipFlow(ctx: CanvasRenderingContext2D, proj: (p: V3) => Proj, m: ToolModel, time: number, h: number, overlays: boolean): void {
  const tl = Math.tan(m.lam), tg = Math.tan(m.g);
  const ck = Math.cos(m.kr), sk = Math.sin(m.kr);
  const A = tl * ck - tg * sk;
  const B = tl * sk + tg * ck;
  const fd: V3 = [m.nIn[0] + tl * m.u[0], m.nIn[1] + tl * m.u[1], 0];
  fd[2] = A * fd[0] + B * fd[1];
  const f = norm(fd);
  const eMain: V3 = [-ck, -sk, -tl];
  const rIn: V3 = [m.nIn[0], m.nIn[1], -tg];
  let rn = norm(cross(eMain, rIn));
  if (rn[2] < 0) rn = mul(rn, -1);
  // curl radius: larger positive rake ⇒ tighter curl here shown as smaller radius; negative rake ⇒ long loose chip
  const gDeg = m.g / D2R;
  const Rc = Math.max(0.16, 0.42 - 0.007 * gDeg);
  const straight = 0.22;
  const total = 1.75 * Math.PI;
  const start = add(m.M, mul(rn, 0.025));
  const center = add(add(start, mul(f, straight)), mul(rn, Rc));
  const at = (s: number): V3 => {
    if (s <= straight) return add(start, mul(f, s));
    const th = (s - straight) / Rc;
    return add(center, add(mul(rn, -Rc * Math.cos(th)), mul(f, Rc * Math.sin(th))));
  };
  const sMax = straight + Rc * total;
  const side = norm(cross(rn, f));
  const halfW = 0.11;
  const N = 70;
  const left: Proj[] = [], right: Proj[] = [];
  for (let i = 0; i <= N; i++) {
    const p = at((sMax * i) / N);
    left.push(proj(add(p, mul(side, halfW))));
    right.push(proj(add(p, mul(side, -halfW))));
  }
  ctx.beginPath();
  left.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
  ctx.closePath();
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const p of left.concat(right)) { bx0 = Math.min(bx0, p.x); bx1 = Math.max(bx1, p.x); by0 = Math.min(by0, p.y); by1 = Math.max(by1, p.y); }
  const grad = ctx.createLinearGradient(bx0, by0, bx1, by1);
  grad.addColorStop(0, "#f4f7fb");
  grad.addColorStop(0.35, "#b9c6d6");
  grad.addColorStop(0.6, "#d9c48f");
  grad.addColorStop(0.8, "#8fa6c8");
  grad.addColorStop(1, "#eef2f7");
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = "rgba(60, 72, 92, 0.75)";
  ctx.lineWidth = 1;
  ctx.stroke();
  // moving bright segments along the chip
  const segs = 7;
  for (let k = 0; k < segs; k++) {
    const s0 = (((time * 0.5 + k / segs) % 1)) * sMax;
    const s1 = Math.min(sMax, s0 + sMax * 0.06);
    const a = proj(at(s0)), b = proj(at(s1));
    ctx.strokeStyle = k % 2 === 0 ? "rgba(255,255,255,0.85)" : "rgba(120, 150, 200, 0.7)";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  const tip = proj(at(sMax));
  const lam = m.lam / D2R;
  const txt = lam > 0.5 ? "切屑 → 待加工表面" : lam < -0.5 ? "切屑 → 已加工表面" : "切屑 ⊥ 主切削刃";
  void tip;
  if (!overlays) return;
  drawLabel(ctx, 12, h - 36, txt + (gDeg >= 12 ? "（前角较大，卷曲较紧）" : gDeg <= 0 ? "（前角小或为负，卷曲较松）" : "（卷曲适中）"), "#f8fafc", 12);
  // contact zone pulse
  const mp = proj(m.M);
  const pulse = 0.5 + 0.5 * Math.sin(time * 5);
  ctx.beginPath();
  ctx.arc(mp.x, mp.y, 8 + 7 * pulse, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255, 209, 102, " + (0.9 - 0.5 * pulse).toFixed(3) + ")";
  ctx.lineWidth = 2.5;
  ctx.stroke();
}

function shadeColor(base: [number, number, number], n: V3): string {
  const key = norm([-0.35, -0.55, 0.76]);
  const fill = norm([0.7, 0.45, 0.25]);
  const nn = norm(n);
  const I = 0.36 + 0.56 * Math.max(0, dot(nn, key)) + 0.16 * Math.max(0, dot(nn, fill));
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(v * I)));
  return "rgb(" + ch(base[0]) + "," + ch(base[1]) + "," + ch(base[2]) + ")";
}

function shadeMetal(f: Face, viewDir: V3): string {
  const nn = norm(f.n ?? [0, 0, 1]);
  const toCam = mul(viewDir, -1);
  const key = norm([-0.35, -0.55, 0.76]);
  const diff = Math.max(0, dot(nn, key));
  const hv = norm(add(key, toCam));
  const ndh = Math.max(0, dot(nn, hv));
  const streak = f.streak ?? 1;
  let base: [number, number, number];
  let amb: number, kd: number, ks: number, pw: number;
  if (f.metal === "matte") { base = [104, 112, 124]; amb = 0.42; kd = 0.5; ks = 0.12; pw = 10; }
  else if (f.metal === "shoulder") { base = [168, 176, 188]; amb = 0.4; kd = 0.5; ks = 0.45; pw = 28; }
  else { base = [176, 186, 200]; amb = 0.4; kd = 0.46; ks = 0.7; pw = 42; }
  // turned-steel band: a second soft highlight from the fill light
  const fillL = norm([0.7, 0.45, 0.25]);
  const hv2 = norm(add(fillL, toCam));
  const spec = ks * Math.pow(ndh, pw) + ks * 0.35 * Math.pow(Math.max(0, dot(nn, hv2)), pw * 0.6);
  const I = (amb + kd * diff) * streak;
  const ch = (v: number): number => Math.max(0, Math.min(255, Math.round(v * I + 255 * spec)));
  return "rgb(" + ch(base[0]) + "," + ch(base[1]) + "," + ch(base[2]) + ")";
}

function renderScene(ctx: CanvasRenderingContext2D, w: number, h: number, o: SceneOpts): void {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 28) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let y = 0; y < h; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

  const mAll = buildTool(o.angles, o.cut);
  // In the Po view the tip-side piece sits between the camera and the section, so hide it and show the hatched section at M.
  const m0: ToolModel = o.view === "po" && o.cut > 0.001 ? { ...mAll, faces: mAll.faces.filter((f) => !f.moved) } : mAll;
  const m: ToolModel = o.edges ? m0 : { ...m0, faces: m0.faces.filter((f) => !f.edge) };
  const pl = planeFaces(m, o.planes);
  const spin = o.dynamic ? o.time : 0;
  const wp = o.work ? workpieceFaces(m, spin, o.ghost, o.edges, o.parts) : { faces: [], labels: [] };
  const dyn = o.dynamic && o.work ? dynamicFaces(m, o.time, o.edges, o.parts) : { faces: [], labels: [] };
  const target: V3 = [0, -0.25, 0.75];
  const base = Math.min(w / 6.2, h / 4.6);
  const proj = projector(o.cam, w, h, target, base);

  type Item = { d: number; f: Face };
  const items: Item[] = [];
  const viewDir: V3 = [Math.sin(o.cam.yaw) * Math.cos(o.cam.pitch), Math.cos(o.cam.yaw) * Math.cos(o.cam.pitch), -Math.sin(o.cam.pitch)];
  for (const f of m.faces.concat(pl.faces, wp.faces, dyn.faces)) {
    if (f.n && !f.noCull && f.pts.length > 2 && dot(f.n, viewDir) > 1e-6) continue;
    let d = 0;
    for (const p of f.pts) d += proj(p).d;
    d = d / f.pts.length + f.bias;
    items.push({ d, f });
  }
  items.sort((p, q) => q.d - p.d);

  // 硬件 24-bit 像素级 Z-Buffer 光栅化（任意放大零穿模）
  const zPolys: ZPoly[] = [];
  const overlayItems: { f: Face; pts: Proj[] }[] = [];
  for (const it of items) {
    const f = it.f;
    const pts = f.pts.map(proj);
    if (f.pts.length === 2) {
      overlayItems.push({ f, pts });
    } else {
      const fill = f.metal ? shadeMetal(f, viewDir) : f.base ? shadeColor(f.base, f.n ?? [0, 0, 1]) : f.fill;
      const stroke = f.metal && !o.ghost ? undefined : f.sw > 0 ? f.stroke : undefined;
      zPolys.push({
        pts: pts.map((p) => ({ x: p.x, y: p.y, z: p.d })),
        fill,
        alpha: f.alpha,
        stroke,
        lineWidth: f.sw,
        zBias: f.bias !== 0 ? -f.bias * 0.004 : 0,
      });
      if (f.hatch) overlayItems.push({ f, pts });
    }
  }
  const dprGl = Math.min(window.devicePixelRatio || 1, 2);
  renderPolysZBuffer(ctx, w, h, dprGl, zPolys, { largerZCloser: false });

  for (const { f, pts } of overlayItems) {
    ctx.globalAlpha = f.alpha;
    if (f.pts.length === 2) {
      ctx.strokeStyle = f.stroke;
      ctx.lineWidth = f.sw;
      ctx.lineCap = "round";
      if (f.dash) ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
      if (f.dash) ctx.setLineDash([]);
    } else if (f.hatch) {
      drawHatch(ctx, pts.map((p) => [p.x, p.y] as V2), "rgba(190,255,230,0.85)");
    }
    ctx.globalAlpha = 1;
  }

  // chip flow arrow on rake face (static); replaced by the animated chip when dynamic demo is on
  if (o.dynamic) {
    drawChipFlow(ctx, proj, m, o.time, h, o.edges);
  } else if (o.edges && (o.view === "iso" || o.view === "ps")) {
    const tl = Math.tan(m.lam);
    const dir: V3 = [m.nIn[0] + tl * 0 + Math.tan(m.lam) * m.u[0], m.nIn[1] + Math.tan(m.lam) * m.u[1], 0];
    const A = tl * Math.cos(m.kr) - Math.tan(m.g) * Math.sin(m.kr);
    const B = tl * Math.sin(m.kr) + Math.tan(m.g) * Math.cos(m.kr);
    dir[2] = A * dir[0] + B * dir[1];
    const start = add(m.M, [0, 0, 0.02]);
    const end = add(start, mul(dir, 0.62));
    const s0 = proj(start), s1 = proj(end);
    const tipShift: V3 = o.cut > 0.001 && dot(sub(m.M, m.M), m.u) < 0 ? [0, 0, 0] : [0, 0, 0];
    void tipShift;
    ctx.strokeStyle = "#f8fafc";
    ctx.fillStyle = "#f8fafc";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(s0.x, s0.y); ctx.lineTo(s1.x, s1.y); ctx.stroke();
    const ang = Math.atan2(s1.y - s0.y, s1.x - s0.x);
    ctx.beginPath();
    ctx.moveTo(s1.x, s1.y);
    ctx.lineTo(s1.x - 10 * Math.cos(ang - 0.4), s1.y - 10 * Math.sin(ang - 0.4));
    ctx.lineTo(s1.x - 10 * Math.cos(ang + 0.4), s1.y - 10 * Math.sin(ang + 0.4));
    ctx.closePath();
    ctx.fill();
    drawLabel(ctx, s1.x + 6, s1.y - 4, "切屑流向", "#f8fafc", 12);
  }

  // points
  const mark = (p: V3, color: string, r: number, text: string, dx: number, dy: number): void => {
    const s = proj(p);
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#0a1424";
    ctx.stroke();
    if (text) drawLabel(ctx, s.x + dx, s.y + dy, text, color, 13);
  };
  const shiftTip: V3 = o.cut > 0.001 ? mul(m.u, -1.25 * o.cut) : [0, 0, 0];
  if (o.edges) {
    if (!(o.view === "po" && o.cut > 0.001)) mark(add(m.T, shiftTip), C.tip, 4.5, "", o.view === "pr" ? -34 : 8, o.view === "pr" ? -12 : 16);
    mark(m.M, C.m, 5, "", o.view === "pr" ? -20 : 8, o.view === "pr" ? 16 : -8);
  }

  // face labels
  const faceLabels: Label3[] = [];
  const rakeC = add(m.M, mul(m.nIn, 0.42));
  const A = Math.tan(m.lam) * Math.cos(m.kr) - Math.tan(m.g) * Math.sin(m.kr);
  const B = Math.tan(m.lam) * Math.sin(m.kr) + Math.tan(m.g) * Math.cos(m.kr);
  rakeC[2] = m.T[2] + A * (rakeC[0] - m.T[0]) + B * (rakeC[1] - m.T[1]) + 0.01;
  faceLabels.push({ p: rakeC, text: "前刀面", color: "#0f1d33", dx: -16, dy: -6 });
  const flankC = lerp(mid(m.L, m.T), [mid(m.L, m.T)[0] + m.nIn[0] * m.M[2] * Math.tan(m.a) * 0.5, mid(m.L, m.T)[1] + m.nIn[1] * m.M[2] * Math.tan(m.a) * 0.5, 0.45], 0.55);
  faceLabels.push({ p: flankC, text: "主后刀面", color: "#f1f6ff", dx: -22, dy: 4 });
  const mf = mid(m.T, m.R);
  faceLabels.push({ p: [mf[0] + 0.02, mf[1] - 0.02, mf[2] * 0.45], text: "副后刀面", color: "#f1f6ff", dx: -10, dy: 4 });
  faceLabels.push({ p: mid(m.L, m.M), text: "主切削刃", color: C.edgeMain, dx: -58, dy: -6 });
  faceLabels.push({ p: mid(m.T, m.R), text: "副切削刃", color: C.edgeMinor, dx: 6, dy: 18 });
  faceLabels.push({ p: [0, -1.5, 1.45], text: "刀柄", color: "#0f1d33", dx: -12, dy: 4 });

  void faceLabels;
  for (const lb of pl.labels.concat(wp.labels, dyn.labels)) {
    const s = proj(lb.p);
    if (lb.color === "#0f1d33") {
      ctx.font = "600 13px sans-serif";
      ctx.fillStyle = lb.color;
      ctx.fillText(lb.text, s.x + lb.dx, s.y + lb.dy);
    } else {
      drawLabel(ctx, s.x + lb.dx, s.y + lb.dy, lb.text, lb.color, lb.size ?? 13);
    }
  }

  // 3D angle annotations and part callouts (toggleable), drawn on top so they stay readable
  const placer: Placer = { boxes: [] };
  if (o.parts) drawPartLabels(ctx, proj, placer, w, h, m, o.cut, o.view);
  if (o.angles3d.on) {
    const ortho = o.view !== "iso";
    drawAngles3D(ctx, proj, placer, w, h, m, o.angles, {
      pr: o.angles3d.pr && (!ortho || o.view === "pr"),
      po: o.angles3d.po && (!ortho || o.view === "po"),
      ps: o.angles3d.ps && (!ortho || o.view === "ps"),
    }, o.cut, o.view);
  }

  // angle overlays for orthographic presets
  const arc2 = (c: V2, r: number, a0: number, a1: number, color: string): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c[0], c[1], r, a0, a1, a1 < a0);
    ctx.stroke();
  };
  if (!o.angles3d.on && o.view === "pr" && Math.abs(o.cam.pitch - (Math.PI / 2 - 0.001)) < 0.02 && Math.abs(o.cam.yaw) < 0.02) {
    const t = proj(m.T);
    const c: V2 = [t.x, t.y];
    const kr = m.kr, krp = m.krp;
    // screen angles: canvas arc angles are clockwise-positive because y is down
    arc2(c, 46, Math.PI - kr, Math.PI, C.kappa);
    arc2(c, 62, 0, krp, C.kappap);
    arc2(c, 34, krp, Math.PI - kr, C.eps);
    const lab = (r: number, ang: number, text: string, color: string): void => {
      drawLabel(ctx, c[0] + r * Math.cos(ang) - 8, c[1] + r * Math.sin(ang) + 4, text, color, 14);
    };
    lab(64, Math.PI - kr / 2, "κr " + plainDeg(o.angles.kr), C.kappa);
    lab(80, krp / 2, "κr′ " + plainDeg(o.angles.krp), C.kappap);
    lab(52, (krp + Math.PI - kr) / 2, "εr " + plainDeg(180 - o.angles.kr - o.angles.krp), C.eps);
    // feed direction reference line through tip
    ctx.strokeStyle = "rgba(188,210,255,0.7)";
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(c[0] - 150, c[1]); ctx.lineTo(c[0] + 150, c[1]); ctx.stroke();
    ctx.setLineDash([]);
    drawLabel(ctx, c[0] - 150, c[1] - 8, "进给方向 f", "#bcd2ff", 12);
  }
  if (!o.angles3d.on && o.view === "po" && Math.abs(o.cam.pitch) < 0.02) {
    const mp = proj(m.M);
    const c: V2 = [mp.x, mp.y];
    const g = m.g, a = m.a;
    // In Po view, screen right is inward nIn, screen up is +z.
    // rake direction screen angle: positive gamma goes down to the right => +g
    arc2(c, 54, 0, g, C.gamma);
    arc2(c, 70, Math.PI / 2 - a, Math.PI / 2, C.alpha);
    arc2(c, 40, g, Math.PI / 2 - a, C.beta);
    drawLabel(ctx, c[0] + 62, c[1] + (g >= 0 ? 16 : -8), "γo " + fmtDeg(o.angles.g), C.gamma, 14);
    drawLabel(ctx, c[0] + 8, c[1] + 92, "αo " + plainDeg(o.angles.a), C.alpha, 14);
    const bm = (g + Math.PI / 2 - a) / 2;
    drawLabel(ctx, c[0] + 46 * Math.cos(bm) - 6, c[1] + 46 * Math.sin(bm) + 4, "βo " + plainDeg(90 - o.angles.g - o.angles.a), C.beta, 14);
    ctx.strokeStyle = "rgba(34,211,238,0.8)";
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(c[0] - 40, c[1]); ctx.lineTo(c[0] + 170, c[1]); ctx.stroke();
    ctx.strokeStyle = "rgba(251,191,36,0.8)";
    ctx.beginPath(); ctx.moveTo(c[0], c[1] - 120); ctx.lineTo(c[0], c[1] + 150); ctx.stroke();
    ctx.setLineDash([]);
    drawLabel(ctx, c[0] + 120, c[1] - 8, "Pr", C.pr, 12);
    drawLabel(ctx, c[0] + 6, c[1] - 104, "Ps", C.ps, 12);
  }
  if (!o.angles3d.on && o.view === "ps" && Math.abs(o.cam.pitch) < 0.02) {
    // find tip and a point on main edge
    const t = proj(add(m.T, shiftTip));
    const lp = proj(m.L);
    const c: V2 = [t.x, t.y];
    // horizontal reference
    const dirToLeft = lp.x < t.x ? -1 : 1;
    ctx.strokeStyle = "rgba(34,211,238,0.8)";
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(c[0] - 160, c[1]); ctx.lineTo(c[0] + 160, c[1]); ctx.stroke();
    ctx.setLineDash([]);
    const edgeAng = Math.atan2(lp.y - t.y, lp.x - t.x);
    const horiz = dirToLeft < 0 ? Math.PI : 0;
    arc2(c, 64, Math.min(edgeAng, horiz), Math.max(edgeAng, horiz), C.lambda);
    const la = (edgeAng + horiz) / 2;
    drawLabel(ctx, c[0] + 84 * Math.cos(la) - 10, c[1] + 84 * Math.sin(la) + 4, "λs " + fmtDeg(o.angles.lam), C.lambda, 14);
    drawLabel(ctx, c[0] + 110, c[1] - 8, "基面 Pr", C.pr, 12);
  }

  // view caption
  const cap = o.view === "pr" ? "基面 Pr 俯视：κr、κr′、εr" : o.view === "po" ? "沿主切削刃方向看正交平面 Po 剖面：γo、αo、βo" : o.view === "ps" ? "A 向（垂直切削平面 Ps）：刃倾角 λs" : "3D 立体：拖动旋转，双指或按钮缩放" + (o.angles3d.on ? "；彩色圆弧为各标注角度" : "");
  drawLabel(ctx, 12, 24, cap, C.text, 13);
  if (o.cut > 0.001) drawLabel(ctx, 12, h - 14, "已沿过 M 的正交平面 Po 剖开 " + Math.round(o.cut * 100) + "%，剖面为绿色斜线", C.po, 12);
}

function ToolViewport(props: Omit<SceneOpts, "time"> & { onCam: (c: Cam) => void; height: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const camRef = useRef<Cam>(props.cam);
  const optsRef = useRef<Omit<SceneOpts, "time">>(props);
  const timeRef = useRef(0);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 640, h: props.height });
  const drawRef = useRef<() => void>(() => undefined);
  const onCamRef = useRef(props.onCam);
  camRef.current = props.cam;
  optsRef.current = props;
  onCamRef.current = props.onCam;
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 640, h: props.height });
  sizeRef.current = size;

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measure = () => {
      const cv = ref.current;
      const w = Math.max(240, cv ? cv.clientWidth : wrap.clientWidth);
      const h = Math.max(200, cv && cv.clientHeight > 0 ? cv.clientHeight : props.height);
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    if (ref.current) ro.observe(ref.current);
    measure();
    return () => ro.disconnect();
  }, [props.height]);

  useEffect(() => {
    drawRef.current = () => {
      const cv = ref.current;
      if (!cv) return;
      const sz = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const pw = Math.round(sz.w * dpr), ph = Math.round(sz.h * dpr);
      if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const o = optsRef.current;
      renderScene(ctx, sz.w, sz.h, { ...o, cam: camRef.current, time: timeRef.current });
    };
    drawRef.current();
  }, [size, props.angles, props.cut, props.planes, props.work, props.view, props.cam, props.parts, props.angles3d, props.dynamic, props.edges, props.ghost]);

  useEffect(() => {
    if (!props.dynamic) return;
    let id = 0;
    let last = performance.now();
    const loop = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!document.hidden) {
        timeRef.current += dt;
        drawRef.current();
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [props.dynamic]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const pts = new Map<number, { x: number; y: number }>();
    let lastDist = 0;
    const down = (e: PointerEvent): void => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const arr = Array.from(pts.values());
        lastDist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
      }
      e.preventDefault();
    };
    const move = (e: PointerEvent): void => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      pts.set(e.pointerId, cur);
      const cam = camRef.current;
      if (pts.size === 1) {
        const dx = cur.x - prev.x, dy = cur.y - prev.y;
        const yaw = cam.yaw + dx * 0.008;
        const pitch = Math.max(-0.2, Math.min(Math.PI / 2 - 0.001, cam.pitch + dy * 0.008));
        onCamRef.current({ yaw, pitch, zoom: cam.zoom });
      } else if (pts.size === 2) {
        const arr = Array.from(pts.values());
        const d = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        if (lastDist > 0) {
          const zoom = Math.max(0.5, Math.min(3, cam.zoom * (d / lastDist)));
          onCamRef.current({ yaw: cam.yaw, pitch: cam.pitch, zoom });
        }
        lastDist = d;
      }
      e.preventDefault();
    };
    const up = (e: PointerEvent): void => {
      pts.delete(e.pointerId);
      lastDist = 0;
    };
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const cam = camRef.current;
      const zoom = smoothWheelZoom(cam.zoom, e.deltaY, e.deltaMode, 0.5, 3.0);
      onCamRef.current({ yaw: cam.yaw, pitch: cam.pitch, zoom });
    };
    const onDbl = (): void => {
      const o = optsRef.current;
      onCamRef.current(presetCam(o.view, o.angles.kr));
    };
    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    cv.addEventListener("wheel", onWheel, { passive: false });
    cv.addEventListener("dblclick", onDbl);
    return () => {
      cv.removeEventListener("pointerdown", down);
      cv.removeEventListener("pointermove", move);
      cv.removeEventListener("pointerup", up);
      cv.removeEventListener("pointercancel", up);
      cv.removeEventListener("wheel", onWheel);
      cv.removeEventListener("dblclick", onDbl);
    };
  }, []);

  return (
    <div ref={wrapRef} style={{ width: "100%" }}>
      <canvas ref={ref} style={{ width: "100%", height: props.height, display: "block", borderRadius: 12, touchAction: "none", cursor: "grab" }} />
    </div>
  );
}

function ArcLabel(props: { x: number; y: number; text: string; color: string; size?: number }) {
  return (
    <text x={props.x} y={props.y} fill={props.color} fontSize={props.size ?? 15} fontWeight={600} textAnchor="middle">{props.text}</text>
  );
}

function PoDiagram(props: { an: Angles }) {
  const { g, a } = props.an;
  const beta = 90 - g - a;
  const gr = g * D2R, ar = a * D2R;
  const mx = 150, my = 150;
  const len = 190;
  const rake: V2 = [mx + len * Math.cos(gr), my + len * Math.sin(gr)];
  const depth = 170;
  const flankB: V2 = [mx + depth * Math.tan(ar), my + depth];
  const backX = rake[0] + 10;
  const wedge: V2[] = [[mx, my], rake, [backX, rake[1]], [backX, my + depth], flankB];
  const poly = wedge.map((p) => p[0] + "," + p[1]).join(" ");
  const arc = (r: number, a0: number, a1: number): string => {
    const p0: V2 = [mx + r * Math.cos(a0), my + r * Math.sin(a0)];
    const p1: V2 = [mx + r * Math.cos(a1), my + r * Math.sin(a1)];
    const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
    const sweep = a1 > a0 ? 1 : 0;
    return "M " + p0[0] + " " + p0[1] + " A " + r + " " + r + " 0 " + large + " " + sweep + " " + p1[0] + " " + p1[1];
  };
  return (
    <svg viewBox="0 0 520 360" width="100%" style={{ display: "block", background: C.bg, borderRadius: 12 }} role="img" aria-label="正交平面 Po 剖面">
      <defs>
        <pattern id="hatchPo" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(190,255,230,0.8)" strokeWidth="1" />
        </pattern>
      </defs>
      <text x="16" y="26" fill={C.text} fontSize="15" fontWeight={600}>正交平面 Po 剖面（过 M）</text>
      <polygon points={poly} fill="#1f7a5c" />
      <polygon points={poly} fill="url(#hatchPo)" />
      <polyline points={poly + " " + mx + "," + my} fill="none" stroke={C.po} strokeWidth="2" />
      <line x1={mx} y1={my} x2={rake[0]} y2={rake[1]} stroke="#e8f1ff" strokeWidth="3" />
      <line x1={mx} y1={my} x2={flankB[0]} y2={flankB[1]} stroke="#e8f1ff" strokeWidth="3" />
      <line x1={mx - 70} y1={my} x2={mx + 330} y2={my} stroke={C.pr} strokeWidth="1.4" strokeDasharray="7 5" />
      <line x1={mx} y1={my - 110} x2={mx} y2={my + 190} stroke={C.ps} strokeWidth="1.4" strokeDasharray="7 5" />
      <text x={mx + 290} y={my - 8} fill={C.pr} fontSize="13">基面 Pr</text>
      <text x={mx + 6} y={my - 94} fill={C.ps} fontSize="13">切削平面 Ps</text>
      <path d={arc(78, 0, gr)} fill="none" stroke={C.gamma} strokeWidth="2.2" />
      <path d={arc(96, Math.PI / 2 - ar, Math.PI / 2)} fill="none" stroke={C.alpha} strokeWidth="2.2" />
      <path d={arc(56, gr, Math.PI / 2 - ar)} fill="none" stroke={C.beta} strokeWidth="2.2" />
      <ArcLabel x={mx + 100} y={my + (g >= 0 ? 22 : -12) + (g >= 0 ? 40 * Math.sin(gr / 2) : 40 * Math.sin(gr / 2))} text={"γo " + fmtDeg(g)} color={C.gamma} />
      <ArcLabel x={mx + 118 * Math.sin(ar / 2) + 16} y={my + 118} text={"αo " + plainDeg(a)} color={C.alpha} />
      <ArcLabel x={mx + 40 * Math.cos((gr + Math.PI / 2 - ar) / 2)} y={my + 40 * Math.sin((gr + Math.PI / 2 - ar) / 2) + 5} text={"βo"} color={C.beta} />
      <circle cx={mx} cy={my} r="4.5" fill={C.m} />
      <text x={mx - 18} y={my - 8} fill={C.m} fontSize="14" fontWeight={700}>M</text>
      <text x={rake[0] - 70} y={rake[1] + (g >= 0 ? 20 : -10)} fill="#e8f1ff" fontSize="13">前刀面</text>
      <text x={flankB[0] - 78} y={flankB[1] - 30} fill="#e8f1ff" fontSize="13">主后刀面</text>
      <text x="16" y="344" fill={C.dim} fontSize="13">{"βo + γo + αo = " + beta.toFixed(0) + "° + (" + fmtDeg(g) + ") + " + a.toFixed(0) + "° = 90°"}</text>
      <text x="300" y="344" fill={C.dim} fontSize="13">{g > 0 ? "正前角：基面在刀体之外" : g < 0 ? "负前角：基面切入刀体" : "前角为零"}</text>
    </svg>
  );
}

function PrDiagram(props: { an: Angles }) {
  const { kr, krp } = props.an;
  const eps = 180 - kr - krp;
  const k = kr * D2R, kp = krp * D2R;
  const tx = 250, ty = 120;
  const Lm = 150, Ln = 120;
  const L: V2 = [tx - Lm * Math.cos(k), ty + Lm * Math.sin(k)];
  const R: V2 = [tx + Ln * Math.cos(kp), ty + Ln * Math.sin(kp)];
  const arc = (r: number, a0: number, a1: number): string => {
    const p0: V2 = [tx + r * Math.cos(a0), ty + r * Math.sin(a0)];
    const p1: V2 = [tx + r * Math.cos(a1), ty + r * Math.sin(a1)];
    const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
    return "M " + p0[0] + " " + p0[1] + " A " + r + " " + r + " 0 " + large + " 1 " + p1[0] + " " + p1[1];
  };
  const outline = [
    [tx - 70, 340], [tx + 80, 340], [tx + 80, R[1] + 10], R, [tx, ty], L, [tx - 70, L[1] + 6],
  ].map((p) => p[0] + "," + p[1]).join(" ");
  return (
    <svg viewBox="0 0 520 380" width="100%" style={{ display: "block", background: C.bg, borderRadius: 12 }} role="img" aria-label="基面 Pr 俯视">
      <text x="16" y="26" fill={C.text} fontSize="15" fontWeight={600}>基面 Pr 俯视</text>
      <polygon points={outline} fill="#8fa4c2" stroke="#d5e2f4" strokeWidth="1.5" />
      <line x1={L[0]} y1={L[1]} x2={tx} y2={ty} stroke={C.edgeMain} strokeWidth="4" />
      <line x1={tx} y1={ty} x2={R[0]} y2={R[1]} stroke={C.edgeMinor} strokeWidth="4" />
      <line x1={tx - 210} y1={ty} x2={tx + 200} y2={ty} stroke="#bcd2ff" strokeWidth="1.3" strokeDasharray="7 5" />
      <line x1={tx + 150} y1={ty - 46} x2={tx + 40} y2={ty - 46} stroke="#bcd2ff" strokeWidth="2.2" />
      <polygon points={(tx + 40) + "," + (ty - 46) + " " + (tx + 54) + "," + (ty - 52) + " " + (tx + 54) + "," + (ty - 40)} fill="#bcd2ff" />
      <text x={tx + 70} y={ty - 56} fill="#bcd2ff" fontSize="14" fontWeight={600}>f</text>
      <path d={arc(58, Math.PI - k, Math.PI)} fill="none" stroke={C.kappa} strokeWidth="2.2" />
      <path d={arc(76, 0, kp)} fill="none" stroke={C.kappap} strokeWidth="2.2" />
      <path d={arc(42, kp, Math.PI - k)} fill="none" stroke={C.eps} strokeWidth="2.2" />
      <ArcLabel x={tx + 80 * Math.cos(Math.PI - k / 2)} y={ty + 80 * Math.sin(Math.PI - k / 2) + 16} text={"κr " + plainDeg(kr)} color={C.kappa} />
      <ArcLabel x={tx + 100 * Math.cos(kp / 2)} y={ty + 100 * Math.sin(kp / 2) + 6} text={"κr′ " + plainDeg(krp)} color={C.kappap} />
      <ArcLabel x={tx + 64 * Math.cos((kp + Math.PI - k) / 2)} y={ty + 64 * Math.sin((kp + Math.PI - k) / 2) + 6} text={"εr " + plainDeg(eps)} color={C.eps} />
      <circle cx={tx} cy={ty} r="4.5" fill="#ffffff" />
      <text x={tx - 6} y={ty - 10} fill="#ffffff" fontSize="13" fontWeight={700}>刀尖</text>
      <text x={(L[0] + tx) / 2 - 64} y={(L[1] + ty) / 2} fill={C.edgeMain} fontSize="13">主切削刃</text>
      <text x={(R[0] + tx) / 2 + 8} y={(R[1] + ty) / 2 + 16} fill={C.edgeMinor} fontSize="13">副切削刃</text>
      <text x="16" y="366" fill={C.dim} fontSize="13">{"κr + κr′ + εr = " + kr.toFixed(0) + "° + " + krp.toFixed(0) + "° + " + eps.toFixed(0) + "° = 180°"}</text>
    </svg>
  );
}

function SliderRow(props: { label: ReactNode; value: number; min: number; max: number; onChange: (v: number) => void; display: string; color: string }) {
  const theme = useGrokTheme();
  return (
    <label style={{ display: "grid", gridTemplateColumns: "minmax(76px, 120px) minmax(0, 1fr) 52px", gap: 10, alignItems: "center", color: theme.text.primary, fontSize: 14 }}>
      <span>{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={1}
        value={props.value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => props.onChange(Number(e.target.value))}
        style={{ width: "100%", accentColor: props.color, height: 28 }}
      />
      <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", color: theme.text.primary }}>{props.display}</span>
    </label>
  );
}

function impactSharp(g: number): string {
  if (g >= 20) return "前角很大，刃口很锋利，切削变形和切削力小，但刃口强度下降。";
  if (g >= 8) return "前角适中，刃口较锋利，切削力较小，锋利度与强度比较均衡。";
  if (g >= 0) return "前角偏小，刃口较钝，切削变形和切削力增大。";
  return "负前角，刃口强度高，但切削变形和切削力明显增大，多用于硬材料或断续切削。";
}
function impactStrength(beta: number, eps: number): string {
  const b = beta >= 80 ? "楔角较大，刀头厚实" : beta >= 68 ? "楔角适中" : "楔角偏小，刀头较薄";
  const e = eps >= 100 ? "刀尖角较大，刀尖强度和散热条件较好" : eps >= 85 ? "刀尖角适中" : "刀尖角偏小，刀尖强度和散热较差";
  return b + "；" + e + "。";
}
function impactFriction(a: number): string {
  if (a <= 5) return "后角小，后刀面与已加工表面摩擦较大，但刃口强度较好。";
  if (a <= 12) return "后角适中，后刀面摩擦较小，刃口强度也够用。";
  return "后角大，后刀面摩擦小，但楔角减小，刃口强度和散热变差。";
}
function impactRadial(kr: number): string {
  if (kr >= 85) return "主偏角大，径向切削力小，细长轴不易弯曲和振刀。";
  if (kr >= 60) return "主偏角中等，径向力适中；主偏角再增大可进一步减小径向力。";
  return "主偏角小，径向切削力大，加工细长轴时容易振刀，但刀尖强度较好。";
}
function impactRough(krp: number): string {
  if (krp <= 8) return "副偏角小，已加工表面残留面积小，表面粗糙度较好。";
  if (krp <= 18) return "副偏角适中，表面粗糙度一般。";
  return "副偏角大，残留面积增大，已加工表面更粗糙。";
}
function impactChip(lam: number): string {
  if (lam > 0) return "正刃倾角，刀尖是主切削刃最高点，切屑排向待加工表面，适合精车；刀尖抗冲击较弱。";
  if (lam < 0) return "负刃倾角，刀尖是主切削刃最低点，切屑排向已加工表面，但刀尖抗冲击，适合断续粗车。";
  return "刃倾角为零，切屑大致垂直于主切削刃流出。";
}

export default function App() {
  const theme = useGrokTheme();
  const [an, setAn] = useState<Angles>(DEFAULTS);
  const [view, setView] = useState<ViewId>("iso");
  const [cam, setCam] = useState<Cam>(presetCam("iso", DEFAULTS.kr));
  const [planes, setPlanes] = useState({ pr: true, ps: true, po: true });
  const [work, setWork] = useState(true);
  const [cut, setCut] = useState(0);
  const [parts, setParts] = useState(true);
  const [angles3d, setAngles3d] = useState({ on: true, pr: true, po: true, ps: true });
  const [dynamic, setDynamic] = useState(true);
  const [edges, setEdges] = useState(true);
  const [ghost, setGhost] = useState(false);
  const beta = 90 - an.g - an.a;
  const eps = 180 - an.kr - an.krp;

  const setViewPreset = (v: ViewId): void => {
    setView(v);
    setCam(presetCam(v, an.kr));
    if (v === "po" && cut < 0.05) setCut(0.65);
  };
  const krRef = useRef(an.kr);
  useEffect(() => {
    if (krRef.current !== an.kr && (view === "po" || view === "ps")) setCam(presetCam(view, an.kr));
    krRef.current = an.kr;
  }, [an.kr, view]);

  const narrow = false;
  void narrow;
  const vpHeight = 460;

  const btnRow: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" };
  const toggleRow: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" };

  const sceneProps = useMemo(() => ({ angles: an, cut, planes, work, view, parts, angles3d, dynamic, edges, ghost }), [an, cut, planes, work, view, parts, angles3d, dynamic, edges, ghost]);

  const cleanCut = (): void => {
    setPlanes({ pr: false, ps: false, po: false });
    setParts(false);
    setAngles3d({ ...angles3d, on: false });
    setEdges(false);
    setCut(0);
    setWork(true);
    setGhost(false);
    setDynamic(true);
    setView("iso");
    setCam({ ...presetCam("iso", an.kr), zoom: 1.2 });
  };
  const fullLabels = (): void => {
    setPlanes({ pr: true, ps: true, po: true });
    setParts(true);
    setAngles3d({ on: true, pr: true, po: true, ps: true });
    setEdges(true);
    setWork(true);
    setGhost(false);
    setView("iso");
    setCam(presetCam("iso", an.kr));
  };

  return (
    <Page
      width="wide"
      lang="zh-Hans"
      title="车刀标注角度 · 3D 交互图"
      summary="对照教材 3.1 图 3-4，拖动旋转车刀、切换三个参考平面，并沿过 M 的正交平面 Po 剖开，看清前角、后角、楔角、主偏角、副偏角、刀尖角和刃倾角的位置，以及它们怎样影响切削。"
    >
      <Section heading="三维车刀与参考平面" caption="三个参考平面均通过主切削刃选定点 M。支持拖动 360° 旋转、滚轮或双指缩放、双击复位视角。">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
          <Segmented<ViewId>
            value={view}
            onChange={setViewPreset}
            options={[
              { value: "iso", label: "3D 立体" },
              { value: "pr", label: "基面 Pr (俯视)" },
              { value: "po", label: "正交平面 Po (剖面)" },
              { value: "ps", label: "切削平面 Ps (A 向)" },
            ]}
          />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <Button label="纯净切削" variant="quiet" onClick={cleanCut} />
            <Button label="完整标注" variant="quiet" onClick={fullLabels} />
            <Button label="复位视角" variant="quiet" icon="refresh" onClick={() => setCam(presetCam(view, an.kr))} />
          </div>
        </div>
        <ToolViewport {...sceneProps} cam={cam} onCam={setCam} height={vpHeight} />
        <div style={toggleRow}>
          <Toggle label="基面 Pr" value={planes.pr} onChange={(v: boolean) => setPlanes({ ...planes, pr: v })} />
          <Toggle label="切削平面 Ps" value={planes.ps} onChange={(v: boolean) => setPlanes({ ...planes, ps: v })} />
          <Toggle label="正交平面 Po" value={planes.po} onChange={(v: boolean) => setPlanes({ ...planes, po: v })} />
          <Toggle label="工件" value={work} onChange={(v: boolean) => setWork(v)} />
          <Toggle label="工件半透明" value={ghost} onChange={(v: boolean) => setGhost(v)} />
        </div>
        <div style={toggleRow}>
          <Toggle label="刀具部位标注" value={parts} onChange={(v: boolean) => setParts(v)} />
          <Toggle label="3D 角度标注" value={angles3d.on} onChange={(v: boolean) => setAngles3d({ ...angles3d, on: v })} />
          <Toggle label="动态切削演示" value={dynamic} onChange={(v: boolean) => setDynamic(v)} />
          <Toggle label="刃口高亮" value={edges} onChange={(v: boolean) => setEdges(v)} />
        </div>
        {angles3d.on ? (
          <div style={toggleRow}>
            <Toggle label="Pr 角度 κr κr′ εr" value={angles3d.pr} onChange={(v: boolean) => setAngles3d({ ...angles3d, pr: v })} />
            <Toggle label="Po 角度 γo αo βo" value={angles3d.po} onChange={(v: boolean) => setAngles3d({ ...angles3d, po: v })} />
            <Toggle label="Ps 角度 λs" value={angles3d.ps} onChange={(v: boolean) => setAngles3d({ ...angles3d, ps: v })} />
          </div>
        ) : null}
        <Text>「刀具部位标注」用引线标出前刀面、主后刀面、副后刀面、主副切削刃、刀尖 T 和选定点 M。「3D 角度标注」在立体图里直接画出各角度的彩色圆弧和实时度数，可按所在平面分别开关。「刃口高亮」控制主切削刃、副切削刃的彩色亮线、刀尖 T 与选定点 M 的圆点，以及进给、旋转和切削速度箭头、左下角的排屑方向说明；关掉后车刀就是干净的金属实体。「工件半透明」默认关闭，实体金属工件分为较暗的待加工表面和较亮的已加工表面，中间是随主偏角倾斜的切削过渡锥面。「动态切削演示」让工件旋转（表面的加工纹路随之转动）、进给箭头 f 流动，并显示从前刀面卷出的切屑；切屑方向随刃倾角 λs 改变，卷曲松紧随前角 γo 改变。</Text>
        <div style={btnRow}>
          <Button label="放大" onClick={() => setCam({ ...cam, zoom: Math.min(3, cam.zoom * 1.2) })} />
          <Button label="缩小" onClick={() => setCam({ ...cam, zoom: Math.max(0.5, cam.zoom / 1.2) })} />
          <Button label="复位视角" onClick={() => setCam(presetCam(view, an.kr))} />
        </div>
        <SliderRow label="沿 Po 剖开" value={Math.round(cut * 100)} min={0} max={100} onChange={(v: number) => setCut(v / 100)} display={Math.round(cut * 100) + "%"} color={C.po} />
        <Text>正交平面 Po 过 M 且垂直于主切削刃在基面上的投影。剖开后，刀尖一侧沿主切削刃移开，留在 M 处的绿色斜线剖面就是前刀面与主后刀面形成的楔形。</Text>
      </Section>

      <Section heading="角度调节">
        <div style={btnRow}>
          {PRESETS.map((p) => (
            <Button key={p.label} label={p.label} onClick={() => setAn(p.v)} />
          ))}
          <Button label="重置" onClick={() => { setAn(DEFAULTS); setCut(0); }} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <SliderRow label="前角 γo" value={an.g} min={-10} max={30} onChange={(v: number) => setAn({ ...an, g: v })} display={fmtDeg(an.g)} color={C.gamma} />
          <SliderRow label="后角 αo" value={an.a} min={2} max={20} onChange={(v: number) => setAn({ ...an, a: v })} display={plainDeg(an.a)} color={C.alpha} />
          <SliderRow label="主偏角 κr" value={an.kr} min={30} max={95} onChange={(v: number) => setAn({ ...an, kr: v })} display={plainDeg(an.kr)} color={C.kappa} />
          <SliderRow label="副偏角 κr′" value={an.krp} min={5} max={30} onChange={(v: number) => setAn({ ...an, krp: v })} display={plainDeg(an.krp)} color={C.kappap} />
          <SliderRow label="刃倾角 λs" value={an.lam} min={-15} max={15} onChange={(v: number) => setAn({ ...an, lam: v })} display={fmtDeg(an.lam)} color={C.lambda} />
        </div>
        <Rows
          rows={[
            { title: "楔角 βo", detail: "前刀面与主后刀面之间的夹角，βo = 90° − γo − αo", meta: plainDeg(beta) },
            { title: "刀尖角 εr", detail: "主切削刃与副切削刃在基面上投影之间的夹角，εr = 180° − κr − κr′", meta: plainDeg(eps) },
          ]}
        />
      </Section>

      <Section heading="剖面与俯视简图" caption="两张正交投影简图随角度滑块实时联动变化。">
        <Grid columns={2}>
          <PoDiagram an={an} />
          <PrDiagram an={an} />
        </Grid>
        <Text>βo + γo + αo = 90° · κr + κr′ + εr = 180°</Text>
      </Section>

      <Section heading="各个角对切削的影响">
        <Rows
          rows={[
            { title: "刃口锋利度与切削力", detail: impactSharp(an.g), meta: "γo " + fmtDeg(an.g) },
            { title: "刀头强度与散热", detail: impactStrength(beta, eps), meta: "βo " + plainDeg(beta) + " · εr " + plainDeg(eps) },
            { title: "后刀面摩擦", detail: impactFriction(an.a), meta: "αo " + plainDeg(an.a) },
            { title: "径向力与振刀风险", detail: impactRadial(an.kr), meta: "κr " + plainDeg(an.kr) },
            { title: "已加工表面粗糙度", detail: impactRough(an.krp), meta: "κr′ " + plainDeg(an.krp) },
            { title: "排屑方向与抗冲击性", detail: impactChip(an.lam), meta: "λs " + fmtDeg(an.lam) },
          ]}
        />
      </Section>

      <Section heading="角度所在的平面">
        <Table
          columns={["角度", "测量平面", "位置"]}
          rows={[
            ["前角 γo", "正交平面 Po", "前刀面与基面 Pr 之间"],
            ["后角 αo", "正交平面 Po", "主后刀面与切削平面 Ps 之间"],
            ["楔角 βo", "正交平面 Po", "前刀面与主后刀面之间"],
            ["主偏角 κr", "基面 Pr", "主切削刃投影与进给方向之间"],
            ["副偏角 κr′", "基面 Pr", "副切削刃投影与进给反方向之间"],
            ["刀尖角 εr", "基面 Pr", "主、副切削刃投影之间"],
            ["刃倾角 λs", "切削平面 Ps", "主切削刃与基面 Pr 之间"],
          ]}
        />
        <Callout tone="info" lead="看图顺序">先在俯视里认基面上的 κr、κr′、εr，再沿 Po 剖开看 γo、αo、βo，最后用 A 向看主切削刃相对基面的倾斜 λs。</Callout>
      </Section>
    </Page>
  );
}
