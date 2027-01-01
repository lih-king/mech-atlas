import {
  Button,
  Callout,
  Equation,
  Frac,
  Grid,
  LineChart,
  Metrics,
  Page,
  Section,
  Segmented,
  Table,
  Text,
  Toggle,
  drawStudioBackdrop,
  fillAndSealFace,
  useCanvasResize,
  useCanvasWheel,
  useEffect,
  useGrokTheme,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type PointerEvent,
} from "grok/canvas";

interface Point2D {
  x: number;
  y: number;
}

interface Point3D {
  x: number;
  y: number;
  z: number;
}

interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
}

interface PoseSolution {
  valid: boolean;
  A: Point2D;
  B: Point2D;
  C: Point2D;
  D: Point2D;
  M: Point2D;
  phi1Deg: number;
  phi3Deg: number;
  gammaDeg: number;
}

interface ExtremeState {
  phi1Deg: number;
  B: Point2D;
  C: Point2D;
  alphaDeg: number;
}

interface LinkageAnalysis {
  canClose: boolean;
  grashofHolds: boolean;
  isChangePoint: boolean;
  s: number;
  l: number;
  p: number;
  q: number;
  sumSL: number;
  sumPQ: number;
  typeName: string;
  typeTone: "success" | "warning" | "danger" | undefined;
  summaryText: string;
  crankCanFullRotate: boolean;
  hasExtremePositions: boolean;
  extreme1: ExtremeState | null;
  extreme2: ExtremeState | null;
  thetaDeg: number | null;
  quickReturnK: number | null;
  gammaMinDeg: number | null;
  gammaMinPhi1Deg: number | null;
  feasibleMinDeg: number;
  feasibleMaxDeg: number;
}

interface PresetConfig {
  id: PresetId;
  label: string;
  L1: number;
  L2: number;
  L3: number;
  L4: number;
}

type PresetId = "crank-rocker" | "double-crank" | "double-rocker" | "parallelogram";
type SpeedId = "slow" | "medium" | "fast";
type BranchId = "open" | "crossed";
type CameraViewId = "iso" | "front" | "top";

interface Face3D {
  pts: Point3D[];
  normal: Point3D;
  baseColor: [number, number, number];
  alpha?: number;
  strokeColor?: string;
  specular?: number;
}

const PRESETS: PresetConfig[] = [
  { id: "crank-rocker", label: "曲柄摇杆", L1: 55, L2: 145, L3: 110, L4: 155 },
  { id: "double-crank", label: "双曲柄", L1: 115, L2: 135, L3: 125, L4: 65 },
  { id: "double-rocker", label: "双摇杆", L1: 110, L2: 60, L3: 115, L4: 150 },
  { id: "parallelogram", label: "平行四边形", L1: 80, L2: 150, L3: 80, L4: 150 },
];

const SPEED_DEG_PER_SEC: Record<SpeedId, number> = {
  slow: 36,
  medium: 78,
  fast: 140,
};

const CAMERA_PRESETS: Record<CameraViewId, { yaw: number; pitch: number }> = {
  iso: { yaw: -24, pitch: 28 },
  front: { yaw: 0, pitch: 6 },
  top: { yaw: -14, pitch: 54 },
};

const REFERENCE_TABLE_ROWS: string[][] = [
  ["s + l < p + q", "原动件 L1（连架杆）", "曲柄摇杆机构", "L1 整周回转，L3 往复摆动；存在极位夹角 θ 与急回特性"],
  ["s + l < p + q", "机架 L4", "双曲柄机构", "L1、L3 均可整周回转，常用于不等速回转传动"],
  ["s + l < p + q", "连杆 L2（最短杆对边）", "双摇杆机构（格拉霍夫型）", "两连架杆均为摇杆，连杆可相对机架整周回转"],
  ["s + l = p + q", "任意（如平行四边形）", "折展 / 奇异四杆机构", "共线位置存在运动不确定性，需靠惯性或辅助机构越过"],
  ["s + l > p + q", "任意", "双摇杆机构（非格拉霍夫型）", "无任何构件可整周回转，两连架杆均作摆动"],
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function normDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function angularDiffDeg(a: number, b: number): number {
  const d = Math.abs(normDeg(a) - normDeg(b));
  return d > 180 ? 360 - d : d;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return [r, g, b];
    }
  }
  return [59, 130, 246];
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Math.round(a[0] * (1 - t) + b[0] * t),
    Math.round(a[1] * (1 - t) + b[1] * t),
    Math.round(a[2] * (1 - t) + b[2] * t),
  ];
}

function solvePose(
  L1: number,
  L2: number,
  L3: number,
  L4: number,
  phi1Deg: number,
  branchSign: 1 | -1,
): PoseSolution | null {
  const rad = (phi1Deg * Math.PI) / 180;
  const A: Point2D = { x: 0, y: 0 };
  const D: Point2D = { x: L4, y: 0 };
  const B: Point2D = { x: L1 * Math.cos(rad), y: L1 * Math.sin(rad) };
  const dx = D.x - B.x;
  const dy = D.y - B.y;
  const d = Math.hypot(dx, dy);

  if (d < 1e-6 || d > L2 + L3 + 1e-6 || d < Math.abs(L2 - L3) - 1e-6) {
    return null;
  }

  const cosAlpha = clamp((L2 * L2 + d * d - L3 * L3) / (2 * L2 * d), -1, 1);
  const alpha = Math.acos(cosAlpha);
  const beta = Math.atan2(dy, dx);
  const theta2 = beta + branchSign * alpha;

  const C: Point2D = {
    x: B.x + L2 * Math.cos(theta2),
    y: B.y + L2 * Math.sin(theta2),
  };
  const M: Point2D = {
    x: (B.x + C.x) * 0.5,
    y: (B.y + C.y) * 0.5,
  };

  const cosMu = clamp((L2 * L2 + L3 * L3 - d * d) / (2 * L2 * L3), -1, 1);
  const muRad = Math.acos(cosMu);
  const gammaRad = muRad <= Math.PI * 0.5 ? muRad : Math.PI - muRad;
  const gammaDeg = (gammaRad * 180) / Math.PI;
  const phi3Deg = (Math.atan2(C.y - D.y, C.x - D.x) * 180) / Math.PI;

  return {
    valid: true,
    A,
    B,
    C,
    D,
    M,
    phi1Deg: normDeg(phi1Deg),
    phi3Deg,
    gammaDeg,
  };
}

function analyzeLinkage(
  L1: number,
  L2: number,
  L3: number,
  L4: number,
  branchSign: 1 | -1,
): LinkageAnalysis {
  const sorted = [L1, L2, L3, L4].sort((a, b) => a - b);
  const [s, p, q, l] = sorted;
  const sumSL = s + l;
  const sumPQ = p + q;
  const canClose = l < s + p + q - 1e-4;
  const isChangePoint = canClose && Math.abs(sumSL - sumPQ) < 0.5;
  const grashofHolds = canClose && sumSL <= sumPQ + 0.5;

  if (!canClose) {
    return {
      canClose: false,
      grashofHolds: false,
      isChangePoint: false,
      s,
      l,
      p,
      q,
      sumSL,
      sumPQ,
      typeName: "无法封闭",
      typeTone: "danger",
      summaryText: `最长杆 ${l} mm ≥ 其余三杆之和 ${s + p + q} mm，四根杆无法首尾相连构成封闭机构，请调小最长杆或增大其余杆长。`,
      crankCanFullRotate: false,
      hasExtremePositions: false,
      extreme1: null,
      extreme2: null,
      thetaDeg: null,
      quickReturnK: null,
      gammaMinDeg: null,
      gammaMinPhi1Deg: null,
      feasibleMinDeg: 0,
      feasibleMaxDeg: 0,
    };
  }

  let typeName = "双摇杆机构";
  let typeTone: "success" | "warning" | "danger" | undefined = "warning";
  let summaryText = "";

  if (isChangePoint) {
    const isParallelogram = Math.abs(L1 - L3) < 0.5 && Math.abs(L2 - L4) < 0.5;
    typeName = isParallelogram ? "平行四边形机构" : "临界折展机构";
    typeTone = "warning";
    summaryText = isParallelogram
      ? `s + l = ${sumSL.toFixed(0)} mm 等于 p + q = ${sumPQ.toFixed(0)} mm，且对边相等，为平行四边形临界双曲柄机构；共线位置存在运动分岔。`
      : `s + l = ${sumSL.toFixed(0)} mm 等于 p + q = ${sumPQ.toFixed(0)} mm，处于格拉霍夫临界折展状态，四杆共线时需靠惯性通过死点。`;
  } else if (sumSL < sumPQ) {
    if (L4 === s) {
      typeName = "双曲柄机构";
      typeTone = "success";
      summaryText = `s + l = ${sumSL.toFixed(0)} mm < p + q = ${sumPQ.toFixed(0)} mm，满足格拉霍夫条件，且机架 L4 为最短杆，L1 与 L3 均可作整周 360° 回转。`;
    } else if (L1 === s) {
      typeName = "曲柄摇杆机构";
      typeTone = "success";
      summaryText = `s + l = ${sumSL.toFixed(0)} mm < p + q = ${sumPQ.toFixed(0)} mm，满足格拉霍夫条件，且原动件 L1 为最短杆，L1 整周回转带动 L3 往复摆动。`;
    } else if (L3 === s) {
      typeName = "摇杆曲柄机构";
      typeTone = "warning";
      summaryText = `s + l = ${sumSL.toFixed(0)} mm < p + q = ${sumPQ.toFixed(0)} mm，从动件 L3 为最短杆；若由 L1 驱动则 L1 仅能往复摆动。`;
    } else {
      typeName = "双摇杆（格拉霍夫型）";
      typeTone = "warning";
      summaryText = `s + l = ${sumSL.toFixed(0)} mm < p + q = ${sumPQ.toFixed(0)} mm，但最短杆为连杆 L2（机架对边），因此两连架杆 L1、L3 均只能摆动。`;
    }
  } else {
    typeName = "双摇杆（非格拉霍夫）";
    typeTone = "warning";
    summaryText = `s + l = ${sumSL.toFixed(0)} mm > p + q = ${sumPQ.toFixed(0)} mm，不满足格拉霍夫条件，任意杆件均不能作整周回转。`;
  }

  const dMin = Math.abs(L4 - L1);
  const dMax = L4 + L1;
  const crankCanFullRotate =
    dMin >= Math.abs(L2 - L3) - 1e-4 && dMax <= L2 + L3 + 1e-4;

  let gammaMinDeg: number | null = null;
  let gammaMinPhi1Deg: number | null = null;
  const validAngles: number[] = [];

  for (let deg = 0; deg < 360; deg += 1) {
    const sol = solvePose(L1, L2, L3, L4, deg, branchSign);
    if (sol) {
      validAngles.push(deg);
      if (gammaMinDeg === null || sol.gammaDeg < gammaMinDeg) {
        gammaMinDeg = sol.gammaDeg;
        gammaMinPhi1Deg = deg;
      }
    }
  }

  if (crankCanFullRotate) {
    const s0 = solvePose(L1, L2, L3, L4, 0, branchSign);
    const s180 = solvePose(L1, L2, L3, L4, 180, branchSign);
    if (s0 && (gammaMinDeg === null || s0.gammaDeg < gammaMinDeg)) {
      gammaMinDeg = s0.gammaDeg;
      gammaMinPhi1Deg = 0;
    }
    if (s180 && (gammaMinDeg === null || s180.gammaDeg < gammaMinDeg)) {
      gammaMinDeg = s180.gammaDeg;
      gammaMinPhi1Deg = 180;
    }
  }

  let feasibleMinDeg = 0;
  let feasibleMaxDeg = 360;
  if (!crankCanFullRotate && validAngles.length > 0) {
    let maxGap = -1;
    let gapEndIdx = 0;
    for (let i = 0; i < validAngles.length; i++) {
      const cur = validAngles[i];
      const nxt = validAngles[(i + 1) % validAngles.length];
      const gap = i === validAngles.length - 1 ? 360 - cur + nxt : nxt - cur;
      if (gap > maxGap) {
        maxGap = gap;
        gapEndIdx = (i + 1) % validAngles.length;
      }
    }
    const startDeg = validAngles[gapEndIdx];
    const endRaw = validAngles[(gapEndIdx - 1 + validAngles.length) % validAngles.length];
    feasibleMinDeg = startDeg;
    feasibleMaxDeg = endRaw >= startDeg ? endRaw : endRaw + 360;
  }

  let extreme1: ExtremeState | null = null;
  let extreme2: ExtremeState | null = null;
  let thetaDeg: number | null = null;
  let quickReturnK: number | null = null;

  const isCrankRockerLike = crankCanFullRotate && L2 > L1 + 1e-4 && L4 !== s && !isChangePoint;
  if (isCrankRockerLike) {
    const a1 = L1 + L2;
    const a2 = L2 - L1;
    const cosA1 = (a1 * a1 + L4 * L4 - L3 * L3) / (2 * a1 * L4);
    const cosA2 = (a2 * a2 + L4 * L4 - L3 * L3) / (2 * a2 * L4);
    if (Math.abs(cosA1) <= 1 && Math.abs(cosA2) <= 1) {
      const alpha1Rad = branchSign * Math.acos(clamp(cosA1, -1, 1));
      const alpha2Rad = branchSign * Math.acos(clamp(cosA2, -1, 1));
      const phi1Ext1 = normDeg((alpha1Rad * 180) / Math.PI);
      const phi1Ext2 = normDeg(((alpha2Rad + Math.PI) * 180) / Math.PI);

      extreme1 = {
        phi1Deg: phi1Ext1,
        B: { x: L1 * Math.cos(alpha1Rad), y: L1 * Math.sin(alpha1Rad) },
        C: { x: a1 * Math.cos(alpha1Rad), y: a1 * Math.sin(alpha1Rad) },
        alphaDeg: (alpha1Rad * 180) / Math.PI,
      };
      extreme2 = {
        phi1Deg: phi1Ext2,
        B: { x: -L1 * Math.cos(alpha2Rad), y: -L1 * Math.sin(alpha2Rad) },
        C: { x: a2 * Math.cos(alpha2Rad), y: a2 * Math.sin(alpha2Rad) },
        alphaDeg: (alpha2Rad * 180) / Math.PI,
      };

      const rawTheta = Math.abs(extreme2.alphaDeg - extreme1.alphaDeg);
      thetaDeg = rawTheta > 180 ? 360 - rawTheta : rawTheta;
      if (thetaDeg < 179.5) {
        quickReturnK = (180 + thetaDeg) / (180 - thetaDeg);
      }
    }
  }

  return {
    canClose,
    grashofHolds,
    isChangePoint,
    s,
    l,
    p,
    q,
    sumSL,
    sumPQ,
    typeName,
    typeTone,
    summaryText,
    crankCanFullRotate,
    hasExtremePositions: Boolean(extreme1 && extreme2),
    extreme1,
    extreme2,
    thetaDeg,
    quickReturnK,
    gammaMinDeg,
    gammaMinPhi1Deg,
    feasibleMinDeg,
    feasibleMaxDeg,
  };
}

// ---------- 精密 3D 机械实体构建器（严格 Z 分层，零穿模） ----------

function buildCapsuleContour(p1: Point2D, p2: Point2D, radius: number, arcSegs: number): Point2D[] {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const ang = Math.atan2(dy, dx);
  const pts: Point2D[] = [];
  for (let i = 0; i <= arcSegs; i++) {
    const a = ang + Math.PI * 0.5 + (Math.PI * i) / arcSegs;
    pts.push({ x: p1.x + radius * Math.cos(a), y: p1.y + radius * Math.sin(a) });
  }
  for (let i = 0; i <= arcSegs; i++) {
    const a = ang - Math.PI * 0.5 + (Math.PI * i) / arcSegs;
    pts.push({ x: p2.x + radius * Math.cos(a), y: p2.y + radius * Math.sin(a) });
  }
  return pts;
}

function buildCircleContour(cx: number, cy: number, r: number, segs: number): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (Math.PI * 2 * i) / segs;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

function buildBoxContour(cx: number, cy: number, w: number, h: number): Point2D[] {
  const hw = w * 0.5;
  const hh = h * 0.5;
  return [
    { x: cx - hw, y: cy - hh },
    { x: cx + hw, y: cy - hh },
    { x: cx + hw, y: cy + hh },
    { x: cx - hw, y: cy + hh },
  ];
}

function buildChamferedExtrusionFaces(
  outerContour: Point2D[],
  innerTopContour: Point2D[] | null,
  z0: number,
  z1: number,
  chamferH: number,
  baseColor: [number, number, number],
  topColor: [number, number, number],
  strokeColor: string,
  specular: number,
): Face3D[] {
  const faces: Face3D[] = [];
  const n = outerContour.length;
  const zSideTop = innerTopContour ? z1 - chamferH : z1;

  // 侧面（按逆时针外法线）
  for (let i = 0; i < n; i++) {
    const a = outerContour[i];
    const b = outerContour[(i + 1) % n];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const len = Math.hypot(ex, ey) || 1;
    const nx = ey / len;
    const ny = -ex / len;
    faces.push({
      pts: [
        { x: a.x, y: a.y, z: z0 },
        { x: b.x, y: b.y, z: z0 },
        { x: b.x, y: b.y, z: zSideTop },
        { x: a.x, y: a.y, z: zSideTop },
      ],
      normal: { x: nx, y: ny, z: 0 },
      baseColor,
      strokeColor: "rgba(0,0,0,0.06)",
      specular,
    });
  }

  // 顶部倒角斜面（45° 金属倒角，高光更细腻）
  if (innerTopContour && innerTopContour.length === n) {
    for (let i = 0; i < n; i++) {
      const a0 = outerContour[i];
      const b0 = outerContour[(i + 1) % n];
      const a1 = innerTopContour[i];
      const b1 = innerTopContour[(i + 1) % n];
      const ex = b0.x - a0.x;
      const ey = b0.y - a0.y;
      const len = Math.hypot(ex, ey) || 1;
      const nx = (ey / len) * 0.707;
      const ny = (-ex / len) * 0.707;
      faces.push({
        pts: [
          { x: a0.x, y: a0.y, z: zSideTop },
          { x: b0.x, y: b0.y, z: zSideTop },
          { x: b1.x, y: b1.y, z: z1 },
          { x: a1.x, y: a1.y, z: z1 },
        ],
        normal: { x: nx, y: ny, z: 0.707 },
        baseColor: mixRgb(baseColor, [255, 255, 255], 0.14),
        strokeColor: "rgba(255,255,255,0.08)",
        specular: specular * 1.25,
      });
    }
    faces.push({
      pts: innerTopContour.map((p) => ({ x: p.x, y: p.y, z: z1 })),
      normal: { x: 0, y: 0, z: 1 },
      baseColor: topColor,
      strokeColor,
      specular,
    });
  } else {
    faces.push({
      pts: outerContour.map((p) => ({ x: p.x, y: p.y, z: z1 })),
      normal: { x: 0, y: 0, z: 1 },
      baseColor: topColor,
      strokeColor,
      specular,
    });
  }
  // 底面封闭（从下方/侧后方观察时不再漏空）
  faces.push({
    pts: [...outerContour].reverse().map((p) => ({ x: p.x, y: p.y, z: z0 })),
    normal: { x: 0, y: 0, z: -1 },
    baseColor,
    strokeColor,
    specular: specular * 0.85,
  });

  return faces;
}

export default function App() {
  const theme = useGrokTheme();

  const [preset, setPreset] = useState<PresetId>("crank-rocker");
  const [L1, setL1] = useState<number>(55);
  const [L2, setL2] = useState<number>(145);
  const [L3, setL3] = useState<number>(110);
  const [L4, setL4] = useState<number>(155);
  const [phi1Deg, setPhi1Deg] = useState<number>(42);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<SpeedId>("medium");
  const [branch, setBranch] = useState<BranchId>("open");

  const [cameraView, setCameraView] = useState<CameraViewId>("iso");
  const [yawDeg, setYawDeg] = useState<number>(CAMERA_PRESETS.iso.yaw);
  const [pitchDeg, setPitchDeg] = useState<number>(CAMERA_PRESETS.iso.pitch);
  const [zoom, setZoom] = useState<number>(1.0);

  const [showExtremes, setShowExtremes] = useState<boolean>(true);
  const [showGamma, setShowGamma] = useState<boolean>(true);
  const [showTraces, setShowTraces] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasResizeRev = useCanvasResize(canvasRef);

  useCanvasWheel(canvasRef, (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 0.92 : 1.08;
    setZoom((z) => clamp(z * factor, 0.65, 2.2));
  });
  const dragRef = useRef<{ active: boolean; x: number; y: number; yaw: number; pitch: number }>({
    active: false,
    x: 0,
    y: 0,
    yaw: CAMERA_PRESETS.iso.yaw,
    pitch: CAMERA_PRESETS.iso.pitch,
  });

  const branchSign: 1 | -1 = branch === "open" ? 1 : -1;

  const analysis = useMemo(
    () => analyzeLinkage(L1, L2, L3, L4, branchSign),
    [L1, L2, L3, L4, branchSign],
  );

  // 动画驱动
  const dirRef = useRef<1 | -1>(1);
  useEffect(() => {
    if (!playing || !analysis.canClose) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const step = SPEED_DEG_PER_SEC[speed] * dt;

      setPhi1Deg((prev) => {
        if (analysis.crankCanFullRotate) {
          return normDeg(prev + step);
        }
        const lo = analysis.feasibleMinDeg + 0.5;
        const hi = analysis.feasibleMaxDeg - 0.5;
        if (hi <= lo) return normDeg(analysis.feasibleMinDeg);

        let unwrapped = prev;
        if (unwrapped < lo - 180) unwrapped += 360;
        if (unwrapped > hi + 180) unwrapped -= 360;
        let next = unwrapped + dirRef.current * step;
        if (next >= hi) {
          next = hi;
          dirRef.current = -1;
        } else if (next <= lo) {
          next = lo;
          dirRef.current = 1;
        }
        return normDeg(next);
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, speed, analysis.canClose, analysis.crankCanFullRotate, analysis.feasibleMinDeg, analysis.feasibleMaxDeg]);

  const currentPose = useMemo(() => {
    const direct = solvePose(L1, L2, L3, L4, phi1Deg, branchSign);
    if (direct) return direct;
    if (analysis.canClose) {
      return solvePose(L1, L2, L3, L4, analysis.feasibleMinDeg + 0.5, branchSign);
    }
    return null;
  }, [L1, L2, L3, L4, phi1Deg, branchSign, analysis.canClose, analysis.feasibleMinDeg]);

  const { couplerTrace, rockerArcPoints, gammaChartPoints } = useMemo(() => {
    const trace: Point2D[] = [];
    const rockerPts: Point2D[] = [];
    const chartPts: Array<{ label: string; value: number }> = [];

    if (!analysis.canClose) {
      return { couplerTrace: trace, rockerArcPoints: rockerPts, gammaChartPoints: chartPts };
    }

    for (let deg = 0; deg <= 360; deg += 4) {
      const sol = solvePose(L1, L2, L3, L4, deg, branchSign);
      if (sol) {
        trace.push(sol.M);
        rockerPts.push(sol.C);
      }
    }

    for (let deg = 0; deg <= 360; deg += 10) {
      const sol = solvePose(L1, L2, L3, L4, deg, branchSign);
      if (sol) {
        chartPts.push({
          label: `${deg}°`,
          value: Number(sol.gammaDeg.toFixed(1)),
        });
      }
    }

    return { couplerTrace: trace, rockerArcPoints: rockerPts, gammaChartPoints: chartPts };
  }, [L1, L2, L3, L4, branchSign, analysis.canClose]);

  const handleSelectPreset = (id: PresetId) => {
    const found = PRESETS.find((item) => item.id === id);
    if (!found) return;
    setPreset(id);
    setL1(found.L1);
    setL2(found.L2);
    setL3(found.L3);
    setL4(found.L4);
    setPhi1Deg(42);
    setPlaying(true);
  };

  const handleSelectCameraView = (view: CameraViewId) => {
    setCameraView(view);
    setYawDeg(CAMERA_PRESETS[view].yaw);
    setPitchDeg(CAMERA_PRESETS[view].pitch);
    setZoom(1.0);
  };

  const jumpToAngle = (deg: number) => {
    setPlaying(false);
    setPhi1Deg(normDeg(deg));
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      x: e.clientX,
      y: e.clientY,
      yaw: yawDeg,
      pitch: pitchDeg,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    // 严格保持在正面及上方观察域，配合严格 Z 分层彻底杜绝穿模
    setYawDeg(clamp(dragRef.current.yaw + dx * 0.45, -62, 62));
    setPitchDeg(clamp(dragRef.current.pitch + dy * 0.35, 4, 72));
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const nearDeadCenterLabel = useMemo(() => {
    if (!analysis.extreme1 || !analysis.extreme2) return null;
    if (angularDiffDeg(phi1Deg, analysis.extreme1.phi1Deg) <= 2.5) {
      return "死点 1（拉直共线）";
    }
    if (angularDiffDeg(phi1Deg, analysis.extreme2.phi1Deg) <= 2.5) {
      return "死点 2（重叠共线）";
    }
    return null;
  }, [phi1Deg, analysis.extreme1, analysis.extreme2]);

  const colorL1 = theme.dataviz.categorical[0];
  const colorL2 = theme.dataviz.categorical[1];
  const colorL3 = theme.dataviz.categorical[2];

  // ---------- 严格 Z 分层精密 3D CNC 实体渲染（绝对零穿模） ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(300, Math.round(canvas.clientWidth || 760));
    const cssH = Math.max(260, Math.round(canvas.clientHeight || 430));
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDark = theme.kind === "dark";
    drawStudioBackdrop(ctx, cssW, cssH, isDark);

    // 场景包围盒与自适应缩放
    let minX = -L1 - 28;
    let maxX = L4 + L3 + 28;
    let minY = -Math.max(L1, L3) * 0.9 - 28;
    let maxY = Math.max(L1, L3) * 1.1 + 28;

    for (const pt of couplerTrace) {
      minX = Math.min(minX, pt.x - 18);
      maxX = Math.max(maxX, pt.x + 18);
      minY = Math.min(minY, pt.y - 18);
      maxY = Math.max(maxY, pt.y + 18);
    }
    for (const pt of rockerArcPoints) {
      minX = Math.min(minX, pt.x - 18);
      maxX = Math.max(maxX, pt.x + 18);
      minY = Math.min(minY, pt.y - 18);
      maxY = Math.max(maxY, pt.y + 18);
    }

    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const centerZ = 18;
    const span = Math.max(185, maxX - minX, (maxY - minY) * 1.38);
    const scale = Math.min((cssW - 96) / span, (cssH - 90) / (span * 0.72)) * zoom;

    const yaw = (yawDeg * Math.PI) / 180;
    const pitch = (pitchDeg * Math.PI) / 180;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const camDist = 960;

    const toView = (p: Point3D): Point3D => {
      const rx = p.x - centerX;
      const ry = p.y - centerY;
      const rz = p.z - centerZ;
      const x1 = rx * cosY + rz * sinY;
      const z1 = -rx * sinY + rz * cosY;
      const y2 = ry * cosP - z1 * sinP;
      const z2 = ry * sinP + z1 * cosP;
      return { x: x1, y: y2, z: z2 };
    };

    const project = (p: Point3D): ProjectedPoint => {
      const v = toView(p);
      const persp = camDist / Math.max(180, camDist - v.z * 0.85);
      return {
        x: cssW * 0.5 + v.x * scale * persp,
        y: cssH * 0.53 - v.y * scale * persp,
        depth: v.z,
      };
    };

    const lightRaw = { x: -0.42, y: 0.58, z: 0.7 };
    const lightLen = Math.hypot(lightRaw.x, lightRaw.y, lightRaw.z);
    const lightDir: Point3D = {
      x: lightRaw.x / lightLen,
      y: lightRaw.y / lightLen,
      z: lightRaw.z / lightLen,
    };

    // 绘制单个独立刚体部件的面片组（内部按深度排序，不同 Z 层绝不混排，彻底零穿模）
    const drawSolidFaces = (faces: Face3D[]) => {
      const items = faces
        .map((face) => {
          const projPts = face.pts.map(project);
          let depthSum = 0;
          for (const p of projPts) depthSum += p.depth;
          const avgDepth = depthSum / projPts.length;
          const a = projPts[0];
          const b = projPts[1];
          const c = projPts[2];
          const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
          return { face, projPts, avgDepth, visible: cross <= 0.4 };
        })
        .filter((it) => it.visible)
        .sort((a, b) => a.avgDepth - b.avgDepth);

      for (const item of items) {
        const { face, projPts } = item;
        const nDotL = Math.max(
          0,
          face.normal.x * lightDir.x + face.normal.y * lightDir.y + face.normal.z * lightDir.z,
        );
        const ambient = isDark ? 0.34 : 0.42;
        const diffuse = (isDark ? 0.62 : 0.55) * nDotL;
        const spec = (face.specular ?? 0.35) * Math.pow(nDotL, 10) * 64;
        const shade = ambient + diffuse;

        const r = clamp(Math.round(face.baseColor[0] * shade + spec), 0, 255);
        const g = clamp(Math.round(face.baseColor[1] * shade + spec), 0, 255);
        const b = clamp(Math.round(face.baseColor[2] * shade + spec), 0, 255);

        ctx.beginPath();
        projPts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        fillAndSealFace(ctx, `rgb(${r}, ${g}, ${b})`, face.strokeColor, 0.75, face.alpha ?? 1);
      }
    };

    const drawCylinderSolid = (
      cx: number,
      cy: number,
      r: number,
      z0: number,
      z1: number,
      segs: number,
      baseColor: [number, number, number],
      chamfer: number,
      specular: number,
    ) => {
      const outer = buildCircleContour(cx, cy, r, segs);
      const inner = chamfer > 0 ? buildCircleContour(cx, cy, Math.max(0.5, r - chamfer), segs) : null;
      const topCol = mixRgb(baseColor, [255, 255, 255], 0.08);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          outer,
          inner,
          z0,
          z1,
          chamfer,
          baseColor,
          topCol,
          isDark ? "rgba(15,23,42,0.45)" : "rgba(15,23,42,0.22)",
          specular,
        ),
      );
    };

    const drawBoxSolid = (
      cx: number,
      cy: number,
      w: number,
      h: number,
      z0: number,
      z1: number,
      baseColor: [number, number, number],
      chamfer: number,
      specular: number,
    ) => {
      const outer = buildBoxContour(cx, cy, w, h);
      const inner = chamfer > 0 ? buildBoxContour(cx, cy, Math.max(2, w - chamfer * 2), Math.max(2, h - chamfer * 2)) : null;
      const topCol = mixRgb(baseColor, [255, 255, 255], 0.06);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          outer,
          inner,
          z0,
          z1,
          chamfer,
          baseColor,
          topCol,
          isDark ? "rgba(15,23,42,0.45)" : "rgba(15,23,42,0.22)",
          specular,
        ),
      );
    };

    // 绘制精密 CNC 机械连杆（带倒角本体 + 减重铣槽 + 两端加强凸台与青铜轴套）
    const drawMachinedLink = (
      p1: Point2D,
      p2: Point2D,
      radius: number,
      z0: number,
      z1: number,
      baseRgb: [number, number, number],
    ) => {
      const edgeCol = isDark ? "rgba(15,23,42,0.52)" : "rgba(15,23,42,0.24)";
      const topRgb = mixRgb(baseRgb, [255, 255, 255], 0.08);
      const outer = buildCapsuleContour(p1, p2, radius, 12);
      const inner = buildCapsuleContour(p1, p2, Math.max(2, radius - 1.3), 12);
      drawSolidFaces(
        buildChamferedExtrusionFaces(outer, inner, z0, z1, 1.2, baseRgb, topRgb, edgeCol, 0.58),
      );

      // 中段 CNC 减重凹槽（当杆长足够时绘制）
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      if (len > radius * 4.2) {
        const ux = (p2.x - p1.x) / len;
        const uy = (p2.y - p1.y) / len;
        const inset = radius * 1.65;
        const s1: Point2D = { x: p1.x + ux * inset, y: p1.y + uy * inset };
        const s2: Point2D = { x: p2.x - ux * inset, y: p2.y - uy * inset };
        const slotPts = buildCapsuleContour(s1, s2, radius * 0.42, 8).map((pt) =>
          project({ x: pt.x, y: pt.y, z: z1 + 0.08 }),
        );
        const slotRgb = mixRgb(baseRgb, [15, 23, 42], 0.36);
        ctx.save();
        ctx.beginPath();
        slotPts.forEach((pt, i) => {
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        ctx.fillStyle = `rgb(${slotRgb[0]}, ${slotRgb[1]}, ${slotRgb[2]})`;
        ctx.fill();
        ctx.strokeStyle = isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.22)";
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.restore();
      }

      // 两端青铜耐磨轴套环（贴合在杆顶面）
      for (const endPt of [p1, p2]) {
        const ringPts = buildCircleContour(endPt.x, endPt.y, radius * 0.72, 16).map((pt) =>
          project({ x: pt.x, y: pt.y, z: z1 + 0.12 }),
        );
        ctx.save();
        ctx.beginPath();
        ringPts.forEach((pt, i) => {
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        ctx.fillStyle = "rgba(212, 162, 76, 0.9)";
        ctx.fill();
        ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.restore();
      }
    };

    const rgbRail: [number, number, number] = isDark ? [58, 68, 86] : [126, 140, 160];
    const rgbPedestal: [number, number, number] = isDark ? [82, 95, 118] : [100, 116, 139];
    const rgbSteel: [number, number, number] = isDark ? [208, 218, 230] : [224, 231, 240];
    const rgbBronze: [number, number, number] = [212, 162, 76];
    const rgbL1 = hexToRgb(colorL1);
    const rgbL2 = hexToRgb(colorL2);
    const rgbL3 = hexToRgb(colorL3);

    // ==================== LAYER 0: 实验台平面网格与柔和投影 (z = -8) ====================
    const gridZ = -8;
    const gridStep = 30;
    const gxStart = Math.floor((centerX - span * 0.65) / gridStep) * gridStep;
    const gxEnd = Math.ceil((centerX + span * 0.65) / gridStep) * gridStep;
    const gyStart = Math.floor((centerY - span * 0.45) / gridStep) * gridStep;
    const gyEnd = Math.ceil((centerY + span * 0.45) / gridStep) * gridStep;

    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.11)" : "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 1;
    for (let x = gxStart; x <= gxEnd; x += gridStep) {
      const p0 = project({ x, y: gyStart, z: gridZ });
      const p1 = project({ x, y: gyEnd, z: gridZ });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    for (let y = gyStart; y <= gyEnd; y += gridStep) {
      const p0 = project({ x: gxStart, y, z: gridZ });
      const p1 = project({ x: gxEnd, y, z: gridZ });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();

    if (currentPose) {
      const drawShadowBar = (p1: Point2D, p2: Point2D, widthMm: number, zHeight: number) => {
        const offX = zHeight * 0.24;
        const offY = -zHeight * 0.26;
        const s1 = project({ x: p1.x + offX, y: p1.y + offY, z: gridZ + 0.4 });
        const s2 = project({ x: p2.x + offX, y: p2.y + offY, z: gridZ + 0.4 });
        ctx.save();
        ctx.strokeStyle = isDark ? "rgba(0, 0, 0, 0.42)" : "rgba(15, 23, 42, 0.11)";
        ctx.lineWidth = Math.max(4, widthMm * scale);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
        ctx.stroke();
        ctx.restore();
      };
      drawShadowBar({ x: 0, y: 0 }, { x: L4, y: 0 }, 20, 4);
      drawShadowBar(currentPose.A, currentPose.B, 14, 16);
      drawShadowBar(currentPose.B, currentPose.C, 13, 28);
      drawShadowBar(currentPose.D, currentPose.C, 14, 40);
    }

    // ==================== LAYER 1: 铸铁 T 型槽机架导轨 L4 (z: -7 .. 1) ====================
    {
      const outer = buildCapsuleContour({ x: 0, y: 0 }, { x: L4, y: 0 }, 15, 10);
      const inner = buildCapsuleContour({ x: 0, y: 0 }, { x: L4, y: 0 }, 13.5, 10);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          outer,
          inner,
          -7,
          1,
          1.4,
          rgbRail,
          mixRgb(rgbRail, [255, 255, 255], 0.06),
          isDark ? "rgba(15,23,42,0.5)" : "rgba(15,23,42,0.22)",
          0.28,
        ),
      );
      // 导轨顶面 T 型槽暗线
      if (L4 > 46) {
        const slot = buildCapsuleContour({ x: 18, y: 0 }, { x: L4 - 18, y: 0 }, 3.2, 6).map((pt) =>
          project({ x: pt.x, y: pt.y, z: 1.1 }),
        );
        ctx.save();
        ctx.beginPath();
        slot.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.72)" : "rgba(51, 65, 85, 0.35)";
        ctx.fill();
        ctx.restore();
      }
    }

    // ==================== LAYER 2: 轴承支座 A (z: 1..10) 与加高阶梯支座 D (z: 1..10) ====================
    // 先按观察深度排 A、D 两个独立底座，避免侧面遮挡错误
    const pedestals = [
      { id: "A", x: 0, y: 0, depth: toView({ x: 0, y: 0, z: 5 }).z },
      { id: "D", x: L4, y: 0, depth: toView({ x: L4, y: 0, z: 5 }).z },
    ].sort((a, b) => a.depth - b.depth);

    for (const ped of pedestals) {
      drawBoxSolid(ped.x, ped.y, 32, 26, 1, 5.5, rgbPedestal, 1.0, 0.32);
      // 四个六角地脚螺栓
      for (const [bx, by] of [
        [-11, -8.5],
        [11, -8.5],
        [-11, 8.5],
        [11, 8.5],
      ]) {
        drawCylinderSolid(ped.x + bx, ped.y + by, 2.3, 5.5, 7.6, 6, rgbSteel, 0.4, 0.7);
      }
      // 主轴承座圆柱体
      drawCylinderSolid(ped.x, ped.y, 10.5, 5.5, 10.5, 18, rgbPedestal, 1.0, 0.42);
      // 青铜止推垫片
      drawCylinderSolid(ped.x, ped.y, 7.4, 10.5, 12, 16, rgbBronze, 0.3, 0.65);
    }

    // ==================== LAYER 3: 曲柄 L1 独立层 (z: 12..21) + D 处阶梯立柱中段 ====================
    // 轨迹圆在 z = 12 平面先画，不盖住实体
    if (showTraces && analysis.canClose) {
      ctx.save();
      ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.34)" : "rgba(100, 116, 139, 0.36)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (Math.PI * 2 * i) / 72;
        const sp = project({ x: L1 * Math.cos(a), y: L1 * Math.sin(a), z: 12 });
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (currentPose) {
      // D 支座在 L1 层高度的立柱段 (z: 12..23) 与 L1 本体按深度排序
      const dColDepth = toView({ x: L4, y: 0, z: 17 }).z;
      const l1Depth = toView({
        x: (currentPose.A.x + currentPose.B.x) * 0.5,
        y: (currentPose.A.y + currentPose.B.y) * 0.5,
        z: 17,
      }).z;

      const renderL1 = () => {
        drawMachinedLink(currentPose.A, currentPose.B, 8.2, 12, 21, rgbL1);
        // A 处固定销轴顶端帽（A 仅连接 L1，顶部干净收口在 z = 25.5）
        drawCylinderSolid(currentPose.A.x, currentPose.A.y, 4.4, 21, 24.5, 16, rgbSteel, 0.6, 0.8);
        drawCylinderSolid(currentPose.A.x, currentPose.A.y, 2.4, 24.5, 25.6, 6, rgbBronze, 0.2, 0.85);
        // B 处连接 L1 -> L2 的青铜垫圈 (z: 21..23.5)
        drawCylinderSolid(currentPose.B.x, currentPose.B.y, 6.2, 21, 23.5, 16, rgbBronze, 0.3, 0.7);
      };

      const renderDColMid = () => {
        drawCylinderSolid(L4, 0, 8.2, 12, 23.5, 18, rgbPedestal, 0.6, 0.45);
      };

      if (dColDepth < l1Depth) {
        renderDColMid();
        renderL1();
      } else {
        renderL1();
        renderDColMid();
      }

      // ==================== LAYER 4: 连杆 L2 独立层 (z: 23.5..32.5) + D 支座上段 ====================
      const dColTopDepth = toView({ x: L4, y: 0, z: 28 }).z;
      const l2Depth = toView({ x: currentPose.M.x, y: currentPose.M.y, z: 28 }).z;

      const renderL2 = () => {
        drawMachinedLink(currentPose.B, currentPose.C, 7.6, 23.5, 32.5, rgbL2);
        // B 处销轴顶帽（B 连接 L1 与 L2，收口在 z = 36.8）
        drawCylinderSolid(currentPose.B.x, currentPose.B.y, 4.2, 32.5, 35.8, 16, rgbSteel, 0.6, 0.8);
        drawCylinderSolid(currentPose.B.x, currentPose.B.y, 2.3, 35.8, 36.9, 6, rgbBronze, 0.2, 0.85);
        // C 处连接 L2 -> L3 的青铜垫圈 (z: 32.5..35)
        drawCylinderSolid(currentPose.C.x, currentPose.C.y, 6.2, 32.5, 35, 16, rgbBronze, 0.3, 0.7);
        // 连杆中点 M 描笔头
        if (showTraces) {
          drawCylinderSolid(currentPose.M.x, currentPose.M.y, 3.2, 32.5, 36, 12, rgbBronze, 0.4, 0.8);
        }
      };

      const renderDColTop = () => {
        drawCylinderSolid(L4, 0, 7.8, 23.5, 33.5, 18, rgbPedestal, 0.6, 0.45);
        drawCylinderSolid(L4, 0, 6.8, 33.5, 35, 16, rgbBronze, 0.3, 0.7);
      };

      if (dColTopDepth < l2Depth) {
        renderDColTop();
        renderL2();
      } else {
        renderL2();
        renderDColTop();
      }

      // ==================== LAYER 5: 摇杆 L3 独立层 (z: 35..44) + C/D 顶帽 ====================
      drawMachinedLink(currentPose.D, currentPose.C, 8.2, 35, 44, rgbL3);
      // C、D 顶帽
      drawCylinderSolid(currentPose.C.x, currentPose.C.y, 4.2, 44, 47.4, 16, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(currentPose.C.x, currentPose.C.y, 2.3, 47.4, 48.5, 6, rgbBronze, 0.2, 0.85);
      drawCylinderSolid(currentPose.D.x, currentPose.D.y, 4.4, 44, 47.4, 16, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(currentPose.D.x, currentPose.D.y, 2.4, 47.4, 48.5, 6, rgbBronze, 0.2, 0.85);
    }

    // ==================== LAYER 6: 浮空工程标注层（轨迹 / 极位 θ / 传动角 γ / 标签） ====================
    if (showTraces && analysis.canClose && couplerTrace.length > 2) {
      ctx.save();
      ctx.strokeStyle = colorL2;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      couplerTrace.forEach((pt, idx) => {
        const sp = project({ x: pt.x, y: pt.y, z: 36 });
        if (idx === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    if (showExtremes && analysis.hasExtremePositions && analysis.extreme1 && analysis.extreme2) {
      const e1 = analysis.extreme1;
      const e2 = analysis.extreme2;
      const zExt = 49;
      const pA = project({ x: 0, y: 0, z: zExt });
      const pD = project({ x: L4, y: 0, z: zExt });
      const pC1 = project({ x: e1.C.x, y: e1.C.y, z: zExt });
      const pB2 = project({ x: e2.B.x, y: e2.B.y, z: zExt });
      const pC2 = project({ x: e2.C.x, y: e2.C.y, z: zExt });

      const rSector = Math.min(48, Math.max(24, L1 * 0.85));
      const a1 = Math.atan2(e1.C.y, e1.C.x);
      const a2 = Math.atan2(e2.C.y, e2.C.x);
      let dAng = a2 - a1;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;

      ctx.save();
      ctx.fillStyle = isDark ? "rgba(56, 189, 248, 0.2)" : "rgba(37, 99, 235, 0.14)";
      ctx.strokeStyle = colorL1;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      const steps = 16;
      for (let i = 0; i <= steps; i++) {
        const ang = a1 + (dAng * i) / steps;
        const sp = project({ x: rSector * Math.cos(ang), y: rSector * Math.sin(ang), z: zExt });
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = isDark ? "rgba(226, 232, 240, 0.45)" : "rgba(71, 85, 105, 0.52)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pC1.x, pC1.y);
      ctx.lineTo(pD.x, pD.y);
      ctx.moveTo(pB2.x, pB2.y);
      ctx.lineTo(pC2.x, pC2.y);
      ctx.lineTo(pD.x, pD.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isDark ? "#E2E8F0" : "#334155";
      for (const item of [
        { p: pC1, txt: "C1 死点1", dx: 8, dy: -6 },
        { p: pC2, txt: "C2 死点2", dx: -54, dy: -8 },
      ]) {
        ctx.beginPath();
        ctx.arc(item.p.x, item.p.y, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `600 11px ${theme.font.mono}`;
        ctx.fillText(item.txt, item.p.x + item.dx, item.p.y + item.dy);
      }
      if (analysis.thetaDeg !== null) {
        const midA = a1 + dAng * 0.5;
        const arcPt = project({
          x: rSector * Math.cos(midA),
          y: rSector * Math.sin(midA),
          z: zExt,
        });
        // 沿角平分线大幅向外引出至下方空白区，彻底避开铰链 B 与曲柄
        const tPos = project({
          x: (rSector + 64) * Math.cos(midA),
          y: (rSector + 64) * Math.sin(midA) - 24,
          z: zExt,
        });
        ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.7)" : "rgba(71, 85, 105, 0.65)";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(arcPt.x, arcPt.y);
        ctx.lineTo(tPos.x, tPos.y);
        ctx.stroke();

        const txt = `θ=${analysis.thetaDeg.toFixed(1)}°`;
        ctx.font = `600 11px ${theme.font.mono}`;
        const tw = ctx.measureText(txt).width;
        const tx = tPos.x;
        const ty = tPos.y + 12;
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.86)" : "rgba(255, 255, 255, 0.92)";
        ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.4)" : "rgba(100, 116, 139, 0.35)";
        ctx.beginPath();
        ctx.roundRect(tx - tw * 0.5 - 6, ty - 10, tw + 12, 18, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(txt, tx, ty - 1);
      }
      ctx.restore();
    }

    if (currentPose) {
      if (showGamma) {
        const zGamma = 47;
        const angCB = Math.atan2(currentPose.B.y - currentPose.C.y, currentPose.B.x - currentPose.C.x);
        const angCD = Math.atan2(currentPose.D.y - currentPose.C.y, currentPose.D.x - currentPose.C.x);
        let diff = angCD - angCB;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const startA = Math.abs(diff) > Math.PI * 0.5 ? angCB + Math.PI : angCB;
        let spanA = angCD - startA;
        while (spanA > Math.PI) spanA -= Math.PI * 2;
        while (spanA < -Math.PI) spanA += Math.PI * 2;

        const rGamma = 24;
        const isLow = currentPose.gammaDeg < 40;
        ctx.save();
        ctx.strokeStyle = isLow ? theme.text.danger : theme.text.success;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        for (let i = 0; i <= 16; i++) {
          const a = startA + (spanA * i) / 16;
          const sp = project({
            x: currentPose.C.x + rGamma * Math.cos(a),
            y: currentPose.C.y + rGamma * Math.sin(a),
            z: zGamma,
          });
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.stroke();

        // 从传动角圆弧中点向外引出引线并加底框，避免压住铰链 C 或杆件
        const midA = startA + spanA * 0.5;
        const arcMid = project({
          x: currentPose.C.x + rGamma * Math.cos(midA),
          y: currentPose.C.y + rGamma * Math.sin(midA),
          z: zGamma,
        });
        const lblPt = project({
          x: currentPose.C.x + (rGamma + 58) * Math.cos(midA),
          y: currentPose.C.y + (rGamma + 58) * Math.sin(midA) - 10,
          z: zGamma,
        });
        ctx.strokeStyle = isLow ? theme.text.danger : theme.text.success;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(arcMid.x, arcMid.y);
        ctx.lineTo(lblPt.x, lblPt.y);
        ctx.stroke();

        const gTxt = `γ=${currentPose.gammaDeg.toFixed(1)}°`;
        ctx.font = `600 11px ${theme.font.mono}`;
        const gTw = ctx.measureText(gTxt).width;
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.88)" : "rgba(255, 255, 255, 0.94)";
        ctx.strokeStyle = isLow ? theme.text.danger : theme.text.success;
        ctx.beginPath();
        ctx.roundRect(lblPt.x - gTw * 0.5 - 6, lblPt.y - 10, gTw + 12, 18, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isLow ? theme.text.danger : isDark ? "#F8FAFC" : "#0F172A";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(gTxt, lblPt.x, lblPt.y - 1);
        ctx.restore();
      }

      // 铰链与杆件清晰标签（沿杆件法向外移，杜绝与 B/C 铰链或角度标注重叠）
      ctx.save();
      ctx.font = `600 11px ${theme.font.mono}`;
      const drawPill = (x: number, y: number, text: string, borderCol?: string) => {
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.82)" : "rgba(255, 255, 255, 0.9)";
        ctx.strokeStyle = borderCol ?? (isDark ? "rgba(148, 163, 184, 0.35)" : "rgba(100, 116, 139, 0.3)");
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x - tw * 0.5 - 5, y - 9, tw + 10, 17, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, x, y - 0.5);
      };

      // 计算各杆件屏幕外法向偏移，使 L1/L2/L3 始终位于杆外侧空白处
      const linkOffset = (
        p1: { x: number; y: number },
        p2: { x: number; y: number },
        z: number,
        distPx: number,
        preferUp: boolean
      ) => {
        const s1 = project({ x: p1.x, y: p1.y, z });
        const s2 = project({ x: p2.x, y: p2.y, z });
        const mx = (s1.x + s2.x) * 0.5;
        const my = (s1.y + s2.y) * 0.5;
        const dx = s2.x - s1.x;
        const dy = s2.y - s1.y;
        const len = Math.hypot(dx, dy) || 1;
        let nx = -dy / len;
        let ny = dx / len;
        if (preferUp ? ny > 0 : ny < 0) {
          nx = -nx;
          ny = -ny;
        }
        return { x: mx + nx * distPx, y: my + ny * distPx };
      };

      const spA = project({ x: 0, y: 0, z: 27 });
      const spB = project({ x: currentPose.B.x, y: currentPose.B.y, z: 39 });
      const spC = project({ x: currentPose.C.x, y: currentPose.C.y, z: 50 });
      const spD = project({ x: L4, y: 0, z: 50 });

      drawPill(spA.x - 18, spA.y + 16, "A");
      drawPill(spB.x - 18, spB.y - 16, "B");
      drawPill(spC.x + 18, spC.y - 18, "C");
      drawPill(spD.x + 18, spD.y + 16, "D");

      const posL1 = linkOffset(currentPose.A, currentPose.B, 24, 28, false);
      const posL2 = linkOffset(currentPose.B, currentPose.C, 36, 28, true);
      // L3 摇杆标签强制向右外侧空白区引出，远离 C 铰链与传动角 γ
      const sD3 = project({ x: currentPose.D.x, y: currentPose.D.y, z: 47 });
      const sC3 = project({ x: currentPose.C.x, y: currentPose.C.y, z: 47 });
      const midL3x = (sD3.x + sC3.x) * 0.5;
      const midL3y = (sD3.y + sC3.y) * 0.5;
      const posL3 = { x: midL3x + 36, y: midL3y + 4 };
      ctx.strokeStyle = colorL3;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(midL3x, midL3y);
      ctx.lineTo(posL3.x - 12, posL3.y);
      ctx.stroke();

      drawPill(posL1.x, posL1.y, "L1", colorL1);
      drawPill(posL2.x, posL2.y, "L2", colorL2);
      drawPill(posL3.x, posL3.y, "L3", colorL3);
      ctx.restore();
    }

    // 左上角实时读数
    ctx.save();
    ctx.font = `500 12px ${theme.font.mono}`;
    ctx.fillStyle = isDark ? "rgba(226, 232, 240, 0.8)" : "rgba(30, 41, 59, 0.8)";
    const statusLine = `φ1 = ${phi1Deg.toFixed(1)}°   ${
      currentPose ? `φ3 = ${currentPose.phi3Deg.toFixed(1)}°   ` : ""
    }${nearDeadCenterLabel ? `[${nearDeadCenterLabel}]` : "拖动旋转 · 滚轮缩放 · 双击复位视角"}`;
    ctx.fillText(statusLine, 16, 24);
    ctx.restore();
  }, [
    theme,
    L1,
    L2,
    L3,
    L4,
    phi1Deg,
    yawDeg,
    pitchDeg,
    zoom,
    canvasResizeRev,
    currentPose,
    analysis,
    couplerTrace,
    rockerArcPoints,
    showExtremes,
    showGamma,
    showTraces,
    nearDeadCenterLabel,
    colorL1,
    colorL2,
    colorL3,
  ]);

  const gammaTone: "success" | "warning" | "danger" | undefined =
    analysis.gammaMinDeg === null
      ? undefined
      : analysis.gammaMinDeg >= 40
        ? "success"
        : analysis.gammaMinDeg >= 25
          ? "warning"
          : "danger";

  const sliderRowStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: "10px 12px",
    borderRadius: theme.radius.md,
    border: `1px solid ${theme.border.subtle}`,
    background: theme.bg.subtle,
  };

  const sliderHeaderStyle: CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    fontSize: theme.font.body2.fontSize,
    color: theme.text.primary,
  };

  const monoValStyle: CSSProperties = {
    fontFamily: theme.font.mono,
    fontWeight: theme.weight.semibold,
    color: theme.text.primary,
  };

  const renderSlider = (
    label: string,
    value: number,
    min: number,
    max: number,
    unit: string,
    onChangeVal: (v: number) => void,
    accentColor?: string,
  ) => (
    <div style={sliderRowStyle}>
      <div style={sliderHeaderStyle}>
        <span>{label}</span>
        <span style={monoValStyle}>
          {value.toFixed(0)} {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChangeVal(Number(e.target.value))}
        style={{
          width: "100%",
          accentColor: accentColor ?? theme.dataviz.categorical[0],
          cursor: "pointer",
        }}
      />
    </div>
  );

  return (
    <Page
      title="平面四杆机构 3D 动态交互实验台"
      summary="严格分层装配的精密 3D CNC 实体四杆机构（零穿模）：实时调节 L1~L4 与驱动角 φ1，验证格拉霍夫条件，并动态标注极位夹角 θ、行程速比系数 K、最小传动角 γmin 与死点位置。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="3D 精密实体仿真与参数调节"
        caption="支持手指或鼠标直接拖动旋转 3D 视角；曲柄 L1、连杆 L2、摇杆 L3 各占独立 Z 平面并配青铜止推垫片、倒角减重铣槽与阶梯轴承支座，任意杆长组合均不穿模。"
        actions={
          <Segmented<PresetId>
            options={PRESETS.map((item) => ({ value: item.id, label: item.label }))}
            value={preset}
            onChange={handleSelectPreset}
          />
        }
      >
        {!analysis.canClose ? (
          <Callout lead="杆长无法封闭" tone="danger">
            {analysis.summaryText}
          </Callout>
        ) : null}

        <div
          style={{
            border: `1px solid ${theme.border.default}`,
            borderRadius: theme.radius.xl,
            overflow: "hidden",
            background: theme.bg.base,
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={() => handleSelectCameraView("iso")}
            style={{
              width: "100%",
              height: 430,
              display: "block",
              cursor: "grab",
              touchAction: "none",
            }}
          />
        </div>

        {/* 播放、死点跳转与 3D 视角切换 */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "开始运转"}
              icon="play"
              variant="primary"
              onClick={() => setPlaying((p) => !p)}
              disabled={!analysis.canClose}
            />
            <Button
              label="死点 1（拉直）"
              variant="quiet"
              disabled={!analysis.extreme1}
              onClick={() => {
                if (analysis.extreme1) jumpToAngle(analysis.extreme1.phi1Deg);
              }}
            />
            <Button
              label="死点 2（重叠）"
              variant="quiet"
              disabled={!analysis.extreme2}
              onClick={() => {
                if (analysis.extreme2) jumpToAngle(analysis.extreme2.phi1Deg);
              }}
            />
            <Button
              label="跳至 γmin"
              variant="quiet"
              disabled={analysis.gammaMinPhi1Deg === null}
              onClick={() => {
                if (analysis.gammaMinPhi1Deg !== null) jumpToAngle(analysis.gammaMinPhi1Deg);
              }}
            />
            <Button
              label="重置"
              icon="refresh"
              variant="quiet"
              onClick={() => {
                handleSelectPreset("crank-rocker");
                handleSelectCameraView("iso");
              }}
            />
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <Segmented<CameraViewId>
              options={[
                { value: "iso", label: "3D 等轴" },
                { value: "top", label: "俯斜视角" },
                { value: "front", label: "正视平面" },
              ]}
              value={cameraView}
              onChange={handleSelectCameraView}
            />
            <Segmented<SpeedId>
              options={[
                { value: "slow", label: "慢速" },
                { value: "medium", label: "中速" },
                { value: "fast", label: "快速" },
              ]}
              value={speed}
              onChange={setSpeed}
            />
            <Segmented<BranchId>
              options={[
                { value: "open", label: "上装配" },
                { value: "crossed", label: "下装配" },
              ]}
              value={branch}
              onChange={setBranch}
            />
          </div>
        </div>

        {/* 标注显示开关 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18 }}>
          <Toggle
            label="显示极限位置与极位夹角 θ"
            value={showExtremes}
            onChange={setShowExtremes}
          />
          <Toggle label="显示当前传动角 γ" value={showGamma} onChange={setShowGamma} />
          <Toggle label="显示曲柄圆与连杆轨迹" value={showTraces} onChange={setShowTraces} />
        </div>
      </Section>

      <Section heading="杆长与驱动角参数调节">
        <Grid columns={2} plain>
          {renderSlider("L1 原动件（曲柄 AB）", L1, 20, 220, "mm", setL1, colorL1)}
          {renderSlider("L2 连杆（BC）", L2, 30, 260, "mm", setL2, colorL2)}
          {renderSlider("L3 从动件（摇杆 CD）", L3, 30, 240, "mm", setL3, colorL3)}
          {renderSlider("L4 机架（固定杆 AD）", L4, 40, 260, "mm", setL4, theme.text.secondary)}
        </Grid>

        {renderSlider(
          "驱动角 φ1（手动拖动可逐度检查死点与传动角）",
          phi1Deg,
          0,
          360,
          "°",
          (val) => {
            setPlaying(false);
            setPhi1Deg(val);
          },
          colorL1,
        )}
      </Section>

      <Section heading="实时运动学诊断与指标">
        <Text>{analysis.summaryText}</Text>
        <Metrics
          metrics={[
            {
              value: analysis.typeName,
              label: "格拉霍夫类型判定",
              detail: `s+l = ${analysis.sumSL} mm，p+q = ${analysis.sumPQ} mm`,
              tone: analysis.typeTone,
            },
            {
              value: analysis.thetaDeg !== null ? `${analysis.thetaDeg.toFixed(1)}°` : "无极位",
              label: "极位夹角 θ",
              detail:
                analysis.extreme1 && analysis.extreme2
                  ? `死点 φ1 = ${analysis.extreme1.phi1Deg.toFixed(0)}° / ${analysis.extreme2.phi1Deg.toFixed(0)}°`
                  : "仅曲柄摇杆机构存在急回极位",
            },
            {
              value: analysis.quickReturnK !== null ? analysis.quickReturnK.toFixed(2) : "—",
              label: "行程速比系数 K",
              detail:
                analysis.quickReturnK !== null
                  ? analysis.quickReturnK > 1.02
                    ? "K > 1，具备急回特性"
                    : "K ≈ 1，近似等速往返"
                  : "无急回行程定义",
            },
            {
              value: analysis.gammaMinDeg !== null ? `${analysis.gammaMinDeg.toFixed(1)}°` : "—",
              label: "最小传动角 γmin",
              detail: currentPose
                ? `当前 γ = ${currentPose.gammaDeg.toFixed(1)}°（一般机械要求 ≥ 40°）`
                : "机构不可封闭",
              tone: gammaTone,
            },
          ]}
        />
      </Section>

      {gammaChartPoints.length > 2 ? (
        <Section
          heading="全周期传动角 γ(φ1) 变化曲线"
          caption="传动角越接近 90° 传力越省力；工程中一般要求最小传动角 γmin ≥ 40°，过小易产生自锁或卡死。"
        >
          <LineChart
            points={gammaChartPoints}
            ceiling={95}
            floor={0}
            unit="°"
            labels={["传动角 γ"]}
            format={(v: number) => `${v.toFixed(0)}°`}
            annotations={[{ at: 0, value: 40, label: "许用下限 [γ] = 40°" }]}
          />
        </Section>
      ) : null}

      <Section heading="核心公式与判据速查">
        <Text>
          设四杆长度按从小到大排序为 s ≤ p ≤ q ≤ l。当最短杆与最长杆之和不大于其余两杆之和时满足格拉霍夫条件，机构中存在可作整周回转的构件；极位夹角 θ 越大，摇杆回程相对工作行程越快。
        </Text>
        <Grid columns={2} plain>
          <Equation>s + l ≤ p + q</Equation>
          <Equation>
            K = <Frac num="180° + θ" den="180° − θ" />
          </Equation>
        </Grid>
        <Table
          columns={["格拉霍夫条件", "最短杆位置", "机构类型", "运动特征与工程要点"]}
          rows={REFERENCE_TABLE_ROWS}
        />
      </Section>
    </Page>
  );
}
