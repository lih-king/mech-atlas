import {
  Button,
  Callout,
  Equation,
  Frac,
  Grid,
  Metrics,
  Page,
  Section,
  Segmented,
  Table,
  Text,
  Toggle,
  useEffect,
  useMemo,
  useRef,
  useState,
  useGrokTheme,
  type ChangeEvent,
  type PointerEvent,
  type SyntheticEvent,
} from "grok/canvas";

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

interface BeltSegment {
  kind: "arc" | "line";
  len: number;
  sStart: number;
  // for arc
  cx?: number;
  cy?: number;
  r?: number;
  a0?: number;
  a1?: number;
  // for line
  x0?: number;
  y0?: number;
  x1?: number;
  y1?: number;
  span?: "tight" | "slack";
}

interface BeltLoop {
  segments: BeltSegment[];
  totalLen: number;
  p1WrapRad: number;
  p2WrapRad: number;
  p1ArcStartAngle: number;
  p2ArcStartAngle: number;
  p2ArcStartS: number;
  O1x: number;
  O2x: number;
  O3x: number;
  O3y: number;
  R1: number;
  R2: number;
  R3: number;
  tensionerActive: boolean;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const PITCH = 8; // HTD 8M 标准节距 8 mm
const BELT_BACK_T = 2.6; // 带背厚度 mm
const TOOTH_H = 2.8; // 带齿高度 mm
const R3_IDLER = 13.5; // 张紧轮半径 mm

function normAnglePos(a: number): number {
  const twopi = Math.PI * 2;
  const r = a % twopi;
  return r < 0 ? r + twopi : r;
}

function ccwDelta(a0: number, a1: number): number {
  const d = normAnglePos(a1 - a0);
  return d < 1e-6 ? Math.PI * 2 : d;
}

function cwDelta(a0: number, a1: number): number {
  const d = normAnglePos(a0 - a1);
  return d < 1e-6 ? Math.PI * 2 : d;
}

// 计算从圆 A (CCW) 到圆 B (CW) 的内公切线（张紧轮压在松边外侧）
function internalTangentCCWtoCW(
  ax: number,
  ay: number,
  ra: number,
  bx: number,
  by: number,
  rb: number
): { aAng: number; bAng: number; x0: number; y0: number; x1: number; y1: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy);
  const baseAng = Math.atan2(dy, dx);
  const phi = Math.acos(Math.max(-0.99, Math.min(0.99, (ra + rb) / Math.max(1e-4, dist))));
  // A 上切点在下方偏右：baseAng - phi；B 上切点在对侧：baseAng - phi + PI
  const aAng = baseAng - phi;
  const bAng = aAng + Math.PI;
  return {
    aAng,
    bAng,
    x0: ax + ra * Math.cos(aAng),
    y0: ay + ra * Math.sin(aAng),
    x1: bx + rb * Math.cos(bAng),
    y1: by + rb * Math.sin(bAng),
  };
}

// 计算从圆 B (CW) 到圆 C (CCW) 的内公切线
function internalTangentCWtoCCW(
  bx: number,
  by: number,
  rb: number,
  cx: number,
  cy: number,
  rc: number
): { bAng: number; cAng: number; x0: number; y0: number; x1: number; y1: number } {
  const dx = cx - bx;
  const dy = cy - by;
  const dist = Math.hypot(dx, dy);
  const baseAng = Math.atan2(dy, dx);
  const phi = Math.acos(Math.max(-0.99, Math.min(0.99, (rb + rc) / Math.max(1e-4, dist))));
  const cAng = baseAng + Math.PI + phi;
  const bAng = cAng - Math.PI;
  return {
    bAng,
    cAng,
    x0: bx + rb * Math.cos(bAng),
    y0: by + rb * Math.sin(bAng),
    x1: cx + rc * Math.cos(cAng),
    y1: cy + rc * Math.sin(cAng),
  };
}

// 构建精确闭环同步带节线路径（逆时针绕行：O1 上切点 -> 绕 O1 -> 松边(经张紧轮 O3) -> 绕 O2 -> 紧边回 O1）
function buildBeltLoop(z1: number, z2: number, centerDist: number, tensionerPress: number): BeltLoop {
  const R1 = (PITCH * z1) / (Math.PI * 2);
  const R2 = (PITCH * z2) / (Math.PI * 2);
  const a = Math.max(centerDist, R1 + R2 + 28);
  const O1x = -a * 0.5;
  const O2x = a * 0.5;

  // 顶部紧边外公切线（从 O2 指向 O1，逆时针运转）
  const gamma = Math.asin(Math.max(-0.95, Math.min(0.95, (R2 - R1) / a)));
  const topAng = Math.PI / 2 + gamma;
  const botAng = -Math.PI / 2 - gamma;

  const p1TopX = O1x + R1 * Math.cos(topAng);
  const p1TopY = R1 * Math.sin(topAng);
  const p2TopX = O2x + R2 * Math.cos(topAng);
  const p2TopY = R2 * Math.sin(topAng);

  // 松边外侧张紧轮中心位置
  const O3x = O1x + a * 0.44;
  // 无压入时，下外公切线在 x = O3x 处的 y 值
  const p1BotBaseX = O1x + R1 * Math.cos(botAng);
  const p1BotBaseY = R1 * Math.sin(botAng);
  const p2BotBaseX = O2x + R2 * Math.cos(botAng);
  const p2BotBaseY = R2 * Math.sin(botAng);
  const tInterp = (O3x - p1BotBaseX) / Math.max(1e-4, p2BotBaseX - p1BotBaseX);
  const baseLineY = p1BotBaseY + tInterp * (p2BotBaseY - p1BotBaseY);
  const R3Eff = R3_IDLER + BELT_BACK_T;
  const O3yBase = baseLineY - R3Eff / Math.max(0.5, Math.cos(gamma));

  const maxSafePress = Math.max(0, Math.min(26, Math.abs(baseLineY) - 6));
  const press = Math.max(0, Math.min(maxSafePress, tensionerPress));
  const O3y = O3yBase + press;
  const tensionerActive = press > 1.2;

  const segments: BeltSegment[] = [];
  let sCursor = 0;

  let p1ExitAng = botAng;
  let p2EnterAng = botAng;

  if (tensionerActive) {
    const t1 = internalTangentCCWtoCW(O1x, 0, R1, O3x, O3y, R3Eff);
    const t2 = internalTangentCWtoCCW(O3x, O3y, R3Eff, O2x, 0, R2);
    p1ExitAng = t1.aAng;
    p2EnterAng = t2.cAng;

    const p1Wrap = ccwDelta(topAng, p1ExitAng);
    const len1 = R1 * p1Wrap;
    segments.push({ kind: "arc", cx: O1x, cy: 0, r: R1, a0: topAng, a1: topAng + p1Wrap, len: len1, sStart: sCursor });
    sCursor += len1;

    const lenL1 = Math.hypot(t1.x1 - t1.x0, t1.y1 - t1.y0);
    segments.push({ kind: "line", x0: t1.x0, y0: t1.y0, x1: t1.x1, y1: t1.y1, len: lenL1, sStart: sCursor, span: "slack" });
    sCursor += lenL1;

    // 张紧轮处顺时针包绕
    const p3Wrap = cwDelta(t1.bAng, t2.bAng);
    const len3 = R3Eff * p3Wrap;
    segments.push({ kind: "arc", cx: O3x, cy: O3y, r: R3Eff, a0: t1.bAng, a1: t1.bAng - p3Wrap, len: len3, sStart: sCursor });
    sCursor += len3;

    const lenL2 = Math.hypot(t2.x1 - t2.x0, t2.y1 - t2.y0);
    segments.push({ kind: "line", x0: t2.x0, y0: t2.y0, x1: t2.x1, y1: t2.y1, len: lenL2, sStart: sCursor, span: "slack" });
    sCursor += lenL2;
  } else {
    const p1Wrap = ccwDelta(topAng, botAng);
    const len1 = R1 * p1Wrap;
    segments.push({ kind: "arc", cx: O1x, cy: 0, r: R1, a0: topAng, a1: topAng + p1Wrap, len: len1, sStart: sCursor });
    sCursor += len1;

    const lenBot = Math.hypot(p2BotBaseX - p1BotBaseX, p2BotBaseY - p1BotBaseY);
    segments.push({ kind: "line", x0: p1BotBaseX, y0: p1BotBaseY, x1: p2BotBaseX, y1: p2BotBaseY, len: lenBot, sStart: sCursor, span: "slack" });
    sCursor += lenBot;
  }

  const p2ArcStartS = sCursor;
  const p2Wrap = ccwDelta(p2EnterAng, topAng);
  const len2 = R2 * p2Wrap;
  segments.push({ kind: "arc", cx: O2x, cy: 0, r: R2, a0: p2EnterAng, a1: p2EnterAng + p2Wrap, len: len2, sStart: sCursor });
  sCursor += len2;

  const lenTop = Math.hypot(p1TopX - p2TopX, p1TopY - p2TopY);
  segments.push({ kind: "line", x0: p2TopX, y0: p2TopY, x1: p1TopX, y1: p1TopY, len: lenTop, sStart: sCursor, span: "tight" });
  sCursor += lenTop;

  const p1WrapRad = ccwDelta(topAng, p1ExitAng);
  const p2WrapRad = p2Wrap;

  return {
    segments,
    totalLen: sCursor,
    p1WrapRad,
    p2WrapRad,
    p1ArcStartAngle: topAng,
    p2ArcStartAngle: p2EnterAng,
    p2ArcStartS,
    O1x,
    O2x,
    O3x,
    O3y,
    R1,
    R2,
    R3: R3_IDLER,
    tensionerActive,
  };
}

// 按弧长 s 在闭环同步带节线上采样点坐标、切向与朝内法向（指向带齿突出方向）
function sampleBeltAtS(loop: BeltLoop, sIn: number): { x: number; y: number; tx: number; ty: number; inX: number; inY: number } {
  let s = sIn % loop.totalLen;
  if (s < 0) s += loop.totalLen;
  for (const seg of loop.segments) {
    if (s <= seg.sStart + seg.len + 1e-6) {
      const local = Math.max(0, Math.min(seg.len, s - seg.sStart));
      const frac = seg.len > 1e-6 ? local / seg.len : 0;
      if (seg.kind === "arc") {
        const a0 = seg.a0 ?? 0;
        const a1 = seg.a1 ?? 0;
        const r = seg.r ?? 1;
        const cx = seg.cx ?? 0;
        const cy = seg.cy ?? 0;
        const ang = a0 + (a1 - a0) * frac;
        const x = cx + r * Math.cos(ang);
        const y = cy + r * Math.sin(ang);
        const ccw = a1 >= a0;
        const tx = ccw ? -Math.sin(ang) : Math.sin(ang);
        const ty = ccw ? Math.cos(ang) : -Math.cos(ang);
        // 逆时针闭环内部方向始终是切向逆时针旋转 90° (-ty, tx)
        return { x, y, tx, ty, inX: -ty, inY: tx };
      } else {
        const x0 = seg.x0 ?? 0;
        const y0 = seg.y0 ?? 0;
        const x1 = seg.x1 ?? 0;
        const y1 = seg.y1 ?? 0;
        const dx = x1 - x0;
        const dy = y1 - y0;
        const l = Math.hypot(dx, dy) || 1;
        const tx = dx / l;
        const ty = dy / l;
        return {
          x: x0 + dx * frac,
          y: y0 + dy * frac,
          tx,
          ty,
          inX: -ty,
          inY: tx,
        };
      }
    }
  }
  return { x: 0, y: 0, tx: 1, ty: 0, inX: 0, inY: 1 };
}

// 生成带精确 z 个梯形齿槽的同步带轮 2D 轮廓（槽底位于 angle = k * 2π/z）
function buildTimingPulleyOutline(z: number, pitchR: number): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  const rTip = pitchR - 0.85;
  const rRoot = pitchR - 3.6;
  const step = (Math.PI * 2) / z;
  for (let i = 0; i < z; i += 1) {
    const cAng = i * step;
    // 每个齿槽以 cAng 为槽底中心，对称布置梯形槽壁与轮齿顶
    const aRoot1 = cAng - step * 0.17;
    const aRoot2 = cAng + step * 0.17;
    const aTip1 = cAng + step * 0.28;
    const aTip2 = cAng + step * 0.72;
    pts.push({ x: rRoot * Math.cos(aRoot1), y: rRoot * Math.sin(aRoot1) });
    pts.push({ x: rRoot * Math.cos(aRoot2), y: rRoot * Math.sin(aRoot2) });
    pts.push({ x: rTip * Math.cos(aTip1), y: rTip * Math.sin(aTip1) });
    pts.push({ x: rTip * Math.cos(aTip2), y: rTip * Math.sin(aTip2) });
  }
  return pts;
}

function shadeRgb(base: [number, number, number], intensity: number): string {
  const k = Math.max(0.2, Math.min(1.42, intensity));
  const r = Math.min(255, Math.round(base[0] * k));
  const g = Math.min(255, Math.round(base[1] * k));
  const b = Math.min(255, Math.round(base[2] * k));
  return `rgb(${r},${g},${b})`;
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export default function TimingBeltLab() {
  const theme = useGrokTheme();

  const [z1, setZ1] = useState<number>(18);
  const [z2, setZ2] = useState<number>(30);
  const [centerDist, setCenterDist] = useState<number>(142);
  const [tensionerPress, setTensionerPress] = useState<number>(14);
  const [rpm1, setRpm1] = useState<number>(120);
  const [torqueNm, setTorqueNm] = useState<number>(12);
  const [playing, setPlaying] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);

  // 同步带累计运行弧长 sRun (mm)
  const [sRun, setSRun] = useState<number>(0);
  const [viewHud, setViewHud] = useState<{ yaw: number; pitch: number; zoom: number }>({
    yaw: -22,
    pitch: 22,
    zoom: 1,
  });

  const loop = useMemo(
    () => buildBeltLoop(z1, z2, centerDist, tensionerPress),
    [z1, z2, centerDist, tensionerPress]
  );

  const pulley1Outline = useMemo(() => buildTimingPulleyOutline(z1, loop.R1), [z1, loop.R1]);
  const pulley2Outline = useMemo(() => buildTimingPulleyOutline(z2, loop.R2), [z2, loop.R2]);

  const metrics = useMemo(() => {
    const ratio = z2 / z1;
    const rpm2 = rpm1 / ratio;
    const omega1 = (rpm1 * Math.PI * 2) / 60;
    const beltSpeedMs = (omega1 * loop.R1) / 1000; // m/s
    const alpha1Deg = loop.p1WrapRad * RAD2DEG;
    const engagedTeeth1 = Math.floor((loop.p1WrapRad / (Math.PI * 2)) * z1);
    // 有效圆周力 Fe = T1 / R1 (N)；初拉力 F0 ≈ 0.35 Fe + 张紧轮附加张力
    const Fe = torqueNm / (loop.R1 / 1000);
    const F0 = Fe * 0.4 + tensionerPress * 6 + 40;
    const F1 = F0 + Fe * 0.5;
    const F2 = Math.max(20, F0 - Fe * 0.5);
    const powerKw = (torqueNm * omega1) / 1000;
    return {
      ratio,
      rpm2,
      beltSpeedMs,
      alpha1Deg,
      engagedTeeth1,
      Fe,
      F1,
      F2,
      powerKw,
      beltTeethCount: Math.round(loop.totalLen / PITCH),
    };
  }, [z1, z2, rpm1, torqueNm, tensionerPress, loop]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({
    yaw: -22,
    pitch: 22,
    zoom: 1,
    targetYaw: -22,
    targetPitch: 22,
    targetZoom: 1,
    velYaw: 0,
    velPitch: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const playingRef = useRef<boolean>(playing);
  playingRef.current = playing;
  const speedMmRef = useRef<number>(60);
  // 视觉演示速度按转速缩放但保持肉眼清晰观察齿槽啮合
  speedMmRef.current = Math.max(12, Math.min(180, (rpm1 / 120) * 58));

  // 动画与阻尼相机循环
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudSync = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (playingRef.current) {
        setSRun((prev) => prev + speedMmRef.current * dt);
      }

      const c = camRef.current;
      if (!c.dragging) {
        c.targetYaw += c.velYaw;
        c.targetPitch = Math.max(-65, Math.min(65, c.targetPitch + c.velPitch));
        c.velYaw *= 0.9;
        c.velPitch *= 0.9;
        if (Math.abs(c.velYaw) < 0.01) c.velYaw = 0;
        if (Math.abs(c.velPitch) < 0.01) c.velPitch = 0;
      }

      const py = c.yaw;
      const pp = c.pitch;
      const pz = c.zoom;
      c.yaw += (c.targetYaw - c.yaw) * 0.18;
      c.pitch += (c.targetPitch - c.pitch) * 0.18;
      c.zoom += (c.targetZoom - c.zoom) * 0.2;

      hudSync += 1;
      if (
        hudSync % 3 === 0 &&
        (Math.abs(c.yaw - py) > 0.05 ||
          Math.abs(c.pitch - pp) > 0.05 ||
          Math.abs(c.zoom - pz) > 0.002)
      ) {
        setViewHud({ yaw: c.yaw, pitch: c.pitch, zoom: c.zoom });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // 绘制 3D 同步带 + 大小齿形带轮 + 松边张紧轮
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 720;
    const cssH = canvas.clientHeight || 460;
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
    const danger = theme.dataviz.negative;

    const cState = camRef.current;
    const yaw = cState.yaw * DEG2RAD;
    const pitch = cState.pitch * DEG2RAD;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const spanX = loop.O2x - loop.O1x + loop.R1 + loop.R2 + 65;
    const spanY = Math.max(loop.R2 * 2 + 70, 170);
    const worldScale = Math.min(cssW / spanX, cssH / spanY) * cState.zoom;
    const cx = cssW * 0.5;
    const cy = cssH * 0.5;
    const cameraDist = 760;

    const toView = (v: Vec3): Vec3 => {
      const x1 = v.x * cosY + v.z * sinY;
      const z1 = -v.x * sinY + v.z * cosY;
      const y2 = v.y * cosP - z1 * sinP;
      const z2 = v.y * sinP + z1 * cosP;
      return { x: x1, y: y2, z: z2 };
    };

    const project = (v: Vec3): Projected => {
      const p = toView(v);
      const persp = cameraDist / Math.max(180, cameraDist - p.z * worldScale);
      return {
        x: cx + p.x * worldScale * persp,
        y: cy - p.y * worldScale * persp,
        depth: p.z,
      };
    };

    const lightDir = norm3({ x: -0.38, y: 0.64, z: 0.66 });
    const rimDir = norm3({ x: 0.64, y: -0.24, z: 0.5 });

    const computeShade = (v0: Vec3, v1: Vec3, v2: Vec3, base: [number, number, number]): string => {
      const p0 = toView(v0);
      const p1 = toView(v1);
      const p2 = toView(v2);
      const e1 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
      const e2 = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
      let n = norm3(cross3(e1, e2));
      if (n.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
      const diff = Math.max(0, dot3(n, lightDir));
      const rim = Math.max(0, dot3(n, rimDir)) * 0.22;
      const spec = Math.pow(Math.max(0, n.z * 0.68 + diff * 0.5), 9) * 0.28;
      const ambient = isDark ? 0.36 : 0.44;
      return shadeRgb(base, ambient + diff * 0.64 + rim + spec);
    };

    const faces: Face3D[] = [];

    const pushQuad = (
      a: Vec3,
      b: Vec3,
      c: Vec3,
      d: Vec3,
      base: [number, number, number],
      stroke?: string,
      lineWidth = 0.55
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
        lineWidth: 0.9,
      });
      faces.push({
        pts: pBack.map((p) => ({ x: p.x, y: p.y })),
        depth: dBack / pBack.length,
        fill: computeShade(back[0], back[2], back[1], faceBase),
        stroke: edgeStroke,
        lineWidth: 0.65,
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
      pushQuad(v001, v101, v111, v011, base, edgeStroke, 0.75);
      pushQuad(v100, v000, v010, v110, base, edgeStroke, 0.75);
      pushQuad(v010, v110, v111, v011, base, edgeStroke, 0.75);
      pushQuad(v000, v001, v101, v100, base, edgeStroke, 0.75);
      pushQuad(v101, v100, v110, v111, base, edgeStroke, 0.75);
      pushQuad(v000, v001, v011, v010, base, edgeStroke, 0.75);
    };

    // 材质配色
    const frameBase: [number, number, number] = isDark ? [66, 76, 90] : [96, 108, 122];
    const pulley1Face: [number, number, number] = isDark ? [68, 142, 226] : [54, 118, 202];
    const pulley1Side: [number, number, number] = isDark ? [90, 162, 240] : [72, 136, 218];
    const pulley2Face: [number, number, number] = isDark ? [52, 174, 196] : [36, 146, 168];
    const pulley2Side: [number, number, number] = isDark ? [74, 194, 216] : [52, 168, 188];
    const idlerBase: [number, number, number] = isDark ? [230, 182, 66] : [212, 156, 40];
    const steelBase: [number, number, number] = isDark ? [170, 184, 200] : [140, 152, 168];
    const beltBackBase: [number, number, number] = isDark ? [54, 60, 72] : [48, 54, 66];
    const beltToothBase: [number, number, number] = isDark ? [76, 86, 102] : [64, 72, 86];
    const edgeColor = isDark ? "rgba(255,255,255,0.16)" : "rgba(15,23,42,0.22)";

    // 底部参考透视网格 (z = -34)
    ctx.save();
    ctx.strokeStyle = theme.border.subtle;
    ctx.lineWidth = 1;
    for (let gx = -180; gx <= 180; gx += 36) {
      const a = project({ x: gx, y: -95, z: -34 });
      const b = project({ x: gx, y: 95, z: -34 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let gy = -90; gy <= 90; gy += 30) {
      const a = project({ x: -180, y: gy, z: -34 });
      const b = project({ x: 180, y: gy, z: -34 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    // 精确相位锁合计算
    const Zb = Math.max(24, Math.round(loop.totalLen / PITCH));
    const pEff = loop.totalLen / Zb;
    const scalePitch = pEff / PITCH;
    // 主动轮 1：sRun = 0 时，槽底 #0 严格对齐 loop.p1ArcStartAngle
    const rot1 = loop.p1ArcStartAngle + sRun / (loop.R1 * scalePitch);
    // 从动轮 2：s = loop.p2ArcStartS 处的带齿在 sRun = 0 时对齐 loop.p2ArcStartAngle
    const toothPhaseAtP2 = ((loop.p2ArcStartS % pEff) / pEff) * ((Math.PI * 2) / z2);
    const rot2 = loop.p2ArcStartAngle - toothPhaseAtP2 + sRun / (loop.R2 * scalePitch);

    // ===== 严格 Z 轴分层装配 =====
    // Layer 0: 铸铁安装底板 (z: -34 ~ -25)
    const baseHalfX = Math.max(130, (loop.O2x - loop.O1x) * 0.5 + loop.R2 + 16);
    pushBox(-baseHalfX, baseHalfX, -66, 66, -34, -25, frameBase, edgeColor);

    // Layer 1: 左右轴承座 + 张紧轮滑轨座 (z: -25 ~ -14)
    pushCylinderZ(loop.O1x, 0, Math.min(18, loop.R1 * 0.65), -25, -14, 18, frameBase, frameBase, edgeColor);
    pushCylinderZ(loop.O2x, 0, Math.min(22, loop.R2 * 0.55), -25, -14, 20, frameBase, frameBase, edgeColor);
    // 张紧轮垂直调节滑槽支座
    pushBox(loop.O3x - 9, loop.O3x + 9, loop.O3y - 16, loop.O3y + 18, -25, -14, frameBase, edgeColor);

    // Layer 2: 带轮后挡边法兰 (z: -14 ~ -11)
    pushCylinderZ(loop.O1x, 0, loop.R1 + 3.2, -14, -11, 32, steelBase, steelBase, edgeColor);
    pushCylinderZ(loop.O2x, 0, loop.R2 + 3.2, -14, -11, 36, steelBase, steelBase, edgeColor);

    // Layer 3: 核心齿形啮合层 (z: -11 ~ +11)
    // 3a. 主动齿形带轮 + 从动齿形带轮
    pushExtrudedPoly(pulley1Outline, loop.O1x, 0, rot1, -11, 11, pulley1Face, pulley1Side, edgeColor);
    pushExtrudedPoly(pulley2Outline, loop.O2x, 0, rot2, -11, 11, pulley2Face, pulley2Side, edgeColor);

    // 3b. 松边外侧张紧轮（光滑黄铜滚轮 + 前后小挡边）
    pushCylinderZ(loop.O3x, loop.O3y, loop.R3, -10.5, 10.5, 22, idlerBase, idlerBase, edgeColor);
    pushCylinderZ(loop.O3x, loop.O3y, 4.8, -14, 14, 14, steelBase, steelBase, edgeColor);

    // 3c. 闭环同步带带背（z: -9.5 ~ +9.5，完全位于节线外侧 R ~ R+BELT_BACK_T，零穿模）
    const beltSteps = 120;
    const zB0 = -9.5;
    const zB1 = 9.5;
    const innerRing: Array<{ x: number; y: number }> = [];
    const outerRing: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < beltSteps; i += 1) {
      const s = (i / beltSteps) * loop.totalLen;
      const pt = sampleBeltAtS(loop, s);
      innerRing.push({ x: pt.x, y: pt.y });
      outerRing.push({ x: pt.x - pt.inX * BELT_BACK_T, y: pt.y - pt.inY * BELT_BACK_T });
    }
    for (let i = 0; i < beltSteps; i += 1) {
      const j = (i + 1) % beltSteps;
      const oA0: Vec3 = { x: outerRing[i].x, y: outerRing[i].y, z: zB0 };
      const oB0: Vec3 = { x: outerRing[j].x, y: outerRing[j].y, z: zB0 };
      const oB1: Vec3 = { x: outerRing[j].x, y: outerRing[j].y, z: zB1 };
      const oA1: Vec3 = { x: outerRing[i].x, y: outerRing[i].y, z: zB1 };
      const iA0: Vec3 = { x: innerRing[i].x, y: innerRing[i].y, z: zB0 };
      const iB0: Vec3 = { x: innerRing[j].x, y: innerRing[j].y, z: zB0 };
      const iA1: Vec3 = { x: innerRing[i].x, y: innerRing[i].y, z: zB1 };
      const iB1: Vec3 = { x: innerRing[j].x, y: innerRing[j].y, z: zB1 };
      // 完整四面封闭实体带背：外侧面、内侧面、前缘厚度面、后缘厚度面（任意视角均无空心）
      pushQuad(oA0, oB0, oB1, oA1, beltBackBase);
      pushQuad(iA0, iB0, iB1, iA1, beltBackBase);
      pushQuad(iA1, iB1, oB1, oA1, beltBackBase);
      pushQuad(iA0, iB0, oB0, oA0, beltBackBase);
    }

    // 3d. Zb 个独立 3D 梯形同步带齿（从节线向内突出 TOOTH_H，精确落入轮槽中心！）
    const halfRootW = pEff * 0.24;
    const halfTipW = pEff * 0.14;
    for (let k = 0; k < Zb; k += 1) {
      const s = (k * pEff + sRun) % loop.totalLen;
      const pt = sampleBeltAtS(loop, s);
      // 4 个梯形截面顶点（局部坐标）
      const r1x = pt.x - pt.tx * halfRootW;
      const r1y = pt.y - pt.ty * halfRootW;
      const r2x = pt.x + pt.tx * halfRootW;
      const r2y = pt.y + pt.ty * halfRootW;
      const t2x = pt.x + pt.tx * halfTipW + pt.inX * TOOTH_H;
      const t2y = pt.y + pt.ty * halfTipW + pt.inY * TOOTH_H;
      const t1x = pt.x - pt.tx * halfTipW + pt.inX * TOOTH_H;
      const t1y = pt.y - pt.ty * halfTipW + pt.inY * TOOTH_H;

      const f0: Vec3 = { x: r1x, y: r1y, z: zB1 };
      const f1: Vec3 = { x: r2x, y: r2y, z: zB1 };
      const f2: Vec3 = { x: t2x, y: t2y, z: zB1 };
      const f3: Vec3 = { x: t1x, y: t1y, z: zB1 };
      const b0: Vec3 = { x: r1x, y: r1y, z: zB0 };
      const b1: Vec3 = { x: r2x, y: r2y, z: zB0 };
      const b2: Vec3 = { x: t2x, y: t2y, z: zB0 };
      const b3: Vec3 = { x: t1x, y: t1y, z: zB0 };
      // 完整 5 面封闭梯形实体齿：前/后端面、齿顶面、左右齿侧面（旋转背面不再空心）
      pushQuad(f0, f1, f2, f3, beltToothBase, edgeColor, 0.5);
      pushQuad(b0, b1, b2, b3, beltToothBase, edgeColor, 0.5);
      pushQuad(b3, b2, f2, f3, beltToothBase);
      pushQuad(b0, b3, f3, f0, beltToothBase);
      pushQuad(b1, b2, f2, f1, beltToothBase);
    }

    // Layer 4: 轮毂凸台 + 钢质主轴端头 (z: +11 ~ +19)
    pushCylinderZ(loop.O1x, 0, Math.min(13, loop.R1 * 0.45), 11, 15, 18, steelBase, steelBase, edgeColor);
    pushCylinderZ(loop.O1x, 0, 6.8, -14, 19, 16, steelBase, steelBase, edgeColor);
    pushCylinderZ(loop.O2x, 0, Math.min(16, loop.R2 * 0.4), 11, 15, 20, steelBase, steelBase, edgeColor);
    pushCylinderZ(loop.O2x, 0, 8.2, -14, 19, 16, steelBase, steelBase, edgeColor);

    // 深度排序绘制所有 3D 实体面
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
        ctx.lineWidth = f.lineWidth ?? 0.7;
        ctx.stroke();
      }
    }

    // ===== 3D 关键参数与紧/松边张力标注层 =====
    if (showLabels && !pureMode) {
      const zTag = 16;

      // 小带轮包角 α1 高亮扇形弧
      const pO1 = project({ x: loop.O1x, y: 0, z: zTag });
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pO1.x, pO1.y);
      const wrapSteps = 24;
      for (let i = 0; i <= wrapSteps; i += 1) {
        const a = loop.p1ArcStartAngle + (i / wrapSteps) * loop.p1WrapRad;
        const pt = project({ x: loop.O1x + (loop.R1 + 7) * Math.cos(a), y: (loop.R1 + 7) * Math.sin(a), z: zTag });
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fillStyle = `${blue}${theme.dataviz.areaAlpha}`;
      ctx.fill();
      ctx.strokeStyle = blue;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();

      // 紧边 F1（上方）与松边 F2（下方）彩色高亮线
      for (const seg of loop.segments) {
        if (seg.kind !== "line" || !seg.span) continue;
        const p0 = project({ x: seg.x0 ?? 0, y: seg.y0 ?? 0, z: zTag });
        const p1 = project({ x: seg.x1 ?? 0, y: seg.y1 ?? 0, z: zTag });
        ctx.save();
        ctx.strokeStyle = seg.span === "tight" ? danger : cyan;
        ctx.lineWidth = seg.span === "tight" ? 2.6 : 1.8;
        ctx.setLineDash(seg.span === "tight" ? [] : [5, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.restore();
      }

      const drawTag = (v: Vec3, text: string, color: string) => {
        const pt = project(v);
        ctx.save();
        ctx.font = `600 11px ${theme.font.family}`;
        const w = ctx.measureText(text).width + 10;
        const tx = pt.x - w * 0.5;
        const ty = pt.y;
        ctx.fillStyle = isDark ? "rgba(18,22,30,0.84)" : "rgba(255,255,255,0.9)";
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

      drawTag({ x: (loop.O1x + loop.O2x) * 0.5, y: Math.max(loop.R1, loop.R2) + 18, z: zTag }, `紧边 F₁ = ${metrics.F1.toFixed(0)} N`, danger);
      drawTag({ x: loop.O3x, y: loop.O3y - loop.R3 - 18, z: zTag }, `松边张紧轮 · F₂ = ${metrics.F2.toFixed(0)} N`, yellow);
      drawTag({ x: loop.O1x - loop.R1 - 16, y: 0, z: zTag }, `主动轮 z₁=${z1} · α₁=${metrics.alpha1Deg.toFixed(0)}°`, blue);
      drawTag({ x: loop.O2x + loop.R2 + 12, y: 0, z: zTag }, `从动轮 z₂=${z2}`, cyan);
    }

    // 左上角 HUD（纯净模式下仅保留极简退出提示）
    if (!pureMode) {
      ctx.save();
      ctx.fillStyle = theme.text.primary;
      ctx.font = `600 13px ${theme.font.family}`;
      ctx.fillText(`HTD 8M 同步带传动 · i = ${metrics.ratio.toFixed(2)} · 带速 v = ${metrics.beltSpeedMs.toFixed(2)} m/s`, 14, 24);
      ctx.fillStyle = theme.text.secondary;
      ctx.font = `500 11px ${theme.font.mono}`;
      ctx.fillText(
        `小轮包角 α₁ = ${metrics.alpha1Deg.toFixed(1)}°（同时啮合 ${metrics.engagedTeeth1} 齿）· 带齿总数 Zb = ${metrics.beltTeethCount}`,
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
    }

    ctx.restore();
  }, [sRun, loop, pulley1Outline, pulley2Outline, z1, z2, metrics, showLabels, pureMode, theme, viewHud]);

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

  const lowEngageWarning = metrics.engagedTeeth1 < 6;

  return (
    <Page
      title="同步带传动（齿形带轮与张紧轮）3D 动态交互页"
      summary="带齿与轮槽严格相位锁合的 3D 齿形同步带传动实验台，可调齿数、中心距、松边张紧轮压入量与转速，实时观测包角、紧/松边张力与带速。"
      width="wide"
      lang="zh-Hans"
    >
      {!pureMode && (
        <Section heading="同步带传动核心参数监测">
          <Text>
            同步带依靠带齿与带轮齿槽的啮合传递运动和动力，兼有带传动中心距灵活与齿轮传动无滑动、恒定传动比 i = z₂ / z₁ 的优点。
          </Text>
          <Metrics
            metrics={[
              {
                label: "准确传动比 i = z₂/z₁",
                value: metrics.ratio.toFixed(2),
                detail: `从动轮 n₂ = ${metrics.rpm2.toFixed(1)} rpm`,
              },
              {
                label: "同步带线速度 v",
                value: `${metrics.beltSpeedMs.toFixed(2)} m/s`,
                detail: `传递功率 ${metrics.powerKw.toFixed(2)} kW`,
              },
              {
                label: "小轮包角 α₁ / 啮合齿数",
                value: `${metrics.alpha1Deg.toFixed(1)}°`,
                detail: `同时啮合 ${metrics.engagedTeeth1} 齿（推荐 ≥ 6 齿）`,
                tone: lowEngageWarning ? "warning" : "success",
              },
              {
                label: "紧边 F₁ / 松边 F₂ 张力",
                value: `${metrics.F1.toFixed(0)} / ${metrics.F2.toFixed(0)} N`,
                detail: `有效圆周力 Fe = ${metrics.Fe.toFixed(0)} N`,
              },
            ]}
          />
        </Section>
      )}

      <Section
        heading={pureMode ? "纯净 3D 动态演示模式" : "3D 齿形同步带立体啮合仿真"}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((v) => !v)}
            />
            <Button
              label={pureMode ? "退出纯净模式" : "纯净动态模式"}
              variant="quiet"
              onClick={() => setPureMode((v) => !v)}
            />
            <Button label="3D 轴测" variant="quiet" onClick={() => setViewPreset(-22, 22, 1)} />
            <Button label="啮合特写" variant="quiet" onClick={() => setViewPreset(-8, 8, 1.45)} />
            <Button label="正视 2D" variant="quiet" onClick={() => setViewPreset(0, 0, 1.05)} />
          </div>
        }
      >
        {!pureMode && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <Segmented<string>
              value={String(z1)}
              onChange={(val: string) => setZ1(Number(val))}
              options={[
                { value: "14", label: "主动轮 14 齿" },
                { value: "18", label: "18 齿" },
                { value: "22", label: "22 齿" },
                { value: "26", label: "26 齿" },
              ]}
            />
            <Toggle
              label="显示 3D 张力与包角标注"
              value={showLabels}
              onChange={(v: boolean) => setShowLabels(v)}
            />
          </div>
        )}

        <div
          style={{
            border: `1px solid ${theme.border.default}`,
            borderRadius: theme.radius.xl,
            background: theme.bg.base,
            padding: 12,
          }}
        >
          <canvas
            ref={canvasRef}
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
              camRef.current.targetPitch = Math.max(-65, Math.min(65, camRef.current.targetPitch + stepPitch));
              camRef.current.velYaw = stepYaw * 0.45;
              camRef.current.velPitch = stepPitch * 0.45;
            }}
            onPointerUp={() => {
              camRef.current.dragging = false;
            }}
            onPointerLeave={() => {
              camRef.current.dragging = false;
            }}
            onDoubleClick={() => setViewPreset(-22, 22, 1)}
            onWheel={(e: SyntheticEvent<HTMLCanvasElement>) => {
              e.preventDefault();
              const deltaY = (e.nativeEvent as globalThis.WheelEvent).deltaY;
              const next = camRef.current.targetZoom * (deltaY > 0 ? 0.92 : 1.08);
              camRef.current.targetZoom = Math.max(0.65, Math.min(1.9, next));
            }}
            style={{
              width: "100%",
              height: pureMode ? 520 : 440,
              display: "block",
              cursor: "grab",
              touchAction: "none",
            }}
          />
        </div>

        {!pureMode && (
          <>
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
                    <span>从动轮齿数 z₂</span>
                    <span style={{ fontFamily: theme.font.mono }}>{z2} 齿</span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={40}
                    step={2}
                    value={z2}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setZ2(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[2] }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>两轮中心距 a</span>
                    <span style={{ fontFamily: theme.font.mono }}>{centerDist} mm</span>
                  </div>
                  <input
                    type="range"
                    min={118}
                    max={185}
                    step={1}
                    value={centerDist}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setCenterDist(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>松边张紧轮压入量</span>
                    <span style={{ fontFamily: theme.font.mono }}>{tensionerPress} mm</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={tensionerPress}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setTensionerPress(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[1] }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>主动轮转速 n₁</span>
                    <span style={{ fontFamily: theme.font.mono }}>{rpm1} rpm</span>
                  </div>
                  <input
                    type="range"
                    min={30}
                    max={360}
                    step={10}
                    value={rpm1}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setRpm1(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>主动轴负载转矩 T₁</span>
                    <span style={{ fontFamily: theme.font.mono }}>{torqueNm} N·m</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={30}
                    step={1}
                    value={torqueNm}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setTorqueNm(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.negative }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>节圆直径 d₁ / d₂</span>
                    <span style={{ fontFamily: theme.font.mono, color: theme.text.secondary }}>
                      {(loop.R1 * 2).toFixed(1)} / {(loop.R2 * 2).toFixed(1)} mm
                    </span>
                  </div>
                  <span style={{ fontSize: theme.font.caption.fontSize, color: theme.text.tertiary }}>
                    HTD 8M 节距 p = 8 mm，d = p·z / π
                  </span>
                </div>
              </Grid>
            </div>

            <div style={{ marginTop: 14 }}>
              {lowEngageWarning ? (
                <Callout tone="warning" lead="小带轮同时啮合齿数偏少（< 6 齿）">
                  当前小带轮啮合齿数为 {metrics.engagedTeeth1} 齿，重载下存在跳齿风险。请增大主动轮齿数 z₁，或把松边外侧张紧轮向上压入以增大小轮包角 α₁。
                </Callout>
              ) : (
                <Callout tone="success" lead="张紧轮压在松边外侧的双重作用">
                  将光滑张紧轮压在松边外侧不仅能补偿同步带伸长、维持初拉力，还能同步增大小带轮包角 α₁（当前 {metrics.alpha1Deg.toFixed(1)}°，啮合 {metrics.engagedTeeth1} 齿），防止重载跳齿。
                </Callout>
              )}
            </div>
          </>
        )}
      </Section>

      {!pureMode && (
        <Section heading="同步带核心公式与常见带传动对比">
          <Text>
            同步带依靠精确节距 p 啮合，不产生弹性滑动，因此瞬时传动比恒定；有效圆周力等于紧边张力与松边张力之差：
          </Text>
          <Equation>
            i = <Frac num="n₁" den="n₂" /> = <Frac num="z₂" den="z₁" />
            {"　　"}
            v = <Frac num="p · z₁ · n₁" den="60 × 1000" />
            {"　　"}
            Fₑ = F₁ − F₂
          </Equation>

          <Table
            columns={["传动类型", "传力方式", "传动比精度", "初拉力与轴压", "典型应用"]}
            rows={[
              ["平带 / V 带", "带与带轮间摩擦力", "有弹性滑动（±1%~2%）", "需较大初拉力", "风机、压缩机、通用电机"],
              ["同步带（本页）", "带齿与轮槽正啮合", { text: "无滑动、严格恒定", tone: "success" }, "初拉力小，轴承载荷低", "3D 打印机、数控机床、发动机正时"],
              ["滚子链传动", "链节与链轮啮合", "平均恒定，瞬时有多边形效应", "无需初拉力", "自行车、重型低速输送机"],
            ]}
          />
        </Section>
      )}
    </Page>
  );
}
