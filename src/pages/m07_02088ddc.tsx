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
  Sqrt,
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

interface Face3D {
  pts: Point3D[];
  normal: Point3D;
  baseColor: [number, number, number];
  alpha?: number;
  strokeColor?: string;
  specular?: number;
}

interface SliderPose {
  A: Point2D;
  B: Point2D;
  C: Point2D;
  M: Point2D;
  phiDeg: number;
  betaDeg: number;
  gammaDeg: number;
  xC: number;
  sMm: number;
  vMmPerSec: number;
  aMmPerSec2: number;
}

interface SliderAnalysis {
  valid: boolean;
  isCentric: boolean;
  lambda: number;
  xMin: number;
  xMax: number;
  strokeH: number;
  phiTdcDeg: number;
  phiBdcDeg: number;
  thetaDeg: number;
  quickReturnK: number;
  gammaMinDeg: number;
  gammaMinPhiDeg: number;
  summaryText: string;
}

type PresetId = "centric" | "offset-quick" | "short-rod" | "negative-offset";
type SpeedId = "slow" | "medium" | "fast";
type CameraViewId = "iso" | "top" | "front";
type CurveId = "s" | "v" | "a";

interface PresetConfig {
  id: PresetId;
  label: string;
  r: number;
  L: number;
  e: number;
}

const PRESETS: PresetConfig[] = [
  { id: "centric", label: "对心标准（内燃机）", r: 46, L: 150, e: 0 },
  { id: "offset-quick", label: "偏置急回（冲床）", r: 48, L: 145, e: 36 },
  { id: "short-rod", label: "短连杆大侧压", r: 58, L: 112, e: 18 },
  { id: "negative-offset", label: "反向偏置", r: 45, L: 145, e: -32 },
];

const SPEED_OMEGA_RAD: Record<SpeedId, number> = {
  slow: 0.75,
  medium: 1.55,
  fast: 2.8,
};

const CAMERA_PRESETS: Record<CameraViewId, { yaw: number; pitch: number; zoom: number }> = {
  iso: { yaw: -24, pitch: 28, zoom: 1.0 },
  top: { yaw: -14, pitch: 56, zoom: 1.0 },
  front: { yaw: 0, pitch: 6, zoom: 1.04 },
};

const COMPARISON_ROWS: string[][] = [
  ["对心曲柄滑块 (e = 0)", "H = 2r", "θ = 0°，K = 1.00（无急回）", "往复对称，常用于内燃机、活塞泵、空压机"],
  ["偏置曲柄滑块 (e ≠ 0)", "H > 2r", "θ > 0°，K > 1（具急回特性）", "空回程快、工作行程稳，常用于冲床、牛头刨床、剪板机"],
  ["曲柄存在条件", "|e| + r < L", "满足时曲柄可作整周 360° 回转", "若 |e| + r ≥ L 则无法整周回转并发生卡死"],
  ["最小传动角 γmin", "arccos((|e|+r)/L)", "工程一般要求 γmin ≥ 40°", "连杆过短或偏距过大时侧向压力激增，易自锁磨损"],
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
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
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

function analyzeSliderCrank(r: number, L: number, e: number): SliderAnalysis {
  const absE = Math.abs(e);
  const valid = absE + r < L - 0.5;
  const isCentric = absE < 0.5;
  const lambda = r / Math.max(1, L);

  if (!valid) {
    return {
      valid: false,
      isCentric,
      lambda,
      xMin: 0,
      xMax: 0,
      strokeH: 0,
      phiTdcDeg: 0,
      phiBdcDeg: 180,
      thetaDeg: 0,
      quickReturnK: 1,
      gammaMinDeg: 0,
      gammaMinPhiDeg: 90,
      summaryText: `不满足曲柄存在条件：|e| + r = ${(absE + r).toFixed(0)} mm ≥ L = ${L.toFixed(0)} mm，曲柄无法整周回转。请增大连杆长度 L 或减小曲柄半径 r / 偏距 e。`,
    };
  }

  const xMax = Math.sqrt((L + r) * (L + r) - e * e);
  const xMin = Math.sqrt((L - r) * (L - r) - e * e);
  const strokeH = xMax - xMin;

  const alpha1 = (Math.asin(clamp(e / (L + r), -1, 1)) * 180) / Math.PI;
  const alpha2 = (Math.asin(clamp(e / (L - r), -1, 1)) * 180) / Math.PI;
  const phiTdcDeg = normDeg(alpha1);
  const phiBdcDeg = normDeg(alpha2 + 180);
  const thetaDeg = Math.abs(alpha2 - alpha1);
  const quickReturnK = thetaDeg < 179 ? (180 + thetaDeg) / (180 - thetaDeg) : 1;

  const gammaMinDeg = (Math.acos(clamp((absE + r) / L, -1, 1)) * 180) / Math.PI;
  const gammaMinPhiDeg = e >= 0 ? 270 : 90;

  const summaryText = isCentric
    ? `当前为对心曲柄滑块机构（e = 0），满足 r < L；滑块行程 H = 2r = ${strokeH.toFixed(1)} mm，极位夹角 θ = 0°，往返等速无急回；最小传动角 γmin = ${gammaMinDeg.toFixed(1)}°。`
    : `当前为偏置曲柄滑块机构（e = ${e > 0 ? `+${e}` : e} mm），满足 |e| + r = ${(absE + r).toFixed(0)} < L = ${L} mm；行程 H = ${strokeH.toFixed(1)} mm（大于 2r），极位夹角 θ = ${thetaDeg.toFixed(1)}°，行程速比系数 K = ${quickReturnK.toFixed(2)}（具备急回特性），最小传动角 γmin = ${gammaMinDeg.toFixed(1)}°。`;

  return {
    valid: true,
    isCentric,
    lambda,
    xMin,
    xMax,
    strokeH,
    phiTdcDeg,
    phiBdcDeg,
    thetaDeg,
    quickReturnK,
    gammaMinDeg,
    gammaMinPhiDeg,
    summaryText,
  };
}

function solveSliderPose(
  r: number,
  L: number,
  e: number,
  phiDeg: number,
  omegaRad: number,
  xMin: number,
): SliderPose | null {
  const rad = (phiDeg * Math.PI) / 180;
  const cosP = Math.cos(rad);
  const sinP = Math.sin(rad);
  const Bx = r * cosP;
  const By = r * sinP;
  const u = By - e; // r sin(phi) - e
  const wSq = L * L - u * u;
  if (wSq <= 1e-4) return null;

  const w = Math.sqrt(wSq);
  const xC = Bx + w;
  const A: Point2D = { x: 0, y: 0 };
  const B: Point2D = { x: Bx, y: By };
  const C: Point2D = { x: xC, y: e };
  const M: Point2D = { x: (Bx + xC) * 0.5, y: (By + e) * 0.5 };

  const betaRad = Math.atan2(e - By, xC - Bx);
  const betaDeg = (betaRad * 180) / Math.PI;
  const gammaDeg = 90 - Math.abs(betaDeg);

  // 精确一阶与二阶导数：dx/dphi 与 d2x/dphi2
  const dxdPhi = -r * sinP - (u * r * cosP) / w;
  const d2xdPhi2 =
    -r * cosP -
    (r * r * cosP * cosP - u * r * sinP) / w -
    (u * u * r * r * cosP * cosP) / (w * w * w);

  const vMmPerSec = omegaRad * dxdPhi;
  const aMmPerSec2 = omegaRad * omegaRad * d2xdPhi2;

  return {
    A,
    B,
    C,
    M,
    phiDeg: normDeg(phiDeg),
    betaDeg,
    gammaDeg,
    xC,
    sMm: xC - xMin,
    vMmPerSec,
    aMmPerSec2,
  };
}

// ---------- 3D 机械实体几何辅助函数 ----------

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

  const [preset, setPreset] = useState<PresetId>("offset-quick");
  const [r, setR] = useState<number>(48);
  const [L, setL] = useState<number>(145);
  const [e, setE] = useState<number>(36);
  const [phiDeg, setPhiDeg] = useState<number>(36);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<SpeedId>("medium");
  const [curveMode, setCurveMode] = useState<CurveId>("s");

  const [cameraView, setCameraView] = useState<CameraViewId>("iso");
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);
  const [showGamma, setShowGamma] = useState<boolean>(true);
  const [showTraces, setShowTraces] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // 平滑阻尼 3D 相机状态（目标值 + 实渲染值 + 惯性速度 + 双指缩放）
  const camRef = useRef({
    yaw: CAMERA_PRESETS.iso.yaw,
    pitch: CAMERA_PRESETS.iso.pitch,
    zoom: CAMERA_PRESETS.iso.zoom,
    targetYaw: CAMERA_PRESETS.iso.yaw,
    targetPitch: CAMERA_PRESETS.iso.pitch,
    targetZoom: CAMERA_PRESETS.iso.zoom,
    velYaw: 0,
    velPitch: 0,
  });
  const [camTick, setCamTick] = useState<number>(0);

  const pointersRef = useRef<Map<number, Point2D>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const lastDragRef = useRef<{ x: number; y: number } | null>(null);

  const omegaRad = SPEED_OMEGA_RAD[speed];

  const analysis = useMemo(() => analyzeSliderCrank(r, L, e), [r, L, e]);

  // 统一主循环：同时驱动平滑 3D 相机阻尼/惯性与机构动画运转
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const validRef = useRef(analysis.valid);
  validRef.current = analysis.valid;
  const omegaRef = useRef(omegaRad);
  omegaRef.current = omegaRad;

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      // 1. 机构驱动角更新
      if (playingRef.current && validRef.current) {
        const dDeg = ((omegaRef.current * 180) / Math.PI) * dt;
        setPhiDeg((prev) => normDeg(prev + dDeg));
      }

      // 2. 相机阻尼平滑 + 轻惯性
      const c = camRef.current;
      if (pointersRef.current.size === 0) {
        if (Math.abs(c.velYaw) > 0.02 || Math.abs(c.velPitch) > 0.02) {
          c.targetYaw = clamp(c.targetYaw + c.velYaw, -64, 64);
          c.targetPitch = clamp(c.targetPitch + c.velPitch, 4, 74);
          c.velYaw *= 0.88;
          c.velPitch *= 0.88;
        } else {
          c.velYaw = 0;
          c.velPitch = 0;
        }
      }

      const dyaw = c.targetYaw - c.yaw;
      const dpitch = c.targetPitch - c.pitch;
      const dzoom = c.targetZoom - c.zoom;
      if (Math.abs(dyaw) > 0.02 || Math.abs(dpitch) > 0.02 || Math.abs(dzoom) > 0.001) {
        const k = 1 - Math.exp(-12 * dt);
        c.yaw += dyaw * k;
        c.pitch += dpitch * k;
        c.zoom += dzoom * k;
        setCamTick((t) => (t + 1) % 100000);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // 绑定非被动滚轮缩放事件
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const factor = ev.deltaY > 0 ? 0.92 : 1.08;
      camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.65, 1.85);
      setCamTick((t) => (t + 1) % 100000);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const currentPose = useMemo(() => {
    if (!analysis.valid) return null;
    return solveSliderPose(r, L, e, phiDeg, omegaRad, analysis.xMin);
  }, [r, L, e, phiDeg, omegaRad, analysis.valid, analysis.xMin]);

  // 预计算连杆中点轨迹 & s / v / a 曲线
  const { conrodTrace, sPoints, vPoints, aPoints, vCeil, vFloor, aCeil, aFloor } = useMemo(() => {
    const trace: Point2D[] = [];
    const sPts: Array<{ label: string; value: number }> = [];
    const vPts: Array<{ label: string; value: number }> = [];
    const aPts: Array<{ label: string; value: number }> = [];
    let maxV = 10;
    let maxA = 10;

    if (!analysis.valid) {
      return {
        conrodTrace: trace,
        sPoints: sPts,
        vPoints: vPts,
        aPoints: aPts,
        vCeil: 100,
        vFloor: -100,
        aCeil: 100,
        aFloor: -100,
      };
    }

    for (let deg = 0; deg <= 360; deg += 5) {
      const sol = solveSliderPose(r, L, e, deg, omegaRad, analysis.xMin);
      if (sol) trace.push(sol.M);
    }

    for (let deg = 0; deg <= 360; deg += 10) {
      const sol = solveSliderPose(r, L, e, deg, omegaRad, analysis.xMin);
      if (sol) {
        sPts.push({ label: `${deg}°`, value: Number(sol.sMm.toFixed(1)) });
        vPts.push({ label: `${deg}°`, value: Number(sol.vMmPerSec.toFixed(1)) });
        aPts.push({ label: `${deg}°`, value: Number(sol.aMmPerSec2.toFixed(1)) });
        maxV = Math.max(maxV, Math.abs(sol.vMmPerSec));
        maxA = Math.max(maxA, Math.abs(sol.aMmPerSec2));
      }
    }

    const vBound = Math.ceil((maxV * 1.15) / 10) * 10;
    const aBound = Math.ceil((maxA * 1.15) / 20) * 20;
    return {
      conrodTrace: trace,
      sPoints: sPts,
      vPoints: vPts,
      aPoints: aPts,
      vCeil: vBound,
      vFloor: -vBound,
      aCeil: aBound,
      aFloor: -aBound,
    };
  }, [r, L, e, omegaRad, analysis.valid, analysis.xMin]);

  const handleSelectPreset = (id: PresetId) => {
    const found = PRESETS.find((it) => it.id === id);
    if (!found) return;
    setPreset(id);
    setR(found.r);
    setL(found.L);
    setE(found.e);
    setPhiDeg(36);
    setPlaying(true);
  };

  const handleSelectCameraView = (view: CameraViewId) => {
    setCameraView(view);
    camRef.current.targetYaw = CAMERA_PRESETS[view].yaw;
    camRef.current.targetPitch = CAMERA_PRESETS[view].pitch;
    camRef.current.targetZoom = CAMERA_PRESETS[view].zoom;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
    setCamTick((t) => (t + 1) % 100000);
  };

  const jumpToAngle = (deg: number) => {
    setPlaying(false);
    setPhiDeg(normDeg(deg));
  };

  // 自然拖拽旋转 + 双指捏合缩放
  const handlePointerDown = (ev: PointerEvent<HTMLCanvasElement>) => {
    ev.currentTarget.setPointerCapture(ev.pointerId);
    pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;

    if (pointersRef.current.size === 1) {
      lastDragRef.current = { x: ev.clientX, y: ev.clientY };
      pinchDistRef.current = null;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      lastDragRef.current = null;
    }
  };

  const handlePointerMove = (ev: PointerEvent<HTMLCanvasElement>) => {
    if (!pointersRef.current.has(ev.pointerId)) return;
    pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchDistRef.current && pinchDistRef.current > 4) {
        const ratio = dist / pinchDistRef.current;
        camRef.current.targetZoom = clamp(camRef.current.targetZoom * ratio, 0.65, 1.85);
        setCamTick((t) => (t + 1) % 100000);
      }
      pinchDistRef.current = dist;
      return;
    }

    if (pointersRef.current.size === 1 && lastDragRef.current) {
      const dx = ev.clientX - lastDragRef.current.x;
      const dy = ev.clientY - lastDragRef.current.y;
      lastDragRef.current = { x: ev.clientX, y: ev.clientY };

      // 顺手 CAD 拖拽方向：右拖向右转，下拖视角抬高俯视
      const stepYaw = dx * 0.42;
      const stepPitch = dy * 0.34;
      camRef.current.targetYaw = clamp(camRef.current.targetYaw + stepYaw, -64, 64);
      camRef.current.targetPitch = clamp(camRef.current.targetPitch + stepPitch, 4, 74);
      camRef.current.velYaw = stepYaw * 0.45;
      camRef.current.velPitch = stepPitch * 0.45;
      setCamTick((t) => (t + 1) % 100000);
    }
  };

  const handlePointerUp = (ev: PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(ev.pointerId);
    if (pointersRef.current.size < 2) pinchDistRef.current = null;
    if (pointersRef.current.size === 1) {
      const pt = Array.from(pointersRef.current.values())[0];
      lastDragRef.current = { x: pt.x, y: pt.y };
    } else {
      lastDragRef.current = null;
    }
  };

  const handleDoubleClick = () => {
    handleSelectCameraView("iso");
  };

  const canvasResizeRev = useCanvasResize(canvasRef);
  useCanvasWheel(canvasRef, (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.65, 2.0);
    setCamTick((t) => (t + 1) % 100000);
  });

  const nearDeadCenterLabel = useMemo(() => {
    if (!analysis.valid) return null;
    if (angularDiffDeg(phiDeg, analysis.phiTdcDeg) <= 2.5) return "右止点 TDC（拉直死点）";
    if (angularDiffDeg(phiDeg, analysis.phiBdcDeg) <= 2.5) return "左止点 BDC（重叠死点）";
    return null;
  }, [phiDeg, analysis.valid, analysis.phiTdcDeg, analysis.phiBdcDeg]);

  const colorCrank = theme.dataviz.categorical[0];
  const colorRod = theme.dataviz.categorical[1];
  const colorSlider = theme.dataviz.categorical[2];

  // ---------- 严格 Z 分层精密 3D 曲柄滑块渲染（绝对零穿模） ----------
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

    // 场景包围盒
    const minX = -r - 36;
    const maxX = Math.max(L + r, analysis.xMax) + 46;
    const minY = Math.min(-r, e - 28) - 24;
    const maxY = Math.max(r, e + 28) + 24;

    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    const centerZ = 16;
    const span = Math.max(210, maxX - minX, (maxY - minY) * 1.45);
    const baseScale = Math.min((cssW - 88) / span, (cssH - 86) / (span * 0.68));
    const scale = baseScale * camRef.current.zoom;

    const yaw = (camRef.current.yaw * Math.PI) / 180;
    const pitch = (camRef.current.pitch * Math.PI) / 180;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const camDist = 980;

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

        const cr = clamp(Math.round(face.baseColor[0] * shade + spec), 0, 255);
        const cg = clamp(Math.round(face.baseColor[1] * shade + spec), 0, 255);
        const cb = clamp(Math.round(face.baseColor[2] * shade + spec), 0, 255);

        ctx.beginPath();
        projPts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        fillAndSealFace(ctx, `rgb(${cr}, ${cg}, ${cb})`, face.strokeColor, 0.75, face.alpha ?? 1);
      }
    };

    const edgeStroke = isDark ? "rgba(15,23,42,0.48)" : "rgba(15,23,42,0.22)";

    const drawCylinderSolid = (
      cx: number,
      cy: number,
      rad: number,
      z0: number,
      z1: number,
      segs: number,
      baseColor: [number, number, number],
      chamfer: number,
      specular: number,
    ) => {
      const outer = buildCircleContour(cx, cy, rad, segs);
      const inner = chamfer > 0 ? buildCircleContour(cx, cy, Math.max(0.5, rad - chamfer), segs) : null;
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          outer,
          inner,
          z0,
          z1,
          chamfer,
          baseColor,
          mixRgb(baseColor, [255, 255, 255], 0.08),
          edgeStroke,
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
      const inner =
        chamfer > 0
          ? buildBoxContour(cx, cy, Math.max(2, w - chamfer * 2), Math.max(2, h - chamfer * 2))
          : null;
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          outer,
          inner,
          z0,
          z1,
          chamfer,
          baseColor,
          mixRgb(baseColor, [255, 255, 255], 0.06),
          edgeStroke,
          specular,
        ),
      );
    };

    const rgbBed: [number, number, number] = isDark ? [56, 66, 84] : [126, 140, 160];
    const rgbRail: [number, number, number] = isDark ? [88, 102, 126] : [100, 116, 139];
    const rgbSteel: [number, number, number] = isDark ? [208, 218, 230] : [224, 231, 240];
    const rgbBronze: [number, number, number] = [212, 162, 76];
    const rgbCrank = hexToRgb(colorCrank);
    const rgbRod = hexToRgb(colorRod);
    const rgbSlider = hexToRgb(colorSlider);

    // ==================== LAYER 0: 实验台网格 + 柔和投影 (z = -9) ====================
    const gridZ = -9;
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

    // ==================== LAYER 1: 铸铁底座与直线导轨缸床 (z: -8 .. 0) ====================
    const railX0 = Math.max(r + 12, analysis.xMin - 26);
    const railX1 = Math.max(railX0 + 80, analysis.xMax + 26);
    const railCx = (railX0 + railX1) * 0.5;
    const railLen = railX1 - railX0;

    // 导轨底床
    drawBoxSolid(railCx, e, railLen, 42, -8, 0, rgbBed, 1.4, 0.28);
    // 曲轴主座底板
    drawBoxSolid(0, 0, 38, 34, -8, 0, rgbBed, 1.4, 0.28);

    // 导轨底面润滑槽纹
    {
      const groove = buildBoxContour(railCx, e, Math.max(20, railLen - 14), 22).map((pt) =>
        project({ x: pt.x, y: pt.y, z: 0.1 }),
      );
      ctx.save();
      ctx.beginPath();
      groove.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.55)" : "rgba(71, 85, 105, 0.22)";
      ctx.fill();
      ctx.restore();
    }

    // ==================== LAYER 2: 曲轴轴承座 + 缸筒导轨侧壁 (z: 0 .. 11) ====================
    // 滑块导轨上下两侧压条壁（在 y = e ± 16.5，留出 25mm 净宽给 22mm 宽活塞滑块，物理零干涉！）
    const railWallTop = { y: e + 16.5, depth: toView({ x: railCx, y: e + 16.5, z: 6 }).z };
    const railWallBot = { y: e - 16.5, depth: toView({ x: railCx, y: e - 16.5, z: 6 }).z };
    const crankPedDepth = toView({ x: 0, y: 0, z: 6 }).z;

    const layer2Parts = [
      {
        depth: railWallTop.depth,
        draw: () => {
          drawBoxSolid(railCx, railWallTop.y, railLen, 7.5, 0, 12, rgbRail, 0.9, 0.42);
          // 导轨顶面青铜耐磨镶条
          drawBoxSolid(railCx, railWallTop.y, railLen - 6, 3.2, 12, 13.4, rgbBronze, 0.3, 0.65);
        },
      },
      {
        depth: railWallBot.depth,
        draw: () => {
          drawBoxSolid(railCx, railWallBot.y, railLen, 7.5, 0, 12, rgbRail, 0.9, 0.42);
          drawBoxSolid(railCx, railWallBot.y, railLen - 6, 3.2, 12, 13.4, rgbBronze, 0.3, 0.65);
        },
      },
      {
        depth: crankPedDepth,
        draw: () => {
          drawBoxSolid(0, 0, 32, 26, 0, 5.5, rgbRail, 1.0, 0.35);
          for (const [bx, by] of [
            [-11, -8.5],
            [11, -8.5],
            [-11, 8.5],
            [11, 8.5],
          ]) {
            drawCylinderSolid(bx, by, 2.3, 5.5, 7.6, 6, rgbSteel, 0.4, 0.7);
          }
          drawCylinderSolid(0, 0, 10.8, 5.5, 10.5, 18, rgbRail, 1.0, 0.44);
          drawCylinderSolid(0, 0, 7.4, 10.5, 12, 16, rgbBronze, 0.3, 0.68);
        },
      },
    ].sort((a, b) => a.depth - b.depth);

    // 如果活塞滑块就在导轨槽内，把滑块按深度插入上下导轨壁之间，实现真实嵌套无穿模！
    const sliderDepth = currentPose ? toView({ x: currentPose.C.x, y: currentPose.C.y, z: 10 }).z : -9999;

    const drawPistonSlider = () => {
      if (!currentPose) return;
      const cx = currentPose.C.x;
      const cy = currentPose.C.y;
      // 活塞滑块主体（宽 36mm × 高 22mm，位于 z = 1 .. 21，精准嵌入 25mm 导轨槽）
      drawBoxSolid(cx, cy, 36, 22, 1, 21, rgbSlider, 1.5, 0.56);
      // 活塞顶面 3 道压缩环刻槽（增强内燃机/液压活塞立体感）
      for (const rx of [-11, -7, 11]) {
        const ringPts = buildBoxContour(cx + rx, cy, 1.8, 19.2).map((pt) =>
          project({ x: pt.x, y: pt.y, z: 21.1 }),
        );
        ctx.save();
        ctx.beginPath();
        ringPts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.65)" : "rgba(15, 23, 42, 0.28)";
        ctx.fill();
        ctx.restore();
      }
      // 活塞销座凸台 + 青铜止推垫圈 (z: 21..23.5)
      drawCylinderSolid(cx, cy, 7.6, 21, 23.5, 16, rgbBronze, 0.35, 0.72);
    };

    let sliderDrawn = false;
    for (const part of layer2Parts) {
      if (!sliderDrawn && currentPose && sliderDepth < part.depth) {
        drawPistonSlider();
        sliderDrawn = true;
      }
      part.draw();
    }
    if (!sliderDrawn && currentPose) {
      drawPistonSlider();
    }

    // ==================== LAYER 3: 曲柄带平衡配重块 (z: 12..21) ====================
    if (showTraces && analysis.valid) {
      ctx.save();
      ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.32)" : "rgba(100, 116, 139, 0.35)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (Math.PI * 2 * i) / 72;
        const sp = project({ x: r * Math.cos(a), y: r * Math.sin(a), z: 12 });
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (currentPose) {
      // 曲柄后侧平衡配重扇块（反向伸出 0.42r，真实曲轴造型）
      const angB = Math.atan2(currentPose.B.y, currentPose.B.x);
      const cwR = Math.min(24, Math.max(14, r * 0.44));
      const cwPts: Point2D[] = [{ x: 0, y: 0 }];
      for (let i = 0; i <= 10; i++) {
        const a = angB + Math.PI - 0.65 + (1.3 * i) / 10;
        cwPts.push({ x: cwR * Math.cos(a), y: cwR * Math.sin(a) });
      }
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          cwPts,
          null,
          12,
          20.2,
          0,
          mixRgb(rgbCrank, [15, 23, 42], 0.28),
          mixRgb(rgbCrank, [15, 23, 42], 0.16),
          edgeStroke,
          0.45,
        ),
      );

      // 曲柄主臂 AB
      const crankOuter = buildCapsuleContour(currentPose.A, currentPose.B, 8.6, 12);
      const crankInner = buildCapsuleContour(currentPose.A, currentPose.B, 7.2, 12);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          crankOuter,
          crankInner,
          12,
          21,
          1.2,
          rgbCrank,
          mixRgb(rgbCrank, [255, 255, 255], 0.08),
          edgeStroke,
          0.6,
        ),
      );

      // A 轴顶帽与 B 处青铜垫圈
      drawCylinderSolid(0, 0, 4.8, 21, 24.8, 16, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(0, 0, 2.5, 24.8, 26, 6, rgbBronze, 0.2, 0.85);
      drawCylinderSolid(currentPose.B.x, currentPose.B.y, 6.4, 21, 23.5, 16, rgbBronze, 0.35, 0.72);

      // ==================== LAYER 4: CNC 工字槽连杆 L (z: 23.5..32.5) ====================
      const rodOuter = buildCapsuleContour(currentPose.B, currentPose.C, 7.8, 12);
      const rodInner = buildCapsuleContour(currentPose.B, currentPose.C, 6.5, 12);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          rodOuter,
          rodInner,
          23.5,
          32.5,
          1.2,
          rgbRod,
          mixRgb(rgbRod, [255, 255, 255], 0.08),
          edgeStroke,
          0.62,
        ),
      );

      // 连杆中段 CNC 减重铣槽
      if (L > 54) {
        const ux = (currentPose.C.x - currentPose.B.x) / L;
        const uy = (currentPose.C.y - currentPose.B.y) / L;
        const inset = 14;
        const s1: Point2D = { x: currentPose.B.x + ux * inset, y: currentPose.B.y + uy * inset };
        const s2: Point2D = { x: currentPose.C.x - ux * inset, y: currentPose.C.y - uy * inset };
        const slotPts = buildCapsuleContour(s1, s2, 3.2, 8).map((pt) =>
          project({ x: pt.x, y: pt.y, z: 32.6 }),
        );
        const slotCol = mixRgb(rgbRod, [15, 23, 42], 0.38);
        ctx.save();
        ctx.beginPath();
        slotPts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fillStyle = `rgb(${slotCol[0]}, ${slotCol[1]}, ${slotCol[2]})`;
        ctx.fill();
        ctx.strokeStyle = isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.22)";
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.restore();
      }

      // ==================== LAYER 5: B/C 钢制销轴顶帽与 M 描笔 ====================
      drawCylinderSolid(currentPose.B.x, currentPose.B.y, 4.4, 32.5, 36, 16, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(currentPose.B.x, currentPose.B.y, 2.3, 36, 37.2, 6, rgbBronze, 0.2, 0.85);
      drawCylinderSolid(currentPose.C.x, currentPose.C.y, 4.4, 32.5, 36, 16, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(currentPose.C.x, currentPose.C.y, 2.3, 36, 37.2, 6, rgbBronze, 0.2, 0.85);
      if (showTraces) {
        drawCylinderSolid(currentPose.M.x, currentPose.M.y, 3.0, 32.5, 35.6, 12, rgbBronze, 0.35, 0.8);
      }
    }

    // ==================== LAYER 6: 浮空 3D 工程标注层 ====================
    if (showTraces && analysis.valid && conrodTrace.length > 2) {
      ctx.save();
      ctx.strokeStyle = colorRod;
      ctx.globalAlpha = 0.62;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      conrodTrace.forEach((pt, i) => {
        const sp = project({ x: pt.x, y: pt.y, z: 36 });
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    if (showAnnotations && analysis.valid) {
      const zAnn = 39;
      const pA = project({ x: 0, y: 0, z: zAnn });
      const pTdc = project({ x: analysis.xMax, y: e, z: zAnn });
      const pBdc = project({ x: analysis.xMin, y: e, z: zAnn });

      ctx.save();
      // 行程 H 尺寸标注线（浮在导轨上方空白区）
      const dimY = e + 34;
      const d1 = project({ x: analysis.xMin, y: dimY, z: zAnn });
      const d2 = project({ x: analysis.xMax, y: dimY, z: zAnn });
      // BDC / TDC 死点标注引出至曲柄回转圆与连杆扫掠包络正下方空白区，彻底避开红色连杆
      const botY = Math.min(e - 48, -r - 36);
      const bdcBot = project({ x: analysis.xMin, y: botY, z: zAnn });
      const tdcBot = project({ x: analysis.xMax, y: botY, z: zAnn });

      ctx.strokeStyle = isDark ? "rgba(226, 232, 240, 0.55)" : "rgba(51, 65, 85, 0.58)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      ctx.moveTo(pBdc.x, pBdc.y);
      ctx.lineTo(d1.x, d1.y);
      ctx.moveTo(pTdc.x, pTdc.y);
      ctx.lineTo(d2.x, d2.y);
      ctx.moveTo(pBdc.x, pBdc.y);
      ctx.lineTo(bdcBot.x, bdcBot.y);
      ctx.moveTo(pTdc.x, pTdc.y);
      ctx.lineTo(tdcBot.x, tdcBot.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(d1.x, d1.y);
      ctx.lineTo(d2.x, d2.y);
      ctx.stroke();

      const drawBadge = (x: number, y: number, text: string) => {
        ctx.font = `600 11px ${theme.font.mono}`;
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.86)" : "rgba(255, 255, 255, 0.92)";
        ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.4)" : "rgba(100, 116, 139, 0.35)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x - tw * 0.5 - 6, y - 9, tw + 12, 18, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, x, y - 0.5);
      };

      drawBadge((d1.x + d2.x) * 0.5, (d1.y + d2.y) * 0.5 - 14, `行程 H = ${analysis.strokeH.toFixed(1)} mm`);
      drawBadge(bdcBot.x, bdcBot.y + 12, "BDC 左死点");
      drawBadge(tdcBot.x, tdcBot.y + 12, "TDC 右死点");

      // 偏置时绘制极位夹角 θ 扇形与偏距 e 虚线
      if (!analysis.isCentric) {
        const a1 = Math.atan2(e, analysis.xMax);
        const a2 = Math.atan2(e, analysis.xMin);
        const rSec = Math.min(54, Math.max(28, r * 0.95));
        ctx.fillStyle = isDark ? "rgba(56, 189, 248, 0.22)" : "rgba(37, 99, 235, 0.14)";
        ctx.strokeStyle = colorCrank;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        for (let i = 0; i <= 14; i++) {
          const ang = a1 + ((a2 - a1) * i) / 14;
          const sp = project({ x: rSec * Math.cos(ang), y: rSec * Math.sin(ang), z: zAnn });
          ctx.lineTo(sp.x, sp.y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 极位连线
        ctx.strokeStyle = isDark ? "rgba(226, 232, 240, 0.4)" : "rgba(71, 85, 105, 0.45)";
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pTdc.x, pTdc.y);
        ctx.moveTo(pA.x, pA.y);
        ctx.lineTo(pBdc.x, pBdc.y);
        ctx.stroke();
        ctx.setLineDash([]);

        const midA = (a1 + a2) * 0.5;
        const tPos = project({ x: (rSec + 18) * Math.cos(midA), y: (rSec + 18) * Math.sin(midA), z: zAnn });
        ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
        ctx.font = `600 12px ${theme.font.mono}`;
        ctx.fillText(`θ=${analysis.thetaDeg.toFixed(1)}°`, tPos.x - 14, tPos.y);
      }
      ctx.restore();
    }

    if (currentPose && showGamma) {
      const zG = 38;
      const angCB = Math.atan2(currentPose.B.y - currentPose.C.y, currentPose.B.x - currentPose.C.x);
      // 滑块导轨垂直方向为压力角基准，传动角 γ 是连杆与导轨水平方向余角（90° - |β|）
      const startA = angCB;
      const perpA = angCB >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      let spanA = perpA - startA;
      while (spanA > Math.PI) spanA -= Math.PI * 2;
      while (spanA < -Math.PI) spanA += Math.PI * 2;

      const rG = 24;
      const isLow = currentPose.gammaDeg < 40;
      ctx.save();
      ctx.strokeStyle = isLow ? theme.text.danger : theme.text.success;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const a = startA + (spanA * i) / 14;
        const sp = project({
          x: currentPose.C.x + rG * Math.cos(a),
          y: currentPose.C.y + rG * Math.sin(a),
          z: zG,
        });
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();

      const midA = startA + spanA * 0.5;
      const lbl = project({
        x: currentPose.C.x + (rG + 14) * Math.cos(midA),
        y: currentPose.C.y + (rG + 14) * Math.sin(midA),
        z: zG,
      });
      ctx.fillStyle = isLow ? theme.text.danger : isDark ? "#F8FAFC" : "#0F172A";
      ctx.font = `600 12px ${theme.font.mono}`;
      ctx.fillText(`γ=${currentPose.gammaDeg.toFixed(1)}°`, lbl.x - 16, lbl.y);
      ctx.restore();
    }

    if (currentPose && showAnnotations) {
      ctx.save();
      ctx.font = `600 12px ${theme.font.mono}`;
      ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
      const tags: Array<{ p: Point3D; txt: string; dx: number; dy: number }> = [
        { p: { x: 0, y: 0, z: 28 }, txt: "A 曲轴", dx: -22, dy: 14 },
        { p: { x: currentPose.B.x, y: currentPose.B.y, z: 39 }, txt: "B", dx: -12, dy: -8 },
        { p: { x: currentPose.C.x, y: currentPose.C.y, z: 39 }, txt: "C 滑块", dx: 10, dy: -8 },
      ];
      for (const t of tags) {
        const sp = project(t.p);
        ctx.fillText(t.txt, sp.x + t.dx, sp.y + t.dy);
      }
      ctx.restore();
    }

    // 左上角实时读数与交互提示
    ctx.save();
    ctx.font = `500 12px ${theme.font.mono}`;
    ctx.fillStyle = isDark ? "rgba(226, 232, 240, 0.82)" : "rgba(30, 41, 59, 0.82)";
    const line = `φ = ${phiDeg.toFixed(1)}°${
      currentPose ? `   s = ${currentPose.sMm.toFixed(1)} mm   v = ${currentPose.vMmPerSec.toFixed(1)} mm/s` : ""
    }   ${nearDeadCenterLabel ? `[${nearDeadCenterLabel}]` : "拖拽旋转 · 滚轮/双指缩放 · 双击复位"}`;
    ctx.fillText(line, 16, 24);
    ctx.restore();
  }, [
    theme,
    r,
    L,
    e,
    phiDeg,
    camTick,
    canvasResizeRev,
    currentPose,
    analysis,
    conrodTrace,
    showAnnotations,
    showGamma,
    showTraces,
    nearDeadCenterLabel,
    colorCrank,
    colorRod,
    colorSlider,
  ]);

  const gammaTone: "success" | "warning" | "danger" | undefined = !analysis.valid
    ? "danger"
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
        onChange={(ev: ChangeEvent<HTMLInputElement>) => onChangeVal(Number(ev.target.value))}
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
      title="曲柄滑块机构 3D 动态交互实验台"
      summary="支持对心与偏置滑块实时切换的 3D 分层实体模型（零穿模）：可调曲柄半径 r、连杆长 L 与偏距 e，联动展示位移/速度/加速度曲线、死点与急回特性。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="3D 实体机构仿真与参数调节"
        caption="支持鼠标/手指自然拖拽旋转、滚轮或双指缩放、双击复位视角；铸铁导轨、带配重曲柄、活塞滑块与 CNC 工字槽连杆严格分层装配，全程零穿模。"
        actions={
          <Segmented<PresetId>
            options={PRESETS.map((it) => ({ value: it.id, label: it.label }))}
            value={preset}
            onChange={handleSelectPreset}
          />
        }
      >
        {!analysis.valid ? (
          <Callout lead="不满足曲柄存在条件" tone="danger">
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
            onDoubleClick={handleDoubleClick}
            style={{
              width: "100%",
              height: 430,
              display: "block",
              cursor: "grab",
              touchAction: "none",
            }}
          />
        </div>

        {/* 播放、死点跳转与视角控制 */}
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
              disabled={!analysis.valid}
            />
            <Button
              label="右死点 TDC"
              variant="quiet"
              disabled={!analysis.valid}
              onClick={() => jumpToAngle(analysis.phiTdcDeg)}
            />
            <Button
              label="左死点 BDC"
              variant="quiet"
              disabled={!analysis.valid}
              onClick={() => jumpToAngle(analysis.phiBdcDeg)}
            />
            <Button
              label="跳至 γmin"
              variant="quiet"
              disabled={!analysis.valid}
              onClick={() => jumpToAngle(analysis.gammaMinPhiDeg)}
            />
            <Button
              label="重置"
              icon="refresh"
              variant="quiet"
              onClick={() => {
                handleSelectPreset("offset-quick");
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
          </div>
        </div>

        {/* 标注显示开关 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18 }}>
          <Toggle
            label="显示死点 / 行程 H / 极位夹角 θ"
            value={showAnnotations}
            onChange={setShowAnnotations}
          />
          <Toggle label="显示当前传动角 γ" value={showGamma} onChange={setShowGamma} />
          <Toggle label="显示曲柄圆与连杆轨迹" value={showTraces} onChange={setShowTraces} />
        </div>
      </Section>

      <Section heading="机构尺寸与驱动角调节">
        <Grid columns={2} plain>
          {renderSlider("曲柄半径 r", r, 20, 95, "mm", setR, colorCrank)}
          {renderSlider("连杆长度 L", L, 75, 230, "mm", setL, colorRod)}
          {renderSlider("导轨偏距 e（0 为对心）", e, -60, 60, "mm", setE, colorSlider)}
          {renderSlider(
            "曲柄转角 φ（手动逐度观察死点）",
            phiDeg,
            0,
            360,
            "°",
            (val) => {
              setPlaying(false);
              setPhiDeg(val);
            },
            colorCrank,
          )}
        </Grid>
      </Section>

      <Section heading="实时运动学诊断与核心指标">
        <Text>{analysis.summaryText}</Text>
        <Metrics
          metrics={[
            {
              value: analysis.valid ? `${analysis.strokeH.toFixed(1)} mm` : "—",
              label: "滑块行程 H",
              detail: analysis.valid
                ? analysis.isCentric
                  ? "对心机构 H = 2r"
                  : `大于 2r (${(2 * r).toFixed(0)} mm)`
                : "不满足 |e| + r < L",
              tone: analysis.valid ? "success" : "danger",
            },
            {
              value: analysis.valid ? `${analysis.thetaDeg.toFixed(1)}°` : "—",
              label: "极位夹角 θ",
              detail: analysis.valid
                ? `TDC ${analysis.phiTdcDeg.toFixed(0)}° / BDC ${analysis.phiBdcDeg.toFixed(0)}°`
                : "无有效极位",
            },
            {
              value: analysis.valid ? analysis.quickReturnK.toFixed(2) : "—",
              label: "行程速比系数 K",
              detail: analysis.valid
                ? analysis.quickReturnK > 1.02
                  ? "K > 1，具急回特性"
                  : "K = 1.00，往返对称"
                : "—",
            },
            {
              value: analysis.valid ? `${analysis.gammaMinDeg.toFixed(1)}°` : "—",
              label: "最小传动角 γmin",
              detail: currentPose
                ? `当前 γ = ${currentPose.gammaDeg.toFixed(1)}° · 连杆比 λ = ${analysis.lambda.toFixed(2)}`
                : "—",
              tone: gammaTone,
            },
          ]}
        />
      </Section>

      {analysis.valid ? (
        <Section
          heading="滑块运动规律曲线（s – v – a）"
          caption={`以左死点 BDC 为位移零点，当前恒定角速度 ω = ${omegaRad.toFixed(2)} rad/s（${((omegaRad * 30) / Math.PI).toFixed(1)} RPM）。`}
          actions={
            <Segmented<CurveId>
              options={[
                { value: "s", label: "位移 s(φ)" },
                { value: "v", label: "速度 v(φ)" },
                { value: "a", label: "加速度 a(φ)" },
              ]}
              value={curveMode}
              onChange={setCurveMode}
            />
          }
        >
          {curveMode === "s" ? (
            <LineChart
              points={sPoints}
              ceiling={Math.ceil((analysis.strokeH * 1.12) / 10) * 10}
              floor={0}
              unit="mm"
              labels={["滑块位移 s"]}
              format={(v: number) => `${v.toFixed(0)} mm`}
            />
          ) : curveMode === "v" ? (
            <LineChart
              points={vPoints}
              ceiling={vCeil}
              floor={vFloor}
              unit="mm/s"
              labels={["滑块速度 v"]}
              format={(v: number) => `${v.toFixed(0)}`}
              annotations={[{ at: "zero", label: "v = 0（死点换向）" }]}
            />
          ) : (
            <LineChart
              points={aPoints}
              ceiling={aCeil}
              floor={aFloor}
              unit="mm/s²"
              labels={["滑块加速度 a"]}
              format={(v: number) => `${v.toFixed(0)}`}
              annotations={[{ at: "zero", label: "a = 0（速度极值点）" }]}
            />
          )}
        </Section>
      ) : null}

      <Section heading="核心公式与对心 / 偏置对比">
        <Text>
          曲柄滑块机构可看作摇杆长度趋于无穷大的四杆机构演化形式。增加偏距 e 会增大滑块行程 H 并产生急回特性，但同时会减小最小传动角 γmin、增大导轨侧向压力。
        </Text>
        <Grid columns={2} plain>
          <Equation>
            H = <Sqrt>(L + r)² − e²</Sqrt> − <Sqrt>(L − r)² − e²</Sqrt>
          </Equation>
          <Equation>
            K = <Frac num="180° + θ" den="180° − θ" />
          </Equation>
        </Grid>
        <Table
          columns={["类型 / 判据", "核心关系", "运动与传力特征", "典型工程应用"]}
          rows={COMPARISON_ROWS}
        />
      </Section>
    </Page>
  );
}
