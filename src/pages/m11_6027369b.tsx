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

type PresetId = "standard" | "double-step" | "fine-step" | "slip-demo";
type SpeedId = "slow" | "medium" | "fast";
type CameraViewId = "iso" | "top" | "front";
type CurveId = "output" | "rocker";

interface PresetConfig {
  id: PresetId;
  label: string;
  teeth: number;
  swingDeg: number;
}

const PRESETS: PresetConfig[] = [
  { id: "standard", label: "单齿标准步进", teeth: 12, swingDeg: 38 },
  { id: "double-step", label: "双齿大步进", teeth: 16, swingDeg: 54 },
  { id: "fine-step", label: "精密微步进", teeth: 20, swingDeg: 24 },
  { id: "slip-demo", label: "摆角不足空打", teeth: 10, swingDeg: 22 },
];

const SPEED_CYCLES_PER_SEC: Record<SpeedId, number> = {
  slow: 0.28,
  medium: 0.52,
  fast: 0.95,
};

const CAMERA_PRESETS: Record<CameraViewId, { yaw: number; pitch: number; zoom: number }> = {
  iso: { yaw: -22, pitch: 30, zoom: 1.0 },
  top: { yaw: -12, pitch: 58, zoom: 1.0 },
  front: { yaw: 0, pitch: 6, zoom: 1.05 },
};

const REFERENCE_ROWS: string[][] = [
  ["齿距角 τ", "360° / z", "相邻两齿的工作面夹角，决定最小步进分辨率"],
  ["单次步进齿数 k", "⌊ψ / τ⌋", "摇杆摆角 ψ 至少大于 τ 才能稳定推过 1 齿，否则原位空打"],
  ["驱动棘爪", "装于主动摇杆末端", "工作行程推齿前进；回程沿齿背斜面滑行并落入下一齿槽"],
  ["止回棘爪", "铰接于固定机架", "在驱动棘爪回程时抵住工作齿面，防止棘轮受负载反转"],
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function normDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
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

// 构造棘轮非对称锯齿外轮廓（逆时针旋转为工作推进方向）
function buildRatchetContour(teeth: number, rOuter: number, rRoot: number, rotRad: number): Point2D[] {
  const pts: Point2D[] = [];
  const pitch = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = rotRad + i * pitch;
    // 齿根起角 -> 陡峭工作齿面（略带 4° 自锁倾角）-> 齿顶窄台 -> 平缓齿背斜面
    const aTipLead = a0 + pitch * 0.04;
    const aTipTrail = a0 + pitch * 0.14;
    const aRootEnd = a0 + pitch * 0.94;
    pts.push({ x: rRoot * Math.cos(a0), y: rRoot * Math.sin(a0) });
    pts.push({ x: rOuter * Math.cos(aTipLead), y: rOuter * Math.sin(aTipLead) });
    pts.push({ x: rOuter * Math.cos(aTipTrail), y: rOuter * Math.sin(aTipTrail) });
    pts.push({ x: rRoot * Math.cos(aRootEnd), y: rRoot * Math.sin(aRootEnd) });
  }
  return pts;
}

// 构造棘爪弯曲实体轮廓（以局部坐标 (0,0) 为铰接销轴中心，沿 +x 指向啮合齿尖）
function buildPawlContour(
  pivot: Point2D,
  angleRad: number,
  length: number,
  width: number,
  hookDir: 1 | -1,
): Point2D[] {
  const local: Point2D[] = [
    { x: -width * 0.9, y: -width * 0.65 },
    { x: length * 0.55, y: -width * 0.55 },
    { x: length, y: hookDir * width * 0.12 },
    { x: length * 0.88, y: hookDir * width * 0.72 },
    { x: length * 0.45, y: width * 0.58 },
    { x: -width * 0.9, y: width * 0.65 },
    { x: -width * 1.15, y: 0 },
  ];
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return local.map((p) => ({
    x: pivot.x + p.x * c - p.y * s,
    y: pivot.y + p.x * s + p.y * c,
  }));
}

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

// 精确计算给定连续周期相位（单位：度，每 360° 为一次完整往复）下的摇杆角、棘轮累计转角与工作状态
function computeRatchetKinematics(
  totalPhaseDeg: number,
  teeth: number,
  swingDeg: number,
  checkPawlEnabled: boolean,
): {
  cycleIndex: number;
  phaseInCycleDeg: number;
  rockerOffsetDeg: number;
  wheelAngleDeg: number;
  stateLabel: string;
  isPushing: boolean;
  drivePawlLift: number;
  checkPawlLift: number;
} {
  const pitchDeg = 360 / teeth;
  const stepsPerCycle = Math.floor(swingDeg / pitchDeg);
  const stepDegPerCycle = stepsPerCycle * pitchDeg;

  const cycleIndex = Math.floor(totalPhaseDeg / 360);
  const phaseInCycleDeg = normDeg(totalPhaseDeg);
  const phaseRad = (phaseInCycleDeg * Math.PI) / 180;

  // 摇杆简谐往复：0° -> 180° 推进 (0 -> swingDeg)，180° -> 360° 回程 (swingDeg -> 0)
  const rockerOffsetDeg = swingDeg * 0.5 * (1 - Math.cos(phaseRad));

  let wheelAngleDeg = 0;
  let stateLabel = "空程回退 · 止回锁死";
  let isPushing = false;
  let drivePawlLift = 0;
  let checkPawlLift = 0;

  if (stepsPerCycle === 0) {
    // 摆角小于单个齿距角：无法推过一个完整齿，回程时退回或空打
    if (phaseInCycleDeg <= 180) {
      wheelAngleDeg = checkPawlEnabled ? 0 : rockerOffsetDeg * 0.35;
      stateLabel = "摆角不足 · 未越过齿距";
      drivePawlLift = Math.sin(phaseRad) * 0.35;
    } else {
      wheelAngleDeg = 0;
      stateLabel = "回程复位 · 无效步进";
      drivePawlLift = Math.sin(phaseRad - Math.PI) * 0.35;
    }
  } else if (checkPawlEnabled) {
    // 正常单向间歇步进：前半周期推进，后半周期由止回棘爪锁死
    const baseWheel = cycleIndex * stepDegPerCycle;
    const engageDelayDeg = swingDeg - stepDegPerCycle; // 空程消除间隙
    if (phaseInCycleDeg <= 180) {
      const pushed = Math.max(0, rockerOffsetDeg - engageDelayDeg);
      wheelAngleDeg = baseWheel + pushed;
      isPushing = pushed > 0.2;
      stateLabel = isPushing ? "驱动棘爪推进中" : "消除齿隙准备啮合";
      // 棘轮前进时止回棘爪在齿背上轻轻跳动
      const toothFrac = normDeg(wheelAngleDeg) % pitchDeg;
      checkPawlLift = isPushing ? Math.sin((toothFrac / pitchDeg) * Math.PI) : 0;
    } else {
      wheelAngleDeg = baseWheel + stepDegPerCycle;
      isPushing = false;
      stateLabel = "驱动回程滑行 · 止回锁死";
      // 驱动棘爪回程越过齿背时产生真实抬升弹跳
      const relDeg = Math.abs(rockerOffsetDeg - swingDeg);
      const toothFrac = relDeg % pitchDeg;
      drivePawlLift = Math.sin((toothFrac / pitchDeg) * Math.PI);
    }
  } else {
    // 关闭止回棘爪演示：回程时负载带动棘轮倒转回退，凸显防逆转作用
    if (phaseInCycleDeg <= 180) {
      wheelAngleDeg = rockerOffsetDeg;
      isPushing = true;
      stateLabel = "推进中（无止回保护）";
    } else {
      wheelAngleDeg = rockerOffsetDeg * 0.85;
      isPushing = false;
      stateLabel = "止回关闭 · 棘轮倒转滑回";
    }
  }

  return {
    cycleIndex,
    phaseInCycleDeg,
    rockerOffsetDeg,
    wheelAngleDeg,
    stateLabel,
    isPushing,
    drivePawlLift,
    checkPawlLift,
  };
}

export default function App() {
  const theme = useGrokTheme();

  const [preset, setPreset] = useState<PresetId>("standard");
  const [teeth, setTeeth] = useState<number>(12);
  const [swingDeg, setSwingDeg] = useState<number>(38);
  const [checkPawlOn, setCheckPawlOn] = useState<boolean>(true);
  const [totalPhaseDeg, setTotalPhaseDeg] = useState<number>(48);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<SpeedId>("medium");
  const [curveMode, setCurveMode] = useState<CurveId>("output");

  const [cameraView, setCameraView] = useState<CameraViewId>("iso");
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // 平滑阻尼 3D 相机（与第二批标准对齐：自然拖拽 + 轻惯性 + 滚轮/双指缩放 + 双击复位）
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

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      if (playingRef.current) {
        const dDeg = SPEED_CYCLES_PER_SEC[speedRef.current] * 360 * dt;
        setTotalPhaseDeg((prev) => prev + dDeg);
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

  const pitchDeg = 360 / teeth;
  const stepsPerCycle = Math.floor(swingDeg / pitchDeg);
  const stepAngleDeg = stepsPerCycle * pitchDeg;
  const motionRatio =
    stepsPerCycle > 0
      ? clamp((stepAngleDeg / Math.max(1, swingDeg)) * 0.5, 0.05, 0.5)
      : 0;

  const kin = useMemo(
    () => computeRatchetKinematics(totalPhaseDeg, teeth, swingDeg, checkPawlOn),
    [totalPhaseDeg, teeth, swingDeg, checkPawlOn],
  );

  // 两周期阶梯输出曲线与摇杆摆角曲线
  const { outputChartPoints, rockerChartPoints, outputCeil } = useMemo(() => {
    const outPts: Array<{ label: string; value: number }> = [];
    const rckPts: Array<{ label: string; value: number }> = [];
    let maxOut = 30;
    for (let deg = 0; deg <= 720; deg += 20) {
      const k = computeRatchetKinematics(deg, teeth, swingDeg, checkPawlOn);
      outPts.push({ label: `${deg}°`, value: Number(k.wheelAngleDeg.toFixed(1)) });
      rckPts.push({ label: `${deg}°`, value: Number(k.rockerOffsetDeg.toFixed(1)) });
      maxOut = Math.max(maxOut, k.wheelAngleDeg);
    }
    return {
      outputChartPoints: outPts,
      rockerChartPoints: rckPts,
      outputCeil: Math.max(30, Math.ceil((maxOut * 1.15) / 10) * 10),
    };
  }, [teeth, swingDeg, checkPawlOn]);

  const handleSelectPreset = (id: PresetId) => {
    const found = PRESETS.find((it) => it.id === id);
    if (!found) return;
    setPreset(id);
    setTeeth(found.teeth);
    setSwingDeg(found.swingDeg);
    setCheckPawlOn(true);
    setTotalPhaseDeg(0);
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

  const colorWheel = theme.dataviz.categorical[0];
  const colorDrive = theme.dataviz.categorical[1];
  const colorCheck = theme.dataviz.categorical[2];

  const canvasResizeRev = useCanvasResize(canvasRef);
  useCanvasWheel(canvasRef, (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.65, 2.0);
    setCamTick((t) => (t + 1) % 100000);
  });

  // ---------- 严格 5 层 Z 分层精密 3D 棘轮机构渲染（绝对零穿模） ----------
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

    const centerX = 0;
    const centerY = 6;
    const centerZ = 18;
    const scale = (Math.min(cssW, cssH) / 430) * 1.48 * camRef.current.zoom;

    const yaw = (camRef.current.yaw * Math.PI) / 180;
    const pitch = (camRef.current.pitch * Math.PI) / 180;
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

    const rgbBase: [number, number, number] = isDark ? [56, 66, 84] : [126, 140, 160];
    const rgbPedestal: [number, number, number] = isDark ? [84, 98, 122] : [100, 116, 139];
    const rgbSteel: [number, number, number] = isDark ? [208, 218, 230] : [224, 231, 240];
    const rgbBronze: [number, number, number] = [212, 162, 76];
    const rgbWheel = hexToRgb(colorWheel);
    const rgbDrive = hexToRgb(colorDrive);
    const rgbCheck = hexToRgb(colorCheck);

    // 关键几何尺寸
    const rOuter = 82;
    const rRoot = 65;
    const rRockerPivot = 112;
    const rockerBaseDeg = -32;
    const rockerAngleDeg = rockerBaseDeg + kin.rockerOffsetDeg;
    const rockerAngleRad = (rockerAngleDeg * Math.PI) / 180;

    const pDrive: Point2D = {
      x: rRockerPivot * Math.cos(rockerAngleRad),
      y: rRockerPivot * Math.sin(rockerAngleRad),
    };
    const pCheck: Point2D = { x: -94, y: 74 };

    // ==================== LAYER 0: 实验台平面网格 (z = -9) ====================
    const gridZ = -9;
    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(148, 163, 184, 0.11)" : "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 1;
    for (let x = -210; x <= 210; x += 30) {
      const p0 = project({ x, y: -150, z: gridZ });
      const p1 = project({ x, y: 150, z: gridZ });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    for (let y = -150; y <= 150; y += 30) {
      const p0 = project({ x: -210, y, z: gridZ });
      const p1 = project({ x: 210, y, z: gridZ });
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    ctx.restore();

    // ==================== LAYER 1: 铸铁主底座与止回支座底板 (z: -8 .. 0) ====================
    drawBoxSolid(-12, 8, 250, 210, -8, 0, rgbBase, 1.8, 0.26);
    // 四个角地脚固定螺栓
    for (const [bx, by] of [
      [-122, -82],
      [98, -82],
      [-122, 98],
      [98, 98],
    ]) {
      drawCylinderSolid(bx, by, 4.2, 0, 3.2, 6, rgbSteel, 0.5, 0.72);
    }

    // ==================== LAYER 2: 中心主轴承座 + 止回棘爪立柱 (z: 0 .. 11.5) ====================
    const mainPedDepth = toView({ x: 0, y: 0, z: 6 }).z;
    const checkPedDepth = toView({ x: pCheck.x, y: pCheck.y, z: 6 }).z;

    const drawMainPed = () => {
      drawCylinderSolid(0, 0, 28, 0, 8.5, 22, rgbPedestal, 1.2, 0.4);
      drawCylinderSolid(0, 0, 20, 8.5, 11.5, 20, rgbBronze, 0.4, 0.68);
    };
    const drawCheckPedBase = () => {
      drawCylinderSolid(pCheck.x, pCheck.y, 14, 0, 12, 16, rgbPedestal, 1.0, 0.4);
    };
    if (mainPedDepth < checkPedDepth) {
      drawMainPed();
      drawCheckPedBase();
    } else {
      drawCheckPedBase();
      drawMainPed();
    }

    // ==================== LAYER 3: 主动摇杆独立层 (z: 11.5 .. 21.5) + 止回立柱中段 ====================
    // 主动摇杆在 z = 11.5..21.5，棘轮在 z = 24..36，两者完全错层零穿模！
    {
      const rMid = { x: pDrive.x * 0.5, y: pDrive.y * 0.5 };
      const rockerDepth = toView({ x: rMid.x, y: rMid.y, z: 16 }).z;
      const checkColDepth = toView({ x: pCheck.x, y: pCheck.y, z: 18 }).z;

      const drawRocker = () => {
        const outer = buildCapsuleContour({ x: 0, y: 0 }, pDrive, 11.5, 12);
        const inner = buildCapsuleContour({ x: 0, y: 0 }, pDrive, 10, 12);
        drawSolidFaces(
          buildChamferedExtrusionFaces(
            outer,
            inner,
            11.5,
            21.5,
            1.2,
            mixRgb(rgbDrive, [15, 23, 42], 0.16),
            mixRgb(rgbDrive, [255, 255, 255], 0.04),
            edgeStroke,
            0.55,
          ),
        );
        // 摇杆中段减重槽
        const ux = Math.cos(rockerAngleRad);
        const uy = Math.sin(rockerAngleRad);
        const slotPts = buildCapsuleContour(
          { x: ux * 28, y: uy * 28 },
          { x: ux * (rRockerPivot - 22), y: uy * (rRockerPivot - 22) },
          4.2,
          8,
        ).map((pt) => project({ x: pt.x, y: pt.y, z: 21.6 }));
        ctx.save();
        ctx.beginPath();
        slotPts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fillStyle = isDark ? "rgba(15, 23, 42, 0.55)" : "rgba(15, 23, 42, 0.22)";
        ctx.fill();
        ctx.restore();

        // 中心隔套 (z: 21.5..24) + 驱动棘爪支承青铜垫圈 (z: 21.5..24.5)
        drawCylinderSolid(0, 0, 19, 21.5, 24, 20, rgbBronze, 0.4, 0.7);
        drawCylinderSolid(pDrive.x, pDrive.y, 8.5, 21.5, 24.5, 16, rgbBronze, 0.35, 0.7);
      };

      const drawCheckColMid = () => {
        drawCylinderSolid(pCheck.x, pCheck.y, 10.5, 12, 22, 16, rgbPedestal, 0.8, 0.45);
        drawCylinderSolid(pCheck.x, pCheck.y, 8.5, 22, 24.5, 16, rgbBronze, 0.35, 0.7);
      };

      if (rockerDepth < checkColDepth) {
        drawRocker();
        drawCheckColMid();
      } else {
        drawCheckColMid();
        drawRocker();
      }
    }

    // ==================== LAYER 4: 同平面啮合层（棘轮 + 驱动棘爪 + 止回棘爪，z: 24..36） ====================
    const wheelRotRad = (kin.wheelAngleDeg * Math.PI) / 180;

    // 计算驱动棘爪朝向（从 pDrive 切向搭向棘轮外缘工作齿面，随回程越齿抬升）
    const angToCenterDrive = Math.atan2(-pDrive.y, -pDrive.x);
    const drivePawlAngle = angToCenterDrive - 0.62 - kin.drivePawlLift * 0.14;

    // 计算止回棘爪朝向（从 pCheck 切向搭向棘轮左上外缘工作齿面）
    const angToCenterCheck = Math.atan2(-pCheck.y, -pCheck.x);
    const checkPawlAngle = angToCenterCheck + 0.56 + kin.checkPawlLift * 0.12;

    const drawRatchetWheel = () => {
      const outer = buildRatchetContour(teeth, rOuter, rRoot, wheelRotRad);
      const inner = buildRatchetContour(teeth, rOuter - 1.1, rRoot - 0.8, wheelRotRad);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          outer,
          inner,
          24,
          36,
          1.1,
          rgbWheel,
          mixRgb(rgbWheel, [255, 255, 255], 0.08),
          edgeStroke,
          0.62,
        ),
      );

      // 轮辐暗色凹槽圆盘与 6 个减重孔（贴于顶面 z = 36.1）
      const webPts = buildCircleContour(0, 0, rRoot - 9, 28).map((pt) =>
        project({ x: pt.x, y: pt.y, z: 36.1 }),
      );
      const webRgb = mixRgb(rgbWheel, [15, 23, 42], 0.28);
      ctx.save();
      ctx.beginPath();
      webPts.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
      ctx.closePath();
      ctx.fillStyle = `rgb(${webRgb[0]}, ${webRgb[1]}, ${webRgb[2]})`;
      ctx.fill();
      ctx.strokeStyle = isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.2)";
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // 6 个旋转减重孔（直观体现棘轮步进旋转！）
      for (let i = 0; i < 6; i++) {
        const ha = wheelRotRad + (Math.PI * 2 * i) / 6;
        const hx = 40 * Math.cos(ha);
        const hy = 40 * Math.sin(ha);
        const holePts = buildCircleContour(hx, hy, 8.2, 14).map((pt) =>
          project({ x: pt.x, y: pt.y, z: 36.18 }),
        );
        ctx.beginPath();
        holePts.forEach((pt, k) => (k === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)));
        ctx.closePath();
        ctx.fillStyle = isDark ? "#0D1320" : "#CBD5E1";
        ctx.fill();
        ctx.strokeStyle = isDark ? "rgba(255,255,255,0.15)" : "rgba(15,23,42,0.25)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
      ctx.restore();

      // 中央凸台轮毂 (z: 36..40) + 主钢轴与平键顶帽 (z: 40..44)
      drawCylinderSolid(0, 0, 21, 36, 39.5, 20, rgbWheel, 0.8, 0.65);
      drawCylinderSolid(0, 0, 10.5, 39.5, 43.2, 18, rgbSteel, 0.7, 0.85);
      drawCylinderSolid(0, 0, 4.5, 43.2, 44.5, 6, rgbBronze, 0.2, 0.85);
    };

    const drawDrivePawl = () => {
      const pawlPts = buildPawlContour(pDrive, drivePawlAngle, 46, 7.2, 1);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          pawlPts,
          null,
          24.6,
          35.4,
          0,
          rgbDrive,
          mixRgb(rgbDrive, [255, 255, 255], 0.1),
          edgeStroke,
          0.65,
        ),
      );
      drawCylinderSolid(pDrive.x, pDrive.y, 4.8, 35.4, 39, 14, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(pDrive.x, pDrive.y, 2.5, 39, 40.2, 6, rgbBronze, 0.2, 0.85);
    };

    const drawCheckPawl = () => {
      if (!checkPawlOn) return;
      const pawlPts = buildPawlContour(pCheck, checkPawlAngle, 44, 6.8, -1);
      drawSolidFaces(
        buildChamferedExtrusionFaces(
          pawlPts,
          null,
          24.6,
          35.4,
          0,
          rgbCheck,
          mixRgb(rgbCheck, [255, 255, 255], 0.1),
          edgeStroke,
          0.65,
        ),
      );
      drawCylinderSolid(pCheck.x, pCheck.y, 4.6, 35.4, 39, 14, rgbSteel, 0.6, 0.82);
      drawCylinderSolid(pCheck.x, pCheck.y, 2.4, 39, 40.2, 6, rgbBronze, 0.2, 0.85);
    };

    // 同层 3 个物理互不重叠零件按观察深度绘制
    const layer4 = [
      { depth: toView({ x: 0, y: 0, z: 30 }).z, draw: drawRatchetWheel },
      { depth: toView({ x: pDrive.x, y: pDrive.y, z: 30 }).z, draw: drawDrivePawl },
      { depth: toView({ x: pCheck.x, y: pCheck.y, z: 30 }).z, draw: drawCheckPawl },
    ].sort((a, b) => a.depth - b.depth);

    for (const item of layer4) item.draw();

    // ==================== LAYER 5: 可开关 3D 工程标注层（纯净模式下隐藏） ====================
    if (!pureMode && showAnnotations) {
      const zAnn = 45;
      // 摇杆摆角 ψ 扇形弧线（画在摇杆外圈 R = 124 mm）
      const rArc = 126;
      const aStart = (rockerBaseDeg * Math.PI) / 180;
      const aEnd = ((rockerBaseDeg + swingDeg) * Math.PI) / 180;
      ctx.save();
      ctx.strokeStyle = colorDrive;
      ctx.lineWidth = 2.0;
      ctx.setLineDash([5, 3]);
      ctx.beginPath();
      for (let i = 0; i <= 18; i++) {
        const a = aStart + ((aEnd - aStart) * i) / 18;
        const sp = project({ x: rArc * Math.cos(a), y: rArc * Math.sin(a), z: 22 });
        if (i === 0) ctx.moveTo(sp.x, sp.y);
        else ctx.lineTo(sp.x, sp.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      const midRck = (aStart + aEnd) * 0.5;
      const psiLbl = project({
        x: (rArc + 18) * Math.cos(midRck),
        y: (rArc + 18) * Math.sin(midRck),
        z: 22,
      });
      ctx.fillStyle = isDark ? "#F8FAFC" : "#0F172A";
      ctx.font = `600 11px ${theme.font.mono}`;
      ctx.fillText(`摆角 ψ=${swingDeg}°`, psiLbl.x - 16, psiLbl.y);

      // 关键部位 3D 标签
      const tags: Array<{ p: Point3D; txt: string; dx: number; dy: number }> = [
        { p: { x: 0, y: 0, z: zAnn }, txt: `棘轮 (z=${teeth})`, dx: -32, dy: -16 },
        { p: { x: pDrive.x, y: pDrive.y, z: 42 }, txt: "驱动棘爪", dx: 12, dy: 4 },
      ];
      if (checkPawlOn) {
        tags.push({ p: { x: pCheck.x, y: pCheck.y, z: 42 }, txt: "止回棘爪", dx: -56, dy: -10 });
      }
      for (const t of tags) {
        const sp = project(t.p);
        ctx.fillText(t.txt, sp.x + t.dx, sp.y + t.dy);
      }
      ctx.restore();
    }

    // 左上角实时状态栏（纯净模式下只留极简提示）
    if (!pureMode) {
      ctx.save();
      ctx.font = `500 12px ${theme.font.mono}`;
      ctx.fillStyle = isDark ? "rgba(226, 232, 240, 0.84)" : "rgba(30, 41, 59, 0.84)";
      ctx.fillText(
        `状态：${kin.stateLabel}   累计转角 ${kin.wheelAngleDeg.toFixed(0)}°   拖拽旋转 · 滚轮缩放 · 双击复位`,
        16,
        24,
      );
      ctx.restore();
    }
  }, [
    theme,
    teeth,
    swingDeg,
    checkPawlOn,
    kin,
    camTick,
    canvasResizeRev,
    pureMode,
    showAnnotations,
    colorWheel,
    colorDrive,
    colorCheck,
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
      title="棘轮单向间歇机构 3D 动态交互实验台"
      summary="严格 Z 轴分层防穿模的 3D 立体棘轮机构：实时调节棘轮齿数 z、摇杆摆角 ψ 与止回棘爪开关，观察单向步进、回程防逆转与阶梯式间歇输出曲线。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="3D 实体机构仿真与参数调节"
        caption="支持鼠标/手指顺滑拖拽旋转、滚轮或双指缩放、双击复位视角；主动摇杆与棘轮/双棘爪分占独立 Z 平面，全程零穿模。"
        actions={
          <Segmented<PresetId>
            options={PRESETS.map((it) => ({ value: it.id, label: it.label }))}
            value={preset}
            onChange={handleSelectPreset}
          />
        }
      >
        {stepsPerCycle === 0 ? (
          <Callout lead="摇杆摆角小于齿距角 τ" tone="warning">
            当前摇杆摆角 ψ = {swingDeg}° 小于棘轮齿距角 τ = {pitchDeg.toFixed(1)}°，驱动棘爪无法越过一整齿，机构原位空打；请调大摆角 ψ 或增加棘轮齿数 z。
          </Callout>
        ) : null}

        {!checkPawlOn ? (
          <Callout lead="止回棘爪已关闭（教学对比）" tone="warning">
            关闭止回棘爪后，驱动棘爪回程时无法锁住棘轮，受负载作用棘轮会出现倒转滑回。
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

        {/* 播放、单步进与视角切换 */}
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
            />
            <Button
              label="步进 +1 周期"
              variant="quiet"
              onClick={() => {
                setPlaying(false);
                setTotalPhaseDeg((prev) => prev + 360);
              }}
            />
            <Button
              label="重置"
              icon="refresh"
              variant="quiet"
              onClick={() => {
                handleSelectPreset("standard");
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
          <Toggle label="启用防逆转止回棘爪" value={checkPawlOn} onChange={setCheckPawlOn} />
          <Toggle
            label="显示 3D 部位与摆角标注"
            value={showAnnotations}
            onChange={setShowAnnotations}
            disabled={pureMode}
          />
          <Toggle label="纯净演示模式" value={pureMode} onChange={setPureMode} />
        </div>
      </Section>

      <Section heading="齿数与摆角参数调节">
        <Grid columns={2} plain>
          {renderSlider("棘轮齿数 z", teeth, 8, 24, "齿", setTeeth, colorWheel)}
          {renderSlider("主动摇杆摆角 ψ", swingDeg, 14, 88, "°", setSwingDeg, colorDrive)}
        </Grid>
        {renderSlider(
          "手动调节周期相位（0°~180° 推进，180°~360° 回程）",
          kin.phaseInCycleDeg,
          0,
          360,
          "°",
          (val) => {
            setPlaying(false);
            setTotalPhaseDeg(kin.cycleIndex * 360 + val);
          },
          colorDrive,
        )}
      </Section>

      <Section heading="单向间歇运动诊断与指标">
        <Text>
          {stepsPerCycle > 0
            ? `棘轮齿距角 τ = ${pitchDeg.toFixed(1)}°，当前摇杆摆角 ψ = ${swingDeg}° 可在每个往复周期稳定推动 ${stepsPerCycle} 齿（单次转角 ${stepAngleDeg.toFixed(1)}°），动停运动系数约为 ${(motionRatio * 100).toFixed(0)}%。`
            : `棘轮齿距角 τ = ${pitchDeg.toFixed(1)}°，当前摇杆摆角 ψ = ${swingDeg}° 不足一齿，驱动棘爪空打无法实现步进输出。`}
        </Text>
        <Metrics
          metrics={[
            {
              value: `${pitchDeg.toFixed(1)}°`,
              label: "齿距角 τ",
              detail: `共 ${teeth} 齿，决定单齿最小分度角`,
            },
            {
              value: stepsPerCycle > 0 ? `${stepsPerCycle} 齿 / 周期` : "0 齿（空打）",
              label: "单周期步进齿数 k",
              detail: `单次有效步进转角 ${stepAngleDeg.toFixed(1)}°`,
              tone: stepsPerCycle > 0 ? "success" : "warning",
            },
            {
              value: `${(motionRatio * 100).toFixed(0)}%`,
              label: "有效推进占比",
              detail: "其余时间为回程滑行与止回停歇",
            },
            {
              value: checkPawlOn ? "防逆转锁定" : "未锁定",
              label: "止回棘爪状态",
              detail: kin.stateLabel,
              tone: checkPawlOn ? "success" : "danger",
            },
          ]}
        />
      </Section>

      <Section
        heading="间歇阶梯输出曲线（两周期）"
        caption="棘轮机构将主动摇杆的连续往复摆动，转化为阶梯式单向间歇回转输出。"
        actions={
          <Segmented<CurveId>
            options={[
              { value: "output", label: "棘轮阶梯转角 φ(t)" },
              { value: "rocker", label: "摇杆往复摆角 ψ(t)" },
            ]}
            value={curveMode}
            onChange={setCurveMode}
          />
        }
      >
        {curveMode === "output" ? (
          <LineChart
            points={outputChartPoints}
            ceiling={outputCeil}
            floor={0}
            unit="°"
            labels={["棘轮累计转角"]}
            format={(v: number) => `${v.toFixed(0)}°`}
          />
        ) : (
          <LineChart
            points={rockerChartPoints}
            ceiling={Math.ceil((swingDeg * 1.15) / 10) * 10}
            floor={0}
            unit="°"
            labels={["摇杆摆角"]}
            format={(v: number) => `${v.toFixed(0)}°`}
          />
        )}
      </Section>

      <Section heading="核心公式与结构要点速查">
        <Grid columns={2} plain>
          <Equation>
            τ = <Frac num="360°" den="z" />
          </Equation>
          <Equation>
            φ_step = k · τ， k = ⌊<Frac num="ψ" den="τ" />⌋
          </Equation>
        </Grid>
        <Table columns={["核心要素", "计算 / 结构位置", "工程意义"]} rows={REFERENCE_ROWS} />
      </Section>
    </Page>
  );
}
