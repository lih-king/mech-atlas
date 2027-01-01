import {
  Button,
  Callout,
  Equation,
  Frac,
  Grid,
  Metrics,
  Page,
  Paren,
  Section,
  Segmented,
  Table,
  Text,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCanvasResize,
  useGrokTheme,
  type ChangeEvent,
  type PointerEvent,
} from "grok/canvas";

type MotionLaw = "constant_velocity" | "constant_accel" | "harmonic";

interface CamParams {
  law: MotionLaw;
  r0: number;
  h: number;
  phiRiseDeg: number;
  phiFarDwellDeg: number;
  phiReturnDeg: number;
  omega: number;
}

interface KinematicsSample {
  phiDeg: number;
  phase: "rise" | "far_dwell" | "return" | "near_dwell";
  phaseLabel: string;
  s: number;
  ds: number;
  d2s: number;
  v: number;
  a: number;
  alphaDeg: number;
  alphaSignedRad: number;
  shock: "rigid" | "soft" | "none";
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Projected {
  x: number;
  y: number;
  depth: number;
  scale: number;
}

interface Face3D {
  pts: Array<{ x: number; y: number }>;
  depth: number;
  fill: string;
  stroke?: string;
  lineWidth?: number;
}

const LAW_LABELS: Record<MotionLaw, string> = {
  constant_velocity: "等速运动",
  constant_accel: "等加速等减速",
  harmonic: "简谐运动",
};

const ALLOWABLE_ALPHA_DEG = 30;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function normalizeDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function evalMotionSegment(
  law: MotionLaw,
  u: number,
  h: number,
  phiRad: number,
  isReturn: boolean
): { s: number; ds: number; d2s: number } {
  const t = Math.max(0, Math.min(1, u));
  let s = 0;
  let ds = 0;
  let d2s = 0;

  if (law === "constant_velocity") {
    s = h * t;
    ds = h / phiRad;
    d2s = 0;
  } else if (law === "constant_accel") {
    if (t <= 0.5) {
      s = 2 * h * t * t;
      ds = (4 * h * t) / phiRad;
      d2s = (4 * h) / (phiRad * phiRad);
    } else {
      const r = 1 - t;
      s = h - 2 * h * r * r;
      ds = (4 * h * r) / phiRad;
      d2s = -(4 * h) / (phiRad * phiRad);
    }
  } else {
    s = (h / 2) * (1 - Math.cos(Math.PI * t));
    ds = ((Math.PI * h) / (2 * phiRad)) * Math.sin(Math.PI * t);
    d2s = ((Math.PI * Math.PI * h) / (2 * phiRad * phiRad)) * Math.cos(Math.PI * t);
  }

  if (isReturn) {
    return { s: h - s, ds: -ds, d2s: -d2s };
  }
  return { s, ds, d2s };
}

function sampleCam(phiDegInput: number, p: CamParams): KinematicsSample {
  const phiDeg = normalizeDeg(phiDegInput);
  const riseEnd = p.phiRiseDeg;
  const farEnd = riseEnd + p.phiFarDwellDeg;
  const returnEnd = farEnd + p.phiReturnDeg;

  let phase: KinematicsSample["phase"] = "near_dwell";
  let phaseLabel = "近休止";
  let s = 0;
  let ds = 0;
  let d2s = 0;

  if (phiDeg < riseEnd) {
    phase = "rise";
    phaseLabel = "推程";
    const u = phiDeg / Math.max(1e-6, p.phiRiseDeg);
    const res = evalMotionSegment(p.law, u, p.h, p.phiRiseDeg * DEG2RAD, false);
    s = res.s;
    ds = res.ds;
    d2s = res.d2s;
  } else if (phiDeg < farEnd) {
    phase = "far_dwell";
    phaseLabel = "远休止";
    s = p.h;
  } else if (phiDeg < returnEnd) {
    phase = "return";
    phaseLabel = "回程";
    const u = (phiDeg - farEnd) / Math.max(1e-6, p.phiReturnDeg);
    const res = evalMotionSegment(p.law, u, p.h, p.phiReturnDeg * DEG2RAD, true);
    s = res.s;
    ds = res.ds;
    d2s = res.d2s;
  }

  const alphaSignedRad = Math.atan2(ds, p.r0 + s);
  const alphaDeg = Math.abs(alphaSignedRad) * RAD2DEG;

  let shock: KinematicsSample["shock"] = "none";
  const nearBoundary =
    Math.abs(phiDeg) < 2.2 ||
    Math.abs(phiDeg - 360) < 2.2 ||
    Math.abs(phiDeg - riseEnd) < 2.2 ||
    Math.abs(phiDeg - farEnd) < 2.2 ||
    Math.abs(phiDeg - returnEnd) < 2.2;
  const nearMid =
    Math.abs(phiDeg - riseEnd * 0.5) < 2.2 ||
    Math.abs(phiDeg - (farEnd + p.phiReturnDeg * 0.5)) < 2.2;

  if (p.law === "constant_velocity" && nearBoundary) {
    shock = "rigid";
  } else if (p.law === "constant_accel" && (nearBoundary || nearMid)) {
    shock = "soft";
  } else if (p.law === "harmonic" && nearBoundary) {
    shock = "soft";
  }

  return {
    phiDeg,
    phase,
    phaseLabel,
    s,
    ds,
    d2s,
    v: ds * p.omega,
    a: d2s * p.omega * p.omega,
    alphaDeg,
    alphaSignedRad,
    shock,
  };
}

function computeProfileStats(p: CamParams): {
  maxRiseAlphaDeg: number;
  maxRiseAlphaPhiDeg: number;
  maxSpeed: number;
  maxAccel: number;
} {
  let maxRiseAlphaDeg = 0;
  let maxRiseAlphaPhiDeg = 0;
  let maxSpeed = 0;
  let maxAccel = 0;

  for (let deg = 0; deg <= 360; deg += 1) {
    const k = sampleCam(deg, p);
    if (k.phase === "rise" && k.alphaDeg > maxRiseAlphaDeg) {
      maxRiseAlphaDeg = k.alphaDeg;
      maxRiseAlphaPhiDeg = deg;
    }
    if (Math.abs(k.v) > maxSpeed) maxSpeed = Math.abs(k.v);
    if (Math.abs(k.a) > maxAccel) maxAccel = Math.abs(k.a);
  }

  return { maxRiseAlphaDeg, maxRiseAlphaPhiDeg, maxSpeed, maxAccel };
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth: number,
  headSize = 8
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ang = Math.atan2(dy, dx);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headSize * Math.cos(ang - 0.42), y2 - headSize * Math.sin(ang - 0.42));
  ctx.lineTo(x2 - headSize * Math.cos(ang + 0.42), y2 - headSize * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function shadeRgb(base: [number, number, number], intensity: number, alpha = 1): string {
  const k = Math.max(0.18, Math.min(1.45, intensity));
  const r = Math.min(255, Math.round(base[0] * k));
  const g = Math.min(255, Math.round(base[1] * k));
  const b = Math.min(255, Math.round(base[2] * k));
  return alpha < 1 ? `rgba(${r},${g},${b},${alpha})` : `rgb(${r},${g},${b})`;
}

function normalizeVec3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export default function CamMechanismLab() {
  const theme = useGrokTheme();

  const [law, setLaw] = useState<MotionLaw>("harmonic");
  const [r0, setR0] = useState<number>(46);
  const [h, setH] = useState<number>(28);
  const [phiRiseDeg, setPhiRiseDeg] = useState<number>(120);
  const [omega, setOmega] = useState<number>(1.2);
  const [playing, setPlaying] = useState<boolean>(true);
  const [phiDeg, setPhiDeg] = useState<number>(42);

  // 3D 交互相机：默认轴测立体视角
  const [yawDeg, setYawDeg] = useState<number>(-32);
  const [pitchDeg, setPitchDeg] = useState<number>(18);

  const phiFarDwellDeg = 50;
  const phiReturnDeg = Math.min(120, Math.max(60, 360 - phiRiseDeg - phiFarDwellDeg - 40));
  const phiNearDwellDeg = Math.max(0, 360 - phiRiseDeg - phiFarDwellDeg - phiReturnDeg);

  const params = useMemo<CamParams>(
    () => ({
      law,
      r0,
      h,
      phiRiseDeg,
      phiFarDwellDeg,
      phiReturnDeg,
      omega,
    }),
    [law, r0, h, phiRiseDeg, phiFarDwellDeg, phiReturnDeg, omega]
  );

  const current = useMemo(() => sampleCam(phiDeg, params), [phiDeg, params]);
  const stats = useMemo(() => computeProfileStats(params), [params]);

  const camCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const camResizeRev = useCanvasResize(camCanvasRef);
  const chartResizeRev = useCanvasResize(chartCanvasRef);
  const draggingChartRef = useRef<boolean>(false);
  const draggingCamRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  // 动画循环：逆时针匀速旋转
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      setPhiDeg((prev) => normalizeDeg(prev + omega * RAD2DEG * dt));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, omega]);

  // 绘制 3D 实体盘形凸轮 + 滚子从动件 + 螺旋弹簧 + 机架导套 + 压力角 α
  useEffect(() => {
    const canvas = camCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 460;
    const cssH = canvas.clientHeight || 420;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const isDark = theme.kind === "dark";
    const yellow = theme.dataviz.categorical[1];
    const cyan = theme.dataviz.categorical[2];
    const danger = theme.dataviz.negative;

    // 3D 世界坐标约定：X 向右，Y 向上，Z 朝向观察者
    const yaw = yawDeg * DEG2RAD;
    const pitch = pitchDeg * DEG2RAD;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const maxR = params.r0 + params.h;
    const worldScale = Math.min((cssW * 0.34) / maxR, (cssH * 0.255) / maxR);
    const cx = cssW * 0.5;
    const cy = cssH * 0.62;
    const cameraDist = 560;

    // 相机旋转后的 3D 点
    const toView = (v: Vec3): Vec3 => {
      const x1 = v.x * cosY + v.z * sinY;
      const z1 = -v.x * sinY + v.z * cosY;
      const y2 = v.y * cosP - z1 * sinP;
      const z2 = v.y * sinP + z1 * cosP;
      return { x: x1, y: y2, z: z2 };
    };

    const project = (v: Vec3): Projected => {
      const p = toView(v);
      const persp = cameraDist / Math.max(140, cameraDist - p.z * worldScale);
      return {
        x: cx + p.x * worldScale * persp,
        y: cy - p.y * worldScale * persp,
        depth: p.z,
        scale: worldScale * persp,
      };
    };

    // 视图空间主光源 + 补光
    const lightDir = normalizeVec3({ x: -0.42, y: 0.62, z: 0.66 });
    const rimDir = normalizeVec3({ x: 0.65, y: -0.2, z: 0.5 });

    const computeShade = (v0: Vec3, v1: Vec3, v2: Vec3, base: [number, number, number]): { fill: string; depth: number } => {
      const p0 = toView(v0);
      const p1 = toView(v1);
      const p2 = toView(v2);
      const e1 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
      const e2 = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
      let n = normalizeVec3(crossVec3(e1, e2));
      if (n.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
      const diff = Math.max(0, dotVec3(n, lightDir));
      const rim = Math.max(0, dotVec3(n, rimDir)) * 0.25;
      const spec = Math.pow(Math.max(0, n.z * 0.7 + diff * 0.5), 8) * 0.28;
      const ambient = isDark ? 0.34 : 0.42;
      const intensity = ambient + diff * 0.68 + rim + spec;
      return {
        fill: shadeRgb(base, intensity),
        depth: (p0.z + p1.z + p2.z) / 3,
      };
    };

    const faces: Face3D[] = [];

    const pushQuad = (
      a: Vec3,
      b: Vec3,
      c: Vec3,
      d: Vec3,
      base: [number, number, number],
      stroke?: string,
      lineWidth = 0.6
    ) => {
      const pa = project(a);
      const pb = project(b);
      const pc = project(c);
      const pd = project(d);
      const sh = computeShade(a, b, c, base);
      faces.push({
        pts: [
          { x: pa.x, y: pa.y },
          { x: pb.x, y: pb.y },
          { x: pc.x, y: pc.y },
          { x: pd.x, y: pd.y },
        ],
        depth: (pa.depth + pb.depth + pc.depth + pd.depth) * 0.25,
        fill: sh.fill,
        stroke,
        lineWidth,
      });
    };

    const pushPoly = (
      verts: Vec3[],
      base: [number, number, number],
      stroke?: string,
      lineWidth = 1
    ) => {
      if (verts.length < 3) return;
      const proj = verts.map(project);
      let dSum = 0;
      for (const p of proj) dSum += p.depth;
      const sh = computeShade(verts[0], verts[1], verts[2], base);
      faces.push({
        pts: proj.map((p) => ({ x: p.x, y: p.y })),
        depth: dSum / proj.length,
        fill: sh.fill,
        stroke,
        lineWidth,
      });
    };

    const pushBox = (
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      z0: number,
      z1: number,
      base: [number, number, number],
      edgeStroke: string
    ) => {
      const v000 = { x: x0, y: y0, z: z0 };
      const v100 = { x: x1, y: y0, z: z0 };
      const v110 = { x: x1, y: y1, z: z0 };
      const v010 = { x: x0, y: y1, z: z0 };
      const v001 = { x: x0, y: y0, z: z1 };
      const v101 = { x: x1, y: y0, z: z1 };
      const v111 = { x: x1, y: y1, z: z1 };
      const v011 = { x: x0, y: y1, z: z1 };
      pushQuad(v001, v101, v111, v011, base, edgeStroke, 0.8); // front
      pushQuad(v100, v000, v010, v110, base, edgeStroke, 0.8); // back
      pushQuad(v010, v110, v111, v011, base, edgeStroke, 0.8); // top
      pushQuad(v000, v001, v101, v100, base, edgeStroke, 0.8); // bottom
      pushQuad(v101, v100, v110, v111, base, edgeStroke, 0.8); // right
      pushQuad(v000, v001, v011, v010, base, edgeStroke, 0.8); // left
    };

    // 沿 Z 轴圆柱（凸轮轴、滚子、轮毂）
    const pushCylinderZ = (
      cx0: number,
      cy0: number,
      r: number,
      z0: number,
      z1: number,
      segs: number,
      base: [number, number, number],
      edgeStroke: string
    ) => {
      const front: Vec3[] = [];
      const back: Vec3[] = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        const px = cx0 + r * Math.cos(a);
        const py = cy0 + r * Math.sin(a);
        front.push({ x: px, y: py, z: z1 });
        back.push({ x: px, y: py, z: z0 });
      }
      for (let i = 0; i < segs; i += 1) {
        const j = (i + 1) % segs;
        pushQuad(back[i], back[j], front[j], front[i], base);
      }
      pushPoly(front, base, edgeStroke, 1);
      pushPoly(back, base, edgeStroke, 0.8);
    };

    // 沿 Y 轴圆柱（直动推杆、导套）
    const pushCylinderY = (
      cx0: number,
      cz0: number,
      r: number,
      y0: number,
      y1: number,
      segs: number,
      base: [number, number, number],
      edgeStroke: string
    ) => {
      const top: Vec3[] = [];
      const bot: Vec3[] = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        const px = cx0 + r * Math.cos(a);
        const pz = cz0 + r * Math.sin(a);
        top.push({ x: px, y: y1, z: pz });
        bot.push({ x: px, y: y0, z: pz });
      }
      for (let i = 0; i < segs; i += 1) {
        const j = (i + 1) % segs;
        pushQuad(bot[i], bot[j], top[j], top[i], base);
      }
      pushPoly(top, base, edgeStroke, 0.9);
      pushPoly(bot, base, edgeStroke, 0.8);
    };

    // 金属材质色板（工业蓝钢凸轮、铸铁机架、黄铜滚子、精钢主轴与推杆）
    const camColor: [number, number, number] = isDark ? [66, 138, 224] : [52, 116, 204];
    const camRimColor: [number, number, number] = isDark ? [92, 162, 240] : [70, 134, 218];
    const steelColor: [number, number, number] = isDark ? [158, 172, 188] : [132, 145, 160];
    const frameColor: [number, number, number] = isDark ? [76, 86, 100] : [102, 112, 126];
    const brassColor: [number, number, number] = isDark ? [232, 182, 68] : [214, 158, 42];
    const edgeColor = isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.22)";

    // 1. 3D 底座与后置轴承座立柱（机架）
    const baseY = -(maxR + 18);
    const guideY0 = maxR + 22;
    const guideY1 = guideY0 + 36;
    pushBox(-maxR * 0.92, maxR * 0.92, baseY - 12, baseY, -42, 22, frameColor, edgeColor);
    // 后立柱 + 轴承座
    pushBox(-18, 18, baseY, 20, -40, -24, frameColor, edgeColor);
    // 导套支撑悬臂（从后立柱向上延伸托住导套）
    pushBox(-12, 12, 16, guideY1 - 6, -40, -28, frameColor, edgeColor);
    pushBox(-13, 13, guideY0 + 8, guideY0 + 24, -28, -10, frameColor, edgeColor);

    // 2. 3D 导套（上机架导向套筒）
    pushCylinderY(0, 0, 13.5, guideY0, guideY1, 18, frameColor, edgeColor);

    // 3. 3D 凸轮实体（沿 Z 轴拉伸厚度 T = 20mm）
    const camHalfT = 10;
    const N = 120;
    const camFront: Vec3[] = [];
    const camBack: Vec3[] = [];
    for (let i = 0; i < N; i += 1) {
      const thetaDeg = (i / N) * 360;
      const sample = sampleCam(thetaDeg, params);
      const rad = params.r0 + sample.s;
      // 3D 世界坐标 Y 向上：正上方为 +π/2；凸轮逆时针转 φ 时，θ 点转到 +π/2 - θ + φ
      const worldAng = Math.PI / 2 - (thetaDeg - phiDeg) * DEG2RAD;
      const px = rad * Math.cos(worldAng);
      const py = rad * Math.sin(worldAng);
      camFront.push({ x: px, y: py, z: camHalfT });
      camBack.push({ x: px, y: py, z: -camHalfT });
    }
    for (let i = 0; i < N; i += 1) {
      const j = (i + 1) % N;
      pushQuad(camBack[i], camBack[j], camFront[j], camFront[i], camRimColor);
    }
    pushPoly(camFront, camColor, edgeColor, 1.3);
    pushPoly(camBack, camColor, edgeColor, 1.0);

    // 4. 轮毂凸台 + 钢质主轴 + 平键
    pushCylinderZ(0, 0, Math.min(18, params.r0 * 0.36), -camHalfT - 5, camHalfT + 6, 20, steelColor, edgeColor);
    pushCylinderZ(0, 0, 8.5, -38, camHalfT + 18, 16, steelColor, edgeColor);

    // 5. 3D 滚子从动件 + 叉形滚子架 + 直动推杆
    const rollerR = 7.5;
    const contactY = params.r0 + current.s;
    const rollerCenterY = contactY + rollerR * 0.72;
    // 黄铜滚子轮
    pushCylinderZ(0, rollerCenterY, rollerR, -8.5, 8.5, 18, brassColor, edgeColor);
    // 滚子中心销轴
    pushCylinderZ(0, rollerCenterY, 3.2, -12, 12, 12, steelColor, edgeColor);
    // 滚子双耳支架
    pushBox(-5.5, 5.5, rollerCenterY - 2, rollerCenterY + 13, 8.8, 11.5, steelColor, edgeColor);
    pushBox(-5.5, 5.5, rollerCenterY - 2, rollerCenterY + 13, -11.5, -8.8, steelColor, edgeColor);
    pushBox(-6.5, 6.5, rollerCenterY + 11, rollerCenterY + 16, -11.5, 11.5, steelColor, edgeColor);

    // 推杆主轴（穿过导套向上伸出）
    const rodTopY = guideY1 + 26 + current.s * 0.65;
    pushCylinderY(0, 0, 5.2, rollerCenterY + 15, rodTopY, 14, steelColor, edgeColor);
    // 推杆顶部弹簧挡圈（顶帽）
    pushCylinderY(0, 0, 12, rodTopY - 6, rodTopY, 18, brassColor, edgeColor);

    // 画布底面微弱 3D 透视参考网格（位于底座下方）
    ctx.save();
    ctx.strokeStyle = theme.border.subtle;
    ctx.lineWidth = 1;
    for (let gx = -120; gx <= 120; gx += 30) {
      const a = project({ x: gx, y: baseY - 12, z: -70 });
      const b = project({ x: gx, y: baseY - 12, z: 50 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let gz = -70; gz <= 50; gz += 30) {
      const a = project({ x: -120, y: baseY - 12, z: gz });
      const b = project({ x: 120, y: baseY - 12, z: gz });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    // 6. 3D 实体螺旋复位弹簧（真实 3D 实体截面管，并入深度排序环绕推杆前后不穿模）
    const springBotY = guideY1 + 1;
    const springTopY = rodTopY - 6;
    const turns = 6;
    const springSteps = turns * 14;
    const springR = 9.8;
    const wireR = 1.45;
    const ringPts = (t: number): [Vec3, Vec3, Vec3, Vec3] => {
      const a = t * turns * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const cx = springR * ca;
      const cy = springBotY + (springTopY - springBotY) * t;
      const cz = springR * sa;
      // 4 点实体截面（径向内外 + 轴向上下），受光照且参与 Painter 深度排序
      return [
        { x: cx + wireR * ca, y: cy, z: cz + wireR * sa },
        { x: cx, y: cy + wireR, z: cz },
        { x: cx - wireR * ca, y: cy, z: cz - wireR * sa },
        { x: cx, y: cy - wireR, z: cz },
      ];
    };
    const springColor: [number, number, number] = isDark ? [196, 208, 224] : [132, 146, 166];
    let prevRing = ringPts(0);
    pushPoly(prevRing, springColor, edgeColor, 0.5);
    for (let i = 1; i <= springSteps; i += 1) {
      const curRing = ringPts(i / springSteps);
      for (let s = 0; s < 4; s += 1) {
        const sn = (s + 1) % 4;
        pushQuad(prevRing[s], prevRing[sn], curRing[sn], curRing[s], springColor);
      }
      prevRing = curRing;
    }
    pushPoly(prevRing, springColor, edgeColor, 0.5);

    // 按深度由远到近排序绘制所有 3D 实体面（Painter's Algorithm）
    faces.sort((a, b) => a.depth - b.depth);
    for (const f of faces) {
      ctx.beginPath();
      for (let i = 0; i < f.pts.length; i += 1) {
        if (i === 0) ctx.moveTo(f.pts[i].x, f.pts[i].y);
        else ctx.lineTo(f.pts[i].x, f.pts[i].y);
      }
      ctx.closePath();
      ctx.fillStyle = f.fill;
      ctx.fill();
      if (f.stroke) {
        ctx.strokeStyle = f.stroke;
        ctx.lineWidth = f.lineWidth ?? 0.8;
        ctx.stroke();
      }
    }

    // 7. 3D 空间中的工程标注层（贴于凸轮前表面 z = camHalfT + 1.5）
    const zMark = camHalfT + 1.5;

    // 基圆 r0 虚线环
    ctx.save();
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.55)" : "rgba(15,23,42,0.55)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (let i = 0; i <= 72; i += 1) {
      const a = (i / 72) * Math.PI * 2;
      const pt = project({ x: params.r0 * Math.cos(a), y: params.r0 * Math.sin(a), z: zMark });
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    ctx.restore();

    // 0° 基准刻线（随凸轮逆时针旋转）
    const zeroAng = Math.PI / 2 + phiDeg * DEG2RAD;
    const z0a = project({ x: 0, y: 0, z: zMark });
    const z0b = project({
      x: params.r0 * 0.94 * Math.cos(zeroAng),
      y: params.r0 * 0.94 * Math.sin(zeroAng),
      z: zMark,
    });
    ctx.save();
    ctx.strokeStyle = cyan;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(z0a.x, z0a.y);
    ctx.lineTo(z0b.x, z0b.y);
    ctx.stroke();
    ctx.fillStyle = cyan;
    ctx.font = `600 11px ${theme.font.mono}`;
    ctx.fillText("0°", z0b.x + 4, z0b.y + 4);
    ctx.restore();

    // 压力角 α 3D 矢量标注（速度 v 与公法线 Fn）
    const vecLen = 44;
    const cPt = project({ x: 0, y: contactY, z: zMark });
    const vTip = project({ x: 0, y: contactY + vecLen, z: zMark });
    const nAngWorld = Math.PI / 2 - current.alphaSignedRad;
    const nTip = project({
      x: vecLen * Math.cos(nAngWorld),
      y: contactY + vecLen * Math.sin(nAngWorld),
      z: zMark,
    });

    const isDanger = current.phase === "rise" && current.alphaDeg > ALLOWABLE_ALPHA_DEG;
    const alphaColor = isDanger ? danger : yellow;

    drawArrow(ctx, cPt.x, cPt.y, vTip.x, vTip.y, cyan, 2.0, 7);
    drawArrow(ctx, cPt.x, cPt.y, nTip.x, nTip.y, alphaColor, 2.4, 8);

    // 3D 扇形压力角填充弧
    if (Math.abs(current.alphaSignedRad) > 0.015) {
      const arcR = 26;
      const steps = 16;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cPt.x, cPt.y);
      for (let i = 0; i <= steps; i += 1) {
        const a = Math.PI / 2 - (current.alphaSignedRad * i) / steps;
        const p = project({ x: arcR * Math.cos(a), y: contactY + arcR * Math.sin(a), z: zMark });
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.fillStyle = `${alphaColor}${theme.dataviz.areaAlpha}`;
      ctx.fill();
      ctx.strokeStyle = alphaColor;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }

    // 矢量与角度文字
    ctx.save();
    ctx.font = `600 11px ${theme.font.mono}`;
    ctx.fillStyle = cyan;
    ctx.fillText("v", vTip.x - 14, vTip.y + 4);
    ctx.fillStyle = alphaColor;
    ctx.fillText("Fn", nTip.x + (current.alphaSignedRad >= 0 ? 5 : -20), nTip.y + 4);
    const labelMid = project({
      x: 34 * Math.cos(Math.PI / 2 - current.alphaSignedRad * 0.55),
      y: contactY + 34 * Math.sin(Math.PI / 2 - current.alphaSignedRad * 0.55),
      z: zMark,
    });
    ctx.fillText(`α=${current.alphaDeg.toFixed(1)}°`, labelMid.x + 6, labelMid.y);
    ctx.restore();

    // 左上角状态与操作提示
    ctx.save();
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 13px ${theme.font.family}`;
    ctx.fillText(`φ = ${current.phiDeg.toFixed(1)}° · ${current.phaseLabel}`, 14, 24);
    const shockText =
      current.shock === "rigid"
        ? "当前位置：刚性冲击点 (a → ∞)"
        : current.shock === "soft"
          ? "当前位置：柔性冲击点 (a 有限突变)"
          : `最大推程压力角 αmax = ${stats.maxRiseAlphaDeg.toFixed(1)}°`;
    ctx.fillStyle = current.shock === "rigid" || isDanger ? danger : theme.text.secondary;
    ctx.font = `500 11px ${theme.font.mono}`;
    ctx.fillText(shockText, 14, 42);

    ctx.fillStyle = theme.text.tertiary;
    ctx.font = `500 11px ${theme.font.family}`;
    ctx.fillText(`拖动画面可 360° 旋转视角 (${yawDeg.toFixed(0)}°, ${pitchDeg.toFixed(0)}°)`, 14, cssH - 12);
    ctx.restore();

    ctx.restore();
  }, [phiDeg, params, current, stats, theme, yawDeg, pitchDeg, camResizeRev]);

  // 绘制联动 s-v-a 三联运动曲线
  useEffect(() => {
    const canvas = chartCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 460;
    const cssH = canvas.clientHeight || 420;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const blue = theme.dataviz.categorical[0];
    const yellow = theme.dataviz.categorical[1];
    const cyan = theme.dataviz.categorical[2];
    const danger = theme.dataviz.negative;

    const padL = 48;
    const padR = 16;
    const padT = 18;
    const padB = 26;
    const plotW = Math.max(120, cssW - padL - padR);
    const gap = 16;
    const subH = (cssH - padT - padB - gap * 2) / 3;

    const riseEnd = params.phiRiseDeg;
    const farEnd = riseEnd + params.phiFarDwellDeg;
    const returnEnd = farEnd + params.phiReturnDeg;

    const xOf = (deg: number) => padL + (deg / 360) * plotW;

    const samples: KinematicsSample[] = [];
    for (let deg = 0; deg <= 360; deg += 1) {
      samples.push(sampleCam(deg, params));
    }

    const vBound = Math.max(1, stats.maxSpeed * 1.18);
    const aBound = Math.max(1, stats.maxAccel * 1.22);

    const panels: Array<{
      title: string;
      unit: string;
      color: string;
      min: number;
      max: number;
      valueOf: (k: KinematicsSample) => number;
      currentVal: number;
      kind: "s" | "v" | "a";
    }> = [
      {
        title: "位移 s(φ)",
        unit: "mm",
        color: blue,
        min: 0,
        max: Math.max(10, params.h * 1.12),
        valueOf: (k) => k.s,
        currentVal: current.s,
        kind: "s",
      },
      {
        title: "速度 v(φ)",
        unit: "mm/s",
        color: cyan,
        min: -vBound,
        max: vBound,
        valueOf: (k) => k.v,
        currentVal: current.v,
        kind: "v",
      },
      {
        title: "加速度 a(φ)",
        unit: "mm/s²",
        color: yellow,
        min: -aBound,
        max: aBound,
        valueOf: (k) => k.a,
        currentVal: current.a,
        kind: "a",
      },
    ];

    panels.forEach((panel, idx) => {
      const top = padT + idx * (subH + gap);
      const bottom = top + subH;
      const yOf = (val: number) => {
        const ratio = (val - panel.min) / Math.max(1e-6, panel.max - panel.min);
        return bottom - ratio * subH;
      };

      ctx.fillStyle = `${blue}${theme.kind === "dark" ? "18" : "0F"}`;
      ctx.fillRect(xOf(0), top, xOf(riseEnd) - xOf(0), subH);
      ctx.fillStyle = `${cyan}${theme.kind === "dark" ? "14" : "0C"}`;
      ctx.fillRect(xOf(farEnd), top, xOf(returnEnd) - xOf(farEnd), subH);

      ctx.strokeStyle = theme.border.weak;
      ctx.lineWidth = 1;
      ctx.strokeRect(padL, top, plotW, subH);

      if (panel.min < 0 && panel.max > 0) {
        const y0 = yOf(0);
        ctx.save();
        ctx.strokeStyle = theme.border.default;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, y0);
        ctx.lineTo(padL + plotW, y0);
        ctx.stroke();
        ctx.restore();
      }

      [riseEnd, farEnd, returnEnd].forEach((bDeg) => {
        ctx.save();
        ctx.strokeStyle = theme.border.subtle;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(xOf(bDeg), top);
        ctx.lineTo(xOf(bDeg), bottom);
        ctx.stroke();
        ctx.restore();
      });

      ctx.save();
      ctx.strokeStyle = panel.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let deg = 0; deg <= 360; deg += 1) {
        const x = xOf(deg);
        const y = yOf(panel.valueOf(samples[deg]));
        if (deg === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      if (panel.kind === "a" && params.law === "constant_velocity") {
        const y0 = yOf(0);
        const spikes: Array<{ deg: number; dir: 1 | -1 }> = [
          { deg: 0, dir: 1 },
          { deg: riseEnd, dir: -1 },
          { deg: farEnd, dir: -1 },
          { deg: returnEnd, dir: 1 },
        ];
        spikes.forEach((sp) => {
          const sx = xOf(sp.deg);
          const sy = sp.dir > 0 ? top + 8 : bottom - 8;
          drawArrow(ctx, sx, y0, sx, sy, danger, 1.8, 6);
        });
        ctx.fillStyle = danger;
        ctx.font = `600 10px ${theme.font.mono}`;
        ctx.fillText("刚性冲击 (±∞)", padL + 6, top + 13);
      }

      ctx.fillStyle = theme.text.primary;
      ctx.font = `600 11px ${theme.font.family}`;
      ctx.fillText(
        panel.title,
        padL + 6,
        top + (panel.kind === "a" && params.law === "constant_velocity" ? 26 : 14)
      );

      ctx.fillStyle = theme.text.secondary;
      ctx.font = `500 10px ${theme.font.mono}`;
      ctx.textAlign = "right";
      ctx.fillText(panel.max.toFixed(0), padL - 5, top + 10);
      ctx.fillText(panel.min.toFixed(0), padL - 5, bottom - 2);
      ctx.textAlign = "left";

      ctx.fillStyle = theme.text.primary;
      ctx.font = `600 11px ${theme.font.mono}`;
      ctx.textAlign = "right";
      ctx.fillText(`${panel.currentVal.toFixed(1)} ${panel.unit}`, padL + plotW - 6, top + 14);
      ctx.textAlign = "left";

      const curX = xOf(current.phiDeg);
      const curY = yOf(panel.currentVal);
      ctx.fillStyle = panel.color;
      ctx.strokeStyle = theme.bg.base;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(curX, curY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    const scanX = xOf(current.phiDeg);
    ctx.save();
    ctx.strokeStyle = theme.text.primary;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(scanX, padT - 4);
    ctx.lineTo(scanX, cssH - padB + 2);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = theme.text.tertiary;
    ctx.font = `500 10px ${theme.font.mono}`;
    [0, 90, 180, 270, 360].forEach((d) => {
      const tx = xOf(d);
      ctx.textAlign = d === 0 ? "left" : d === 360 ? "right" : "center";
      ctx.fillText(`${d}°`, tx, cssH - 8);
    });
    ctx.textAlign = "center";
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.family}`;
    ctx.fillText("推程", xOf(riseEnd * 0.5), padT - 5);
    ctx.fillText("远休", xOf(riseEnd + phiFarDwellDeg * 0.5), padT - 5);
    ctx.fillText("回程", xOf(farEnd + phiReturnDeg * 0.5), padT - 5);
    if (phiNearDwellDeg >= 25) {
      ctx.fillText("近休", xOf(returnEnd + phiNearDwellDeg * 0.5), padT - 5);
    }
    ctx.textAlign = "left";

    ctx.restore();
  }, [phiDeg, params, current, stats, theme, phiFarDwellDeg, phiReturnDeg, phiNearDwellDeg, chartResizeRev]);

  const scrubFromPointer = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 48;
    const padR = 16;
    const plotW = Math.max(120, rect.width - padL - padR);
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
    setPlaying(false);
    setPhiDeg(ratio * 360);
  };

  const overLimit = stats.maxRiseAlphaDeg > ALLOWABLE_ALPHA_DEG;

  const sliderRowStyle = {
    display: "flex",
    flexDirection: "column" as const,
    gap: 4,
  };

  const sliderHeaderStyle = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    fontSize: theme.font.label.fontSize,
    color: theme.text.primary,
  };

  return (
    <Page
      title="凸轮机构与运动规律 3D 交互实验台"
      summary="可 360° 拖动旋转的 3D 实体盘形凸轮与滚子从动件实验台，实时联动 s–v–a 运动曲线与压力角 α 标注。"
      width="wide"
      lang="zh-Hans"
    >
      <Section heading="实时运动与压力角监测">
        <Text>
          在左侧 3D 实体模型上直接拖动可自由旋转观察凸轮盘厚度、滚子接触、导套与螺旋复位弹簧的实时伸缩；在右侧曲线上点击或拖动可逐度定位转角。
        </Text>
        <Metrics
          metrics={[
            {
              label: "当前转角 φ",
              value: `${current.phiDeg.toFixed(1)}°`,
              detail: current.phaseLabel,
            },
            {
              label: "从动件位移 s",
              value: `${current.s.toFixed(1)} mm`,
              detail: `总升程 h = ${h} mm`,
            },
            {
              label: "当前压力角 α",
              value: `${current.alphaDeg.toFixed(1)}°`,
              detail: current.phase === "rise" ? "推程受力角" : "非推程段",
              tone: current.phase === "rise" && current.alphaDeg > ALLOWABLE_ALPHA_DEG ? "danger" : undefined,
            },
            {
              label: "推程最大压力角 αmax",
              value: `${stats.maxRiseAlphaDeg.toFixed(1)}°`,
              detail: overLimit
                ? `超过许用 30°（φ≈${stats.maxRiseAlphaPhiDeg}°）`
                : `安全 ≤ 30°（φ≈${stats.maxRiseAlphaPhiDeg}°）`,
              tone: overLimit ? "danger" : "success",
            },
          ]}
        />
      </Section>

      <Section
        heading="3D 实体机构仿真与 s-v-a 运动曲线联动"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((v) => !v)}
            />
            <Button
              label="3D 轴测"
              variant="quiet"
              onClick={() => {
                setYawDeg(-32);
                setPitchDeg(18);
              }}
            />
            <Button
              label="正视 2D"
              variant="quiet"
              onClick={() => {
                setYawDeg(0);
                setPitchDeg(0);
              }}
            />
            <Button
              label="归零 0°"
              variant="quiet"
              icon="refresh"
              onClick={() => {
                setPlaying(false);
                setPhiDeg(0);
              }}
            />
          </div>
        }
      >
        <div style={{ marginBottom: 14 }}>
          <Segmented<MotionLaw>
            value={law}
            onChange={(val: MotionLaw) => setLaw(val)}
            options={[
              { value: "constant_velocity", label: LAW_LABELS.constant_velocity },
              { value: "constant_accel", label: LAW_LABELS.constant_accel },
              { value: "harmonic", label: LAW_LABELS.harmonic },
            ]}
          />
        </div>

        <Grid columns={2}>
          <div
            style={{
              border: `1px solid ${theme.border.default}`,
              borderRadius: theme.radius.xl,
              background: theme.bg.base,
              padding: 12,
            }}
          >
            <div
              style={{
                fontSize: theme.font.label.fontSize,
                fontWeight: theme.weight.semibold,
                color: theme.text.secondary,
                marginBottom: 6,
              }}
            >
              3D 实体盘形凸轮 + 滚子从动件 + 螺旋弹簧（拖动旋转）
            </div>
            <canvas
              ref={camCanvasRef}
              onPointerDown={(e: PointerEvent<HTMLCanvasElement>) => {
                draggingCamRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
              }}
              onPointerMove={(e: PointerEvent<HTMLCanvasElement>) => {
                if (!draggingCamRef.current.active) return;
                const dx = e.clientX - draggingCamRef.current.lastX;
                const dy = e.clientY - draggingCamRef.current.lastY;
                draggingCamRef.current.lastX = e.clientX;
                draggingCamRef.current.lastY = e.clientY;
                setYawDeg((prev) => prev + dx * 0.55);
                setPitchDeg((prev) => Math.max(-55, Math.min(55, prev + dy * 0.45)));
              }}
              onPointerUp={() => {
                draggingCamRef.current.active = false;
              }}
              onPointerLeave={() => {
                draggingCamRef.current.active = false;
              }}
              style={{ width: "100%", height: 400, display: "block", cursor: "grab", touchAction: "none" }}
            />
          </div>

          <div
            style={{
              border: `1px solid ${theme.border.default}`,
              borderRadius: theme.radius.xl,
              background: theme.bg.base,
              padding: 12,
            }}
          >
            <div
              style={{
                fontSize: theme.font.label.fontSize,
                fontWeight: theme.weight.semibold,
                color: theme.text.secondary,
                marginBottom: 6,
              }}
            >
              s–v–a 运动线图（点击/拖动定位转角 φ）
            </div>
            <canvas
              ref={chartCanvasRef}
              onPointerDown={(e: PointerEvent<HTMLCanvasElement>) => {
                draggingChartRef.current = true;
                scrubFromPointer(e);
              }}
              onPointerMove={(e: PointerEvent<HTMLCanvasElement>) => {
                if (draggingChartRef.current) scrubFromPointer(e);
              }}
              onPointerUp={() => {
                draggingChartRef.current = false;
              }}
              onPointerLeave={() => {
                draggingChartRef.current = false;
              }}
              style={{ width: "100%", height: 400, display: "block", cursor: "ew-resize", touchAction: "none" }}
            />
          </div>
        </Grid>

        <div
          style={{
            marginTop: 16,
            border: `1px solid ${theme.border.default}`,
            borderRadius: theme.radius.xl,
            background: theme.bg.base,
            padding: 16,
          }}
        >
          <Grid columns={3} plain>
            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>基圆半径 r₀</span>
                <span style={{ fontFamily: theme.font.mono }}>{r0} mm</span>
              </div>
              <input
                type="range"
                min={24}
                max={80}
                step={1}
                value={r0}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setR0(Number(e.target.value))}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>从动件升程 h</span>
                <span style={{ fontFamily: theme.font.mono }}>{h} mm</span>
              </div>
              <input
                type="range"
                min={10}
                max={50}
                step={1}
                value={h}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setH(Number(e.target.value))}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>推程角 Φ₀</span>
                <span style={{ fontFamily: theme.font.mono }}>{phiRiseDeg}°</span>
              </div>
              <input
                type="range"
                min={60}
                max={160}
                step={5}
                value={phiRiseDeg}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setPhiRiseDeg(Number(e.target.value))}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>手动定位转角 φ</span>
                <span style={{ fontFamily: theme.font.mono }}>{phiDeg.toFixed(0)}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={1}
                value={Math.round(phiDeg)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  setPlaying(false);
                  setPhiDeg(Number(e.target.value));
                }}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[2] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>凸轮转速 ω</span>
                <span style={{ fontFamily: theme.font.mono }}>{omega.toFixed(1)} rad/s</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={3.0}
                step={0.1}
                value={omega}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setOmega(Number(e.target.value))}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[1] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>一圈角度分配</span>
                <span style={{ fontFamily: theme.font.mono, color: theme.text.secondary }}>
                  {phiRiseDeg}° / {phiFarDwellDeg}° / {phiReturnDeg}° / {phiNearDwellDeg}°
                </span>
              </div>
              <span style={{ fontSize: theme.font.caption.fontSize, color: theme.text.tertiary }}>
                推程 / 远休止 / 回程 / 近休止（总计 360°）
              </span>
            </div>
          </Grid>
        </div>

        <div style={{ marginTop: 14 }}>
          {overLimit ? (
            <Callout tone="danger" lead="压力角超限警告">
              当前推程最大压力角 αmax = {stats.maxRiseAlphaDeg.toFixed(1)}°，已超过直动从动件常见许用压力角 [α] = 30°，传力效率急剧下降且有自锁风险。请尝试增大基圆半径 r₀、减小升程 h，或增大推程角 Φ₀。
            </Callout>
          ) : (
            <Callout tone="success" lead="压力角处于安全区间">
              当前推程最大压力角 αmax = {stats.maxRiseAlphaDeg.toFixed(1)}° ≤ 30°，机构传力顺畅。试着把基圆半径 r₀ 调小或把升程 h 调大，在 3D 视角下观察凸轮轮廓变陡后压力角的变化。
            </Callout>
          )}
        </div>
      </Section>

      <Section heading="核心公式与三种运动规律对比">
        <Text>
          对于对心直动从动件盘形凸轮（偏距 e = 0），任意转角 φ 处的瞬时压力角 α 由基圆半径 r₀、位移 s(φ) 与类速度 ds/dφ 共同决定：
        </Text>
        <Equation>
          tan α = <Frac num="ds / dφ" den={<Paren>r₀ + s(φ)</Paren>} />
        </Equation>
        <Text>
          增大基圆半径 r₀ 可以直接减小压力角 α，但会使凸轮整体尺寸变大；工程设计中常在满足 αmax ≤ [α]（直动推程一般取 30°）的前提下取较小的 r₀。
        </Text>

        <Table
          columns={["运动规律", "位移规律特征", "冲击特性", "适用工况"]}
          rows={[
            [
              "等速运动",
              "推/回程位移呈直线变化，速度为常数",
              { text: "刚性冲击（起止点 a → ∞）", tone: "danger" },
              "低速、轻载场合",
            ],
            [
              "等加速等减速",
              "前半段匀加速、后半段匀减速，位移呈抛物线",
              { text: "柔性冲击（起止与中点 a 有限突变）", tone: "warning" },
              "中速、轻中载场合",
            ],
            [
              "简谐运动（余弦加速度）",
              "位移按余弦规律过渡，速度呈正弦曲线",
              { text: "柔性冲击（仅起止点突变，中点平滑）", tone: "success" },
              "中速、较平稳传动场合",
            ],
          ]}
        />
      </Section>
    </Page>
  );
}
