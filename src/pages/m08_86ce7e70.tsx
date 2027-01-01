import {
  Button,
  Callout,
  Equation,
  Frac,
  Grid,
  Metrics,
  Page,
  Paren,
  Pow,
  Section,
  Segmented,
  Table,
  Text,
  Toggle,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCanvasResize,
  useCanvasWheel,
  useGrokTheme,
  type ChangeEvent,
  type PointerEvent,
  type SyntheticEvent,
} from "grok/canvas";

type SlotCount = "3" | "4" | "5" | "6" | "8";

interface GenevaParams {
  z: number;
  omega1: number; // rad/s
  centerDist: number; // mm
}

interface GenevaSample {
  phi1Deg: number; // 0 ~ 360 (0° = 中心连线位置，拨盘圆销正对槽轮中心)
  engaged: boolean;
  phaseLabel: string;
  phi2LocalDeg: number; // 当前分度周期内槽轮相对转角 [0, 360/z]
  omega2: number; // rad/s
  alpha2: number; // rad/s²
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
}

interface Face3D {
  pts: Array<{ x: number; y: number }>;
  depth: number;
  fill: string;
  stroke?: string;
  lineWidth?: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const CENTER_DIST = 96; // mm

function normalizeDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function toSignedDeg(deg: number): number {
  let d = normalizeDeg(deg);
  if (d > 180) d -= 360;
  return d;
}

function getGenevaGeometry(z: number, L: number) {
  const beta0 = Math.PI / z;
  const alpha0 = Math.PI / 2 - beta0;
  const lambda = Math.sin(beta0);
  const R1 = L * lambda;
  const R2Theo = L * Math.cos(beta0);
  const pinR = 4.6;
  const slotHalfW = pinR + 1.1;
  const R2Outer = Math.sqrt(R2Theo * R2Theo + slotHalfW * slotHalfW) + 1.2;
  const RLock = Math.max(13, L - R2Outer - 1.5);
  const slotInnerR = Math.max(15, L - R1 - pinR - 3.5);
  const tau = 0.5 - 1 / z;
  return { beta0, alpha0, lambda, R1, R2Theo, R2Outer, pinR, slotHalfW, RLock, slotInnerR, tau };
}

function sampleGeneva(phi1DegInput: number, p: GenevaParams): GenevaSample {
  const phi1Norm = normalizeDeg(phi1DegInput);
  const signedDeg = toSignedDeg(phi1Norm);
  const signedRad = signedDeg * DEG2RAD;
  const g = getGenevaGeometry(p.z, p.centerDist);
  const alpha0Deg = g.alpha0 * RAD2DEG;
  const beta0Deg = g.beta0 * RAD2DEG;

  if (Math.abs(signedDeg) <= alpha0Deg) {
    const c = Math.cos(signedRad);
    const s = Math.sin(signedRad);
    const denom = 1 - 2 * g.lambda * c + g.lambda * g.lambda;
    const phi2Rad = Math.atan2(g.lambda * s, 1 - g.lambda * c);
    const omega2 = (p.omega1 * g.lambda * (c - g.lambda)) / Math.max(1e-6, denom);
    const alpha2 =
      (-p.omega1 * p.omega1 * g.lambda * (1 - g.lambda * g.lambda) * s) /
      Math.max(1e-6, denom * denom);
    return {
      phi1Deg: phi1Norm,
      engaged: true,
      phaseLabel: "啮合分度期",
      phi2LocalDeg: phi2Rad * RAD2DEG + beta0Deg,
      omega2,
      alpha2,
    };
  }

  // 停歇锁止期
  const phi2LocalDeg = signedDeg > alpha0Deg ? 2 * beta0Deg : 0;
  return {
    phi1Deg: phi1Norm,
    engaged: false,
    phaseLabel: "锁止停歇期",
    phi2LocalDeg,
    omega2: 0,
    alpha2: 0,
  };
}

function computeGenevaStats(p: GenevaParams) {
  let maxOmega2 = 0;
  let maxAlpha2 = 0;
  let entryAlpha2 = 0;
  const g = getGenevaGeometry(p.z, p.centerDist);
  const alpha0Deg = g.alpha0 * RAD2DEG;

  for (let i = 0; i <= 720; i += 1) {
    const deg = -alpha0Deg + (i / 720) * (2 * alpha0Deg);
    const k = sampleGeneva(deg, p);
    if (Math.abs(k.omega2) > maxOmega2) maxOmega2 = Math.abs(k.omega2);
    if (Math.abs(k.alpha2) > maxAlpha2) maxAlpha2 = Math.abs(k.alpha2);
    if (i === 0) entryAlpha2 = Math.abs(k.alpha2);
  }
  return {
    tau: g.tau,
    engageDeg: 2 * alpha0Deg,
    dwellDeg: 360 - 2 * alpha0Deg,
    stepDeg: 360 / p.z,
    maxOmega2,
    maxAlpha2,
    entryAlpha2,
  };
}

function shadeRgb(base: [number, number, number], intensity: number): string {
  const k = Math.max(0.2, Math.min(1.42, intensity));
  const r = Math.min(255, Math.round(base[0] * k));
  const g = Math.min(255, Math.round(base[1] * k));
  const b = Math.min(255, Math.round(base[2] * k));
  return `rgb(${r},${g},${b})`;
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

// 生成槽轮 2D 外轮廓（精确包含 z 个径向槽口 + z 个凹锁止圆弧）
function buildGenevaWheelOutline(z: number, L: number): Array<{ x: number; y: number }> {
  const g = getGenevaGeometry(z, L);
  const pts: Array<{ x: number; y: number }> = [];
  const stepAng = (Math.PI * 2) / z;
  const slotWallHalfAng = Math.asin(Math.min(0.95, g.slotHalfW / g.R2Outer));

  for (let i = 0; i < z; i += 1) {
    const slotAng = i * stepAng;
    const nextSlotAng = (i + 1) * stepAng;
    const midAng = slotAng + stepAng * 0.5;

    // 1. 当前槽口（从右侧槽壁进入槽底圆弧再从左侧槽壁出来）
    const cosS = Math.cos(slotAng);
    const sinS = Math.sin(slotAng);
    const nx = -sinS;
    const ny = cosS;

    // 槽口外缘右侧点 -> 槽底右侧
    const rOuterWall = Math.sqrt(Math.max(1, g.R2Outer * g.R2Outer - g.slotHalfW * g.slotHalfW));
    pts.push({
      x: rOuterWall * cosS - g.slotHalfW * nx,
      y: rOuterWall * sinS - g.slotHalfW * ny,
    });
    // 槽底半圆弧（7 段）
    const bottomSteps = 6;
    for (let k = 0; k <= bottomSteps; k += 1) {
      const a = -Math.PI / 2 - (k / bottomSteps) * Math.PI;
      const lx = g.slotInnerR + g.slotHalfW * Math.cos(a);
      const ly = g.slotHalfW * Math.sin(a);
      pts.push({
        x: lx * cosS + ly * nx,
        y: lx * sinS + ly * ny,
      });
    }
    // 槽口外缘左侧点
    pts.push({
      x: rOuterWall * cosS + g.slotHalfW * nx,
      y: rOuterWall * sinS + g.slotHalfW * ny,
    });

    // 2. 槽与槽之间的外圆与凹锁止弧
    const aStart = slotAng + slotWallHalfAng;
    const aEnd = nextSlotAng - slotWallHalfAng;
    const lockCutR = g.RLock + 1.2;
    const lockCenterX = L * Math.cos(midAng);
    const lockCenterY = L * Math.sin(midAng);

    // 沿外圆采样，凡是落入锁止圆内的点投影到凹锁止弧上
    const arcSamples = 14;
    for (let k = 1; k < arcSamples; k += 1) {
      const a = aStart + (k / arcSamples) * (aEnd - aStart);
      let px = g.R2Outer * Math.cos(a);
      let py = g.R2Outer * Math.sin(a);
      const dx = px - lockCenterX;
      const dy = py - lockCenterY;
      const dist = Math.hypot(dx, dy);
      if (dist < lockCutR && dist > 1e-4) {
        px = lockCenterX + (dx / dist) * lockCutR;
        py = lockCenterY + (dy / dist) * lockCutR;
      }
      pts.push({ x: px, y: py });
    }
  }
  return pts;
}

// 生成拨盘锁止凸弧月牙块（在停歇角区间内呈圆弧凸台，啮合角区间凹回避让槽轮）
function buildLockingCrescentOutline(z: number, L: number): Array<{ x: number; y: number }> {
  const g = getGenevaGeometry(z, L);
  const pts: Array<{ x: number; y: number }> = [];
  const startA = g.alpha0 + 0.1;
  const endA = Math.PI * 2 - g.alpha0 - 0.1;
  const innerR = Math.max(9.5, g.RLock * 0.48);

  const outerSegs = 28;
  for (let i = 0; i <= outerSegs; i += 1) {
    const a = startA + (i / outerSegs) * (endA - startA);
    pts.push({ x: g.RLock * Math.cos(a), y: g.RLock * Math.sin(a) });
  }
  const innerSegs = 12;
  for (let i = innerSegs; i >= 0; i -= 1) {
    const a = startA + (i / innerSegs) * (endA - startA);
    pts.push({ x: innerR * Math.cos(a), y: innerR * Math.sin(a) });
  }
  return pts;
}

export default function GenevaMechanismLab() {
  const theme = useGrokTheme();

  const [slotStr, setSlotStr] = useState<SlotCount>("4");
  const [omega1, setOmega1] = useState<number>(1.4);
  const [playing, setPlaying] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);

  // 连续累计拨盘转角（支持多圈连续分度）
  const [totalPhi1Deg, setTotalPhi1Deg] = useState<number>(-36);
  const [viewHud, setViewHud] = useState<{ yaw: number; pitch: number; zoom: number }>({
    yaw: -26,
    pitch: 24,
    zoom: 1,
  });

  const z = Number(slotStr);
  const params = useMemo<GenevaParams>(
    () => ({ z, omega1, centerDist: CENTER_DIST }),
    [z, omega1]
  );

  const geom = useMemo(() => getGenevaGeometry(z, CENTER_DIST), [z]);
  const stats = useMemo(() => computeGenevaStats(params), [params]);
  const current = useMemo(() => sampleGeneva(totalPhi1Deg, params), [totalPhi1Deg, params]);

  // 计算槽轮累计总转角（每转过一圈，槽轮步进 360/z）
  const wheelAngleRad = useMemo(() => {
    const alpha0Deg = geom.alpha0 * RAD2DEG;
    const shifted = totalPhi1Deg + alpha0Deg;
    const rev = Math.floor(shifted / 360);
    const localInRev = shifted - rev * 360; // [0, 360)
    const phi1InRev = localInRev - alpha0Deg; // [-alpha0, 360 - alpha0)
    const s = sampleGeneva(phi1InRev, params);
    const stepDeg = 360 / z;
    // 槽轮顺时针分度：总角度为 -(rev * stepDeg + s.phi2LocalDeg) + 初始对齐
    const totalWheelDeg = rev * stepDeg + s.phi2LocalDeg - stepDeg * 0.5;
    return -totalWheelDeg * DEG2RAD;
  }, [totalPhi1Deg, geom.alpha0, params, z]);

  const wheelOutline = useMemo(() => buildGenevaWheelOutline(z, CENTER_DIST), [z]);
  const crescentOutline = useMemo(() => buildLockingCrescentOutline(z, CENTER_DIST), [z]);

  const canvas3DRef = useRef<HTMLCanvasElement | null>(null);
  const chartCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingChartRef = useRef<boolean>(false);
  const canvas3DResizeRev = useCanvasResize(canvas3DRef);
  const chartResizeRev = useCanvasResize(chartCanvasRef);

  useCanvasWheel(canvas3DRef, (e) => {
    e.preventDefault();
    const next = camRef.current.targetZoom * (e.deltaY > 0 ? 0.92 : 1.08);
    camRef.current.targetZoom = Math.max(0.65, Math.min(1.85, next));
  });

  // 顺滑 3D 阻尼相机状态（放进 ref 保证 60fps 丝滑无抖动）
  const camRef = useRef({
    yaw: -26,
    pitch: 24,
    zoom: 1,
    targetYaw: -26,
    targetPitch: 24,
    targetZoom: 1,
    velYaw: 0,
    velPitch: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const playingRef = useRef<boolean>(playing);
  playingRef.current = playing;
  const omega1Ref = useRef<number>(omega1);
  omega1Ref.current = omega1;

  // 主动画与相机阻尼循环
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudSyncCounter = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (playingRef.current) {
        setTotalPhi1Deg((prev) => prev + omega1Ref.current * RAD2DEG * dt);
      }

      const c = camRef.current;
      if (!c.dragging) {
        c.targetYaw += c.velYaw;
        c.targetPitch = Math.max(-60, Math.min(68, c.targetPitch + c.velPitch));
        c.velYaw *= 0.9;
        c.velPitch *= 0.9;
        if (Math.abs(c.velYaw) < 0.01) c.velYaw = 0;
        if (Math.abs(c.velPitch) < 0.01) c.velPitch = 0;
      }

      const prevYaw = c.yaw;
      const prevPitch = c.pitch;
      const prevZoom = c.zoom;
      c.yaw += (c.targetYaw - c.yaw) * 0.18;
      c.pitch += (c.targetPitch - c.pitch) * 0.18;
      c.zoom += (c.targetZoom - c.zoom) * 0.2;

      hudSyncCounter += 1;
      if (
        hudSyncCounter % 3 === 0 &&
        (Math.abs(c.yaw - prevYaw) > 0.05 ||
          Math.abs(c.pitch - prevPitch) > 0.05 ||
          Math.abs(c.zoom - prevZoom) > 0.002)
      ) {
        setViewHud({ yaw: c.yaw, pitch: c.pitch, zoom: c.zoom });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // 绘制 3D 严格分层槽轮机构（零穿模）
  useEffect(() => {
    const canvas = canvas3DRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 480;
    const cssH = canvas.clientHeight || 420;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const isDark = theme.kind === "dark";
    const blue = theme.dataviz.categorical[0];
    const yellow = theme.dataviz.categorical[1];
    const cyan = theme.dataviz.categorical[2];

    const cState = camRef.current;
    const yaw = cState.yaw * DEG2RAD;
    const pitch = cState.pitch * DEG2RAD;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const worldScale = Math.min(cssW / 270, cssH / 235) * cState.zoom;
    const cx = cssW * 0.5;
    const cy = cssH * 0.53;
    const cameraDist = 640;

    const toView = (v: Vec3): Vec3 => {
      const x1 = v.x * cosY + v.z * sinY;
      const z1 = -v.x * sinY + v.z * cosY;
      const y2 = v.y * cosP - z1 * sinP;
      const z2 = v.y * sinP + z1 * cosP;
      return { x: x1, y: y2, z: z2 };
    };

    const project = (v: Vec3): Projected => {
      const p = toView(v);
      const persp = cameraDist / Math.max(160, cameraDist - p.z * worldScale);
      return {
        x: cx + p.x * worldScale * persp,
        y: cy - p.y * worldScale * persp,
        depth: p.z,
      };
    };

    const lightDir = normalizeVec3({ x: -0.4, y: 0.62, z: 0.67 });
    const rimDir = normalizeVec3({ x: 0.65, y: -0.25, z: 0.5 });

    const computeShade = (v0: Vec3, v1: Vec3, v2: Vec3, base: [number, number, number]): string => {
      const p0 = toView(v0);
      const p1 = toView(v1);
      const p2 = toView(v2);
      const e1 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
      const e2 = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
      let n = normalizeVec3(crossVec3(e1, e2));
      if (n.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
      const diff = Math.max(0, dotVec3(n, lightDir));
      const rim = Math.max(0, dotVec3(n, rimDir)) * 0.22;
      const spec = Math.pow(Math.max(0, n.z * 0.68 + diff * 0.52), 10) * 0.3;
      const ambient = isDark ? 0.35 : 0.43;
      return shadeRgb(base, ambient + diff * 0.66 + rim + spec);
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
      faces.push({
        pts: [
          { x: pa.x, y: pa.y },
          { x: pb.x, y: pb.y },
          { x: pc.x, y: pc.y },
          { x: pd.x, y: pd.y },
        ],
        depth: (pa.depth + pb.depth + pc.depth + pd.depth) * 0.25,
        fill: computeShade(a, b, c, base),
        stroke,
        lineWidth,
      });
    };

    const pushExtrudedPoly = (
      pts2D: Array<{ x: number; y: number }>,
      ox: number,
      oy: number,
      rotRad: number,
      z0: number,
      z1: number,
      faceBase: [number, number, number],
      sideBase: [number, number, number],
      edgeStroke: string
    ) => {
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const front: Vec3[] = [];
      const back: Vec3[] = [];
      for (const pt of pts2D) {
        const wx = ox + pt.x * cosR - pt.y * sinR;
        const wy = oy + pt.x * sinR + pt.y * cosR;
        front.push({ x: wx, y: wy, z: z1 });
        back.push({ x: wx, y: wy, z: z0 });
      }
      for (let i = 0; i < pts2D.length; i += 1) {
        const j = (i + 1) % pts2D.length;
        pushQuad(back[i], back[j], front[j], front[i], sideBase);
      }
      const pFront = front.map(project);
      const pBack = back.map(project);
      let dFront = 0;
      let dBack = 0;
      for (const p of pFront) dFront += p.depth;
      for (const p of pBack) dBack += p.depth;
      faces.push({
        pts: pFront.map((p) => ({ x: p.x, y: p.y })),
        depth: dFront / pFront.length,
        fill: computeShade(front[0], front[1], front[2], faceBase),
        stroke: edgeStroke,
        lineWidth: 1.0,
      });
      faces.push({
        pts: pBack.map((p) => ({ x: p.x, y: p.y })),
        depth: dBack / pBack.length,
        fill: computeShade(back[0], back[2], back[1], faceBase),
        stroke: edgeStroke,
        lineWidth: 0.7,
      });
    };

    const pushCylinderZ = (
      ox: number,
      oy: number,
      r: number,
      z0: number,
      z1: number,
      segs: number,
      faceBase: [number, number, number],
      sideBase: [number, number, number],
      edgeStroke: string
    ) => {
      const circle: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        circle.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
      }
      pushExtrudedPoly(circle, ox, oy, 0, z0, z1, faceBase, sideBase, edgeStroke);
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
      pushQuad(v001, v101, v111, v011, base, edgeStroke, 0.8);
      pushQuad(v100, v000, v010, v110, base, edgeStroke, 0.8);
      pushQuad(v010, v110, v111, v011, base, edgeStroke, 0.8);
      pushQuad(v000, v001, v101, v100, base, edgeStroke, 0.8);
      pushQuad(v101, v100, v110, v111, base, edgeStroke, 0.8);
      pushQuad(v000, v001, v011, v010, base, edgeStroke, 0.8);
    };

    // 工业金属材质色板
    const frameBase: [number, number, number] = isDark ? [68, 78, 92] : [96, 108, 122];
    const crankFace: [number, number, number] = isDark ? [64, 136, 224] : [52, 114, 198];
    const crankSide: [number, number, number] = isDark ? [84, 156, 240] : [68, 130, 214];
    const wheelFace: [number, number, number] = isDark ? [56, 178, 198] : [36, 148, 168];
    const wheelSide: [number, number, number] = isDark ? [76, 198, 218] : [52, 168, 188];
    const brassBase: [number, number, number] = isDark ? [232, 184, 68] : [214, 158, 42];
    const steelBase: [number, number, number] = isDark ? [164, 178, 194] : [136, 148, 164];
    const lockBase: [number, number, number] = isDark ? [98, 152, 232] : [78, 128, 208];
    const edgeColor = isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.22)";

    const O1x = -CENTER_DIST * 0.5;
    const O2x = CENTER_DIST * 0.5;
    const phi1Rad = totalPhi1Deg * DEG2RAD;

    // 底座透视底网格（z = -34）
    ctx.save();
    ctx.strokeStyle = theme.border.subtle;
    ctx.lineWidth = 1;
    for (let gx = -150; gx <= 150; gx += 30) {
      const a = project({ x: gx, y: -95, z: -34 });
      const b = project({ x: gx, y: 95, z: -34 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let gy = -90; gy <= 90; gy += 30) {
      const a = project({ x: -150, y: gy, z: -34 });
      const b = project({ x: 150, y: gy, z: -34 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    // ===== 严格 Z 轴分层装配（零穿模） =====
    // Layer 0: 铸铁底座 (z: -34 ~ -25)
    pushBox(-122, 122, -62, 62, -34, -25, frameBase, edgeColor);
    // 4 颗底座内六角螺栓 (z: -25 ~ -21)
    [
      [-108, -48],
      [108, -48],
      [-108, 48],
      [108, 48],
    ].forEach(([bx, by]) => {
      pushCylinderZ(bx, by, 5.5, -25, -21, 6, steelBase, steelBase, edgeColor);
    });

    // Layer 1: 左右轴承座凸台 (z: -25 ~ -15)
    pushCylinderZ(O1x, 0, 20, -25, -15, 22, frameBase, frameBase, edgeColor);
    pushCylinderZ(O2x, 0, 20, -25, -15, 22, frameBase, frameBase, edgeColor);

    // Layer 2: 主动拨盘实体圆盘 (z: -14 ~ -4)
    const crankDiskR = geom.R1 + 11;
    pushCylinderZ(O1x, 0, crankDiskR, -14, -4, 36, crankFace, crankSide, edgeColor);

    // Layer 3: 啮合与锁止工作层 (z: -3 ~ +10)
    // 3a. 拨盘锁止凸弧月牙块（固结在拨盘上，z: -4 ~ +9，停歇期完美嵌入槽轮凹弧）
    pushExtrudedPoly(crescentOutline, O1x, 0, phi1Rad, -4, 9, lockBase, crankSide, edgeColor);

    // 3b. 拨盘黄铜圆销（固结在拨盘上并向前伸入槽轮槽口，z: -4 ~ +11）
    const pinX = O1x + geom.R1 * Math.cos(phi1Rad);
    const pinY = geom.R1 * Math.sin(phi1Rad);
    pushCylinderZ(pinX, pinY, geom.pinR, -4, 11, 18, brassBase, brassBase, edgeColor);

    // 3c. 从动槽轮本体（z: -3 ~ +10，位于拨盘前方独立层，与锁止凸弧/圆销同层精确啮合）
    pushExtrudedPoly(wheelOutline, O2x, 0, wheelAngleRad, -3, 10, wheelFace, wheelSide, edgeColor);

    // Layer 4: 主动轴与从动轴端盖、轮毂 (z: +9 ~ +18)
    pushCylinderZ(O1x, 0, 9.5, -15, 16, 18, steelBase, steelBase, edgeColor);
    pushCylinderZ(O2x, 0, 12.5, -15, 13, 20, steelBase, steelBase, edgeColor);
    pushCylinderZ(O2x, 0, 7.5, 13, 19, 16, brassBase, brassBase, edgeColor);

    // Painter's Algorithm 深度排序绘制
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

    // ===== 可开关的 3D 关键部位与参数标注层 =====
    if (showLabels) {
      const zTag = 19;
      const pO1 = project({ x: O1x, y: 0, z: zTag });
      const pO2 = project({ x: O2x, y: 0, z: zTag });
      const pPin = project({ x: pinX, y: pinY, z: 14 });

      // 中心距连线 L
      ctx.save();
      ctx.strokeStyle = theme.text.secondary;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(pO1.x, pO1.y);
      ctx.lineTo(pO2.x, pO2.y);
      ctx.stroke();
      ctx.restore();

      // 拨盘圆销轨迹圆（虚线）
      ctx.save();
      ctx.strokeStyle = yellow;
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      for (let i = 0; i <= 60; i += 1) {
        const a = (i / 60) * Math.PI * 2;
        const pt = project({ x: O1x + geom.R1 * Math.cos(a), y: geom.R1 * Math.sin(a), z: 12 });
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      ctx.restore();

      // 标注文字标签
      const drawTag = (pt: Projected, text: string, color: string, dx = 8, dy = -10) => {
        ctx.save();
        ctx.font = `600 11px ${theme.font.family}`;
        const w = ctx.measureText(text).width + 10;
        const tx = pt.x + dx;
        const ty = pt.y + dy;
        ctx.fillStyle = isDark ? "rgba(18,22,30,0.82)" : "rgba(255,255,255,0.88)";
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tx, ty - 13, w, 18, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = theme.text.primary;
        ctx.fillText(text, tx + 5, ty);
        ctx.restore();
      };

      drawTag(pO1, `主动拨盘 O₁ (R₁=${geom.R1.toFixed(0)}mm)`, blue, -74, 24);
      drawTag(pO2, `槽轮 O₂ (z=${z})`, cyan, -30, 24);
      drawTag(pPin, current.engaged ? "圆销 · 啮合推槽" : "圆销 · 脱离空转", yellow, 10, -14);

      const pMid = project({ x: 0, y: -14, z: zTag });
      ctx.save();
      ctx.fillStyle = theme.text.secondary;
      ctx.font = `600 11px ${theme.font.mono}`;
      ctx.textAlign = "center";
      ctx.fillText(`L = ${CENTER_DIST} mm`, pMid.x, pMid.y + 12);
      ctx.restore();
    }

    // 左上角状态提示 & 左下角操作提示
    ctx.save();
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 13px ${theme.font.family}`;
    ctx.fillText(`φ₁ = ${current.phi1Deg.toFixed(1)}° · ${current.phaseLabel}`, 14, 24);
    ctx.fillStyle = current.engaged ? cyan : theme.text.secondary;
    ctx.font = `500 11px ${theme.font.mono}`;
    ctx.fillText(
      current.engaged
        ? `ω₂ = ${current.omega2.toFixed(2)} rad/s · α₂ = ${current.alpha2.toFixed(2)} rad/s²`
        : "锁止凸弧嵌套槽轮凹弧，从动轮刚性定位停歇",
      14,
      42
    );
    ctx.fillStyle = theme.text.tertiary;
    ctx.font = `500 11px ${theme.font.family}`;
    ctx.fillText(
      `拖动旋转 · 滚轮缩放 · 双击复位 (${viewHud.yaw.toFixed(0)}°, ${viewHud.pitch.toFixed(0)}°, ${viewHud.zoom.toFixed(2)}×)`,
      14,
      cssH - 12
    );
    ctx.restore();

    ctx.restore();
  }, [totalPhi1Deg, wheelAngleRad, wheelOutline, crescentOutline, geom, current, z, showLabels, theme, viewHud, canvas3DResizeRev]);

  // 绘制联动运动曲线（槽轮转角 φ₂ / 角速度 ω₂ / 角加速度 α₂）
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

    const padL = 50;
    const padR = 16;
    const padT = 20;
    const padB = 26;
    const plotW = Math.max(120, cssW - padL - padR);
    const gap = 16;
    const subH = (cssH - padT - padB - gap * 2) / 3;

    // 横轴采用 [-180°, +180°]，啮合区居中 [-α0, +α0] 视觉最清晰！
    const xOf = (signedDeg: number) => padL + ((signedDeg + 180) / 360) * plotW;
    const alpha0Deg = geom.alpha0 * RAD2DEG;

    const samples: Array<{ deg: number; k: GenevaSample }> = [];
    for (let deg = -180; deg <= 180; deg += 1) {
      samples.push({ deg, k: sampleGeneva(deg, params) });
    }

    const wBound = Math.max(0.5, stats.maxOmega2 * 1.18);
    const aBound = Math.max(0.5, stats.maxAlpha2 * 1.2);
    const curSigned = toSignedDeg(current.phi1Deg);

    const panels: Array<{
      title: string;
      unit: string;
      color: string;
      min: number;
      max: number;
      valueOf: (k: GenevaSample) => number;
      currentVal: number;
    }> = [
      {
        title: "槽轮分度角 φ₂(φ₁)",
        unit: "°",
        color: blue,
        min: 0,
        max: Math.max(30, stats.stepDeg * 1.12),
        valueOf: (k) => k.phi2LocalDeg,
        currentVal: current.phi2LocalDeg,
      },
      {
        title: "槽轮角速度 ω₂(φ₁)",
        unit: "rad/s",
        color: cyan,
        min: -0.15 * wBound,
        max: wBound,
        valueOf: (k) => k.omega2,
        currentVal: current.omega2,
      },
      {
        title: "槽轮角加速度 α₂(φ₁)",
        unit: "rad/s²",
        color: yellow,
        min: -aBound,
        max: aBound,
        valueOf: (k) => k.alpha2,
        currentVal: current.alpha2,
      },
    ];

    panels.forEach((panel, idx) => {
      const top = padT + idx * (subH + gap);
      const bottom = top + subH;
      const yOf = (val: number) => {
        const ratio = (val - panel.min) / Math.max(1e-6, panel.max - panel.min);
        return bottom - ratio * subH;
      };

      // 啮合运动期高亮底带
      ctx.fillStyle = `${blue}${theme.kind === "dark" ? "1A" : "10"}`;
      ctx.fillRect(xOf(-alpha0Deg), top, xOf(alpha0Deg) - xOf(-alpha0Deg), subH);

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

      // 进槽 / 出槽边界虚线
      [-alpha0Deg, alpha0Deg].forEach((bDeg) => {
        ctx.save();
        ctx.strokeStyle = theme.border.default;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(xOf(bDeg), top);
        ctx.lineTo(xOf(bDeg), bottom);
        ctx.stroke();
        ctx.restore();
      });

      // 曲线
      ctx.save();
      ctx.strokeStyle = panel.color;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      for (let i = 0; i < samples.length; i += 1) {
        const x = xOf(samples[i].deg);
        const y = yOf(panel.valueOf(samples[i].k));
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = theme.text.primary;
      ctx.font = `600 11px ${theme.font.family}`;
      ctx.fillText(panel.title, padL + 6, top + 14);

      ctx.fillStyle = theme.text.secondary;
      ctx.font = `500 10px ${theme.font.mono}`;
      ctx.textAlign = "right";
      ctx.fillText(panel.max.toFixed(1), padL - 5, top + 10);
      ctx.fillText(panel.min.toFixed(1), padL - 5, bottom - 2);
      ctx.fillStyle = theme.text.primary;
      ctx.font = `600 11px ${theme.font.mono}`;
      ctx.fillText(`${panel.currentVal.toFixed(2)} ${panel.unit}`, padL + plotW - 6, top + 14);
      ctx.textAlign = "left";

      // 当前点圆点
      const curX = xOf(curSigned);
      const curY = yOf(panel.currentVal);
      ctx.fillStyle = panel.color;
      ctx.strokeStyle = theme.bg.base;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(curX, curY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    // 同步扫描游标
    const scanX = xOf(curSigned);
    ctx.save();
    ctx.strokeStyle = theme.text.primary;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(scanX, padT - 4);
    ctx.lineTo(scanX, cssH - padB + 2);
    ctx.stroke();
    ctx.restore();

    // 横轴刻度与运动期标注
    ctx.fillStyle = theme.text.tertiary;
    ctx.font = `500 10px ${theme.font.mono}`;
    [-180, -90, 0, 90, 180].forEach((d) => {
      ctx.textAlign = d === -180 ? "left" : d === 180 ? "right" : "center";
      ctx.fillText(`${d}°`, xOf(d), cssH - 8);
    });
    ctx.textAlign = "center";
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.family}`;
    ctx.fillText("锁止停歇", xOf((-180 - alpha0Deg) * 0.5), padT - 6);
    ctx.fillText(`啮合分度 (${stats.engageDeg.toFixed(0)}°)`, xOf(0), padT - 6);
    ctx.fillText("锁止停歇", xOf((180 + alpha0Deg) * 0.5), padT - 6);
    ctx.textAlign = "left";

    ctx.restore();
  }, [current, params, geom, stats, theme, chartResizeRev]);

  const scrubChart = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 50;
    const padR = 16;
    const plotW = Math.max(120, rect.width - padL - padR);
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
    setPlaying(false);
    setTotalPhi1Deg(-180 + ratio * 360);
  };

  const setViewPreset = (yaw: number, pitch: number, zoom = 1) => {
    camRef.current.targetYaw = yaw;
    camRef.current.targetPitch = pitch;
    camRef.current.targetZoom = zoom;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  };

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
      title="槽轮间歇运动机构 3D 动态交互页"
      summary="严格 Z 轴分层防穿模的外槽轮机构 3D 交互模型，可切换槽数 z、调节转速，实时演示圆销分度、锁止凸弧停歇与角加速度曲线。"
      width="wide"
      lang="zh-Hans"
    >
      <Section heading="核心运动参数与动停比监测">
        <Text>
          主动拨盘以恒定角速度 ω₁ 连续旋转，圆销进入槽口时推动槽轮间歇分度，脱出后由拨盘锁止凸弧嵌入槽轮凹弧实现刚性定位停歇。
        </Text>
        <Metrics
          metrics={[
            {
              label: "运动系数 τ（动停比）",
              value: stats.tau.toFixed(3),
              detail: `运动 ${stats.engageDeg.toFixed(0)}° / 停歇 ${stats.dwellDeg.toFixed(0)}°`,
            },
            {
              label: "每次分度角 2β₀",
              value: `${stats.stepDeg.toFixed(1)}°`,
              detail: `槽数 z = ${z}（单圆销）`,
            },
            {
              label: "最大角速度 ω₂max",
              value: `${stats.maxOmega2.toFixed(2)} rad/s`,
              detail: `出现在 φ₁ = 0° 中心连线处`,
            },
            {
              label: "最大角加速度 |α₂|max",
              value: `${stats.maxAlpha2.toFixed(2)} rad/s²`,
              detail: z === 3 ? "z=3 时加速度峰值极高，冲击明显" : "进出槽存在有限突变（柔性冲击）",
              tone: z === 3 ? "warning" : undefined,
            },
          ]}
        />
      </Section>

      <Section
        heading="3D 实体啮合仿真与 φ₂–ω₂–α₂ 运动曲线"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((v) => !v)}
            />
            <Button label="3D 轴测" variant="quiet" onClick={() => setViewPreset(-26, 24, 1)} />
            <Button label="俯视斜角" variant="quiet" onClick={() => setViewPreset(0, 46, 1)} />
            <Button label="正视 2D" variant="quiet" onClick={() => setViewPreset(0, 0, 1.05)} />
          </div>
        }
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            marginBottom: 14,
          }}
        >
          <Segmented<SlotCount>
            value={slotStr}
            onChange={(val: SlotCount) => setSlotStr(val)}
            options={[
              { value: "3", label: "3 槽" },
              { value: "4", label: "4 槽" },
              { value: "5", label: "5 槽" },
              { value: "6", label: "6 槽" },
              { value: "8", label: "8 槽" },
            ]}
          />
          <Toggle
            label="显示 3D 关键部位标注"
            value={showLabels}
            onChange={(v: boolean) => setShowLabels(v)}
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
              3D 外槽轮机构（拨盘 + 锁止凸弧 + 圆销 + 槽轮严格分层）
            </div>
            <canvas
              ref={canvas3DRef}
              onPointerDown={(e: PointerEvent<HTMLCanvasElement>) => {
                camRef.current.dragging = true;
                camRef.current.lastX = e.clientX;
                camRef.current.lastY = e.clientY;
                camRef.current.velYaw = 0;
                camRef.current.velPitch = 0;
              }}
              onPointerMove={(e: PointerEvent<HTMLCanvasElement>) => {
                if (!camRef.current.dragging) return;
                const dx = e.clientX - camRef.current.lastX;
                const dy = e.clientY - camRef.current.lastY;
                camRef.current.lastX = e.clientX;
                camRef.current.lastY = e.clientY;
                const stepYaw = dx * 0.45;
                const stepPitch = dy * 0.4;
                camRef.current.targetYaw += stepYaw;
                camRef.current.targetPitch = Math.max(-60, Math.min(68, camRef.current.targetPitch + stepPitch));
                camRef.current.velYaw = stepYaw * 0.45;
                camRef.current.velPitch = stepPitch * 0.45;
              }}
              onPointerUp={() => {
                camRef.current.dragging = false;
              }}
              onPointerLeave={() => {
                camRef.current.dragging = false;
              }}
              onDoubleClick={() => setViewPreset(-26, 24, 1)}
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
              槽轮运动特性曲线 φ₂ / ω₂ / α₂（点击或拖动定位 φ₁）
            </div>
            <canvas
              ref={chartCanvasRef}
              onPointerDown={(e: PointerEvent<HTMLCanvasElement>) => {
                draggingChartRef.current = true;
                scrubChart(e);
              }}
              onPointerMove={(e: PointerEvent<HTMLCanvasElement>) => {
                if (draggingChartRef.current) scrubChart(e);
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
          <Grid columns={2} plain>
            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>拨盘转速 ω₁</span>
                <span style={{ fontFamily: theme.font.mono }}>{omega1.toFixed(1)} rad/s</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={3.5}
                step={0.1}
                value={omega1}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setOmega1(Number(e.target.value))}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>手动定位拨盘转角 φ₁</span>
                <span style={{ fontFamily: theme.font.mono }}>{toSignedDeg(current.phi1Deg).toFixed(0)}°</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={Math.round(toSignedDeg(current.phi1Deg))}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  setPlaying(false);
                  setTotalPhi1Deg(Number(e.target.value));
                }}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[2] }}
              />
            </div>
          </Grid>
        </div>

        <div style={{ marginTop: 14 }}>
          {z === 3 ? (
            <Callout tone="warning" lead="3 槽机构加速度冲击较大">
              当槽数 z = 3 时，λ = sin(60°) ≈ 0.866，槽轮在 φ₁ = 0° 附近的最大角速度达到主动轴的 6.46 倍，角加速度峰值陡增，实际工程中一般优先选用 4~8 槽。
            </Callout>
          ) : (
            <Callout tone="info" lead="锁止与无刚性冲击原理">
              圆销进入和离开槽口瞬间（φ₁ = ±{(geom.alpha0 * RAD2DEG).toFixed(0)}°），圆销中心速度方向与槽口中心线一致，故 ω₂ = 0 无刚性冲击；但角加速度 α₂ 存在有限突变（柔性冲击），且槽数 z 越多，运转越平稳。
            </Callout>
          )}
        </div>
      </Section>

      <Section heading="外槽轮机构核心公式与槽数对比">
        <Text>
          设槽数为 z、单圆销（K = 1）、中心距为 L、拨盘半径比 λ = R₁ / L = sin(π/z)，则单圆销外槽轮机构的运动系数 τ 与角加速度 α₂ 为：
        </Text>
        <Equation>
          τ = <Frac num="1" den="2" /> − <Frac num="1" den="z" />
          {"　　"}
          <Frac num="α₂" den={<Pow base="ω₁" exp="2" />} /> ={" "}
          <Frac
            num={
              <>
                −λ<Paren>1 − <Pow base="λ" exp="2" /></Paren> sin φ₁
              </>
            }
            den={
              <Pow
                base={
                  <Paren>
                    1 − 2λ cos φ₁ + <Pow base="λ" exp="2" />
                  </Paren>
                }
                exp="2"
              />
            }
          />
        </Equation>

        <Table
          columns={["槽数 z", "运动系数 τ", "单次分度角", "ω₂max / ω₁", "工程特点"]}
          rows={[
            ["3", "0.167", "120°", "6.46", { text: "加速度峰值极大，仅限极低速轻载", tone: "warning" }],
            ["4", "0.250", "90°", "2.41", "最经典的 90° 间歇分度，结构紧凑"],
            ["5", "0.300", "72°", "1.43", "冲击显著下降，适合中小转盘分度"],
            ["6", "0.333", "60°", "1.00", "动停比 1:2，电影放映机/自动包装常用"],
            ["8", "0.375", "45°", "0.62", { text: "角加速度平缓，高速平稳性最好", tone: "success" }],
          ]}
        />
      </Section>
    </Page>
  );
}
