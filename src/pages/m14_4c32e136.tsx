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

interface Face3D {
  pts: Point3D[];
  normal: Point3D;
  baseColor: [number, number, number];
  alpha?: number;
  strokeColor?: string;
  specular?: number;
}

interface ShaperAnalysis {
  valid: boolean;
  thetaDeg: number;
  quickReturnK: number;
  maxSwingDeg: number;
  ramStrokeH: number;
  phiExtRightDeg: number;
  phiExtLeftDeg: number;
  summaryText: string;
}

interface ShaperPose {
  O2: Point2D;
  O1: Point2D;
  A: Point2D;
  C: Point2D;
  ramX: number;
  deltaDeg: number;
  rho: number;
  omegaBar: number;
  vRam: number;
  isReturnStroke: boolean;
}

type PresetId = "classic-k2" | "mild-k15" | "high-k26" | "long-bar";
type SpeedId = "slow" | "medium" | "fast";
type CameraViewId = "iso" | "top" | "front";
type CurveId = "velocity" | "position";

interface PresetConfig {
  id: PresetId;
  label: string;
  r: number;
  d: number;
  barLen: number;
}

const PRESETS: PresetConfig[] = [
  { id: "classic-k2", label: "经典 K = 2.0", r: 48, d: 96, barLen: 185 },
  { id: "mild-k15", label: "平稳刨削 K ≈ 1.5", r: 36, d: 105, barLen: 190 },
  { id: "high-k26", label: "强急回 K ≈ 2.6", r: 58, d: 88, barLen: 185 },
  { id: "long-bar", label: "长导杆大行程", r: 46, d: 100, barLen: 215 },
];

const SPEED_OMEGA_RAD: Record<SpeedId, number> = {
  slow: 0.75,
  medium: 1.45,
  fast: 2.5,
};

const CAMERA_PRESETS: Record<CameraViewId, { yaw: number; pitch: number; zoom: number }> = {
  iso: { yaw: -24, pitch: 26, zoom: 1.0 },
  top: { yaw: -14, pitch: 54, zoom: 1.0 },
  front: { yaw: 0, pitch: 6, zoom: 1.04 },
};

const REFERENCE_ROWS: string[][] = [
  ["存在条件（摆动导杆）", "r < d", "曲柄长小于机架中心距，导杆作往复摆动；若 r ≥ d 则演变为转动导杆"],
  ["极位夹角 θ", "2 · arcsin(r / d)", "两极限位置时导杆与曲柄圆相切（O1A ⊥ O2A）"],
  ["行程速比系数 K", "(180° + θ) / (180° − θ)", "工作切削慢而稳（转角 180°+θ），空回程快速复位（转角 180°−θ）"],
  ["传动角 γ", "恒为 90°", "导槽滑块传力方向始终垂直于导杆中心线，传力性能最佳且无自锁"],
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

function analyzeShaper(r: number, d: number, barLen: number): ShaperAnalysis {
  const valid = r < d - 4 && barLen > d + r + 14;
  if (!valid) {
    const reason =
      r >= d - 4
        ? `当前曲柄半径 r = ${r} mm ≥ 中心距 d = ${d} mm，已超出摆动导杆条件（将转为转动导杆），请减小 r 或增大 d。`
        : `当前导杆总长 L = ${barLen} mm 不足，必须大于 d + r + 14 = ${(d + r + 14).toFixed(0)} mm 才能完整容纳导槽滑块。`;
    return {
      valid: false,
      thetaDeg: 0,
      quickReturnK: 1,
      maxSwingDeg: 0,
      ramStrokeH: 0,
      phiExtRightDeg: 0,
      phiExtLeftDeg: 180,
      summaryText: reason,
    };
  }

  const halfThetaRad = Math.asin(clamp(r / d, 0, 0.99));
  const halfThetaDeg = (halfThetaRad * 180) / Math.PI;
  const thetaDeg = halfThetaDeg * 2;
  const quickReturnK = (180 + thetaDeg) / (180 - thetaDeg);
  const ramStrokeH = 2 * barLen * (r / d);
  // 右极限切点：曲柄朝右下 φ = -halfThetaDeg；左极限切点：φ = 180 + halfThetaDeg
  const phiExtRightDeg = normDeg(-halfThetaDeg);
  const phiExtLeftDeg = normDeg(180 + halfThetaDeg);

  return {
    valid: true,
    thetaDeg,
    quickReturnK,
    maxSwingDeg: thetaDeg,
    ramStrokeH,
    phiExtRightDeg,
    phiExtLeftDeg,
    summaryText: `满足摆动导杆条件 r (${r} mm) < d (${d} mm)：极位夹角 θ = ${thetaDeg.toFixed(1)}°，行程速比系数 K = ${quickReturnK.toFixed(2)}（切削慢、空回快），顶部滑枕行程 H = ${ramStrokeH.toFixed(1)} mm，传动角恒为 90°。`,
  };
}

function solveShaperPose(
  r: number,
  d: number,
  barLen: number,
  phiDeg: number,
  omegaRad: number,
): ShaperPose {
  const phiRad = (phiDeg * Math.PI) / 180;
  const cosP = Math.cos(phiRad);
  const sinP = Math.sin(phiRad);

  const O2: Point2D = { x: 0, y: 0 };
  const O1: Point2D = { x: 0, y: d };
  const A: Point2D = { x: r * cosP, y: d + r * sinP };

  const rhoSq = A.x * A.x + A.y * A.y;
  const rho = Math.sqrt(Math.max(1e-4, rhoSq));
  // 导杆相对竖直 +y 轴偏角 delta（右偏为正）
  const deltaRad = Math.atan2(A.x, A.y);
  const deltaDeg = (deltaRad * 180) / Math.PI;
  const C: Point2D = {
    x: barLen * Math.sin(deltaRad),
    y: barLen * Math.cos(deltaRad),
  };
  const ramX = C.x;

  // 精确角速度 d(delta)/dt 与滑枕水平速度 v_ram
  const dDeltaDPhi = (-r * (r + d * sinP)) / Math.max(1e-4, rhoSq);
  const omegaBar = omegaRad * dDeltaDPhi;
  const vRam = barLen * Math.cos(deltaRad) * omegaBar;
  // 曲柄在下方短弧（vRam > 0 向右快回）为急回空程，上方长弧（vRam < 0 向左慢切）为工作切削行程
  const isReturnStroke = vRam > 0;

  return {
    O2,
    O1,
    A,
    C,
    ramX,
    deltaDeg,
    rho,
    omegaBar,
    vRam,
    isReturnStroke,
  };
}

// ---------- 3D 几何构造工具 ----------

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

function buildRotatedRectContour(
  cx: number,
  cy: number,
  w: number,
  h: number,
  angleRad: number,
): Point2D[] {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const raw: Point2D[] = [
    { x: -hw, y: -hh },
    { x: hw, y: -hh },
    { x: hw, y: hh },
    { x: -hw, y: hh },
  ];
  return raw.map((p) => ({
    x: cx + p.x * c - p.y * s,
    y: cy + p.x * s + p.y * c,
  }));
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

  const [preset, setPreset] = useState<PresetId>("classic-k2");
  const [r, setR] = useState<number>(48);
  const [d, setD] = useState<number>(96);
  const [barLen, setBarLen] = useState<number>(185);
  const [phiDeg, setPhiDeg] = useState<number>(38);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<SpeedId>("medium");
  const [curveMode, setCurveMode] = useState<CurveId>("velocity");

  const [cameraView, setCameraView] = useState<CameraViewId>("iso");
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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
  const lastDragRef = useRef<Point2D | null>(null);

  const omegaRad = SPEED_OMEGA_RAD[speed];
  const analysis = useMemo(() => analyzeShaper(r, d, barLen), [r, d, barLen]);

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

      if (playingRef.current && validRef.current) {
        const dDeg = ((omegaRef.current * 180) / Math.PI) * dt;
        setPhiDeg((prev) => normDeg(prev + dDeg));
      }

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
    return solveShaperPose(r, d, barLen, phiDeg, omegaRad);
  }, [r, d, barLen, phiDeg, omegaRad, analysis.valid]);

  // 预计算往复速度曲线与滑枕位移曲线
  const { velPoints, posPoints, velBound, posBound } = useMemo(() => {
    const vPts: Array<{ label: string; value: number }> = [];
    const pPts: Array<{ label: string; value: number }> = [];
    let maxV = 20;
    let maxP = 20;
    if (!analysis.valid) {
      return { velPoints: vPts, posPoints: pPts, velBound: 100, posBound: 100 };
    }
    for (let deg = 0; deg <= 360; deg += 10) {
      const sol = solveShaperPose(r, d, barLen, deg, omegaRad);
      vPts.push({ label: `${deg}°`, value: Number(sol.vRam.toFixed(1)) });
      pPts.push({ label: `${deg}°`, value: Number(sol.ramX.toFixed(1)) });
      maxV = Math.max(maxV, Math.abs(sol.vRam));
      maxP = Math.max(maxP, Math.abs(sol.ramX));
    }
    return {
      velPoints: vPts,
      posPoints: pPts,
      velBound: Math.ceil((maxV * 1.15) / 20) * 20,
      posBound: Math.ceil((maxP * 1.15) / 10) * 10,
    };
  }, [r, d, barLen, omegaRad, analysis.valid]);

  const handleSelectPreset = (id: PresetId) => {
    const found = PRESETS.find((it) => it.id === id);
    if (!found) return;
    setPreset(id);
    setR(found.r);
    setD(found.d);
    setBarLen(found.barLen);
    setPhiDeg(38);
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
        camRef.current.targetZoom = clamp(
          camRef.current.targetZoom * (dist / pinchDistRef.current),
          0.65,
          1.85,
        );
        setCamTick((t) => (t + 1) % 100000);
      }
      pinchDistRef.current = dist;
      return;
    }
    if (pointersRef.current.size === 1 && lastDragRef.current) {
      const dx = ev.clientX - lastDragRef.current.x;
      const dy = ev.clientY - lastDragRef.current.y;
      lastDragRef.current = { x: ev.clientX, y: ev.clientY };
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

  const nearExtremeLabel = useMemo(() => {
    if (!analysis.valid) return null;
    if (angularDiffDeg(phiDeg, analysis.phiExtRightDeg) <= 2.5) return "右极限位（切点）";
    if (angularDiffDeg(phiDeg, analysis.phiExtLeftDeg) <= 2.5) return "左极限位（切点）";
    return null;
  }, [phiDeg, analysis.valid, analysis.phiExtRightDeg, analysis.phiExtLeftDeg]);

  const colorCrank = theme.dataviz.categorical[0];
  const colorBar = theme.dataviz.categorical[1];
  const colorRam = theme.dataviz.categorical[2];

  const canvasResizeRev = useCanvasResize(canvasRef);
  useCanvasWheel(canvasRef, (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.65, 2.0);
    setCamTick((t) => (t + 1) % 100000);
  });

  // ---------- 严格 6 层 Z 分层精密 3D 牛头刨床渲染（绝对零穿模） ----------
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

    const ramY = barLen + 6;
    const halfStroke = Math.max(60, analysis.ramStrokeH * 0.5);
    const centerX = 0;
    const centerY = ramY * 0.52;
    const centerZ = 20;
    const spanY = ramY + 70;
    const spanX = Math.max(220, halfStroke * 2 + 110);
    const baseScale = Math.min((cssW - 96) / spanX, (cssH - 76) / spanY);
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
        y: cssH * 0.54 - v.y * scale * persp,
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

    const edgeStroke = isDark ? "rgba(15,23,42,0.48)" : "rgba(15,23,42,0.22)";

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
        projPts.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        fillAndSealFace(ctx, `rgb(${cr}, ${cg}, ${cb})`, face.strokeColor, 0.72, face.alpha ?? 1);
      }
    };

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
    const rgbColumn: [number, number, number] = isDark ? [84, 98, 122] : [100, 116, 139];
    const rgbSteel: [number, number, number] = isDark ? [208, 218, 230] : [224, 231, 240];
    const rgbBronze: [number, number, number] = [212, 162, 76];
    const rgbCrank = hexToRgb(colorCrank);
    const rgbBar = hexToRgb(colorBar);
    const rgbRam = hexToRgb(colorRam);

    // ==================== LAYER 0: 实验台平面网格 (z = -9) ====================
    const gridZ = -9;
    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.11)" : "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 1;
    for (let x = -210; x <= 210; x += 30) {
      const p0 = project({ x, y: -30, z: gridZ });
      const p1 = project({ x, y: ramY + 45, z: gridZ });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    for (let y = -30; y <= ramY + 45; y += 30) {
      const p0 = project({ x: -210, y, z: gridZ });
      const p1 = project({ x: 210, y, z: gridZ });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();

    // ==================== LAYER 1: 牛头刨床铸铁立柱机身与顶部导轨床身 (z: -8 .. 0) ====================
    const ramRailLen = Math.max(180, analysis.ramStrokeH + 96);
    // 竖向机架立柱底板
    drawBoxSolid(0, d * 0.55, 56, d + 62, -8, 0, rgbBed, 1.5, 0.26);
    // 顶部滑枕水平导轨床身
    drawBoxSolid(0, ramY, ramRailLen, 36, -8, 0, rgbBed, 1.5, 0.26);

    // ==================== LAYER 2: O1 曲柄轴承座 + O2 导杆立柱底段 + 顶部导轨支撑座 (z: 0..12) ====================
    // O1 曲柄主轴承座
    drawBoxSolid(0, d, 32, 26, 0, 5.5, rgbColumn, 1.0, 0.35);
    drawCylinderSolid(0, d, 11, 5.5, 10.5, 18, rgbColumn, 1.0, 0.44);
    drawCylinderSolid(0, d, 7.6, 10.5, 12, 16, rgbBronze, 0.3, 0.68);
    // O2 底部导杆铰链支座 (底段 z: 0..12)
    drawBoxSolid(0, 0, 32, 24, 0, 5.5, rgbColumn, 1.0, 0.35);
    drawCylinderSolid(0, 0, 10.5, 5.5, 12, 18, rgbColumn, 0.8, 0.44);
    // 顶部滑枕水平导轨垫梁 (z: 0..12)
    drawBoxSolid(0, ramY + 13, ramRailLen, 6.5, 0, 12, rgbColumn, 0.8, 0.42);
    drawBoxSolid(0, ramY - 13, ramRailLen, 6.5, 0, 12, rgbColumn, 0.8, 0.42);

    // ==================== LAYER 3: 主动曲柄独立层 (z: 12..21.5) + O2 支座中段 ====================
    // 曲柄圆虚线（画在 z = 12，不挡曲柄）
    if (!pureMode && showAnnotations && analysis.valid) {
      ctx.save();
      ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.34)" : "rgba(100, 116, 139, 0.36)";
      ctx.lineWidth = 1.3;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const a = (Math.PI * 2 * i) / 64;
        const sp = project({ x: r * Math.cos(a), y: d + r * Math.sin(a), z: 12 });
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // O2 加高支座中段 (z: 12..23.5，支撑上层摆动导杆)
    drawCylinderSolid(0, 0, 9.2, 12, 22, 18, rgbColumn, 0.6, 0.45);
    drawCylinderSolid(0, 0, 7.2, 22, 23.5, 16, rgbBronze, 0.3, 0.7);

    if (currentPose) {
      // 主动曲柄 O1-A (z: 12..21)
      const cOuter = buildCapsuleContour(currentPose.O1, currentPose.A, 8.6, 12);
      const cInner = buildCapsuleContour(currentPose.O1, currentPose.A, 7.2, 12);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          cOuter,
          cInner,
          12,
          21,
          1.2,
          rgbCrank,
          mixRgb(rgbCrank, [255, 255, 255], 0.08),
          edgeStroke,
          0.6,
        ),
      );
      // O1 曲轴顶帽（收口于 z = 23.2，严格位于摆动导杆 z = 24 之下，绝不穿模！）
      drawCylinderSolid(0, d, 4.6, 21, 23.2, 14, rgbSteel, 0.4, 0.8);
      // A 点连接曲柄与上层导槽滑块的青铜垫圈 (z: 21..24)
      drawCylinderSolid(currentPose.A.x, currentPose.A.y, 6.2, 21, 24, 14, rgbBronze, 0.3, 0.72);

      // ==================== LAYER 4: 双轨开槽摆动导杆 + 导槽青铜滑块 (z: 24..33.5) ====================
      const barAngRad = Math.atan2(currentPose.C.y, currentPose.C.x); // 与 +x 夹角
      const ux = Math.cos(barAngRad);
      const uy = Math.sin(barAngRad);
      // 垂直于导杆的法向量（用于构建左右两条真实分离的导轨壁）
      const nx = -uy;
      const ny = ux;
      const slotHalfGap = 8.4; // 槽净宽 16.8mm
      const railHalfW = 3.2; // 单侧轨宽 6.4mm
      const railOffset = slotHalfGap + railHalfW; // 轨中心偏移 11.6mm

      const rStart = 12;
      const rEnd = barLen - 8;

      const leftP1: Point2D = { x: ux * rStart + nx * railOffset, y: uy * rStart + ny * railOffset };
      const leftP2: Point2D = { x: ux * rEnd + nx * railOffset, y: uy * rEnd + ny * railOffset };
      const rightP1: Point2D = { x: ux * rStart - nx * railOffset, y: uy * rStart - ny * railOffset };
      const rightP2: Point2D = { x: ux * rEnd - nx * railOffset, y: uy * rEnd - ny * railOffset };

      const drawLeftRail = () => {
        const o = buildCapsuleContour(leftP1, leftP2, railHalfW, 8);
        const inn = buildCapsuleContour(leftP1, leftP2, railHalfW - 0.8, 8);
        drawSolidFaces(
          buildChamferedExtrusionFaces(
            o,
            inn,
            24,
            33.5,
            0.9,
            rgbBar,
            mixRgb(rgbBar, [255, 255, 255], 0.08),
            edgeStroke,
            0.58,
          ),
        );
      };

      const drawRightRail = () => {
        const o = buildCapsuleContour(rightP1, rightP2, railHalfW, 8);
        const inn = buildCapsuleContour(rightP1, rightP2, railHalfW - 0.8, 8);
        drawSolidFaces(
          buildChamferedExtrusionFaces(
            o,
            inn,
            24,
            33.5,
            0.9,
            rgbBar,
            mixRgb(rgbBar, [255, 255, 255], 0.08),
            edgeStroke,
            0.58,
          ),
        );
      };

      const drawDieBlock = () => {
        // 青铜导槽滑块（宽 14.4mm × 长 20mm，精准嵌入 16.8mm 导槽中滑动，物理零穿模！）
        const blkOuter = buildRotatedRectContour(currentPose.A.x, currentPose.A.y, 20, 14.4, barAngRad);
        const blkInner = buildRotatedRectContour(currentPose.A.x, currentPose.A.y, 18, 12.4, barAngRad);
        drawSolidFaces(
          buildChamferedExtrusionFaces(
            blkOuter,
            blkInner,
            24.2,
            33.2,
            0.9,
            rgbBronze,
            mixRgb(rgbBronze, [255, 255, 255], 0.1),
            edgeStroke,
            0.72,
          ),
        );
        // 曲柄销顶帽
        drawCylinderSolid(currentPose.A.x, currentPose.A.y, 4.2, 33.2, 36.2, 14, rgbSteel, 0.5, 0.84);
      };

      // 按观察深度将左轨、导槽滑块、右轨严格排序绘制
      const slotParts = [
        { depth: toView({ x: (leftP1.x + leftP2.x) * 0.5, y: (leftP1.y + leftP2.y) * 0.5, z: 29 }).z, draw: drawLeftRail },
        { depth: toView({ x: currentPose.A.x, y: currentPose.A.y, z: 29 }).z, draw: drawDieBlock },
        { depth: toView({ x: (rightP1.x + rightP2.x) * 0.5, y: (rightP1.y + rightP2.y) * 0.5, z: 29 }).z, draw: drawRightRail },
      ].sort((a, b) => a.depth - b.depth);

      // 底部 O2 铰链桥座与顶部 C 端桥头
      drawCylinderSolid(0, 0, 13.5, 24, 33.5, 18, rgbBar, 1.0, 0.58);
      for (const sp of slotParts) sp.draw();
      drawCylinderSolid(currentPose.C.x, currentPose.C.y, 11.5, 24, 33.5, 18, rgbBar, 1.0, 0.58);

      // O2 底部销轴顶帽 + C 处连接上层滑枕的青铜垫圈
      drawCylinderSolid(0, 0, 5.0, 33.5, 37, 16, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(0, 0, 2.5, 37, 38.2, 6, rgbBronze, 0.2, 0.85);
      drawCylinderSolid(currentPose.C.x, currentPose.C.y, 6.8, 33.5, 36, 16, rgbBronze, 0.35, 0.72);

      // ==================== LAYER 5: 顶部水平滑枕 + 刨刀刀架 (z: 36..46) ====================
      const rx = currentPose.ramX;
      drawBoxSolid(rx, ramY, 54, 24, 36, 46, rgbRam, 1.5, 0.58);
      // 左侧突出刨刀刀架（凸显牛头刨床切削方向！）
      drawBoxSolid(rx - 32, ramY, 12, 16, 36, 45, rgbSteel, 1.0, 0.78);
      // C 处滑枕联动销轴顶帽
      drawCylinderSolid(rx, ramY, 4.6, 46, 49.4, 16, rgbSteel, 0.6, 0.84);
      drawCylinderSolid(rx, ramY, 2.5, 49.4, 50.6, 6, rgbBronze, 0.2, 0.85);
    }

    // ==================== LAYER 6: 可开关 3D 工程标注层（纯净模式自动隐藏） ====================
    if (!pureMode && showAnnotations && analysis.valid) {
      const zAnn = 51;
      const pO2 = project({ x: 0, y: 0, z: zAnn });
      const halfRad = (analysis.thetaDeg * 0.5 * Math.PI) / 180;
      const extR = barLen;
      const pExtR = project({ x: extR * Math.sin(halfRad), y: extR * Math.cos(halfRad), z: zAnn });
      const pExtL = project({ x: -extR * Math.sin(halfRad), y: extR * Math.cos(halfRad), z: zAnn });

      ctx.save();
      // 极位夹角 θ 扇形（以 O2 为顶点）
      const rSec = Math.min(62, d * 0.55);
      ctx.fillStyle = isDark ? "rgba(56, 189, 248, 0.22)" : "rgba(37, 99, 235, 0.14)";
      ctx.strokeStyle = colorCrank;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pO2.x, pO2.y);
      for (let i = 0; i <= 16; i++) {
        const a = -halfRad + (halfRad * 2 * i) / 16;
        const sp = project({ x: rSec * Math.sin(a), y: rSec * Math.cos(a), z: zAnn });
        ctx.lineTo(sp.x, sp.y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 两条极限切线虚线
      ctx.strokeStyle = isDark ? "rgba(226, 232, 240, 0.44)" : "rgba(71, 85, 105, 0.5)";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(pO2.x, pO2.y);
      ctx.lineTo(pExtR.x, pExtR.y);
      ctx.moveTo(pO2.x, pO2.y);
      ctx.lineTo(pExtL.x, pExtL.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const thetaLbl = project({ x: 0, y: rSec + 14, z: zAnn });
      ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
      ctx.font = `600 12px ${theme.font.mono}`;
      ctx.fillText(`θ = ${analysis.thetaDeg.toFixed(1)}°`, thetaLbl.x - 28, thetaLbl.y);

      // 顶部滑枕行程 H 标注线
      const dimY = ramY + 24;
      const dL = project({ x: -analysis.ramStrokeH * 0.5, y: dimY, z: zAnn });
      const dR = project({ x: analysis.ramStrokeH * 0.5, y: dimY, z: zAnn });
      ctx.strokeStyle = isDark ? "rgba(226, 232, 240, 0.6)" : "rgba(51, 65, 85, 0.62)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(dL.x, dL.y);
      ctx.lineTo(dR.x, dR.y);
      ctx.stroke();
      ctx.fillText(
        `滑枕行程 H = ${analysis.ramStrokeH.toFixed(1)} mm`,
        (dL.x + dR.x) * 0.5 - 58,
        (dL.y + dR.y) * 0.5 - 6,
      );

      // 零件标签
      if (currentPose) {
        const tags: Array<{ p: Point3D; txt: string; dx: number; dy: number }> = [
          { p: { x: 0, y: d, z: 24 }, txt: "O1 曲柄轴", dx: 14, dy: 4 },
          { p: { x: 0, y: 0, z: 40 }, txt: "O2 导杆铰链", dx: 14, dy: 6 },
          { p: { x: currentPose.A.x, y: currentPose.A.y, z: 38 }, txt: "导槽滑块 A", dx: 12, dy: -6 },
          { p: { x: currentPose.ramX, y: ramY, z: 52 }, txt: "顶部滑枕", dx: 16, dy: -8 },
        ];
        ctx.font = `600 11px ${theme.font.mono}`;
        for (const t of tags) {
          const sp = project(t.p);
          ctx.fillText(t.txt, sp.x + t.dx, sp.y + t.dy);
        }
      }
      ctx.restore();
    }

    if (!pureMode) {
      ctx.save();
      ctx.font = `500 12px ${theme.font.mono}`;
      ctx.fillStyle = isDark ? "rgba(226, 232, 240, 0.84)" : "rgba(30, 41, 59, 0.84)";
      const strokeTag = currentPose
        ? currentPose.isReturnStroke
          ? "急回空程（快）"
          : "工作切削（慢）"
        : "参数越界";
      ctx.fillText(
        `φ = ${phiDeg.toFixed(1)}°   ${strokeTag}   ${
          nearExtremeLabel ? `[${nearExtremeLabel}]` : "拖拽旋转 · 滚轮/双指缩放 · 双击复位"
        }`,
        16,
        24,
      );
      ctx.restore();
    }
  }, [
    theme,
    r,
    d,
    barLen,
    phiDeg,
    camTick,
    canvasResizeRev,
    currentPose,
    analysis,
    pureMode,
    showAnnotations,
    nearExtremeLabel,
    colorCrank,
    colorBar,
    colorRam,
  ]);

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
      title="摆动导杆机构（牛头刨床急回）3D 动态交互实验台"
      summary="严格 Z 轴分层零穿模的 3D 牛头刨床急回机构：实时调节曲柄半径 r、机架中心距 d 与导杆长 L，观察青铜滑块在双轨导槽内滑动、极位夹角 θ、急回系数 K 与往复速度曲线。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="3D 实体机构仿真与参数调节"
        caption="支持鼠标/手指阻尼平滑拖拽旋转、滚轮或双指缩放、双击复位视角；主动曲柄、双轨开槽摆动导杆与顶部水平滑枕分占独立 Z 平面，全程零穿模。"
        actions={
          <Segmented<PresetId>
            options={PRESETS.map((it) => ({ value: it.id, label: it.label }))}
            value={preset}
            onChange={handleSelectPreset}
          />
        }
      >
        {!analysis.valid ? (
          <Callout lead="参数超出摆动导杆范围" tone="danger">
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

        {/* 播放、极位跳转与视角控制 */}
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
              label="右极限位"
              variant="quiet"
              disabled={!analysis.valid}
              onClick={() => jumpToAngle(analysis.phiExtRightDeg)}
            />
            <Button
              label="左极限位"
              variant="quiet"
              disabled={!analysis.valid}
              onClick={() => jumpToAngle(analysis.phiExtLeftDeg)}
            />
            <Button
              label="重置"
              icon="refresh"
              variant="quiet"
              onClick={() => {
                handleSelectPreset("classic-k2");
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

        {/* 开关控制 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 18 }}>
          <Toggle
            label="显示极位切线、夹角 θ 与零件标注"
            value={showAnnotations}
            onChange={setShowAnnotations}
            disabled={pureMode}
          />
          <Toggle label="一键纯净演示模式" value={pureMode} onChange={setPureMode} />
        </div>
      </Section>

      <Section heading="曲柄、中心距与导杆参数调节">
        <Grid columns={2} plain>
          {renderSlider("主动曲柄半径 r", r, 22, 80, "mm", setR, colorCrank)}
          {renderSlider("机架中心距 d（O1–O2）", d, 68, 130, "mm", setD, theme.text.secondary)}
          {renderSlider("摆动导杆总长 L", barLen, 160, 230, "mm", setBarLen, colorBar)}
          {renderSlider(
            "曲柄转角 φ（手动观察极限切点）",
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

      <Section heading="急回特性实时诊断与核心指标">
        <Text>{analysis.summaryText}</Text>
        <Metrics
          metrics={[
            {
              value: analysis.valid ? `${analysis.thetaDeg.toFixed(1)}°` : "—",
              label: "极位夹角 θ",
              detail: analysis.valid ? `sin(θ/2) = r/d = ${(r / d).toFixed(2)}` : "参数越界",
              tone: analysis.valid ? "success" : "danger",
            },
            {
              value: analysis.valid ? analysis.quickReturnK.toFixed(2) : "—",
              label: "行程速比系数 K",
              detail: analysis.valid
                ? `空回平均速度是切削行程的 ${analysis.quickReturnK.toFixed(2)} 倍`
                : "—",
              tone: analysis.valid ? "success" : undefined,
            },
            {
              value: analysis.valid ? `${analysis.ramStrokeH.toFixed(1)} mm` : "—",
              label: "滑枕行程 H",
              detail: currentPose
                ? `当前速度 ${currentPose.vRam.toFixed(1)} mm/s（${currentPose.isReturnStroke ? "急回" : "切削"}）`
                : "—",
            },
            {
              value: "90.0°（恒定）",
              label: "传动角 γ",
              detail: "滑块法向传力始终垂直于导槽，永不自锁",
              tone: "success",
            },
          ]}
        />
      </Section>

      {analysis.valid ? (
        <Section
          heading="顶部滑枕往复速度与位移曲线"
          caption="注意速度曲线明显的非对称性：工作切削行程（负半波）持续角度长、速度平稳；空回行程（正半波）角度短、峰值速度高。"
          actions={
            <Segmented<CurveId>
              options={[
                { value: "velocity", label: "往复速度 v(φ)" },
                { value: "position", label: "滑枕位移 x(φ)" },
              ]}
              value={curveMode}
              onChange={setCurveMode}
            />
          }
        >
          {curveMode === "velocity" ? (
            <LineChart
              points={velPoints}
              ceiling={velBound}
              floor={-velBound}
              unit="mm/s"
              labels={["滑枕水平速度 v"]}
              format={(v: number) => `${v.toFixed(0)}`}
              annotations={[{ at: "zero", label: "v = 0（极限换向点）" }]}
            />
          ) : (
            <LineChart
              points={posPoints}
              ceiling={posBound}
              floor={-posBound}
              unit="mm"
              labels={["滑枕位置 x"]}
              format={(v: number) => `${v.toFixed(0)} mm`}
              annotations={[{ at: "zero", label: "行程中点" }]}
            />
          )}
        </Section>
      ) : null}

      <Section heading="核心公式与牛头刨床设计要点">
        <Grid columns={2} plain>
          <Equation>
            θ = 2 · arcsin(<Frac num="r" den="d" />)
          </Equation>
          <Equation>
            K = <Frac num="180° + θ" den="180° − θ" />
          </Equation>
        </Grid>
        <Table columns={["核心指标", "解析公式", "工程意义"]} rows={REFERENCE_ROWS} />
      </Section>
    </Page>
  );
}
