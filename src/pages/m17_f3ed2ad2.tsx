import {
  Button,
  Grid,
  LineChart,
  Metrics,
  Page,
  Section,
  Segmented,
  Table,
  Text,
  Toggle,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useGrokTheme,
  type ChangeEvent,
  type PointerEvent,
} from "grok/canvas";

// ============================================================================
// 1. 机构常量与运动学解算（严格阿克曼转向几何 + 标准渐开线/齿条节圆啮合）
// ============================================================================
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

const CHASSIS = {
  kingpinX: 205,     // 主销半轮距 (mm)
  kingpinY: 74,      // 前轴相对齿条节线的纵向偏距 (mm)
  knuckleArm: 80,    // 转向节臂长 L_arm (mm)
  ackermannDeg: 14,  // 转向梯形底角偏置 β0 (°)
  rackHalfSpan: 82,  // 齿条内球头半距 (mm)
  rackBallY: -9,     // 齿条内球头 Y 坐标 (mm)
  maxStrokeMm: 36,   // 安全最大单向行程 (mm)，保证拉杆远离死点
  wheelbaseMm: 2650, // 对应整车参考轴距 (mm)，用于阿克曼理论对比
  trackMm: 1520,     // 对应整车参考轮距 (mm)
};

// 直行状态下左/右转向节外球头初始坐标与拉杆定长 L_tie
const KNUCKLE_B0 = (() => {
  const beta = CHASSIS.ackermannDeg * DEG;
  const bxR = CHASSIS.kingpinX - CHASSIS.knuckleArm * Math.sin(beta);
  const byR = CHASSIS.kingpinY - CHASSIS.knuckleArm * Math.cos(beta);
  const tieRodLen = Math.hypot(bxR - CHASSIS.rackHalfSpan, byR - CHASSIS.rackBallY);
  return { bxR, byR, tieRodLen };
})();

interface KinematicsState {
  rMm: number;           // 节圆半径 r = m*z/2
  pitchMm: number;       // 周节 p = π*m
  maxSteerDeg: number;   // 当前 r 下的安全最大转角
  steerDeg: number;      // 当前方向盘/小齿轮转角 θ (°) (+右转CW, -左转CCW)
  rackShiftMm: number;   // 齿条位移 x方向 (mm)，右转时向左推 (-X)
  strokeMm: number;      // 齿条有符号行程 s = r*θ (mm)
  deltaLDeg: number;     // 左轮转角 (°) (+向右偏转)
  deltaRDeg: number;     // 右轮转角 (°) (+向右偏转)
  ackermannDiffDeg: number; // |δ内 - δ外|
  aL: [number, number];  // 左内球头
  aR: [number, number];  // 右内球头
  bL: [number, number];  // 左转向节外球头
  bR: [number, number];  // 右转向节外球头
}

function solveCircleIntersection(
  cx1: number,
  cy1: number,
  r1: number,
  cx2: number,
  cy2: number,
  r2: number,
  pickLowerY: boolean
): [number, number] {
  const dx = cx2 - cx1;
  const dy = cy2 - cy1;
  const d = Math.max(1e-6, Math.hypot(dx, dy));
  const clampedD = Math.min(r1 + r2 - 0.01, Math.max(Math.abs(r1 - r2) + 0.01, d));
  const a = (r1 * r1 - r2 * r2 + clampedD * clampedD) / (2 * clampedD);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const xm = cx1 + (a * dx) / d;
  const ym = cy1 + (a * dy) / d;
  const rx = (-dy * h) / d;
  const ry = (dx * h) / d;
  const p1: [number, number] = [xm + rx, ym + ry];
  const p2: [number, number] = [xm - rx, ym - ry];
  if (pickLowerY) return p1[1] < p2[1] ? p1 : p2;
  return p1[1] > p2[1] ? p1 : p2;
}

function solveKinematics(modMm: number, teethZ: number, rawSteerDeg: number): KinematicsState {
  const rMm = (modMm * teethZ) / 2;
  const pitchMm = Math.PI * modMm;
  const maxSteerDeg = Math.min(180, Math.floor((CHASSIS.maxStrokeMm / rMm) * RAD));
  const steerDeg = Math.max(-maxSteerDeg, Math.min(maxSteerDeg, rawSteerDeg));
  const steerRad = steerDeg * DEG;
  const strokeMm = rMm * steerRad; // s = r * θ (+右转)
  const rackShiftMm = -strokeMm;   // 后置齿条：右转(CW)时小齿轮底端向左推齿条

  const aL: [number, number] = [-CHASSIS.rackHalfSpan + rackShiftMm, CHASSIS.rackBallY];
  const aR: [number, number] = [CHASSIS.rackHalfSpan + rackShiftMm, CHASSIS.rackBallY];

  // 左转向节外球头 B_L（位于主销 K_L 下方）
  const bL = solveCircleIntersection(
    -CHASSIS.kingpinX,
    CHASSIS.kingpinY,
    CHASSIS.knuckleArm,
    aL[0],
    aL[1],
    KNUCKLE_B0.tieRodLen,
    true
  );
  // 右转向节外球头 B_R（位于主销 K_R 下方）
  const bR = solveCircleIntersection(
    CHASSIS.kingpinX,
    CHASSIS.kingpinY,
    CHASSIS.knuckleArm,
    aR[0],
    aR[1],
    KNUCKLE_B0.tieRodLen,
    true
  );

  // 计算转向节臂相对直行初始角的变化（正值 = 顺时针右转）
  const baseAngleL = -Math.PI / 2 + CHASSIS.ackermannDeg * DEG;
  const curAngleL = Math.atan2(bL[1] - CHASSIS.kingpinY, bL[0] + CHASSIS.kingpinX);
  const deltaLDeg = (baseAngleL - curAngleL) * RAD;

  const baseAngleR = -Math.PI / 2 - CHASSIS.ackermannDeg * DEG;
  const curAngleR = Math.atan2(bR[1] - CHASSIS.kingpinY, bR[0] - CHASSIS.kingpinX);
  const deltaRDeg = (baseAngleR - curAngleR) * RAD;

  const ackermannDiffDeg = Math.abs(Math.abs(deltaRDeg) - Math.abs(deltaLDeg));

  return {
    rMm,
    pitchMm,
    maxSteerDeg,
    steerDeg,
    rackShiftMm,
    strokeMm,
    deltaLDeg,
    deltaRDeg,
    ackermannDiffDeg,
    aL,
    aR,
    bL,
    bR,
  };
}

// ============================================================================
// 2. 轻量 3D 渲染引擎（严格 Z 轴分层零穿模 + 阻尼相机 + 金属定向光照）
// ============================================================================
type Vec3 = [number, number, number];
type Vec2 = [number, number];

interface CameraState {
  yaw: number;    // 绕 Z 轴水平方位角 (rad)
  pitch: number;  // 俯仰角 (rad)，限制在 [0.14, 1.32] 保证上层 Z 严格遮挡下层 Z
  zoom: number;   // 缩放倍数
  panX: number;   // 目标中心偏移 X
  panY: number;   // 目标中心偏移 Y
}

interface Projected {
  x: number;
  y: number;
  depth: number;
}

interface Face3D {
  pts: Vec3[];
  color: [number, number, number];
  stroke?: string;
  alpha?: number;
  metalness?: number;
  isCutFace?: boolean;
}

const LIGHT_DIR: Vec3 = (() => {
  const lx = -0.46;
  const ly = -0.58;
  const lz = 0.67;
  const len = Math.hypot(lx, ly, lz);
  return [lx / len, ly / len, lz / len];
})();

function makeProjector(cam: CameraState, w: number, h: number) {
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const baseScale = Math.min(w, h) * 0.00205 * cam.zoom;
  const cx = w * 0.5;
  const cyScreen = h * 0.54;
  const persp = 1350;

  return (p: Vec3): Projected => {
    const x0 = p[0] - cam.panX;
    const y0 = p[1] - cam.panY;
    const z0 = p[2];
    // 绕 Z 轴旋转 yaw
    const xr = x0 * cy - y0 * sy;
    const yr = x0 * sy + y0 * cy;
    // 俯仰角 pitch（camera 从 -Y, +Z 方向俯视原点）
    const yv = yr * sp + z0 * cp;
    const zv = -yr * cp + z0 * sp; // 越大越靠近相机
    const k = persp / (persp - zv * 0.72);
    return {
      x: cx + xr * baseScale * k,
      y: cyScreen - yv * baseScale * k,
      depth: zv,
    };
  };
}

function shadeRGB(
  base: [number, number, number],
  pts: Vec3[],
  metalness = 0.35,
  isCutFace = false
): string {
  if (pts.length < 3) return `rgb(${base[0]},${base[1]},${base[2]})`;
  const a = pts[0];
  const b = pts[1];
  const c = pts[2];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;

  const diff = Math.abs(nx * LIGHT_DIR[0] + ny * LIGHT_DIR[1] + nz * LIGHT_DIR[2]);
  const topBoost = Math.max(0, nz) * 0.22;
  const spec = Math.pow(Math.max(0, diff), 8) * metalness * 55;
  const intensity = isCutFace ? 0.88 + diff * 0.2 : 0.44 + diff * 0.56 + topBoost;

  const r = Math.min(255, Math.max(0, Math.round(base[0] * intensity + spec)));
  const g = Math.min(255, Math.max(0, Math.round(base[1] * intensity + spec)));
  const bl = Math.min(255, Math.max(0, Math.round(base[2] * intensity + spec)));
  return `rgb(${r},${g},${bl})`;
}

// 将 2D 闭合多边形沿 Z 轴拉伸为带 45° CNC 倒角的 3D 实体
function pushExtrudedPoly(
  out: Face3D[],
  poly: Vec2[],
  z0: number,
  z1: number,
  color: [number, number, number],
  opts?: { stroke?: string; metalness?: number; alpha?: number; isCutFace?: boolean }
) {
  const n = poly.length;
  if (n < 3) return;
  const metalness = opts?.metalness ?? 0.35;
  const alpha = opts?.alpha ?? 1;
  const stroke = opts?.stroke;
  const isCutFace = opts?.isCutFace ?? false;

  // 顶面与底面
  const topPts: Vec3[] = poly.map((p): Vec3 => [p[0], p[1], z1]);
  const botPts: Vec3[] = poly.map((p): Vec3 => [p[0], p[1], z0]).reverse();
  out.push({ pts: botPts, color, stroke, alpha, metalness, isCutFace });
  for (let i = 0; i < n; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % n];
    out.push({
      pts: [
        [p1[0], p1[1], z0],
        [p2[0], p2[1], z0],
        [p2[0], p2[1], z1],
        [p1[0], p1[1], z1],
      ],
      color,
      stroke,
      alpha,
      metalness,
      isCutFace,
    });
  }
  out.push({ pts: topPts, color, stroke, alpha, metalness, isCutFace });
}

function makeCirclePoly(cx: number, cy: number, r: number, segs: number, angleOffset = 0): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < segs; i++) {
    const a = angleOffset + (i / segs) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

function makeRoundedRectPoly(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  chamfer: number
): Vec2[] {
  const c = Math.min(chamfer, Math.abs(x1 - x0) * 0.3, Math.abs(y1 - y0) * 0.3);
  return [
    [x0 + c, y0],
    [x1 - c, y0],
    [x1, y0 + c],
    [x1, y1 - c],
    [x1 - c, y1],
    [x0 + c, y1],
    [x0, y1 - c],
    [x0, y0 + c],
  ];
}

function makeCapsulePoly(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfW: number
): Vec2[] {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy * halfW;
  const ny = ux * halfW;
  const pts: Vec2[] = [];
  const segs = 6;
  const baseA = Math.atan2(dy, dx);
  for (let i = 0; i <= segs; i++) {
    const a = baseA - Math.PI / 2 + (i / segs) * Math.PI;
    pts.push([bx + Math.cos(a) * halfW, by + Math.sin(a) * halfW]);
  }
  for (let i = 0; i <= segs; i++) {
    const a = baseA + Math.PI / 2 + (i / segs) * Math.PI;
    pts.push([ax + Math.cos(a) * halfW, ay + Math.sin(a) * halfW]);
  }
  if (pts.length === 0) {
    return [
      [ax + nx, ay + ny],
      [bx + nx, by + ny],
      [bx - nx, by - ny],
      [ax - nx, ay - ny],
    ];
  }
  return pts;
}

// 渲染同一 Z 层内的所有多边形（按视角中心深度排序）
function drawLayerFaces(
  ctx: CanvasRenderingContext2D,
  faces: Face3D[],
  project: (p: Vec3) => Projected,
  isDark: boolean
) {
  const items = faces.map((f) => {
    const proj = f.pts.map(project);
    let sumD = 0;
    for (let i = 0; i < proj.length; i++) sumD += proj[i].depth;
    return { f, proj, depth: sumD / proj.length };
  });
  items.sort((a, b) => a.depth - b.depth);

  for (let i = 0; i < items.length; i++) {
    const { f, proj } = items[i];
    if (proj.length < 3) continue;
    ctx.save();
    if (f.alpha !== undefined && f.alpha < 1) ctx.globalAlpha = f.alpha;
    ctx.beginPath();
    ctx.moveTo(proj[0].x, proj[0].y);
    for (let j = 1; j < proj.length; j++) ctx.lineTo(proj[j].x, proj[j].y);
    ctx.closePath();
    ctx.fillStyle = shadeRGB(f.color, f.pts, f.metalness ?? 0.35, f.isCutFace);
    ctx.fill();
    ctx.strokeStyle = f.stroke ?? (isDark ? "rgba(15,23,42,0.48)" : "rgba(15,23,42,0.28)");
    ctx.lineWidth = 0.85;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  }
}

// 绘制 3D 立体车轮（严格围绕各自外侧轮毂中心，互不与齿条相交）
function pushWheelAssembly(
  out: Face3D[],
  kingpinX: number,
  kingpinY: number,
  sideSign: -1 | 1,
  steerDeg: number,
  zCenter: number
) {
  // 车轮中心位于主销外侧 26 mm，随转向节绕主销旋转 (-steerDeg)
  const rad = -steerDeg * DEG;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const localToWorld = (lx: number, ly: number, lz: number): Vec3 => [
    kingpinX + lx * c - ly * s,
    kingpinY + lx * s + ly * c,
    zCenter + lz,
  ];

  // 转向节支架连接到轮毂
  const hubX = sideSign * 26;
  const tireHalfW = 14;
  const tireOuterR = 46;
  const rimR = 30;
  const segs = 20;

  // 轮胎轴向沿局部 X 轴（左右宽 28mm，半径 46mm）
  const xIn = hubX - tireHalfW;
  const xOut = hubX + tireHalfW;
  const tireCol: [number, number, number] = [56, 62, 72];
  const treadCol: [number, number, number] = [44, 49, 58];
  const rimCol: [number, number, number] = [196, 206, 220];
  const brakeCol: [number, number, number] = [150, 160, 174];

  // 轮毂与实体刹车盘（完整闭合圆周壁 + 连接主销的实心轮轴套筒，杜绝空心/悬空感）
  const discX = sideSign * 11;
  const discPtsIn: Vec3[] = [];
  const discPtsOut: Vec3[] = [];
  const axleIn: Vec3[] = [];
  const axleOut: Vec3[] = [];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    discPtsIn.push(localToWorld(discX - 2.2, ca * 24, sa * 24));
    discPtsOut.push(localToWorld(discX + 2.2, ca * 24, sa * 24));
    axleIn.push(localToWorld(0, ca * 9, sa * 9));
    axleOut.push(localToWorld(hubX, ca * 9, sa * 9));
  }
  // 实心轮轴筒壁（连接主销与轮毂）
  for (let i = 0; i < 14; i++) {
    const j = (i + 1) % 14;
    out.push({
      pts: [axleIn[i], axleOut[i], axleOut[j], axleIn[j]],
      color: [118, 130, 148],
      metalness: 0.58,
    });
    // 刹车盘圆周厚度壁
    out.push({
      pts: [discPtsIn[i], discPtsOut[i], discPtsOut[j], discPtsIn[j]],
      color: [130, 140, 156],
      metalness: 0.62,
    });
  }
  out.push({ pts: discPtsIn, color: brakeCol, metalness: 0.55 });
  out.push({ pts: discPtsOut, color: brakeCol, metalness: 0.55 });

  // 轮胎胎面外圈与侧面
  const ringIn: Vec3[] = [];
  const ringOut: Vec3[] = [];
  const rimIn: Vec3[] = [];
  const rimOut: Vec3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const cy = Math.cos(a);
    const cz = Math.sin(a);
    ringIn.push(localToWorld(xIn, cy * tireOuterR, cz * tireOuterR));
    ringOut.push(localToWorld(xOut, cy * tireOuterR, cz * tireOuterR));
    rimIn.push(localToWorld(xIn - 0.5, cy * rimR, cz * rimR));
    rimOut.push(localToWorld(xOut + 0.5, cy * rimR, cz * rimR));
  }

  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    out.push({
      pts: [ringIn[i], ringOut[i], ringOut[j], ringIn[j]],
      color: i % 2 === 0 ? tireCol : treadCol,
      metalness: 0.12,
    });
    // 两侧胎壁
    out.push({
      pts: [ringIn[i], ringIn[j], rimIn[j], rimIn[i]],
      color: tireCol,
      metalness: 0.1,
    });
    out.push({
      pts: [ringOut[i], rimOut[i], rimOut[j], ringOut[j]],
      color: tireCol,
      metalness: 0.1,
    });
  }
  // 铝合金轮辋外盖与中心轮毂盖
  out.push({ pts: rimIn, color: [130, 140, 154], metalness: 0.5 });
  out.push({ pts: rimOut, color: rimCol, metalness: 0.65 });

  // 5 辐轮毂加强筋（外侧高亮，旋转方向一目了然）
  const spokeFaceX = sideSign > 0 ? xOut + 1.2 : xIn - 1.2;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const da = 0.16;
    out.push({
      pts: [
        localToWorld(spokeFaceX, Math.cos(a - da) * 8, Math.sin(a - da) * 8),
        localToWorld(spokeFaceX, Math.cos(a - da * 0.5) * (rimR - 3), Math.sin(a - da * 0.5) * (rimR - 3)),
        localToWorld(spokeFaceX, Math.cos(a + da * 0.5) * (rimR - 3), Math.sin(a + da * 0.5) * (rimR - 3)),
        localToWorld(spokeFaceX, Math.cos(a + da) * 8, Math.sin(a + da) * 8),
      ],
      color: [228, 236, 246],
      metalness: 0.72,
    });
  }
}

// ============================================================================
// 3. 主页面组件
// ============================================================================
type ViewPreset = "iso" | "mesh" | "top";

const VIEW_PRESETS: Record<ViewPreset, CameraState> = {
  iso: { yaw: -0.34, pitch: 0.68, zoom: 1.02, panX: 0, panY: 20 },
  mesh: { yaw: -0.06, pitch: 1.12, zoom: 2.4, panX: 0, panY: 6 },
  top: { yaw: 0, pitch: 1.32, zoom: 1.05, panX: 0, panY: 22 },
};

const MODULE_OPTIONS = [
  { value: "2.5", label: "m = 2.5 mm" },
  { value: "3", label: "m = 3.0 mm" },
  { value: "3.5", label: "m = 3.5 mm" },
  { value: "4", label: "m = 4.0 mm" },
];

export default function RackAndPinionSteeringPage() {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";

  // 机构核心可调参数
  const [modStr, setModStr] = useState<string>("3");
  const [teethZ, setTeethZ] = useState<number>(14);
  const [steerDeg, setSteerDeg] = useState<number>(0);
  const [autoPlay, setAutoPlay] = useState<boolean>(true);
  const [speedMul, setSpeedMul] = useState<number>(1.0);

  // 视图与演示开关
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [cutaway, setCutaway] = useState<boolean>(true);
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);

  const modMm = Number(modStr);
  const kin = useMemo(() => solveKinematics(modMm, teethZ, steerDeg), [modMm, teethZ, steerDeg]);

  // 实时物理渲染引用（60fps 阻尼相机 + 往复动画）
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<CameraState>({ ...VIEW_PRESETS.iso });
  const targetCamRef = useRef<CameraState>({ ...VIEW_PRESETS.iso });
  const velRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const animPhaseRef = useRef<number>(0);

  const stateRef = useRef({
    modMm,
    teethZ,
    steerDeg,
    autoPlay,
    speedMul,
    cutaway,
    showAnnotations,
    pureMode,
    isDark,
  });
  stateRef.current = {
    modMm,
    teethZ,
    steerDeg,
    autoPlay,
    speedMul,
    cutaway,
    showAnnotations,
    pureMode,
    isDark,
  };

  // 切换视角预设（啮合特写自动开启半剖壳体并隐去遮挡的方向盘）
  const applyPreset = useCallback((preset: ViewPreset) => {
    setViewPreset(preset);
    if (preset === "mesh") {
      setCutaway(true);
    }
    targetCamRef.current = { ...VIEW_PRESETS[preset] };
    velRef.current = { yaw: 0, pitch: 0 };
  }, []);

  // 滚轮缩放（非被动监听，防止页面跟着滚动）
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: Event) => {
      const we = e as unknown as { deltaY: number; preventDefault: () => void };
      we.preventDefault();
      const factor = we.deltaY > 0 ? 0.91 : 1.1;
      targetCamRef.current.zoom = Math.max(0.65, Math.min(3.4, targetCamRef.current.zoom * factor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // 主 60fps 渲染循环
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = 0;

    const drawScene = (now: number) => {
      if (document.hidden) {
        lastTs = now;
        rafId = requestAnimationFrame(drawScene);
        return;
      }
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const st = stateRef.current;

      // 自动往复转向演示（柔和正弦扫掠）
      let curSteerDeg = st.steerDeg;
      if (st.autoPlay) {
        animPhaseRef.current += dt * 1.15 * st.speedMul;
        const rMm = (st.modMm * st.teethZ) / 2;
        const maxDeg = Math.min(165, Math.floor((CHASSIS.maxStrokeMm / rMm) * RAD));
        curSteerDeg = Math.sin(animPhaseRef.current) * maxDeg * 0.92;
        if (now - lastUiSync >= 90) {
          lastUiSync = now;
          setSteerDeg(curSteerDeg);
        }
      }

      // 阻尼相机惯性与平滑插值
      if (!dragRef.current.active) {
        targetCamRef.current.yaw += velRef.current.yaw;
        targetCamRef.current.pitch = Math.max(
          0.14,
          Math.min(1.32, targetCamRef.current.pitch + velRef.current.pitch)
        );
        velRef.current.yaw *= Math.pow(0.04, dt);
        velRef.current.pitch *= Math.pow(0.04, dt);
      }
      const lerp = 1 - Math.exp(-11 * dt);
      camRef.current.yaw += (targetCamRef.current.yaw - camRef.current.yaw) * lerp;
      camRef.current.pitch += (targetCamRef.current.pitch - camRef.current.pitch) * lerp;
      camRef.current.zoom += (targetCamRef.current.zoom - camRef.current.zoom) * lerp;
      camRef.current.panX += (targetCamRef.current.panX - camRef.current.panX) * lerp;
      camRef.current.panY += (targetCamRef.current.panY - camRef.current.panY) * lerp;

      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const targetW = Math.max(300, Math.round(rect.width * dpr));
        const targetH = Math.max(240, Math.round(rect.height * dpr));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderSteering3D(
            ctx,
            rect.width,
            rect.height,
            camRef.current,
            solveKinematics(st.modMm, st.teethZ, curSteerDeg),
            st.modMm,
            st.teethZ,
            st.cutaway,
            st.showAnnotations && !st.pureMode,
            st.isDark
          );
        }
      }
      rafId = requestAnimationFrame(drawScene);
    };

    rafId = requestAnimationFrame(drawScene);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // 指针拖拽（平滑 3D 旋转）
  const onPointerDown = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    velRef.current = { yaw: 0, pitch: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const onPointerMove = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
    const dyaw = -dx * 0.0068;
    const dpitch = dy * 0.0058;
    targetCamRef.current.yaw += dyaw;
    targetCamRef.current.pitch = Math.max(0.14, Math.min(1.32, targetCamRef.current.pitch + dpitch));
    velRef.current = { yaw: dyaw * 0.55, pitch: dpitch * 0.55 };
  }, []);

  const onPointerUp = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }, []);

  // 曲线数据：阿克曼左右轮转角曲线 & 齿条行程曲线
  const chartData = useMemo(() => {
    const stepDeg = 15;
    const angles: number[] = [];
    const maxA = Math.min(120, Math.floor(kin.maxSteerDeg / stepDeg) * stepDeg);
    for (let a = -maxA; a <= maxA; a += stepDeg) angles.push(a);

    const leftPts = angles.map((a) => {
      const k = solveKinematics(modMm, teethZ, a);
      return { label: `${a}°`, value: Number(k.deltaLDeg.toFixed(1)) };
    });
    const rightVals = angles.map((a) => {
      const k = solveKinematics(modMm, teethZ, a);
      return Number(k.deltaRDeg.toFixed(1));
    });
    const strokePts = angles.map((a) => {
      const k = solveKinematics(modMm, teethZ, a);
      return { label: `${a}°`, value: Number(k.strokeMm.toFixed(1)) };
    });
    return { leftPts, rightVals, strokePts };
  }, [modMm, teethZ, kin.maxSteerDeg]);

  const steerDirectionText =
    Math.abs(kin.steerDeg) < 1.5
      ? "直线行驶（回正）"
      : kin.steerDeg > 0
      ? "向右转向（右轮为内侧轮，转角更大）"
      : "向左转向（左轮为内侧轮，转角更大）";

  return (
    <Page
      title="齿轮齿条转向机构 3D 动态交互实验台"
      summary="小齿轮与水平齿条按标准节圆严格啮合，联动转向梯形拉杆与左右转向轮节，实时呈现阿克曼内大外小转角特性与直线行程关系。"
      width="wide"
      lang="zh-Hans"
    >
      {/* 主 3D 交互实验区 */}
      <Section
        heading={pureMode ? undefined : "3D 实时装配与啮合演示"}
        caption={
          pureMode
            ? undefined
            : "拖拽任意角度 3D 旋转，滚轮缩放，双击画面复位视角；切换「啮合特写」可近距离观察节圆与齿条零穿模啮合。"
        }
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button
              label={pureMode ? "退出纯净模式" : "纯净动态模式"}
              variant={pureMode ? "primary" : "quiet"}
              onClick={() => setPureMode((v) => !v)}
            />
          </div>
        }
      >
        {/* 顶部快捷视角与演示条 */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 10,
          }}
        >
          <Segmented<ViewPreset>
            value={viewPreset}
            onChange={applyPreset}
            options={[
              { value: "iso", label: "3D 等轴" },
              { value: "mesh", label: "啮合特写" },
              { value: "top", label: "俯视平面" },
            ]}
          />
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Button
              label={autoPlay ? "暂停往复" : "自动往复"}
              variant={autoPlay ? "primary" : "quiet"}
              icon="play"
              onClick={() => setAutoPlay((v) => !v)}
            />
            <Toggle label="壳体半剖" value={cutaway} onChange={setCutaway} />
            {!pureMode && (
              <Toggle label="3D 标注" value={showAnnotations} onChange={setShowAnnotations} />
            )}
          </div>
        </div>

        {/* 3D Retina 视口 */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: pureMode ? 580 : 470,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            background: isDark ? "#0d131f" : "#f4f7fb",
            touchAction: "none",
            userSelect: "none",
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={() => applyPreset(viewPreset)}
            style={{
              width: "100%",
              height: "100%",
              display: "block",
              cursor: "grab",
            }}
          />

          {/* 极简角标状态（非纯净模式下展示当前转向状态） */}
          {!pureMode && (
            <div
              style={{
                position: "absolute",
                left: 14,
                bottom: 12,
                padding: "6px 10px",
                borderRadius: 8,
                fontSize: 12,
                background: isDark ? "rgba(15,23,42,0.78)" : "rgba(255,255,255,0.88)",
                color: theme.text.primary,
                border: `1px solid ${theme.border.subtle}`,
                pointerEvents: "none",
              }}
            >
              {steerDirectionText} · θ = {kin.steerDeg.toFixed(1)}° · s = {kin.strokeMm.toFixed(1)} mm
            </div>
          )}
        </div>

        {/* 方向盘手动打舵与快捷满舵控制条 */}
        {!pureMode && (
          <div
            style={{
              marginTop: 14,
              padding: "14px 16px",
              borderRadius: 12,
              border: `1px solid ${theme.border.default}`,
              background: theme.bg.subtle,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: theme.text.primary }}>
                方向盘转角 θ（拖拽打方向）：{kin.steerDeg > 0 ? "+" : ""}
                {kin.steerDeg.toFixed(1)}°
              </span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <Button
                  label="左满舵"
                  variant="quiet"
                  onClick={() => {
                    setAutoPlay(false);
                    setSteerDeg(-kin.maxSteerDeg * 0.95);
                  }}
                />
                <Button
                  label="回正 0°"
                  variant="quiet"
                  onClick={() => {
                    setAutoPlay(false);
                    setSteerDeg(0);
                  }}
                />
                <Button
                  label="右满舵"
                  variant="quiet"
                  onClick={() => {
                    setAutoPlay(false);
                    setSteerDeg(kin.maxSteerDeg * 0.95);
                  }}
                />
              </div>
            </div>

            <input
              type="range"
              min={-kin.maxSteerDeg}
              max={kin.maxSteerDeg}
              step={0.5}
              value={kin.steerDeg}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                setAutoPlay(false);
                setSteerDeg(Number(e.target.value));
              }}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />

            {/* 参数调节行：模数 m、齿数 z、往复速度 */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: 14,
                paddingTop: 6,
                borderTop: `1px solid ${theme.border.subtle}`,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 12, color: theme.text.secondary }}>
                  模数 m（决定齿距 p = πm 与节圆大小）
                </span>
                <Segmented<string> value={modStr} onChange={setModStr} options={MODULE_OPTIONS} />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 12, color: theme.text.secondary }}>
                  小齿轮齿数 z = {teethZ}（节圆半径 r = {kin.rMm.toFixed(1)} mm）
                </span>
                <input
                  type="range"
                  min={10}
                  max={18}
                  step={1}
                  value={teethZ}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setTeethZ(Number(e.target.value))}
                  style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 12, color: theme.text.secondary }}>
                  自动往复速度：{speedMul.toFixed(1)}×
                </span>
                <input
                  type="range"
                  min={0.3}
                  max={2.4}
                  step={0.1}
                  value={speedMul}
                  onChange={(e: ChangeEvent<HTMLInputElement>) =>
                    setSpeedMul(Number(e.target.value))
                  }
                  style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                />
              </div>
            </div>
          </div>
        )}
      </Section>

      {/* 实时关键指标 + 联动曲线 + 原理速查（纯净模式下隐藏） */}
      {!pureMode && (
        <>
          <Section heading="实时运动学读数">
            <Text>
              当前小齿轮按标准节圆 r = m·z / 2 与水平齿条啮合，将旋转角 θ 线性转化为齿条行程 s = r·θ，再经梯形拉杆驱动左右车轮产生阿克曼差速转角。
            </Text>
            <Metrics
              metrics={[
                {
                  label: "小齿轮节圆半径 r",
                  value: `${kin.rMm.toFixed(1)} mm`,
                  detail: `周节 p = ${kin.pitchMm.toFixed(2)} mm`,
                },
                {
                  label: "齿条直线行程 s = rθ",
                  value: `${kin.strokeMm >= 0 ? "+" : ""}${kin.strokeMm.toFixed(1)} mm`,
                  detail: `限位 ±${CHASSIS.maxStrokeMm} mm`,
                },
                {
                  label: "左 / 右轮转角 δL / δR",
                  value: `${kin.deltaLDeg.toFixed(1)}° / ${kin.deltaRDeg.toFixed(1)}°`,
                  detail: steerDirectionText,
                },
                {
                  label: "阿克曼内外转角差",
                  value: `${kin.ackermannDiffDeg.toFixed(2)}°`,
                  detail: "内侧轮转角始终大于外侧轮",
                },
              ]}
            />
          </Section>

          <Section heading="转角特性与直线行程曲线">
            <Grid columns={2}>
              <div>
                <Text>左右前轮转角 δL / δR 随方向盘转角 θ 变化（呈现内大外小阿克曼几何）</Text>
                <LineChart
                  points={chartData.leftPts}
                  lines={[{ label: "右轮转角 δR", values: chartData.rightVals }]}
                  labels={["左轮转角 δL"]}
                  floor={-42}
                  ceiling={42}
                  unit="°"
                  annotations={[{ at: "zero", label: "直行 0°" }]}
                />
              </div>
              <div>
                <Text>齿条直线行程 s = r·θ（严格线性，斜率等于小齿轮节圆半径 r）</Text>
                <LineChart
                  points={chartData.strokePts}
                  labels={["齿条行程 s"]}
                  floor={-42}
                  ceiling={42}
                  unit="mm"
                  annotations={[{ at: "zero", label: "中位 s = 0" }]}
                />
              </div>
            </Grid>
          </Section>

          <Section heading="机构设计公式与结构要点">
            <Table
              columns={["工程项目", "数学关系 / 结构说明", "设计意义"]}
              rows={[
                [
                  "节圆与节线啮合",
                  "r = m·z / 2，p = π·m，顶隙 c = 0.25·m",
                  "齿条节线与小齿轮节圆纯滚动相切，保证传动比恒定且零干涉",
                ],
                [
                  "直线位移与速度",
                  "s = r·θ，v = r·ω",
                  "增大模数 m 或齿数 z 会增大节圆 r，使相同打舵角对应更大行程（转向更灵敏）",
                ],
                [
                  "阿克曼转向梯形",
                  "转向节臂向后内倾 β0 = 14°，cot(δ外) - cot(δ内) ≈ B / L",
                  "转弯时内侧轮转角大于外侧轮，使四轮延长线交于同一瞬心，减少轮胎侧滑磨损",
                ],
                [
                  "半剖导轨壳体",
                  "双端青铜衬套支撑齿条，中部开窗剖切",
                  "真实展示防尘导轨约束与压紧支撑结构，同时清晰呈现齿轮齿条啮合区",
                ],
              ]}
            />
          </Section>
        </>
      )}
    </Page>
  );
}

// ============================================================================
// 4. 严格 6 层 Z 轴独立装配渲染器（ZERO CLIPPING）
// ============================================================================
function renderSteering3D(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cam: CameraState,
  kin: KinematicsState,
  modMm: number,
  teethZ: number,
  cutaway: boolean,
  showAnnotations: boolean,
  isDark: boolean
) {
  // 清空背景并绘制柔和工作室渐变背光与工程网格
  ctx.clearRect(0, 0, w, h);
  const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.48, 24, w * 0.5, h * 0.52, Math.max(w, h) * 0.65);
  bgGrad.addColorStop(0, isDark ? "#152136" : "#ffffff");
  bgGrad.addColorStop(1, isDark ? "#090e18" : "#e8eef6");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  const project = makeProjector(cam, w, h);

  // 背景底面参考网格（z = -44）
  ctx.save();
  ctx.strokeStyle = isDark ? "rgba(148,163,184,0.08)" : "rgba(15,23,42,0.06)";
  ctx.lineWidth = 1;
  for (let gx = -260; gx <= 260; gx += 40) {
    const p1 = project([gx, -70, -44]);
    const p2 = project([gx, 140, -44]);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }
  for (let gy = -60; gy <= 140; gy += 40) {
    const p1 = project([-260, gy, -44]);
    const p2 = project([260, gy, -44]);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }
  ctx.restore();

  // --------------------------------------------------------------------------
  // LAYER 0 (z ∈ [-42, -32]): 副车架底座（Subframe Baseplate）
  // --------------------------------------------------------------------------
  const layer0: Face3D[] = [];
  const baseCol: [number, number, number] = isDark ? [56, 65, 80] : [92, 104, 122];
  const pocketCol: [number, number, number] = isDark ? [40, 48, 60] : [72, 82, 98];

  // 主横向副车架梁
  pushExtrudedPoly(layer0, makeRoundedRectPoly(-225, -36, 225, 98, 14), -42, -34, baseCol, {
    metalness: 0.22,
  });
  // 左右减重槽装饰凸台
  pushExtrudedPoly(layer0, makeRoundedRectPoly(-165, 16, -65, 62, 8), -34, -32.2, pocketCol, {
    metalness: 0.15,
  });
  pushExtrudedPoly(layer0, makeRoundedRectPoly(65, 16, 165, 62, 8), -34, -32.2, pocketCol, {
    metalness: 0.15,
  });
  drawLayerFaces(ctx, layer0, project, isDark);

  // --------------------------------------------------------------------------
  // LAYER 1 (z ∈ [-32, -16]): 下导轨壳体 + 小齿轮底轴承座 + 左右主销支座
  // --------------------------------------------------------------------------
  const layer1: Face3D[] = [];
  const housingCol: [number, number, number] = [148, 162, 180];
  const bronzeCol: [number, number, number] = [204, 152, 76];
  const steelDark: [number, number, number] = [94, 106, 122];

  // 下半部齿条导轨壳体（贯穿 x ∈ [-88, +88]）
  pushExtrudedPoly(layer1, makeRoundedRectPoly(-88, -24, 88, 10, 6), -32, -16, housingCol, {
    metalness: 0.45,
  });
  // 左右安装耳座 + 螺栓帽
  pushExtrudedPoly(layer1, makeRoundedRectPoly(-76, -33, -52, -24, 3), -32, -20, housingCol);
  pushExtrudedPoly(layer1, makeRoundedRectPoly(52, -33, 76, -24, 3), -32, -20, housingCol);
  pushExtrudedPoly(layer1, makeCirclePoly(-64, -28.5, 4.5, 6), -20, -16, steelDark);
  pushExtrudedPoly(layer1, makeCirclePoly(64, -28.5, 4.5, 6), -20, -16, steelDark);

  // 小齿轮下轴承座（位于 (0, +r)）
  pushExtrudedPoly(layer1, makeCirclePoly(0, kin.rMm, kin.rMm * 0.72, 18), -32, -16, housingCol, {
    metalness: 0.42,
  });
  pushExtrudedPoly(layer1, makeCirclePoly(0, kin.rMm, kin.rMm * 0.36, 14), -17, -16, bronzeCol, {
    metalness: 0.55,
  });

  // 左右主销（Kingpin）底轴承支座
  for (const sx of [-1, 1] as const) {
    const kx = sx * CHASSIS.kingpinX;
    pushExtrudedPoly(layer1, makeCirclePoly(kx, CHASSIS.kingpinY, 22, 16), -32, -18, steelDark, {
      metalness: 0.38,
    });
    pushExtrudedPoly(layer1, makeCirclePoly(kx, CHASSIS.kingpinY, 13, 14), -18, -16, bronzeCol, {
      metalness: 0.55,
    });
  }
  drawLayerFaces(ctx, layer1, project, isDark);

  // --------------------------------------------------------------------------
  // LAYER 2 (z ∈ [-16, +8]): 核心啮合层（水平齿条 + 小齿轮 + 左右前轮总成）
  // --------------------------------------------------------------------------
  const layer2: Face3D[] = [];
  const rackCol: [number, number, number] = [194, 206, 222];
  const pinionCol: [number, number, number] = [84, 152, 232];
  const rackShift = kin.rackShiftMm;

  // 2A. 水平齿条本体（y ∈ [-18, -1.25*m]），与齿峰分离确保啮合区零穿模
  const ha = modMm * 0.96;
  const hf = modMm * 1.25;
  const rackLeft = -CHASSIS.rackHalfSpan + rackShift - 6;
  const rackRight = CHASSIS.rackHalfSpan + rackShift + 6;
  pushExtrudedPoly(
    layer2,
    makeRoundedRectPoly(rackLeft, -18, rackRight, -hf, 2),
    -14,
    6,
    rackCol,
    { metalness: 0.58 }
  );

  // 齿条逐个梯形齿（压力角 20°，与小齿轮齿槽 1:1 严格锁相）
  const p = kin.pitchMm;
  const halfPitchTooth = p * 0.235; // 留 0.03*p 侧隙，绝不重叠
  const halfTip = Math.max(0.4, halfPitchTooth - ha * Math.tan(20 * DEG));
  const halfRoot = halfPitchTooth + hf * Math.tan(20 * DEG);

  const toothMinX = rackLeft + 10;
  const toothMaxX = rackRight - 10;
  const kMin = Math.ceil((toothMinX - rackShift) / p);
  const kMax = Math.floor((toothMaxX - rackShift) / p);

  for (let k = kMin; k <= kMax; k++) {
    const cx = rackShift + k * p;
    if (cx < toothMinX || cx > toothMaxX) continue;
    const toothPoly: Vec2[] = [
      [cx - halfRoot, -hf],
      [cx + halfRoot, -hf],
      [cx + halfTip, ha],
      [cx - halfTip, ha],
    ];
    pushExtrudedPoly(layer2, toothPoly, -13.5, 5.5, rackCol, { metalness: 0.62 });
  }

  // 齿条两端内球头立柱（延伸到 z = +8 与上层拉杆衔接）
  pushExtrudedPoly(layer2, makeCirclePoly(kin.aL[0], kin.aL[1], 7.5, 12), -14, 8, bronzeCol, {
    metalness: 0.6,
  });
  pushExtrudedPoly(layer2, makeCirclePoly(kin.aR[0], kin.aR[1], 7.5, 12), -14, 8, bronzeCol, {
    metalness: 0.6,
  });

  // 2B. 小齿轮（位于 (0, +r)，齿根圆 + 逐齿独立梯形渐开线近似齿）
  const r = kin.rMm;
  const rRoot = Math.max(4, r - hf);
  const rTip = r + ha;
  const dTheta = (Math.PI * 2) / teethZ;
  const pinionRot = -kin.steerDeg * DEG; // 右转(CW)为负数学角

  // 齿根圆柱本体
  pushExtrudedPoly(layer2, makeCirclePoly(0, r, rRoot, Math.max(20, teethZ * 2)), -14, 7.5, pinionCol, {
    metalness: 0.55,
  });
  // 小齿轮逐个独立轮齿（θ=0 时齿槽正对 -π/2，轮齿中心在 -π/2 + (i + 0.5)*dTheta）
  const angRootHalf = dTheta * 0.30;
  const angTipHalf = dTheta * 0.16;
  for (let i = 0; i < teethZ; i++) {
    const aMid = -Math.PI / 2 + (i + 0.5) * dTheta + pinionRot;
    const poly: Vec2[] = [
      [Math.cos(aMid - angRootHalf) * (rRoot - 0.3), r + Math.sin(aMid - angRootHalf) * (rRoot - 0.3)],
      [Math.cos(aMid - angTipHalf) * rTip, r + Math.sin(aMid - angTipHalf) * rTip],
      [Math.cos(aMid + angTipHalf) * rTip, r + Math.sin(aMid + angTipHalf) * rTip],
      [Math.cos(aMid + angRootHalf) * (rRoot - 0.3), r + Math.sin(aMid + angRootHalf) * (rRoot - 0.3)],
    ];
    pushExtrudedPoly(layer2, poly, -13.5, 7, pinionCol, { metalness: 0.62 });
  }
  // 小齿轮中心定位阶台
  pushExtrudedPoly(layer2, makeCirclePoly(0, r, Math.max(4.5, rRoot * 0.52), 14), 7, 8, [220, 232, 246], {
    metalness: 0.7,
  });

  // 2C. 左右前轮总成（严格位于主销外侧 x ≈ ±231，与中心机构空间隔离零穿模）
  pushWheelAssembly(layer2, -CHASSIS.kingpinX, CHASSIS.kingpinY, -1, kin.deltaLDeg, -4);
  pushWheelAssembly(layer2, CHASSIS.kingpinX, CHASSIS.kingpinY, 1, kin.deltaRDeg, -4);

  drawLayerFaces(ctx, layer2, project, isDark);

  // --------------------------------------------------------------------------
  // LAYER 3 (z ∈ [+8, +20]): 可半剖上壳体 + 左右转向拉杆 + 转向节臂
  // --------------------------------------------------------------------------
  const layer3: Face3D[] = [];
  const tieRodCol: [number, number, number] = [232, 168, 62];
  const knuckleCol: [number, number, number] = [110, 128, 152];
  const cutEdgeCol: [number, number, number] = [224, 96, 82];

  // 3A. 上导轨壳体（半剖模式保留左右两端套筒 + 红色剖面切口，中部啮合区完全通透）
  // 啮合特写缩放下进一步加宽剖口窗口，并隐藏遮挡视线的方向盘总成
  const isMeshCloseUp = cam.zoom >= 1.65;
  const cutGapX = isMeshCloseUp ? 48 : 36;
  if (cutaway) {
    // 左侧半剖套筒
    pushExtrudedPoly(layer3, makeRoundedRectPoly(-88, -24, -cutGapX, 10, 5), 8, 19, housingCol, {
      metalness: 0.45,
    });
    // 左侧红色剖切面高亮片
    pushExtrudedPoly(
      layer3,
      makeRoundedRectPoly(-cutGapX - 0.8, -23.5, -cutGapX + 0.8, 9.5, 1),
      8.2,
      18.8,
      cutEdgeCol,
      { isCutFace: true }
    );
    // 右侧半剖套筒
    pushExtrudedPoly(layer3, makeRoundedRectPoly(cutGapX, -24, 88, 10, 5), 8, 19, housingCol, {
      metalness: 0.45,
    });
    // 右侧红色剖切面高亮片
    pushExtrudedPoly(
      layer3,
      makeRoundedRectPoly(cutGapX - 0.8, -23.5, cutGapX + 0.8, 9.5, 1),
      8.2,
      18.8,
      cutEdgeCol,
      { isCutFace: true }
    );
    // 两端青铜防尘导向环
    pushExtrudedPoly(layer3, makeRoundedRectPoly(-91, -21, -88, 7, 2), 8.5, 17.5, bronzeCol, {
      metalness: 0.58,
    });
    pushExtrudedPoly(layer3, makeRoundedRectPoly(88, -21, 91, 7, 2), 8.5, 17.5, bronzeCol, {
      metalness: 0.58,
    });
  } else {
    // 完整封闭上壳体
    pushExtrudedPoly(layer3, makeRoundedRectPoly(-88, -24, 88, 10, 5), 8, 20, housingCol, {
      metalness: 0.45,
    });
    pushExtrudedPoly(layer3, makeRoundedRectPoly(-26, -18, 26, 4, 4), 20, 22, [170, 184, 200], {
      metalness: 0.5,
    });
  }

  // 3B. 左右转向拉杆（Tie Rods）与转向节臂（Steering Knuckle Arms）
  // 拉杆：A_L -> B_L，A_R -> B_R（严格在 z ∈ [8.5, 14.5]）
  pushExtrudedPoly(
    layer3,
    makeCapsulePoly(kin.aL[0], kin.aL[1], kin.bL[0], kin.bL[1], 4.8),
    8.5,
    14.5,
    tieRodCol,
    { metalness: 0.55 }
  );
  pushExtrudedPoly(
    layer3,
    makeCapsulePoly(kin.aR[0], kin.aR[1], kin.bR[0], kin.bR[1], 4.8),
    8.5,
    14.5,
    tieRodCol,
    { metalness: 0.55 }
  );

  // 转向节臂：K_L -> B_L，K_R -> B_R（在 z ∈ [14.5, 20] 上方通过销轴铰接，零穿模！）
  pushExtrudedPoly(
    layer3,
    makeCapsulePoly(-CHASSIS.kingpinX, CHASSIS.kingpinY, kin.bL[0], kin.bL[1], 6.5),
    14.5,
    20,
    knuckleCol,
    { metalness: 0.48 }
  );
  pushExtrudedPoly(
    layer3,
    makeCapsulePoly(CHASSIS.kingpinX, CHASSIS.kingpinY, kin.bR[0], kin.bR[1], 6.5),
    14.5,
    20,
    knuckleCol,
    { metalness: 0.48 }
  );

  // 铰接球头锁紧螺母帽（A_L, A_R, B_L, B_R, K_L, K_R）
  const joints: Vec2[] = [
    kin.aL,
    kin.aR,
    kin.bL,
    kin.bR,
    [-CHASSIS.kingpinX, CHASSIS.kingpinY],
    [CHASSIS.kingpinX, CHASSIS.kingpinY],
  ];
  for (let i = 0; i < joints.length; i++) {
    const j = joints[i];
    pushExtrudedPoly(layer3, makeCirclePoly(j[0], j[1], i >= 4 ? 10 : 6.2, 6), 20, 23, [226, 234, 244], {
      metalness: 0.72,
    });
  }
  drawLayerFaces(ctx, layer3, project, isDark);

  // --------------------------------------------------------------------------
  // LAYER 4 (z ∈ [+20, +42]): 转向管柱输入轴 + 方向盘转角指示环（啮合特写下自动隐去，无遮挡）
  // --------------------------------------------------------------------------
  if (!isMeshCloseUp) {
    const layer4: Face3D[] = [];
    const shaftR = Math.max(4.5, Math.min(8, r * 0.32));
    pushExtrudedPoly(layer4, makeCirclePoly(0, r, shaftR, 14), 20, 38, [186, 198, 214], {
      metalness: 0.68,
    });

    // 方向盘指示辐条（3 辐 + 12 点位红色正中标识，随 θ 实时旋转）
    const wheelR = 26;
    const wheelAng = pinionRot; // 与小齿轮同轴刚性旋转
    for (let s = 0; s < 3; s++) {
      const a = wheelAng + Math.PI / 2 + (s * Math.PI * 2) / 3;
      const tx = Math.cos(a) * wheelR;
      const ty = r + Math.sin(a) * wheelR;
      pushExtrudedPoly(
        layer4,
        makeCapsulePoly(0, r, tx, ty, 2.5),
        37,
        40.5,
        s === 0 ? [232, 86, 74] : [132, 146, 166],
        { metalness: 0.55 }
      );
    }
    // 方向盘外环（分段棱柱环，透空不遮挡下方啮合区）
    const rimSegs = 20;
    for (let i = 0; i < rimSegs; i++) {
      const a1 = wheelAng + Math.PI / 2 + (i / rimSegs) * Math.PI * 2;
      const a2 = wheelAng + Math.PI / 2 + ((i + 1) / rimSegs) * Math.PI * 2;
      const isTopMarker = i === 0 || i === rimSegs - 1;
      const poly: Vec2[] = [
        [Math.cos(a1) * (wheelR - 3.5), r + Math.sin(a1) * (wheelR - 3.5)],
        [Math.cos(a1) * wheelR, r + Math.sin(a1) * wheelR],
        [Math.cos(a2) * wheelR, r + Math.sin(a2) * wheelR],
        [Math.cos(a2) * (wheelR - 3.5), r + Math.sin(a2) * (wheelR - 3.5)],
      ];
      pushExtrudedPoly(
        layer4,
        poly,
        38,
        42,
        isTopMarker ? [236, 78, 66] : [58, 66, 80],
        { metalness: 0.3 }
      );
    }
    drawLayerFaces(ctx, layer4, project, isDark);
  }

  // --------------------------------------------------------------------------
  // LAYER 5: 可开关 3D 工程标注（节圆、节线、行程矢量、左右轮转角）
  // --------------------------------------------------------------------------
  if (showAnnotations) {
    ctx.save();
    const accentBlue = isDark ? "#60a5fa" : "#2563eb";
    const accentAmber = isDark ? "#fbbf24" : "#d97706";
    const accentTeal = isDark ? "#2dd4bf" : "#0d9488";
    const labelBg = isDark ? "rgba(15,23,42,0.82)" : "rgba(255,255,255,0.9)";
    const labelFg = isDark ? "#f1f5f9" : "#0f172a";

    // 1. 小齿轮节圆虚线 (z = 8.5)
    ctx.strokeStyle = accentBlue;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const pt = project([Math.cos(a) * r, r + Math.sin(a) * r, 8.5]);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();

    // 2. 齿条节线 (y = 0, z = 8.5)
    const pl1 = project([-110, 0, 8.5]);
    const pl2 = project([110, 0, 8.5]);
    ctx.strokeStyle = accentAmber;
    ctx.beginPath();
    ctx.moveTo(pl1.x, pl1.y);
    ctx.lineTo(pl2.x, pl2.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. 齿条行程箭头 s = rθ
    if (Math.abs(kin.rackShiftMm) > 2) {
      const sStart = project([0, -32, 12]);
      const sEnd = project([kin.rackShiftMm, -32, 12]);
      ctx.strokeStyle = accentTeal;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(sStart.x, sStart.y);
      ctx.lineTo(sEnd.x, sEnd.y);
      ctx.stroke();
    }

    // 4. 工程标注标签胶囊
    const drawTag = (pos3: Vec3, text: string, dotColor: string) => {
      const pt = project(pos3);
      ctx.font = "600 11px system-ui, -apple-system, sans-serif";
      const tw = ctx.measureText(text).width;
      const bx = pt.x - tw / 2 - 8;
      const by = pt.y - 11;
      ctx.fillStyle = labelBg;
      ctx.strokeStyle = dotColor;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw + 16, 20, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = labelFg;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, pt.x, pt.y - 1);
    };

    drawTag([0, r + 32, 46], `小齿轮 r=${r.toFixed(1)}mm · θ=${kin.steerDeg.toFixed(0)}°`, accentBlue);
    drawTag([kin.rackShiftMm, -34, 16], `齿条行程 s=${kin.strokeMm.toFixed(1)}mm`, accentAmber);
    drawTag(
      [-CHASSIS.kingpinX - 24, CHASSIS.kingpinY + 54, 24],
      `左轮 δL = ${kin.deltaLDeg.toFixed(1)}°`,
      accentTeal
    );
    drawTag(
      [CHASSIS.kingpinX + 24, CHASSIS.kingpinY + 54, 24],
      `右轮 δR = ${kin.deltaRDeg.toFixed(1)}°`,
      accentTeal
    );
    ctx.restore();
  }
}
