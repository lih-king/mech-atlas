import {
  Button,
  Callout,
  Page,
  Section,
  Segmented,
  Table,
  Text,
  Toggle,
  drawStudioBackdrop,
  drawStudioCallout,
  fillAndSealFace,
  shadeStudioMetal,
  useEffect,
  useGrokTheme,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
} from "grok/canvas";

type Mode = "ringFixed" | "carrierFixed" | "sunFixed";
type ViewId = "iso" | "front" | "side" | "cut";

type V2 = { x: number; y: number };
type V3 = { x: number; y: number; z: number };
type RGB = [number, number, number];

type Face = {
  p: V3[];
  color: RGB;
  alpha: number;
  cut?: boolean;
  capBias?: number;
};

type Mesh = {
  sun: V2[];
  planet: V2[];
  ringInner: V2[];
  ringOuter: V2[];
};

const ALPHA = (20 * Math.PI) / 180;
const BACKLASH = 0.014;

const SUN_COLOR: RGB = [214, 158, 52];
const PLANET_COLOR: RGB = [46, 176, 168];
const RING_COLOR: RGB = [78, 118, 164];
const CARRIER_COLOR: RGB = [176, 186, 198];
const SHAFT_COLOR: RGB = [150, 162, 176];
const PIN_COLOR: RGB = [206, 168, 92];
const HOUSING_COLOR: RGB = [62, 86, 122];

function inv(a: number): number {
  return Math.tan(a) - a;
}

function halfExt(r: number, rp: number, z: number): number {
  const rb = rp * Math.cos(ALPHA);
  const psi = Math.PI / (2 * z) - BACKLASH;
  if (r <= rb + 1e-9) return psi + inv(ALPHA);
  const ar = Math.acos(Math.min(1, rb / r));
  return psi + inv(ALPHA) - inv(ar);
}

function halfInt(r: number, rr: number, z: number): number {
  const rb = rr * Math.cos(ALPHA);
  const psi = Math.PI / (2 * z) - BACKLASH;
  if (r <= rb + 1e-9) return psi - inv(ALPHA);
  const ar = Math.acos(Math.min(1, rb / r));
  return psi - inv(ALPHA) + inv(ar);
}

function extOutline(z: number, rot: number): V2[] {
  const rp = z / 2;
  const ra = rp + 1;
  const rf = Math.max(0.35, rp - 1.25);
  const rb = rp * Math.cos(ALPHA);
  const pts: V2[] = [];
  const tau = (2 * Math.PI) / z;
  const flankN = 4;
  const hRoot = halfExt(Math.max(rf, rb), rp, z);
  const rStart = Math.max(rf, rb);
  for (let i = 0; i < z; i++) {
    const c = rot + i * tau;
    pts.push({ x: rf * Math.cos(c - hRoot), y: rf * Math.sin(c - hRoot) });
    for (let s = 0; s <= flankN; s++) {
      const r = rStart + ((ra - rStart) * s) / flankN;
      const h = halfExt(r, rp, z);
      pts.push({ x: r * Math.cos(c - h), y: r * Math.sin(c - h) });
    }
    const hTip = halfExt(ra, rp, z);
    for (let s = 1; s <= 2; s++) {
      const a = c - hTip + (2 * hTip * s) / 3;
      pts.push({ x: ra * Math.cos(a), y: ra * Math.sin(a) });
    }
    for (let s = flankN; s >= 0; s--) {
      const r = rStart + ((ra - rStart) * s) / flankN;
      const h = halfExt(r, rp, z);
      pts.push({ x: r * Math.cos(c + h), y: r * Math.sin(c + h) });
    }
    if (rf < rb - 1e-6) pts.push({ x: rf * Math.cos(c + hRoot), y: rf * Math.sin(c + hRoot) });
    const c2 = c + tau;
    const a1 = c + hRoot;
    const a2 = c2 - hRoot;
    for (let s = 1; s <= 2; s++) {
      const a = a1 + ((a2 - a1) * s) / 3;
      pts.push({ x: rf * Math.cos(a), y: rf * Math.sin(a) });
    }
  }
  return pts;
}

function intInner(z: number, rot: number): V2[] {
  const rr = z / 2;
  const rTip = rr - 1;
  const rRoot = rr + 1.25;
  const rb = rr * Math.cos(ALPHA);
  const pts: V2[] = [];
  const tau = (2 * Math.PI) / z;
  const flankN = 4;
  const rStart = Math.max(rTip, rb);
  for (let i = 0; i < z; i++) {
    const c = rot + i * tau;
    const hTip = halfInt(Math.max(rTip, rb), rr, z);
    pts.push({ x: rTip * Math.cos(c - hTip), y: rTip * Math.sin(c - hTip) });
    for (let s = 1; s <= 2; s++) {
      const a = c - hTip + (2 * hTip * s) / 3;
      pts.push({ x: rTip * Math.cos(a), y: rTip * Math.sin(a) });
    }
    for (let s = 0; s <= flankN; s++) {
      const r = rStart + ((rRoot - rStart) * s) / flankN;
      const h = halfInt(r, rr, z);
      pts.push({ x: r * Math.cos(c + h), y: r * Math.sin(c + h) });
    }
    const hRoot = halfInt(rRoot, rr, z);
    const c2 = c + tau;
    const a1 = c + hRoot;
    const a2 = c2 - hTip;
    for (let s = 1; s <= 2; s++) {
      const a = a1 + ((a2 - a1) * s) / 3;
      pts.push({ x: rRoot * Math.cos(a), y: rRoot * Math.sin(a) });
    }
    for (let s = flankN; s >= 0; s--) {
      const r = rStart + ((rRoot - rStart) * s) / flankN;
      const h = halfInt(r, rr, z);
      pts.push({ x: r * Math.cos(c2 - h), y: r * Math.sin(c2 - h) });
    }
  }
  return pts;
}

function circle(r: number, n: number, rot = 0): V2[] {
  const pts: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return pts;
}

function rot2(p: V2, a: number): V2 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

function planetClock(zp: number, zs: number, k: number): number {
  const phi = (k * 2 * Math.PI) / 3;
  const sk = (phi * zs) / (2 * Math.PI);
  return phi + Math.PI - (0.5 - sk) * ((2 * Math.PI) / zp);
}

function unwrap(pts: V2[]): number[] {
  const out: number[] = [];
  let prev = Math.atan2(pts[0].y, pts[0].x);
  out.push(prev);
  for (let i = 1; i < pts.length; i++) {
    let a = Math.atan2(pts[i].y, pts[i].x);
    while (a < prev - Math.PI) a += Math.PI * 2;
    while (a > prev + Math.PI) a -= Math.PI * 2;
    out.push(a);
    prev = a;
  }
  return out;
}

function zipper(outer: V2[], inner: V2[]): Array<[V2, V2, V2]> {
  if (outer.length < 3 || inner.length < 3) return [];
  const ao = unwrap(outer);
  const ai = unwrap(inner);
  const tris: Array<[V2, V2, V2]> = [];
  let i = 0;
  let j = 0;
  const nO = outer.length;
  const nI = inner.length;
  const startO = ao[0];
  const startI = ai[0];
  while (i < nO || j < nI) {
    const nextO = i < nO ? ao[(i + 1) % nO] + (i + 1 >= nO ? Math.PI * 2 : 0) : Infinity;
    const nextI = j < nI ? ai[(j + 1) % nI] + (j + 1 >= nI ? Math.PI * 2 : 0) : Infinity;
    const o = outer[i % nO];
    const inn = inner[j % nI];
    if (i < nO && (j >= nI || nextO <= nextI)) {
      const o2 = outer[(i + 1) % nO];
      tris.push([o, o2, inn]);
      i++;
    } else if (j < nI) {
      const i2 = inner[(j + 1) % nI];
      tris.push([o, i2, inn]);
      j++;
    } else {
      break;
    }
  }
  void startO;
  void startI;
  return tris;
}

function lift(p: V2, z: number): V3 {
  return { x: p.x, y: p.y, z };
}

function addCap(
  faces: Face[],
  outer: V2[],
  hole: V2[] | null,
  z: number,
  front: boolean,
  color: RGB,
  alpha: number,
  cut = false,
): void {
  let cx = 0;
  let cy = 0;
  for (const q of outer) {
    cx += q.x;
    cy += q.y;
  }
  cx /= outer.length;
  cy /= outer.length;

  let rOuterMin = Infinity;
  for (const q of outer) {
    const d = Math.hypot(q.x - cx, q.y - cy);
    if (d < rOuterMin) rOuterMin = d;
  }

  let rHoleMax = 0;
  if (hole && hole.length >= 3) {
    for (const q of hole) {
      const d = Math.hypot(q.x - cx, q.y - cy);
      if (d > rHoleMax) rHoleMax = d;
    }
  }

  const pushTriBand = (ringOut: V2[], ringIn: V2[]) => {
    const tris = zipper(ringOut, ringIn);
    for (const t of tris) {
      const ordered = front ? t : [t[0], t[2], t[1]];
      faces.push({ p: ordered.map((q) => lift(q, z)), color, alpha, cut, capBias: 0.22 });
    }
  };

  if (!hole) {
    if (rOuterMin > 2.2) {
      const midR = rOuterMin * 0.94;
      const midRing = circle(midR, Math.max(24, Math.min(72, outer.length))).map((q) => ({
        x: q.x + cx,
        y: q.y + cy,
      }));
      pushTriBand(outer, midRing);
      const c = { x: cx, y: cy };
      for (let i = 0; i < midRing.length; i++) {
        const a = midRing[i];
        const b = midRing[(i + 1) % midRing.length];
        const tri = front ? [c, a, b] : [c, b, a];
        faces.push({ p: tri.map((q) => lift(q, z)), color, alpha, cut, capBias: 0.22 });
      }
      return;
    }
    const c = { x: cx, y: cy };
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i];
      const b = outer[(i + 1) % outer.length];
      const tri = front ? [c, a, b] : [c, b, a];
      faces.push({ p: tri.map((q) => lift(q, z)), color, alpha, cut, capBias: 0.22 });
    }
    return;
  }

  // Subdivide wide annular gear faces so tooth cap centroids stay local to each tooth (zero flank bleed!)
  if (rOuterMin > rHoleMax * 1.24) {
    const rootRingR = Math.max(rHoleMax * 1.08, rOuterMin * 0.96);
    const nMid = Math.max(36, Math.min(96, Math.round(outer.length / 3)));
    const midRing = circle(rootRingR, nMid).map((q) => ({ x: q.x + cx, y: q.y + cy }));
    pushTriBand(outer, midRing);
    pushTriBand(midRing, hole);
    return;
  }

  pushTriBand(outer, hole);
}

function addWall(
  faces: Face[],
  loop: V2[],
  z0: number,
  z1: number,
  outward: boolean,
  color: RGB,
  alpha: number,
  cut = false,
): void {
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const p = outward
      ? [lift(a, z0), lift(b, z0), lift(b, z1), lift(a, z1)]
      : [lift(a, z0), lift(a, z1), lift(b, z1), lift(b, z0)];
    faces.push({ p, color, alpha, cut });
  }
}

function addPrism(
  faces: Face[],
  outer: V2[],
  hole: V2[] | null,
  z0: number,
  z1: number,
  color: RGB,
  alpha: number,
): void {
  addCap(faces, outer, hole, z1, true, color, alpha);
  addCap(faces, outer, hole, z0, false, color, alpha);
  addWall(faces, outer, z0, z1, true, color, alpha);
  if (hole) addWall(faces, hole, z0, z1, false, color, alpha);
}

function addCylinder(
  faces: Face[],
  r: number,
  z0: number,
  z1: number,
  color: RGB,
  n: number,
  alpha = 1,
  hole = 0,
): void {
  const outer = circle(r, n);
  const inner = hole > 0 ? circle(hole, n) : null;
  addPrism(faces, outer, inner, z0, z1, color, alpha);
}

function armPoly(phi: number, r0: number, r1: number, halfW: number): V2[] {
  const dx = Math.cos(phi);
  const dy = Math.sin(phi);
  const px = -dy;
  const py = dx;
  const corners: V2[] = [
    { x: dx * r0 + px * halfW, y: dy * r0 + py * halfW },
    { x: dx * r1 + px * halfW, y: dy * r1 + py * halfW },
    { x: dx * r1 - px * halfW, y: dy * r1 - py * halfW },
    { x: dx * r0 - px * halfW, y: dy * r0 - py * halfW },
  ];
  return corners;
}

function keywayBox(r: number, z0: number, z1: number, ang: number): Face[] {
  const w = r * 0.28;
  const depth = r * 0.22;
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const local: V2[] = [
    { x: r - depth, y: -w },
    { x: r + 0.02, y: -w },
    { x: r + 0.02, y: w },
    { x: r - depth, y: w },
  ];
  const world = local.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
  const faces: Face[] = [];
  addPrism(faces, world, null, z0, z1, [48, 56, 68], 1);
  return faces;
}

type Kin = {
  ths: number;
  thH: number;
  thr: number;
  thp: number;
  ws: number;
  wH: number;
  wr: number;
  wp: number;
  ratio: number;
  nOut: number;
  nIn: number;
};

function kinematics(mode: Mode, zs: number, zp: number, zr: number, inputAngle: number, nIn: number): Kin {
  let ths = 0;
  let thH = 0;
  let thr = 0;
  let ws = 0;
  let wH = 0;
  let wr = 0;
  let ratio = 1;
  let nOut = 0;
  if (mode === "ringFixed") {
    ths = inputAngle;
    thr = 0;
    thH = (inputAngle * zs) / (zs + zr);
    ws = nIn;
    wr = 0;
    wH = (nIn * zs) / (zs + zr);
    ratio = 1 + zr / zs;
    nOut = nIn / ratio;
  } else if (mode === "carrierFixed") {
    ths = inputAngle;
    thH = 0;
    thr = (-inputAngle * zs) / zr;
    ws = nIn;
    wH = 0;
    wr = (-nIn * zs) / zr;
    ratio = -zr / zs;
    nOut = nIn / ratio;
  } else {
    thr = inputAngle;
    ths = 0;
    thH = (inputAngle * zr) / (zr + zs);
    wr = nIn;
    ws = 0;
    wH = (nIn * zr) / (zr + zs);
    ratio = 1 + zs / zr;
    nOut = nIn / ratio;
  }
  const thp = thH - (zs / zp) * (ths - thH);
  const wp = wH - (zs / zp) * (ws - wH);
  return { ths, thH, thr, thp, ws, wH, wr, wp, ratio, nOut, nIn };
}

function shade(color: RGB, normal: V3, light: V3): string {
  const nd = Math.max(0, normal.x * light.x + normal.y * light.y + normal.z * light.z);
  const hx = light.x;
  const hy = light.y;
  const hz = light.z + 1;
  const hl = Math.hypot(hx, hy, hz) || 1;
  const spec = Math.pow(Math.max(0, (normal.x * hx + normal.y * hy + normal.z * hz) / hl), 28);
  const amb = 0.34;
  const diff = 0.62 * nd;
  const k = amb + diff;
  const r = Math.min(255, color[0] * k + 255 * spec * 0.42);
  const g = Math.min(255, color[1] * k + 255 * spec * 0.42);
  const b = Math.min(255, color[2] * k + 255 * spec * 0.38);
  return "rgb(" + Math.round(r) + "," + Math.round(g) + "," + Math.round(b) + ")";
}

function faceNormal(p: V3[]): V3 {
  const a = p[0];
  const b = p[1];
  const c = p[2];
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  return { x: nx, y: ny, z: nz };
}

type Cam = { yaw: number; pitch: number; zoom: number };

function rotatePoint(p: V3, cam: Cam): V3 {
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const x1 = p.x * cy + p.z * sy;
  const z1 = -p.x * sy + p.z * cy;
  const y1 = p.y;
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;
  return { x: x1, y: y2, z: z2 };
}

function project(p: V3, cam: Cam, cx: number, cy: number, scale: number): { x: number; y: number; z: number } {
  const v = rotatePoint(p, cam);
  const dist = 220;
  const persp = dist / Math.max(40, dist - v.z);
  return { x: cx + v.x * scale * cam.zoom * persp, y: cy - v.y * scale * cam.zoom * persp, z: v.z };
}

const PRESETS: Record<ViewId, Cam> = {
  iso: { yaw: -0.62, pitch: 0.46, zoom: 1 },
  front: { yaw: 0, pitch: 0, zoom: 1 },
  side: { yaw: Math.PI / 2, pitch: 0.1, zoom: 1.02 },
  cut: { yaw: -0.5, pitch: 0.4, zoom: 1.05 },
};

function fmt(n: number, d = 2): string {
  if (!Number.isFinite(n)) return "—";
  const v = Math.abs(n) < 0.005 ? 0 : n;
  return v.toFixed(d);
}

function dirWord(n: number): string {
  if (Math.abs(n) < 0.02) return "固定";
  return n > 0 ? "逆时针" : "顺时针";
}

export default function App() {
  const theme = useGrokTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const [mode, setMode] = useState<Mode>("ringFixed");
  const [zs, setZs] = useState(18);
  const [zp, setZp] = useState(12);
  const [faceW, setFaceW] = useState(8);
  const [rpm, setRpm] = useState(24);
  const [running, setRunning] = useState(true);
  const [labels, setLabels] = useState(true);
  const [hideCarrier, setHideCarrier] = useState(false);
  const [transRing, setTransRing] = useState(false);
  const [pitchOn, setPitchOn] = useState(true);
  const [view, setView] = useState<ViewId>("iso");
  const [cutaway, setCutaway] = useState(false);

  const zr = zs + 2 * zp;
  const assembly = (zs + zr) / 3;
  const assemblyOk = Math.abs(assembly - Math.round(assembly)) < 1e-8;
  const adjacentL = (zs + zp) * Math.sin(Math.PI / 3);
  const adjacentR = zp + 2;
  const adjacentOk = adjacentL > adjacentR;
  const kinNow = kinematics(mode, zs, zp, zr, 0, rpm);

  const stateRef = useRef({
    mode,
    zs,
    zp,
    faceW,
    rpm,
    running,
    labels,
    hideCarrier,
    transRing,
    pitchOn,
    cutaway,
  });
  stateRef.current = { mode, zs, zp, faceW, rpm, running, labels, hideCarrier, transRing, pitchOn, cutaway };

  const camRef = useRef<Cam>({ ...PRESETS.iso });
  const camTarget = useRef<Cam>({ ...PRESETS.iso });
  const velRef = useRef({ yaw: 0, pitch: 0 });
  const angleRef = useRef(0);
  const meshCache = useRef<{ key: string; mesh: Mesh } | null>(null);

  const applyView = (id: ViewId) => {
    setView(id);
    camTarget.current = { ...PRESETS[id] };
    velRef.current = { yaw: 0, pitch: 0 };
    setCutaway(id === "cut");
    if (id === "cut") setTransRing(true);
    if (id === "front") setHideCarrier(false);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let lastT = 0;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchDist = 0;

    const resize = () => {
      const w = Math.max(280, wrap.clientWidth);
      const desiredH = Math.round(Math.min(560, Math.max(340, w * 0.78)));
      canvas.style.width = w + "px";
      canvas.style.height = desiredH + "px";
      const rect = canvas.getBoundingClientRect();
      const actualW = Math.max(280, Math.round(rect.width || w));
      const actualH = Math.max(200, Math.round(rect.height || desiredH));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pw = Math.round(actualW * dpr);
      const ph = Math.round(actualH * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    ro.observe(canvas);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const next = camTarget.current.zoom * (e.deltaY > 0 ? 0.92 : 1.08);
      camTarget.current.zoom = Math.min(2.6, Math.max(0.55, next));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        lastT = performance.now();
        velRef.current = { yaw: 0, pitch: 0 };
      } else if (pointers.size === 2) {
        dragging = false;
        const pts = Array.from(pointers.values());
        pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size >= 2) {
        const pts = Array.from(pointers.values());
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (pinchDist > 0) {
          const next = camTarget.current.zoom * (d / pinchDist);
          camTarget.current.zoom = Math.min(2.6, Math.max(0.55, next));
        }
        pinchDist = d;
        return;
      }
      if (!dragging) return;
      const now = performance.now();
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      const dt = Math.max(8, now - lastT);
      camTarget.current.yaw += dx * 0.008;
      camTarget.current.pitch += dy * 0.008;
      camTarget.current.pitch = Math.max(-1.25, Math.min(1.25, camTarget.current.pitch));
      velRef.current.yaw = (dx * 0.008) / dt;
      velRef.current.pitch = (dy * 0.008) / dt;
      lastX = e.clientX;
      lastY = e.clientY;
      lastT = now;
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (pointers.size === 0) dragging = false;
      if (pointers.size < 2) pinchDist = 0;
    };
    const onDbl = () => {
      camTarget.current = { ...PRESETS.iso };
      velRef.current = { yaw: 0, pitch: 0 };
      setView("iso");
      setCutaway(false);
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("dblclick", onDbl);

    const draw = (now: number) => {
      if (document.hidden) {
        last = now;
        raf = requestAnimationFrame(draw);
        return;
      }
      const dt = Math.min(40, now - last);
      last = now;
      const st = stateRef.current;
      if (st.running) {
        angleRef.current += ((st.rpm * Math.PI) / 30) * (dt / 1000);
      }
      if (!dragging && pointers.size === 0) {
        camTarget.current.yaw += velRef.current.yaw * dt;
        camTarget.current.pitch += velRef.current.pitch * dt;
        camTarget.current.pitch = Math.max(-1.25, Math.min(1.25, camTarget.current.pitch));
        const damp = Math.exp(-dt / 220);
        velRef.current.yaw *= damp;
        velRef.current.pitch *= damp;
      }
      const follow = 1 - Math.exp(-dt / 70);
      camRef.current.yaw += (camTarget.current.yaw - camRef.current.yaw) * follow;
      camRef.current.pitch += (camTarget.current.pitch - camRef.current.pitch) * follow;
      camRef.current.zoom += (camTarget.current.zoom - camRef.current.zoom) * follow;

      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      drawStudioBackdrop(ctx, w, h, true, {
        cx: w * 0.5,
        cy: h * 0.84,
        rx: Math.min(w, h) * 0.34,
        ry: Math.min(w, h) * 0.09,
      });
      ctx.strokeStyle = "rgba(120, 160, 210, 0.065)";
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 28) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const zsN = st.zs;
      const zpN = st.zp;
      const zrN = zsN + 2 * zpN;
      const b = st.faceW;
      const key = zsN + ":" + zpN;
      if (!meshCache.current || meshCache.current.key !== key) {
        const ringPhase = zpN % 2 === 0 ? 0 : Math.PI / zrN;
        const outerR = zrN / 2 + 1.25 + Math.max(2.2, zrN * 0.06);
        meshCache.current = {
          key,
          mesh: {
            sun: extOutline(zsN, 0),
            planet: extOutline(zpN, 0),
            ringInner: intInner(zrN, ringPhase),
            ringOuter: circle(outerR, 96),
          },
        };
      }
      const mesh = meshCache.current.mesh;
      const kin = kinematics(st.mode, zsN, zpN, zrN, angleRef.current, st.rpm);
      const rc = (zsN + zpN) / 2;
      const gap = Math.max(1.6, b * 0.22);
      const armT = Math.max(1.8, b * 0.32);
      const zGear0 = -b / 2;
      const zGear1 = b / 2;
      const zArm0 = zGear1 + gap;
      const zArm1 = zArm0 + armT;
      const faces: Face[] = [];

      const sunHole = Math.max(1.1, zsN * 0.16);
      const sunOuter = mesh.sun.map((p) => rot2(p, kin.ths));
      addPrism(faces, sunOuter, circle(sunHole, 28), zGear0, zGear1, SUN_COLOR, 1);

      const planetHoleR = Math.max(0.85, zpN * 0.11);
      for (let k = 0; k < 3; k++) {
        const phi = kin.thH + (k * 2 * Math.PI) / 3;
        const spin = planetClock(zpN, zsN, k) + kin.thp;
        const cxp = rc * Math.cos(phi);
        const cyp = rc * Math.sin(phi);
        const outer = mesh.planet.map((p) => {
          const q = rot2(p, spin);
          return { x: q.x + cxp, y: q.y + cyp };
        });
        const hole = circle(planetHoleR, 22).map((p) => ({ x: p.x + cxp, y: p.y + cyp }));
        addPrism(faces, outer, hole, zGear0, zGear1, PLANET_COLOR, 1);
      }

      const ringAlpha = st.transRing || st.cutaway ? 0.34 : 1;
      const ringInner = mesh.ringInner.map((p) => rot2(p, kin.thr));
      const ringOuter = mesh.ringOuter;
      const ringFaces: Face[] = [];
      addCap(ringFaces, ringOuter, ringInner, zGear1, true, RING_COLOR, ringAlpha, true);
      addCap(ringFaces, ringOuter, ringInner, zGear0, false, RING_COLOR, ringAlpha, true);
      addWall(ringFaces, ringOuter, zGear0, zGear1, true, RING_COLOR, ringAlpha, true);
      addWall(ringFaces, ringInner, zGear0, zGear1, false, RING_COLOR, Math.min(1, ringAlpha + 0.15), true);
      for (const f of ringFaces) {
        if (st.cutaway) {
          let sx = 0;
          let sy = 0;
          for (const p of f.p) {
            sx += p.x;
            sy += p.y;
          }
          const ang = Math.atan2(sy, sx);
          const a = ang < 0 ? ang + Math.PI * 2 : ang;
          if (a > 3.55 && a < 5.35) continue;
        }
        faces.push(f);
      }

      const housingZ1 = zGear0 - gap;
      const housingZ0 = housingZ1 - Math.max(1.4, b * 0.22);
      const housingOuter = circle(zrN / 2 + 1.25 + Math.max(2.2, zrN * 0.06) + 1.6, 72);
      const housingInner = circle(Math.max(2.4, zsN * 0.2), 32);
      addPrism(faces, housingOuter, housingInner, housingZ0, housingZ1, HOUSING_COLOR, st.transRing ? 0.45 : 0.92);

      const shaftR = Math.max(1.3, zsN * 0.13);
      const shaftBack = housingZ0 - Math.max(8, b * 1.15);
      addCylinder(faces, shaftR, shaftBack, zGear0, SHAFT_COLOR, 28);
      faces.push(...keywayBox(shaftR, shaftBack + 0.6, housingZ0 - 0.4, kin.ths));

      if (!st.hideCarrier) {
        const hubR = Math.max(2.2, zsN * 0.16);
        addCylinder(faces, hubR, zArm0, zArm1, CARRIER_COLOR, 32);
        const armW = Math.max(1.15, zpN * 0.09);
        for (let k = 0; k < 3; k++) {
          const phi = kin.thH + (k * 2 * Math.PI) / 3;
          const poly = armPoly(phi, hubR * 0.55, rc, armW);
          addPrism(faces, poly, null, zArm0, zArm1, CARRIER_COLOR, 1);
          const cxp = rc * Math.cos(phi);
          const cyp = rc * Math.sin(phi);
          const pinR = planetHoleR * 0.72;
          const collarR = planetHoleR * 0.92;
          const pin = circle(pinR, 18).map((p) => ({ x: p.x + cxp, y: p.y + cyp }));
          addPrism(faces, pin, null, zGear0 - 0.35, zArm1, PIN_COLOR, 1);
          const collar = circle(collarR, 18).map((p) => ({ x: p.x + cxp, y: p.y + cyp }));
          addPrism(faces, collar, null, zGear1 + 0.15, zArm0 - 0.08, PIN_COLOR, 1);
        }
        const outR = hubR * 0.72;
        const outLen = Math.max(7, b * 0.95);
        addCylinder(faces, outR, zArm1, zArm1 + outLen, SHAFT_COLOR, 26);
        faces.push(...keywayBox(outR, zArm1 + 0.5, zArm1 + outLen - 0.4, kin.thH));
      }

      const cam = camRef.current;
      const outerR = zrN / 2 + 4.5;
      const scale = (Math.min(w, h) * 0.42) / outerR;
      const cx = w * 0.5;
      const cy = h * 0.52;
      const lightWorld: V3 = { x: -0.35, y: 0.55, z: 0.76 };
      const light = rotatePoint(lightWorld, cam);
      const ll = Math.hypot(light.x, light.y, light.z) || 1;
      light.x /= ll;
      light.y /= ll;
      light.z /= ll;

      const drawn = faces.map((f) => {
        const vp = f.p.map((p) => rotatePoint(p, cam));
        let z = 0;
        for (const p of vp) z += p.z;
        z /= vp.length;
        const n = faceNormal(vp);
        const sortZ = z + (f.capBias && n.z > 0.08 ? f.capBias * n.z : 0);
        return { f, vp, z: sortZ, n };
      });
      drawn.sort((a, b2) => a.z - b2.z);

      for (const item of drawn) {
        if (item.n.z < -0.38 && item.f.alpha > 0.95) continue;
        const dist = 220;
        ctx.beginPath();
        item.vp.forEach((p, idx) => {
          const persp = dist / Math.max(40, dist - p.z);
          const x = cx + p.x * scale * cam.zoom * persp;
          const y = cy - p.y * scale * cam.zoom * persp;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
        const col = shadeStudioMetal(item.f.color, item.n.x, item.n.y, item.n.z, 0.44, true);
        fillAndSealFace(ctx, col, undefined, undefined, item.f.alpha);
      }
      void shade;
      void light;

      const proj = (p: V3) => project(p, cam, cx, cy, scale);

      if (st.pitchOn) {
        const zLine = zGear1 + 0.08;
        const drawCircle = (r: number, ox: number, oy: number, color: string) => {
          ctx.beginPath();
          const n = 80;
          for (let i = 0; i <= n; i++) {
            const a = (i / n) * Math.PI * 2;
            const q = proj({ x: ox + r * Math.cos(a), y: oy + r * Math.sin(a), z: zLine });
            if (i === 0) ctx.moveTo(q.x, q.y);
            else ctx.lineTo(q.x, q.y);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.3;
          ctx.setLineDash([5, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        };
        drawCircle(zsN / 2, 0, 0, "rgba(255, 206, 92, 0.9)");
        drawCircle(zrN / 2, 0, 0, "rgba(130, 176, 230, 0.85)");
        for (let k = 0; k < 3; k++) {
          const phi = kin.thH + (k * 2 * Math.PI) / 3;
          drawCircle(zpN / 2, rc * Math.cos(phi), rc * Math.sin(phi), "rgba(92, 230, 220, 0.9)");
          const sp = proj({ x: (zsN / 2) * Math.cos(phi), y: (zsN / 2) * Math.sin(phi), z: zLine + 0.2 });
          const rpnt = proj({ x: (zrN / 2) * Math.cos(phi), y: (zrN / 2) * Math.sin(phi), z: zLine + 0.2 });
          for (const pt of [sp, rpnt]) {
            const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, 9);
            g.addColorStop(0, "rgba(255, 244, 180, 0.95)");
            g.addColorStop(1, "rgba(255, 196, 64, 0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "#fff6c8";
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 2.4, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      const arrow = (radius: number, ang: number, speed: number, color: string, z: number) => {
        if (Math.abs(speed) < 0.02) return;
        const dir = speed >= 0 ? 1 : -1;
        const span = 0.7;
        ctx.beginPath();
        const n = 16;
        for (let i = 0; i <= n; i++) {
          const a = ang - dir * span * 0.5 + dir * span * (i / n);
          const q = proj({ x: radius * Math.cos(a), y: radius * Math.sin(a), z });
          if (i === 0) ctx.moveTo(q.x, q.y);
          else ctx.lineTo(q.x, q.y);
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
        const aEnd = ang + dir * span * 0.5;
        const tip = proj({ x: radius * Math.cos(aEnd), y: radius * Math.sin(aEnd), z });
        const aPrev = aEnd - dir * 0.12;
        const prev = proj({ x: radius * Math.cos(aPrev), y: radius * Math.sin(aPrev), z });
        const tx = tip.x - prev.x;
        const ty = tip.y - prev.y;
        const tl = Math.hypot(tx, ty) || 1;
        const ux = tx / tl;
        const uy = ty / tl;
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x - ux * 8 - uy * 4, tip.y - uy * 8 + ux * 4);
        ctx.lineTo(tip.x - ux * 8 + uy * 4, tip.y - uy * 8 - ux * 4);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      };

      if (st.labels) {
        const zL = zArm1 + 0.4;
        arrow(zsN / 2 + 1.6, -Math.PI / 2, kin.ws, "#ffd36a", zGear1 + 0.2);
        arrow(zrN / 2 + 2.4, Math.PI * 0.15, kin.wr, "#9ec4f0", zGear1 + 0.2);
        arrow(Math.max(3.2, zsN * 0.2), Math.PI * 0.7, kin.wH, "#e6edf5", zL);
        const phi0 = kin.thH;
        const pcx = rc * Math.cos(phi0);
        const pcy = rc * Math.sin(phi0);
        if (Math.abs(kin.wp) > 0.02) {
          const dir = kin.wp >= 0 ? 1 : -1;
          ctx.beginPath();
          for (let i = 0; i <= 14; i++) {
            const a = -0.3 + dir * 0.7 * (i / 14);
            const q = proj({ x: pcx + (zpN / 2 + 1.1) * Math.cos(a), y: pcy + (zpN / 2 + 1.1) * Math.sin(a), z: zGear1 + 0.25 });
            if (i === 0) ctx.moveTo(q.x, q.y);
            else ctx.lineTo(q.x, q.y);
          }
          ctx.strokeStyle = "#7ef0e6";
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        const callouts: Array<{ text: string; at: V3; lx: number; ly: number; color: string; align: "left" | "right" }> = [
          { text: "太阳轮 S  zₛ=" + zsN, at: { x: 0, y: 0, z: zGear1 }, lx: 14, ly: h - 52, color: "#ffd36a", align: "left" },
          {
            text: "行星轮 P  zₚ=" + zpN,
            at: { x: pcx, y: pcy, z: zGear1 },
            lx: w - 14,
            ly: 28,
            color: "#5eead4",
            align: "right",
          },
          {
            text: "内齿圈 R  zᵣ=" + zrN,
            at: { x: (zrN / 2 + 2) * Math.cos(2.4), y: (zrN / 2 + 2) * Math.sin(2.4), z: 0 },
            lx: 14,
            ly: 28,
            color: "#93c5fd",
            align: "left",
          },
          {
            text: st.hideCarrier ? "行星架 H（已隐藏）" : "行星架 H",
            at: { x: rc * 0.45 * Math.cos(kin.thH + 2.1), y: rc * 0.45 * Math.sin(kin.thH + 2.1), z: zArm1 },
            lx: w - 14,
            ly: h - 52,
            color: "#e2e8f0",
            align: "right",
          },
        ];
        for (const c of callouts) {
          const p = proj(c.at);
          drawStudioCallout(ctx, w, h, c.lx, c.ly, c.text, c.color, true, { x: p.x, y: p.y }, c.align);
        }
      }

      ctx.fillStyle = "rgba(210, 224, 240, 0.72)";
      ctx.font = "11px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("拖动旋转 · 双指或滚轮缩放 · 双击复位", 12, h - 18);

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("dblclick", onDbl);
    };
  }, []);

  const sliderStyle: CSSProperties = { width: "100%", accentColor: theme.text.accent };
  const labelStyle: CSSProperties = { color: theme.text.secondary, fontSize: 13, display: "flex", justifyContent: "space-between", gap: 8 };
  const rowStyle: CSSProperties = { display: "flex", flexDirection: "column", gap: 6 };
  const ctrlWrap: CSSProperties = { display: "flex", flexDirection: "column", gap: 12 };
  const toggles: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 12 };
  const views: CSSProperties = { display: "flex", flexWrap: "wrap", gap: 8 };

  const modeText =
    mode === "ringFixed"
      ? "固定内齿圈：太阳轮输入、行星架输出。传动比 iₛₕʳ = 1 + zᵣ/zₛ，输入与输出同向，减速比大、输出扭矩增大。常见于减速器主传动。"
      : mode === "carrierFixed"
        ? "固定行星架：太阳轮输入、内齿圈输出。传动比 iₛᵣᴴ = −zᵣ/zₛ，输出与输入反向，相当于定轴倒档减速。"
        : "固定太阳轮：内齿圈输入、行星架输出。传动比 iᵣₕˢ = 1 + zₛ/zᵣ，同向但减速比较小，适合需要同向微减速的场合。";

  const onZs = (e: ChangeEvent<HTMLInputElement>) => setZs(Number(e.target.value));
  const onZp = (e: ChangeEvent<HTMLInputElement>) => setZp(Number(e.target.value));
  const onB = (e: ChangeEvent<HTMLInputElement>) => setFaceW(Number(e.target.value));
  const onRpm = (e: ChangeEvent<HTMLInputElement>) => setRpm(Number(e.target.value));

  return (
    <Page
      title="行星齿轮减速器 · 2K-H 行星轮系"
      summary="可拖动旋转的三维行星轮系：太阳轮、三个行星轮、行星架和内齿圈分层装配，切换三种固定件，查看传动比、转速和装配条件。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="三维行星轮系实验台"
        actions={
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Button
              label={running ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setRunning((r) => !r)}
            />
            <Button
              label="复位视角"
              variant="quiet"
              icon="refresh"
              onClick={() => {
                applyView("iso");
                setTransRing(false);
                setHideCarrier(false);
              }}
            />
          </div>
        }
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
          <Segmented<ViewId>
            value={view}
            onChange={applyView}
            options={[
              { value: "iso", label: "3D 轴测" },
              { value: "front", label: "正面啮合" },
              { value: "side", label: "侧面分层" },
              { value: "cut", label: "透视剖开" },
            ]}
          />
          <div style={{ display: "flex", gap: 6 }}>
            <Button
              label="放大"
              variant="quiet"
              onClick={() => {
                camTarget.current.zoom = Math.min(2.6, camTarget.current.zoom * 1.15);
              }}
            />
            <Button
              label="缩小"
              variant="quiet"
              onClick={() => {
                camTarget.current.zoom = Math.max(0.55, camTarget.current.zoom / 1.15);
              }}
            />
          </div>
        </div>
        <div ref={wrapRef} style={{ width: "100%" }}>
          <canvas
            ref={canvasRef}
            style={{ display: "block", width: "100%", borderRadius: 12, touchAction: "none", cursor: "grab" }}
          />
        </div>
        <div style={toggles}>
          <Toggle label="3D 部位与参数标注" value={labels} onChange={setLabels} />
          <Toggle label="隐藏行星架" value={hideCarrier} onChange={setHideCarrier} />
          <Toggle label="半透明内齿圈" value={transRing} onChange={setTransRing} />
          <Toggle label="分度圆与啮合点" value={pitchOn} onChange={setPitchOn} />
        </div>
      </Section>

      <Section heading="传动模式与参数">
        <Segmented
          value={mode}
          onChange={setMode}
          options={[
            { value: "ringFixed", label: "固定内齿圈" },
            { value: "carrierFixed", label: "固定行星架" },
            { value: "sunFixed", label: "固定太阳轮" },
          ]}
        />
        <Text>{modeText}</Text>
        <div style={ctrlWrap}>
          <div style={rowStyle}>
            <div style={labelStyle}>
              <span>太阳轮齿数 zₛ</span>
              <span>{zs}</span>
            </div>
            <input type="range" min={12} max={30} step={1} value={zs} onChange={onZs} style={sliderStyle} />
          </div>
          <div style={rowStyle}>
            <div style={labelStyle}>
              <span>行星轮齿数 zₚ</span>
              <span>{zp}</span>
            </div>
            <input type="range" min={8} max={20} step={1} value={zp} onChange={onZp} style={sliderStyle} />
          </div>
          <div style={rowStyle}>
            <div style={labelStyle}>
              <span>内齿圈齿数 zᵣ = zₛ + 2zₚ</span>
              <span>{zr}</span>
            </div>
          </div>
          <div style={rowStyle}>
            <div style={labelStyle}>
              <span>齿宽 b</span>
              <span>{faceW.toFixed(1)}</span>
            </div>
            <input type="range" min={5} max={16} step={0.5} value={faceW} onChange={onB} style={sliderStyle} />
          </div>
          <div style={rowStyle}>
            <div style={labelStyle}>
              <span>输入转速 n入</span>
              <span>{rpm} r/min</span>
            </div>
            <input type="range" min={-60} max={60} step={1} value={rpm} onChange={onRpm} style={sliderStyle} />
          </div>
        </div>
      </Section>

      <Section heading="传动比与转速">
        <Table
          columns={["项目", "数值", "转向"]}
          rows={[
            ["传动比 i", fmt(kinNow.ratio, 3), kinNow.ratio < 0 ? "输出反向" : "输出同向"],
            ["输入转速 n入", fmt(rpm, 1) + " r/min", dirWord(rpm)],
            ["输出转速 n出", fmt(kinNow.nOut, 2) + " r/min", dirWord(kinNow.nOut)],
            ["太阳轮 nₛ", fmt(kinNow.ws, 2) + " r/min", dirWord(kinNow.ws)],
            ["行星轮自转 nₚ", fmt(kinNow.wp, 2) + " r/min", dirWord(kinNow.wp)],
            ["行星架 nʜ", fmt(kinNow.wH, 2) + " r/min", dirWord(kinNow.wH)],
            ["内齿圈 nᵣ", fmt(kinNow.wr, 2) + " r/min", dirWord(kinNow.wr)],
          ]}
        />
        <Text>
          转化机构法：相对行星架，(nₛ − nʜ) / (nᵣ − nʜ) = −zᵣ / zₛ。行星轮自转指行星轮绕自身轴线的绝对转速。
        </Text>
      </Section>

      <Section heading="装配条件校验">
        <Table
          columns={["条件", "计算", "结果"]}
          rows={[
            ["同心条件", "zᵣ = zₛ + 2zₚ = " + zs + " + 2×" + zp + " = " + zr, { text: "满足", tone: "success" }],
            [
              "装配条件",
              "(zₛ + zᵣ) / 3 = (" + zs + " + " + zr + ") / 3 = " + fmt(assembly, 3),
              assemblyOk ? { text: "满足，三个行星轮可均布装入", tone: "success" } : { text: "不满足，均布行星轮无法同时正确啮合", tone: "danger" },
            ],
            [
              "邻接条件",
              "(zₛ + zₚ) sin(π/3) = " + fmt(adjacentL, 2) + "，zₚ + 2 = " + fmt(adjacentR, 2),
              adjacentOk ? { text: "满足，相邻行星轮齿顶不相碰", tone: "success" } : { text: "不满足，相邻行星轮可能干涉", tone: "danger" },
            ],
          ]}
        />
        {!assemblyOk ? (
          <Callout tone="warning" lead="装配条件未满足">
            三个行星轮按 120° 均布时，至少有一个行星轮不能同时与太阳轮和内齿圈正确啮合，画面上会看到轮齿干涉。可调整齿数，使 (zₛ + zᵣ) / 3 为整数。
          </Callout>
        ) : null}
      </Section>

      <Section heading="三种固定方式">
        <Table
          columns={["固定件", "输入", "输出", "传动比", "特点"]}
          rows={[
            ["内齿圈 R", "太阳轮 S", "行星架 H", "1 + zᵣ/zₛ", "同向，减速比大，增扭"],
            ["行星架 H", "太阳轮 S", "内齿圈 R", "−zᵣ/zₛ", "反向，定轴倒档"],
            ["太阳轮 S", "内齿圈 R", "行星架 H", "1 + zₛ/zᵣ", "同向，微减速"],
          ]}
        />
      </Section>
    </Page>
  );
}
