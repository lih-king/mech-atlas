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
import { drawStudioBackdrop, drawStudioCallout, fillAndSealFace, shadeStudioMetal } from "../render3d";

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
  const baseScale = Math.min(w, h) * 0.00212 * cam.zoom;
  const cx = w * 0.5;
  const cyScreen = h * 0.55;
  const persp = 1400;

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
  isCutFace = false,
  isDark = false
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

  if (isCutFace) {
    const diff = Math.abs(nx * LIGHT_DIR[0] + ny * LIGHT_DIR[1] + nz * LIGHT_DIR[2]);
    const k = 0.88 + diff * 0.18;
    return `rgb(${Math.min(255, Math.round(base[0] * k))},${Math.min(255, Math.round(base[1] * k))},${Math.min(255, Math.round(base[2] * k))})`;
  }
  return shadeStudioMetal(base, nx, ny, Math.abs(nz) + 0.18, metalness, isDark);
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
    const fill = shadeRGB(f.color, f.pts, f.metalness ?? 0.35, f.isCutFace, isDark);
    const stroke = f.stroke ?? (isDark ? "rgba(15,23,42,0.28)" : "rgba(15,23,42,0.14)");
    fillAndSealFace(ctx, fill, stroke, 0.65);
    ctx.restore();
  }
}

// 构造单个标准 20° 渐开线小齿轮轮齿（齿廓点沿逆时针排列，与 20° 齿条严格共轭啮合）
function makeInvoluteToothPoly(
  cx: number,
  cy: number,
  rPitch: number,
  rRoot: number,
  rTip: number,
  aMid: number,
  teethZ: number
): Vec2[] {
  const alpha0 = 20 * DEG;
  const rBase = rPitch * Math.cos(alpha0);
  const invAlpha0 = Math.tan(alpha0) - alpha0;
  // 留极微小侧隙 0.015 防止视觉重叠
  const halfPitchAng = (Math.PI / (2 * teethZ)) * 0.96;
  const halfBaseAng = halfPitchAng + invAlpha0;

  const sampleFlank = (sign: -1 | 1): Vec2[] => {
    const pts: Vec2[] = [];
    const rStart = Math.max(rBase, rRoot);
    const steps = 4;
    if (rRoot < rBase - 0.15) {
      const aRoot = aMid + sign * (halfBaseAng + 0.035);
      pts.push([cx + Math.cos(aRoot) * (rRoot - 0.25), cy + Math.sin(aRoot) * (rRoot - 0.25)]);
    }
    for (let s = 0; s <= steps; s++) {
      const rk = rStart + ((rTip - rStart) * s) / steps;
      const cosA = Math.min(1, rBase / Math.max(rBase, rk));
      const ak = Math.acos(cosA);
      const invAk = Math.tan(ak) - ak;
      const phi = aMid + sign * (halfBaseAng - invAk);
      pts.push([cx + Math.cos(phi) * rk, cy + Math.sin(phi) * rk]);
    }
    return pts;
  };

  const rightFlank = sampleFlank(-1);
  const leftFlank = sampleFlank(1).reverse();
  return [...rightFlank, ...leftFlank];
}

// 构造随齿条伸缩的 3D 橡胶波纹防尘套（左右对称，外径包覆推杆，零穿模）
function pushRackBellows(
  out: Face3D[],
  xFixed: number,
  xMoving: number,
  yCenter: number,
  zCenter: number,
  isDark: boolean
) {
  const x0 = Math.min(xFixed, xMoving);
  const x1 = Math.max(xFixed, xMoving);
  const span = x1 - x0;
  if (span < 10) return;
  const pleats = 6;
  const segs = 16;
  const rCrest = 11.8;
  const rValley = 8.4;
  const colCrest: [number, number, number] = isDark ? [68, 78, 94] : [74, 84, 98];
  const colValley: [number, number, number] = isDark ? [42, 50, 62] : [50, 58, 70];

  const rings: { x: number; r: number }[] = [];
  const totalStations = pleats * 2;
  for (let s = 0; s <= totalStations; s++) {
    const t = s / totalStations;
    rings.push({
      x: x0 + span * t,
      r: s % 2 === 1 ? rCrest : rValley,
    });
  }

  for (let s = 0; s < rings.length - 1; s++) {
    const a = rings[s];
    const b = rings[s + 1];
    const col = s % 2 === 0 ? colCrest : colValley;
    for (let i = 0; i < segs; i++) {
      const th1 = (i / segs) * Math.PI * 2;
      const th2 = ((i + 1) / segs) * Math.PI * 2;
      const c1 = Math.cos(th1);
      const s1 = Math.sin(th1);
      const c2 = Math.cos(th2);
      const s2 = Math.sin(th2);
      out.push({
        pts: [
          [a.x, yCenter + c1 * a.r, zCenter + s1 * a.r],
          [b.x, yCenter + c1 * b.r, zCenter + s1 * b.r],
          [b.x, yCenter + c2 * b.r, zCenter + s2 * b.r],
          [a.x, yCenter + c2 * a.r, zCenter + s2 * a.r],
        ],
        color: col,
        metalness: 0.16,
      });
    }
  }
}

// 丝滑自动打舵周期函数（带两端满舵短暂停顿，让阿克曼内外轮差角与回正过渡清晰可读）
// 输入 phase ∈ [0, 2π)，输出归一化舵角 ∈ [-1, 1] 与无量纲速度导数
function evalSteeringWave(phase: number): { norm: number; vel: number } {
  const twoPi = Math.PI * 2;
  const u = (((phase % twoPi) + twoPi) % twoPi) / twoPi; // [0, 1)
  // 0.00..0.19: 0 -> +1
  // 0.19..0.28: +1 (右满舵微停顿)
  // 0.28..0.69: +1 -> -1 (平滑反打左满舵)
  // 0.69..0.78: -1 (左满舵微停顿)
  // 0.78..1.00: -1 -> 0 (平滑回正)
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const dSmooth = (t: number) => 6 * t * (1 - t);

  if (u < 0.19) {
    const t = u / 0.19;
    return { norm: smooth(t), vel: dSmooth(t) / 0.19 };
  }
  if (u < 0.28) {
    return { norm: 1, vel: 0 };
  }
  if (u < 0.69) {
    const t = (u - 0.28) / 0.41;
    return { norm: 1 - 2 * smooth(t), vel: (-2 * dSmooth(t)) / 0.41 };
  }
  if (u < 0.78) {
    return { norm: -1, vel: 0 };
  }
  const t = (u - 0.78) / 0.22;
  return { norm: -1 + smooth(t), vel: dSmooth(t) / 0.22 };
}

// 从当前归一化舵角反推最接近的周期相位，确保暂停→续播零瞬移
function phaseFromSteerNorm(norm: number): number {
  const clamped = Math.max(-1, Math.min(1, norm));
  const twoPi = Math.PI * 2;
  // 映射到 [0.30, 0.68] 或 [0, 0.18] 的单调区间，简单二分反解
  if (clamped >= 0) {
    let lo = 0;
    let hi = 0.18;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      if (evalSteeringWave(mid * twoPi).norm < clamped) lo = mid;
      else hi = mid;
    }
    return ((lo + hi) * 0.5) * twoPi;
  }
  let lo = 0.3;
  let hi = 0.68;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) * 0.5;
    if (evalSteeringWave(mid * twoPi).norm > clamped) lo = mid;
    else hi = mid;
  }
  return ((lo + hi) * 0.5) * twoPi;
}

// 绘制 3D 立体车轮（严格位于主销外侧净空区：转向节套筒套在主销上，轮轴外伸至 hubX=±42，全程零穿模）
function pushWheelAssembly(
  out: Face3D[],
  kingpinX: number,
  kingpinY: number,
  sideSign: -1 | 1,
  steerDeg: number,
  zCenter: number,
  spinRad = 0
) {
  // 随转向节绕主销中心 (kingpinX, kingpinY) 旋转 (-steerDeg)
  const rad = -steerDeg * DEG;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const localToWorld = (lx: number, ly: number, lz: number): Vec3 => [
    kingpinX + lx * c - ly * s,
    kingpinY + lx * s + ly * c,
    zCenter + lz,
  ];

  // 严格几何净空：主销轴承座最大半径 15mm，轮胎内侧位于 |lx| = 42 - 13 = 29mm（净空 14mm），永不碰撞！
  const hubX = sideSign * 42;
  const tireHalfW = 13;
  const tireOuterR = 42;
  const rimR = 27;
  const segs = 32;
  const discSegs = 24;

  // 0. 固定主销底轴承圆柱（R=15mm）+ 青铜立柱轴套（R=9.5mm）——放进同侧深度体一起精确排序
  const baseFlangeSegs = 20;
  const pushFixedCyl = (rCyl: number, z0: number, z1: number, col: [number, number, number], metal: number) => {
    const bot: Vec3[] = [];
    const top: Vec3[] = [];
    for (let i = 0; i < baseFlangeSegs; i++) {
      const a = (i / baseFlangeSegs) * Math.PI * 2;
      const x = kingpinX + Math.cos(a) * rCyl;
      const y = kingpinY + Math.sin(a) * rCyl;
      bot.push([x, y, z0]);
      top.push([x, y, z1]);
    }
    const cTop: Vec3 = [kingpinX, kingpinY, z1];
    const cBot: Vec3 = [kingpinX, kingpinY, z0];
    for (let i = 0; i < baseFlangeSegs; i++) {
      const j = (i + 1) % baseFlangeSegs;
      out.push({ pts: [bot[i], bot[j], top[j], top[i]], color: col, metalness: metal });
      out.push({ pts: [cTop, top[i], top[j]], color: col, metalness: metal });
      out.push({ pts: [cBot, bot[j], bot[i]], color: col, metalness: metal * 0.85 });
    }
  };
  pushFixedCyl(15, -26, -15, [94, 106, 122], 0.44);
  pushFixedCyl(9.5, -15, -12, [208, 156, 78], 0.6);

  // 0B. 套在主销立柱外部的转向节回转套筒（z ∈ [-12, +14]，随车轮同步绕主销转动，端面扇形细分）
  const barrelR = 11.5;
  const barrelSegs = 18;
  const bBot: Vec3[] = [];
  const bTop: Vec3[] = [];
  for (let i = 0; i < barrelSegs; i++) {
    const a = (i / barrelSegs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    bBot.push(localToWorld(ca * barrelR, sa * barrelR, -12 - zCenter));
    bTop.push(localToWorld(ca * barrelR, sa * barrelR, 14 - zCenter));
  }
  const bTopCenter = localToWorld(0, 0, 14 - zCenter);
  const bBotCenter = localToWorld(0, 0, -12 - zCenter);
  for (let i = 0; i < barrelSegs; i++) {
    const j = (i + 1) % barrelSegs;
    out.push({
      pts: [bBot[i], bBot[j], bTop[j], bTop[i]],
      color: [108, 126, 150],
      metalness: 0.52,
    });
    out.push({
      pts: [bTopCenter, bTop[i], bTop[j]],
      color: [122, 140, 164],
      metalness: 0.55,
    });
    out.push({
      pts: [bBotCenter, bBot[j], bBot[i]],
      color: [96, 112, 134],
      metalness: 0.46,
    });
  }

  // 轮胎轴向沿局部 X 轴（左右宽 26mm，外半径 42mm，内侧 |lx| = 29mm）
  const xIn = hubX - tireHalfW;
  const xOut = hubX + tireHalfW;
  const tireCol: [number, number, number] = [56, 62, 72];
  const treadCol: [number, number, number] = [42, 47, 56];
  const rimCol: [number, number, number] = [196, 206, 220];
  const brakeCol: [number, number, number] = [152, 162, 178];

  // 1. 实心轮轴（从套筒外缘 ±9 伸至轮毂 ±42）+ 刹车盘（位于 ±24，半径 20，距离主销外缘仍有 7mm 净空）
  const discX = sideSign * 24;
  const axleStartX = sideSign * 9;
  const discPtsIn: Vec3[] = [];
  const discPtsOut: Vec3[] = [];
  const axleIn: Vec3[] = [];
  const axleOut: Vec3[] = [];
  for (let i = 0; i < discSegs; i++) {
    const a = (i / discSegs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    discPtsIn.push(localToWorld(discX - 2.0, ca * 20, sa * 20));
    discPtsOut.push(localToWorld(discX + 2.0, ca * 20, sa * 20));
    axleIn.push(localToWorld(axleStartX, ca * 7.2, sa * 7.2));
    axleOut.push(localToWorld(hubX, ca * 7.2, sa * 7.2));
  }
  const discCenterIn = localToWorld(discX - 2.0, 0, 0);
  const discCenterOut = localToWorld(discX + 2.0, 0, 0);
  for (let i = 0; i < discSegs; i++) {
    const j = (i + 1) % discSegs;
    out.push({
      pts: [axleIn[i], axleOut[i], axleOut[j], axleIn[j]],
      color: [130, 144, 162],
      metalness: 0.62,
    });
    out.push({
      pts: [discPtsIn[i], discPtsOut[i], discPtsOut[j], discPtsIn[j]],
      color: [136, 148, 164],
      metalness: 0.64,
    });
    // 刹车盘内外端面扇形三角细分（杜绝斜视角度大圆片 Z 排序穿模）
    out.push({
      pts: [discCenterIn, discPtsIn[j], discPtsIn[i]],
      color: brakeCol,
      metalness: 0.56,
    });
    out.push({
      pts: [discCenterOut, discPtsOut[i], discPtsOut[j]],
      color: brakeCol,
      metalness: 0.56,
    });
  }

  // 2. 轮胎胎面外圈与侧面（随 spinRad 滚转，轮辋端面同样扇形三角细分零闪烁）
  const ringIn: Vec3[] = [];
  const ringOut: Vec3[] = [];
  const rimIn: Vec3[] = [];
  const rimOut: Vec3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = spinRad + (i / segs) * Math.PI * 2;
    const cy = Math.cos(a);
    const cz = Math.sin(a);
    ringIn.push(localToWorld(xIn, cy * tireOuterR, cz * tireOuterR));
    ringOut.push(localToWorld(xOut, cy * tireOuterR, cz * tireOuterR));
    rimIn.push(localToWorld(xIn - 0.5, cy * rimR, cz * rimR));
    rimOut.push(localToWorld(xOut + 0.5, cy * rimR, cz * rimR));
  }
  const rimCenterIn = localToWorld(xIn - 0.5, 0, 0);
  const rimCenterOut = localToWorld(xOut + 0.5, 0, 0);

  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs;
    out.push({
      pts: [ringIn[i], ringOut[i], ringOut[j], ringIn[j]],
      color: i % 2 === 0 ? tireCol : treadCol,
      metalness: 0.12,
    });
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
    out.push({
      pts: [rimCenterIn, rimIn[j], rimIn[i]],
      color: [130, 140, 154],
      metalness: 0.5,
    });
    out.push({
      pts: [rimCenterOut, rimOut[i], rimOut[j]],
      color: rimCol,
      metalness: 0.65,
    });
  }

  // 3. 5 辐轮毂加强筋（随 spinRad 滚动，转向与行驶动感清晰可见）
  const spokeFaceX = sideSign > 0 ? xOut + 1.2 : xIn - 1.2;
  for (let k = 0; k < 5; k++) {
    const a = spinRad + (k / 5) * Math.PI * 2;
    const da = 0.15;
    out.push({
      pts: [
        localToWorld(spokeFaceX, Math.cos(a - da) * 7.5, Math.sin(a - da) * 7.5),
        localToWorld(spokeFaceX, Math.cos(a - da * 0.5) * (rimR - 2.5), Math.sin(a - da * 0.5) * (rimR - 2.5)),
        localToWorld(spokeFaceX, Math.cos(a + da * 0.5) * (rimR - 2.5), Math.sin(a + da * 0.5) * (rimR - 2.5)),
        localToWorld(spokeFaceX, Math.cos(a + da) * 7.5, Math.sin(a + da) * 7.5),
      ],
      color: [230, 238, 248],
      metalness: 0.72,
    });
  }
}

// ============================================================================
// 3. 主页面组件
// ============================================================================
type ViewPreset = "iso" | "mesh" | "top";

const VIEW_PRESETS: Record<ViewPreset, CameraState> = {
  iso: { yaw: -0.26, pitch: 0.72, zoom: 1.0, panX: 0, panY: 16 },
  mesh: { yaw: -0.05, pitch: 1.18, zoom: 2.8, panX: 0, panY: 4 },
  top: { yaw: 0, pitch: 1.32, zoom: 0.98, panX: 0, panY: 22 },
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
  const [steerDeg, setSteerDeg] = useState<number>(38);
  const [autoPlay, setAutoPlay] = useState<boolean>(true);
  const [speedMul, setSpeedMul] = useState<number>(1.0);

  // 视图与演示开关
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [cutaway, setCutaway] = useState<boolean>(true);
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const modMm = Number(modStr);
  const kin = useMemo(() => solveKinematics(modMm, teethZ, steerDeg), [modMm, teethZ, steerDeg]);

  // 实时物理渲染引用（60fps 丝滑轨道球相机 + 真物理时间惯性 + 多指捏合 + 平移 + 丝滑转向）
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<CameraState>({ ...VIEW_PRESETS.iso });
  const targetCamRef = useRef<CameraState>({ ...VIEW_PRESETS.iso });
  const velRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 }); // 单位 rad/s
  const dragRef = useRef<{
    active: boolean;
    mode: "orbit" | "pan";
    x: number;
    y: number;
    lastMoveTime: number;
  }>({ active: false, mode: "orbit", x: 0, y: 0, lastMoveTime: 0 });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const animPhaseRef = useRef<number>(0.09 * Math.PI * 2);
  const curSteerRef = useRef<number>(38);
  const targetSteerRef = useRef<number | null>(null);
  const steerVelDegRef = useRef<number>(0);
  const wheelSpinRef = useRef<number>(0);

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

  // 平滑打舵至指定目标角（左满舵 / 回正 / 右满舵均丝滑过渡，杜绝硬跳变）
  const animateSteerTo = useCallback((deg: number) => {
    setAutoPlay(false);
    targetSteerRef.current = deg;
  }, []);

  // 切换自动往复（暂停后再续播从当前转角反解相位，无缝衔接零跳变）
  const toggleAutoPlay = useCallback(() => {
    setAutoPlay((prev) => {
      if (!prev) {
        const st = stateRef.current;
        const rMm = (st.modMm * st.teethZ) / 2;
        const maxDeg = Math.min(165, Math.floor((CHASSIS.maxStrokeMm / rMm) * RAD));
        const norm = curSteerRef.current / Math.max(1, maxDeg * 0.94);
        animPhaseRef.current = phaseFromSteerNorm(norm);
        targetSteerRef.current = null;
      }
      return !prev;
    });
  }, []);

  // 切换视角预设（啮合特写自动开启半剖壳体并隐去遮挡的方向盘）
  const applyPreset = useCallback((preset: ViewPreset) => {
    setViewPreset(preset);
    if (preset === "mesh") {
      setCutaway(true);
    }
    targetCamRef.current = { ...VIEW_PRESETS[preset] };
    velRef.current = { yaw: 0, pitch: 0 };
  }, []);

  // 自适应高精度触控板与鼠标滚轮的平滑缩放（非被动监听，防止页面跟着滚动）
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: Event) => {
      const we = e as unknown as { deltaY: number; deltaMode?: number; preventDefault: () => void };
      we.preventDefault();
      const raw = we.deltaMode === 1 ? we.deltaY * 28 : we.deltaY;
      const clamped = Math.max(-120, Math.min(120, raw));
      const factor = Math.exp(-clamped * 0.0018);
      targetCamRef.current.zoom = Math.max(0.62, Math.min(3.5, targetCamRef.current.zoom * factor));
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

      // 1. 丝滑转向动画解算（自动周期带满舵微停顿 / 快捷按钮阻尼平滑打舵 / 手动滑块直驱）
      const prevSteer = curSteerRef.current;
      const rMm = (st.modMm * st.teethZ) / 2;
      const maxDeg = Math.min(165, Math.floor((CHASSIS.maxStrokeMm / rMm) * RAD));

      if (st.autoPlay) {
        animPhaseRef.current += dt * 0.96 * st.speedMul;
        const { norm } = evalSteeringWave(animPhaseRef.current);
        const desired = norm * maxDeg * 0.94;
        // 轻微低通滤波确保切换参数时也绝对顺滑
        curSteerRef.current += (desired - curSteerRef.current) * (1 - Math.exp(-18 * dt));
      } else if (targetSteerRef.current !== null) {
        const target = Math.max(-maxDeg, Math.min(maxDeg, targetSteerRef.current));
        const diff = target - curSteerRef.current;
        if (Math.abs(diff) < 0.08) {
          curSteerRef.current = target;
          targetSteerRef.current = null;
          setSteerDeg(target);
        } else {
          curSteerRef.current += diff * (1 - Math.exp(-8.5 * dt));
        }
      } else {
        curSteerRef.current = Math.max(-maxDeg, Math.min(maxDeg, st.steerDeg));
      }

      const instVel = (curSteerRef.current - prevSteer) / Math.max(0.004, dt);
      steerVelDegRef.current += (instVel - steerVelDegRef.current) * (1 - Math.exp(-14 * dt));

      // 柔和的模拟低速行进轮胎滚动（自动演示时缓慢前进，手动打舵时微微联动）
      const rollSpeed = st.autoPlay ? 0.65 * st.speedMul : Math.abs(steerVelDegRef.current) * 0.008;
      wheelSpinRef.current = (wheelSpinRef.current + rollSpeed * dt) % (Math.PI * 2);

      if ((st.autoPlay || targetSteerRef.current !== null) && now - lastUiSync >= 55) {
        lastUiSync = now;
        setSteerDeg(curSteerRef.current);
      }

      // 丝滑物理阻尼相机：拖拽中超高跟手度（零胶水迟滞），松手后按物理时间优雅惯性滑行
      if (!dragRef.current.active && pointersRef.current.size === 0) {
        targetCamRef.current.yaw += velRef.current.yaw * dt;
        const nextPitch = targetCamRef.current.pitch + velRef.current.pitch * dt;
        if (nextPitch < 0.16 || nextPitch > 1.48) {
          targetCamRef.current.pitch = Math.max(0.16, Math.min(1.48, nextPitch));
          velRef.current.pitch *= 0.25;
        } else {
          targetCamRef.current.pitch = nextPitch;
        }
        const damp = Math.exp(-5.6 * dt);
        velRef.current.yaw *= damp;
        velRef.current.pitch *= damp;
        if (Math.abs(velRef.current.yaw) < 0.002) velRef.current.yaw = 0;
        if (Math.abs(velRef.current.pitch) < 0.002) velRef.current.pitch = 0;
      }
      const rotLerp = 1 - Math.exp((dragRef.current.active ? -32 : -12) * dt);
      const zoomLerp = 1 - Math.exp(-15 * dt);
      camRef.current.yaw += (targetCamRef.current.yaw - camRef.current.yaw) * rotLerp;
      camRef.current.pitch += (targetCamRef.current.pitch - camRef.current.pitch) * rotLerp;
      camRef.current.zoom += (targetCamRef.current.zoom - camRef.current.zoom) * zoomLerp;
      camRef.current.panX += (targetCamRef.current.panX - camRef.current.panX) * rotLerp;
      camRef.current.panY += (targetCamRef.current.panY - camRef.current.panY) * rotLerp;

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
            solveKinematics(st.modMm, st.teethZ, curSteerRef.current),
            st.modMm,
            st.teethZ,
            st.cutaway,
            st.showAnnotations && !st.pureMode,
            st.isDark,
            steerVelDegRef.current,
            wheelSpinRef.current,
            now * 0.001
          );
        }
      }
      rafId = requestAnimationFrame(drawScene);
    };

    rafId = requestAnimationFrame(drawScene);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // 指针交互（左键直觉 360° 轨道旋转 + 右键/Shift 平移 + 双指捏合缩放 + 真物理惯性）
  const onPointerDown = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      dragRef.current.active = false;
      velRef.current = { yaw: 0, pitch: 0 };
      return;
    }
    const mode = e.button === 2 || e.button === 1 || e.shiftKey ? "pan" : "orbit";
    dragRef.current = { active: true, mode, x: e.clientX, y: e.clientY, lastMoveTime: performance.now() };
    velRef.current = { yaw: 0, pitch: 0 };
    setIsDragging(true);
  }, []);

  const onPointerMove = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    // 双指捏合平滑缩放
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchDistRef.current && pinchDistRef.current > 8) {
        const ratio = dist / pinchDistRef.current;
        targetCamRef.current.zoom = Math.max(0.62, Math.min(3.5, targetCamRef.current.zoom * ratio));
      }
      pinchDistRef.current = dist;
      return;
    }
    if (!dragRef.current.active) return;

    const now = performance.now();
    const dtMove = Math.max(0.004, Math.min(0.08, (now - dragRef.current.lastMoveTime) / 1000));
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
    dragRef.current.lastMoveTime = now;

    if (dragRef.current.mode === "pan") {
      const panScale = 0.65 / Math.max(0.5, camRef.current.zoom);
      const cy = Math.cos(camRef.current.yaw);
      const sy = Math.sin(camRef.current.yaw);
      const worldDx = -dx * panScale;
      const worldDy = dy * panScale;
      targetCamRef.current.panX = Math.max(
        -190,
        Math.min(190, targetCamRef.current.panX + worldDx * cy + worldDy * sy)
      );
      targetCamRef.current.panY = Math.max(
        -110,
        Math.min(140, targetCamRef.current.panY - worldDx * sy + worldDy * cy)
      );
      velRef.current = { yaw: 0, pitch: 0 };
      return;
    }

    // 与屏幕直觉完全一致：向右拖模型前面向右转，向下拖俯视顶面
    const dyaw = dx * 0.0082;
    const dpitch = dy * 0.0072;
    targetCamRef.current.yaw += dyaw;
    targetCamRef.current.pitch = Math.max(0.16, Math.min(1.48, targetCamRef.current.pitch + dpitch));

    // 指数平滑角速度 (rad/s)，兼顾快甩丝滑惯性与精细慢拖控停
    const instYawVel = Math.max(-7.5, Math.min(7.5, dyaw / dtMove));
    const instPitchVel = Math.max(-5.5, Math.min(5.5, dpitch / dtMove));
    velRef.current.yaw = velRef.current.yaw * 0.45 + instYawVel * 0.55;
    velRef.current.pitch = velRef.current.pitch * 0.45 + instPitchVel * 0.55;
  }, []);

  const onPointerUp = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      // 松手前如果已停顿超过 65ms，立即清零惯性，防止误飘
      if (performance.now() - dragRef.current.lastMoveTime > 65) {
        velRef.current = { yaw: 0, pitch: 0 };
      }
      dragRef.current.active = false;
      setIsDragging(false);
    }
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
              onClick={toggleAutoPlay}
            />
            <Toggle label="壳体半剖" value={cutaway} onChange={setCutaway} />
            {!pureMode && (
              <Toggle label="标注与矢量" value={showAnnotations} onChange={setShowAnnotations} />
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
            onContextMenu={(e) => e.preventDefault()}
            onDoubleClick={() => applyPreset(viewPreset)}
            style={{
              width: "100%",
              height: "100%",
              display: "block",
              cursor: isDragging ? "grabbing" : "grab",
            }}
          />
        </div>
      </Section>

      {/* 方向盘手动打舵与快捷满舵控制条 */}
      {!pureMode && (
        <Section heading="转向舵角与参数调节" caption="拖动方向盘转角或调整模数/齿数，左侧 3D 啮合与阿克曼转角实时同步">
          <div
            style={{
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
                  onClick={() => animateSteerTo(-kin.maxSteerDeg * 0.95)}
                />
                <Button
                  label="回正 0°"
                  variant="quiet"
                  onClick={() => animateSteerTo(0)}
                />
                <Button
                  label="右满舵"
                  variant="quiet"
                  onClick={() => animateSteerTo(kin.maxSteerDeg * 0.95)}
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
                const v = Number(e.target.value);
                setAutoPlay(false);
                targetSteerRef.current = null;
                curSteerRef.current = v;
                setSteerDeg(v);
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
        </Section>
      )}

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
// 4. 严格 6 层 Z 轴独立装配渲染器（渐开线啮合 + 伸缩防尘套 + 传动流光矢量）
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
  isDark: boolean,
  steerVelDeg = 0,
  wheelSpinRad = 0,
  timeSec = 0
) {
  // 清空背景并绘制统一影棚径向背光
  drawStudioBackdrop(ctx, w, h, isDark);

  const project = makeProjector(cam, w, h);
  const accentBlue = isDark ? "#38bdf8" : "#2563eb";
  const accentAmber = isDark ? "#fbbf24" : "#d97706";
  const accentTeal = isDark ? "#2dd4bf" : "#0d9488";
  const accentRed = isDark ? "#fb7185" : "#e11d48";

  // 背景底面参考网格（z = -44）
  ctx.save();
  ctx.strokeStyle = isDark ? "rgba(148,163,184,0.075)" : "rgba(15,23,42,0.055)";
  ctx.lineWidth = 1;
  for (let gx = -260; gx <= 260; gx += 40) {
    const p1 = project([gx, -70, -44]);
    const p2 = project([gx, 150, -44]);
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

  // 阿克曼地面转向扇形弧与瞬心收拢虚线（z = -41，紧贴轮胎接地面，直观对比内外轮转角差）
  if (showAnnotations && Math.abs(kin.steerDeg) > 1.2) {
    const drawWheelFloorArc = (kingpinX: number, sideSign: -1 | 1, deltaDeg: number, isInner: boolean) => {
      const wx = kingpinX + sideSign * 42;
      const wy = CHASSIS.kingpinY;
      const arcR = 62;
      const rad = -deltaDeg * DEG; // 正 delta = 右转 CW = -rad
      const col = isInner ? accentTeal : accentBlue;

      // 直行参考线 (0°)
      const o = project([wx, wy, -41]);
      const straightTip = project([wx, wy + arcR + 12, -41]);
      ctx.strokeStyle = isDark ? "rgba(148,163,184,0.34)" : "rgba(71,85,105,0.3)";
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(straightTip.x, straightTip.y);
      ctx.stroke();

      // 转向角扇形填充弧
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      const steps = 16;
      for (let i = 0; i <= steps; i++) {
        const a = Math.PI / 2 + (rad * i) / steps;
        const p = project([wx + Math.cos(a) * arcR, wy + Math.sin(a) * arcR, -41]);
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.fillStyle = isInner
        ? isDark
          ? "rgba(45,212,191,0.18)"
          : "rgba(13,148,136,0.15)"
        : isDark
          ? "rgba(56,189,248,0.14)"
          : "rgba(37,99,235,0.12)";
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.7;
      ctx.stroke();

      // 当前轮胎前进切线箭头
      const dirAng = Math.PI / 2 + rad;
      const tip = project([wx + Math.cos(dirAng) * (arcR + 12), wy + Math.sin(dirAng) * (arcR + 12), -41]);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();

      // 车轮转轴向内侧延长虚线（示意阿克曼瞬心收拢）
      const turnSide = kin.steerDeg > 0 ? 1 : -1;
      const axisAng = rad + (turnSide > 0 ? 0 : Math.PI);
      const axEnd = project([wx + Math.cos(axisAng) * 165, wy + Math.sin(axisAng) * 165, -41]);
      ctx.strokeStyle = isDark ? "rgba(251,191,36,0.28)" : "rgba(217,119,6,0.26)";
      ctx.lineWidth = 1.1;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(axEnd.x, axEnd.y);
      ctx.stroke();
      ctx.setLineDash([]);
    };

    const rightIsInner = kin.steerDeg > 0;
    drawWheelFloorArc(-CHASSIS.kingpinX, -1, kin.deltaLDeg, !rightIsInner);
    drawWheelFloorArc(CHASSIS.kingpinX, 1, kin.deltaRDeg, rightIsInner);
  }
  ctx.restore();

  // --------------------------------------------------------------------------
  // 3 大空间独立子装配体按真实 3D 深度动态排序（彻底杜绝任意旋转角度下车轮与主销/拉杆穿模！）
  //   1. 左转向轮总成（主销底座 + 青铜轴套 + 转向节套筒 + 轮轴 + 刹车盘 + 左前轮）
  //   2. 中央转向机主体（副车架 + 下控制臂 + 下壳体 + 渐开线齿轮齿条 + 波纹套 + 上壳 + 拉杆/节臂 + 方向盘）
  //   3. 右转向轮总成（主销底座 + 青铜轴套 + 转向节套筒 + 轮轴 + 刹车盘 + 右前轮）
  // --------------------------------------------------------------------------
  const r = kin.rMm;
  const isMeshCloseUp = cam.zoom >= 1.65;
  const pinionRot = -kin.steerDeg * DEG; // 右转(CW)为负数学角

  const drawLeftWheel = () => {
    const leftFaces: Face3D[] = [];
    pushWheelAssembly(leftFaces, -CHASSIS.kingpinX, CHASSIS.kingpinY, -1, kin.deltaLDeg, 2, wheelSpinRad);
    drawLayerFaces(ctx, leftFaces, project, isDark);
  };

  const drawRightWheel = () => {
    const rightFaces: Face3D[] = [];
    pushWheelAssembly(rightFaces, CHASSIS.kingpinX, CHASSIS.kingpinY, 1, kin.deltaRDeg, 2, wheelSpinRad);
    drawLayerFaces(ctx, rightFaces, project, isDark);
  };

  const drawCenterAssembly = () => {
    // LAYER 0 (z ∈ [-40, -32]): 缩腰式前副车架底座 + 左右下控制臂
    const layer0: Face3D[] = [];
    const baseCol: [number, number, number] = isDark ? [54, 64, 80] : [92, 105, 124];
    const pocketCol: [number, number, number] = isDark ? [38, 46, 58] : [74, 85, 102];

    pushExtrudedPoly(layer0, makeRoundedRectPoly(-176, -34, 176, 90, 12), -40, -32, baseCol, {
      metalness: 0.24,
    });
    pushExtrudedPoly(layer0, makeRoundedRectPoly(-152, 18, -68, 62, 7), -32, -30.2, pocketCol, {
      metalness: 0.16,
    });
    pushExtrudedPoly(layer0, makeRoundedRectPoly(68, 18, 152, 62, 7), -32, -30.2, pocketCol, {
      metalness: 0.16,
    });
    pushExtrudedPoly(
      layer0,
      makeCapsulePoly(-166, CHASSIS.kingpinY, -CHASSIS.kingpinX + 10, CHASSIS.kingpinY, 8.5),
      -34,
      -26,
      baseCol,
      { metalness: 0.34 }
    );
    pushExtrudedPoly(
      layer0,
      makeCapsulePoly(166, CHASSIS.kingpinY, CHASSIS.kingpinX - 10, CHASSIS.kingpinY, 8.5),
      -34,
      -26,
      baseCol,
      { metalness: 0.34 }
    );
    drawLayerFaces(ctx, layer0, project, isDark);

    // LAYER 1 (z ∈ [-32, -16]): 中央下导轨壳体 + 小齿轮底轴承座
    const layer1: Face3D[] = [];
    const housingCol: [number, number, number] = [148, 162, 180];
    const bronzeCol: [number, number, number] = [208, 156, 78];
    const steelDark: [number, number, number] = [94, 106, 122];

    const housingHalfX = 46;
    pushExtrudedPoly(layer1, makeRoundedRectPoly(-housingHalfX, -24, housingHalfX, 10, 6), -32, -16, housingCol, {
      metalness: 0.48,
    });
    pushExtrudedPoly(layer1, makeRoundedRectPoly(-42, -33, -24, -24, 3), -32, -20, housingCol);
    pushExtrudedPoly(layer1, makeRoundedRectPoly(24, -33, 42, -24, 3), -32, -20, housingCol);
    pushExtrudedPoly(layer1, makeCirclePoly(-33, -28.5, 4.2, 6), -20, -16, steelDark);
    pushExtrudedPoly(layer1, makeCirclePoly(33, -28.5, 4.2, 6), -20, -16, steelDark);

    pushExtrudedPoly(layer1, makeCirclePoly(0, kin.rMm, kin.rMm * 0.72, 24), -32, -16, housingCol, {
      metalness: 0.45,
    });
    pushExtrudedPoly(layer1, makeCirclePoly(0, kin.rMm, kin.rMm * 0.36, 18), -17, -16, bronzeCol, {
      metalness: 0.58,
    });
    drawLayerFaces(ctx, layer1, project, isDark);

    // LAYER 2A (z ∈ [-16, +8]): 水平齿条 + 20° 标准渐开线小齿轮
    const layer2: Face3D[] = [];
    const rackCol: [number, number, number] = [200, 212, 228];
    const pinionCol: [number, number, number] = [74, 146, 232];
    const rackShift = kin.rackShiftMm;

    const ha = modMm * 0.96;
    const hf = modMm * 1.25;
    const rackLeft = -CHASSIS.rackHalfSpan + rackShift - 6;
    const rackRight = CHASSIS.rackHalfSpan + rackShift + 6;
    pushExtrudedPoly(
      layer2,
      makeRoundedRectPoly(rackLeft, -18, rackRight, -hf, 2),
      -14,
      5.5,
      rackCol,
      { metalness: 0.62 }
    );

    // 齿条中央红色中位刻度标线
    pushExtrudedPoly(
      layer2,
      makeRoundedRectPoly(rackShift - 1.6, -18.2, rackShift + 1.6, -hf - 0.5, 0.5),
      5.4,
      6.4,
      [232, 82, 74],
      { isCutFace: true }
    );

    const p = kin.pitchMm;
    const halfPitchTooth = p * 0.236;
    const halfTip = Math.max(0.45, halfPitchTooth - ha * Math.tan(20 * DEG));
    const halfRoot = halfPitchTooth + hf * Math.tan(20 * DEG);
    const kHalfCount = Math.max(4, Math.floor((CHASSIS.rackHalfSpan - 12) / p));

    for (let k = -kHalfCount; k <= kHalfCount; k++) {
      const cx = rackShift + k * p;
      const toothPoly: Vec2[] = [
        [cx - halfRoot, -hf],
        [cx + halfRoot, -hf],
        [cx + halfTip, ha],
        [cx - halfTip, ha],
      ];
      pushExtrudedPoly(layer2, toothPoly, -13.5, 5.2, rackCol, { metalness: 0.65 });
    }

    pushExtrudedPoly(layer2, makeCirclePoly(kin.aL[0], kin.aL[1], 7.5, 16), -14, 8, bronzeCol, {
      metalness: 0.62,
    });
    pushExtrudedPoly(layer2, makeCirclePoly(kin.aR[0], kin.aR[1], 7.5, 16), -14, 8, bronzeCol, {
      metalness: 0.62,
    });

    const rRoot = Math.max(4.5, r - hf);
    const rTip = r + ha;
    const dTheta = (Math.PI * 2) / teethZ;

    const hubSegs = Math.max(28, teethZ * 2);
    const rHub = Math.max(4.5, rRoot * 0.5);
    for (let i = 0; i < hubSegs; i++) {
      const a1 = pinionRot + (i / hubSegs) * Math.PI * 2;
      const a2 = pinionRot + ((i + 1) / hubSegs) * Math.PI * 2;
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const c2 = Math.cos(a2);
      const s2 = Math.sin(a2);
      layer2.push({
        pts: [
          [c1 * rRoot, r + s1 * rRoot, -14],
          [c2 * rRoot, r + s2 * rRoot, -14],
          [c2 * rRoot, r + s2 * rRoot, 7.2],
          [c1 * rRoot, r + s1 * rRoot, 7.2],
        ],
        color: pinionCol,
        metalness: 0.58,
      });
      layer2.push({
        pts: [
          [c1 * rHub, r + s1 * rHub, 7.2],
          [c1 * rRoot, r + s1 * rRoot, 7.2],
          [c2 * rRoot, r + s2 * rRoot, 7.2],
          [c2 * rHub, r + s2 * rHub, 7.2],
        ],
        color: pinionCol,
        metalness: 0.62,
      });
    }

    for (let i = 0; i < teethZ; i++) {
      const aMid = -Math.PI / 2 + (i + 0.5) * dTheta + pinionRot;
      const toothPoly = makeInvoluteToothPoly(0, r, r, rRoot, rTip, aMid, teethZ);
      pushExtrudedPoly(layer2, toothPoly, -13.5, 6.8, pinionCol, { metalness: 0.68 });
    }

    const markAng = Math.PI / 2 + pinionRot;
    pushExtrudedPoly(
      layer2,
      makeCapsulePoly(
        Math.cos(markAng) * (rHub * 0.4),
        r + Math.sin(markAng) * (rHub * 0.4),
        Math.cos(markAng) * (rRoot * 0.94),
        r + Math.sin(markAng) * (rRoot * 0.94),
        1.6
      ),
      7.2,
      8.2,
      [238, 92, 80],
      { isCutFace: true }
    );

    pushExtrudedPoly(layer2, makeCirclePoly(0, r, rHub, 24), 6.8, 8.2, [222, 234, 248], {
      metalness: 0.72,
    });
    drawLayerFaces(ctx, layer2, project, isDark);

    // 2D. 伸缩防尘波纹套（位于齿条层外对称包覆）
    if (!isMeshCloseUp) {
      const bellowsLayer: Face3D[] = [];
      pushRackBellows(bellowsLayer, -housingHalfX - 3, kin.aL[0] + 5, CHASSIS.rackBallY, -4, isDark);
      pushRackBellows(bellowsLayer, housingHalfX + 3, kin.aR[0] - 5, CHASSIS.rackBallY, -4, isDark);
      drawLayerFaces(ctx, bellowsLayer, project, isDark);
    }

    // LAYER 3 (z ∈ [+8, +20]): 可半剖上壳体 + 左右转向拉杆 + 转向节臂
    const layer3: Face3D[] = [];
    const tieRodCol: [number, number, number] = [234, 170, 62];
    const knuckleCol: [number, number, number] = [110, 128, 152];
    const cutEdgeCol: [number, number, number] = [228, 92, 78];

    const cutGapX = isMeshCloseUp ? 36 : 26;
    if (cutaway) {
      pushExtrudedPoly(layer3, makeRoundedRectPoly(-housingHalfX, -24, -cutGapX, 10, 4), 8, 18.5, housingCol, {
        metalness: 0.48,
      });
      pushExtrudedPoly(
        layer3,
        makeRoundedRectPoly(-cutGapX - 0.8, -23.5, -cutGapX + 0.8, 9.5, 1),
        8.2,
        18.3,
        cutEdgeCol,
        { isCutFace: true }
      );
      pushExtrudedPoly(layer3, makeRoundedRectPoly(cutGapX, -24, housingHalfX, 10, 4), 8, 18.5, housingCol, {
        metalness: 0.48,
      });
      pushExtrudedPoly(
        layer3,
        makeRoundedRectPoly(cutGapX - 0.8, -23.5, cutGapX + 0.8, 9.5, 1),
        8.2,
        18.3,
        cutEdgeCol,
        { isCutFace: true }
      );
      pushExtrudedPoly(layer3, makeRoundedRectPoly(-housingHalfX - 3, -21, -housingHalfX, 7, 2), 8.5, 17.5, bronzeCol, {
        metalness: 0.62,
      });
      pushExtrudedPoly(layer3, makeRoundedRectPoly(housingHalfX, -21, housingHalfX + 3, 7, 2), 8.5, 17.5, bronzeCol, {
        metalness: 0.62,
      });
    } else {
      pushExtrudedPoly(layer3, makeRoundedRectPoly(-housingHalfX, -24, housingHalfX, 10, 5), 8, 19.5, housingCol, {
        metalness: 0.48,
      });
      pushExtrudedPoly(layer3, makeRoundedRectPoly(-22, -18, 22, 4, 4), 19.5, 21.5, [172, 186, 204], {
        metalness: 0.52,
      });
    }

    pushExtrudedPoly(
      layer3,
      makeCapsulePoly(kin.aL[0], kin.aL[1], kin.bL[0], kin.bL[1], 4.8),
      8.5,
      14.5,
      tieRodCol,
      { metalness: 0.58 }
    );
    pushExtrudedPoly(
      layer3,
      makeCapsulePoly(kin.aR[0], kin.aR[1], kin.bR[0], kin.bR[1], 4.8),
      8.5,
      14.5,
      tieRodCol,
      { metalness: 0.58 }
    );

    pushExtrudedPoly(
      layer3,
      makeCapsulePoly(-CHASSIS.kingpinX, CHASSIS.kingpinY, kin.bL[0], kin.bL[1], 6.5),
      14.5,
      20,
      knuckleCol,
      { metalness: 0.5 }
    );
    pushExtrudedPoly(
      layer3,
      makeCapsulePoly(CHASSIS.kingpinX, CHASSIS.kingpinY, kin.bR[0], kin.bR[1], 6.5),
      14.5,
      20,
      knuckleCol,
      { metalness: 0.5 }
    );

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
      pushExtrudedPoly(layer3, makeCirclePoly(j[0], j[1], i >= 4 ? 9.5 : 6.2, 6), 20, 23, [226, 234, 244], {
        metalness: 0.72,
      });
    }
    drawLayerFaces(ctx, layer3, project, isDark);

    // LAYER 4 (z ∈ [+20, +46]): 转向管柱输入轴 + 轻巧镂空方向盘
    if (!isMeshCloseUp) {
      const layer4: Face3D[] = [];
      const shaftR = Math.max(4.2, Math.min(7.5, r * 0.28));
      pushExtrudedPoly(layer4, makeCirclePoly(0, r, shaftR, 24), 20, 42, [190, 202, 218], {
        metalness: 0.7,
      });

      const wheelR = 25;
      const wheelAng = pinionRot;
      for (let s = 0; s < 3; s++) {
        const a = wheelAng + Math.PI / 2 + (s * Math.PI * 2) / 3;
        const tx = Math.cos(a) * wheelR;
        const ty = r + Math.sin(a) * wheelR;
        pushExtrudedPoly(
          layer4,
          makeCapsulePoly(0, r, tx, ty, 2.2),
          41,
          44,
          s === 0 ? [236, 82, 70] : [132, 146, 166],
          { metalness: 0.56 }
        );
      }
      const rimSegs = 24;
      for (let i = 0; i < rimSegs; i++) {
        const a1 = wheelAng + Math.PI / 2 + (i / rimSegs) * Math.PI * 2;
        const a2 = wheelAng + Math.PI / 2 + ((i + 1) / rimSegs) * Math.PI * 2;
        const isTopMarker = i === 0 || i === rimSegs - 1;
        const poly: Vec2[] = [
          [Math.cos(a1) * (wheelR - 3.2), r + Math.sin(a1) * (wheelR - 3.2)],
          [Math.cos(a1) * wheelR, r + Math.sin(a1) * wheelR],
          [Math.cos(a2) * wheelR, r + Math.sin(a2) * wheelR],
          [Math.cos(a2) * (wheelR - 3.2), r + Math.sin(a2) * (wheelR - 3.2)],
        ];
        pushExtrudedPoly(
          layer4,
          poly,
          42,
          45.5,
          isTopMarker ? [238, 76, 64] : [56, 65, 80],
          { metalness: 0.32 }
        );
      }
      drawLayerFaces(ctx, layer4, project, isDark);
    }
  };

  // 按当前相机视线远近动态排列三大子装配体（低角度侧面看时近侧车轮自然遮挡内部构件，永不反穿！）
  const subAssemblies = [
    { depth: project([-CHASSIS.kingpinX - 36, CHASSIS.kingpinY, 2]).depth, draw: drawLeftWheel },
    { depth: project([0, 22, 0]).depth, draw: drawCenterAssembly },
    { depth: project([CHASSIS.kingpinX + 36, CHASSIS.kingpinY, 2]).depth, draw: drawRightWheel },
  ];
  subAssemblies.sort((a, b) => a.depth - b.depth);
  for (const sub of subAssemblies) sub.draw();

  // --------------------------------------------------------------------------
  // LAYER 5: 传动链路动态可视化（啮合点光晕 + 旋转/推拉速度矢量 + 四角非遮挡标注）
  // --------------------------------------------------------------------------
  const drawScreenArrow = (x0: number, y0: number, x1: number, y1: number, color: string, lw = 2.4) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 6) return;
    const ux = dx / len;
    const uy = dy / len;
    const head = Math.min(9, len * 0.42);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1 - ux * head * 0.7, y1 - uy * head * 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - ux * head - uy * head * 0.52, y1 - uy * head + ux * head * 0.52);
    ctx.lineTo(x1 - ux * head + uy * head * 0.52, y1 - uy * head - ux * head * 0.52);
    ctx.closePath();
    ctx.fill();
  };

  // 5A. 实时啮合点高光与 20° 压力角传力线（始终可见，强化齿轮→齿条实时传力感）
  {
    ctx.save();
    const meshPt = project([0, 0, 8.6]);
    const motionMag = Math.min(1, Math.abs(steerVelDeg) / 48);
    const pulse = 0.7 + 0.3 * Math.sin(timeSec * 6.5);
    const glowR = (isMeshCloseUp ? 16 : 11) * (0.85 + 0.35 * motionMag * pulse);
    const glow = ctx.createRadialGradient(meshPt.x, meshPt.y, 1, meshPt.x, meshPt.y, glowR);
    glow.addColorStop(0, `rgba(255, 232, 130, ${0.75 + 0.25 * motionMag})`);
    glow.addColorStop(0.55, `rgba(245, 158, 11, ${0.32 + 0.25 * motionMag})`);
    glow.addColorStop(1, "rgba(245, 158, 11, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(meshPt.x, meshPt.y, glowR, 0, Math.PI * 2);
    ctx.fill();

    // 20° 啮合传力线（特写模式或标注模式显示）
    if (isMeshCloseUp || showAnnotations) {
      const signDir = steerVelDeg >= 0 ? 1 : -1;
      const loaAng = (signDir >= 0 ? -20 : 20) * DEG;
      const loaLen = isMeshCloseUp ? 22 : 16;
      const l1 = project([-Math.cos(loaAng) * loaLen, -Math.sin(loaAng) * loaLen, 8.8]);
      const l2 = project([Math.cos(loaAng) * loaLen, Math.sin(loaAng) * loaLen, 8.8]);
      ctx.strokeStyle = accentRed;
      ctx.lineWidth = isMeshCloseUp ? 2 : 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(l1.x, l1.y);
      ctx.lineTo(l2.x, l2.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 核心传动矢量：仅在机构运动时动态浮现（ω 旋转弧 + v 齿条推拉箭头 + 拉杆传力方向）
    if (Math.abs(steerVelDeg) > 3.5) {
      const dirSign = steerVelDeg > 0 ? 1 : -1; // +1 右转 CW，齿条向左(-X)推
      const strength = Math.min(1, Math.abs(steerVelDeg) / 75);

      // ① 小齿轮旋转弧形箭头 ω
      const arcZ = isMeshCloseUp ? 10 : 47;
      const arcR = isMeshCloseUp ? r + 8 : 32;
      const span = 0.85 * (0.65 + 0.35 * strength);
      const a0 = Math.PI / 2 + dirSign * span * 0.5;
      const a1 = Math.PI / 2 - dirSign * span * 0.5;
      ctx.strokeStyle = accentBlue;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (let i = 0; i <= 14; i++) {
        const a = a0 + ((a1 - a0) * i) / 14;
        const q = project([Math.cos(a) * arcR, r + Math.sin(a) * arcR, arcZ]);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
      const prevPt = project([
        Math.cos(a1 + dirSign * 0.14) * arcR,
        r + Math.sin(a1 + dirSign * 0.14) * arcR,
        arcZ,
      ]);
      const tipPt = project([Math.cos(a1) * arcR, r + Math.sin(a1) * arcR, arcZ]);
      drawScreenArrow(prevPt.x, prevPt.y, tipPt.x, tipPt.y, accentBlue, 2.4);

      // ② 齿条直线推拉速度箭头 v = rω（位于齿条前方空旷处，不遮挡齿槽）
      const vLen = (24 + 26 * strength) * -dirSign;
      const vStart = project([kin.rackShiftMm * 0.4, -30, 10]);
      const vEnd = project([kin.rackShiftMm * 0.4 + vLen, -30, 10]);
      drawScreenArrow(vStart.x, vStart.y, vEnd.x, vEnd.y, accentAmber, 2.8);

      // ③ 左右转向拉杆推/拉动势流光小箭头（沿拉杆中点）
      if (!isMeshCloseUp) {
        const drawRodFlow = (aPt: [number, number], bPt: [number, number]) => {
          const mx = (aPt[0] + bPt[0]) * 0.5;
          const my = (aPt[1] + bPt[1]) * 0.5;
          const dx = bPt[0] - aPt[0];
          const dy = bPt[1] - aPt[1];
          const L = Math.hypot(dx, dy) || 1;
          // 齿条向 -dirSign 方向推拉：左拉杆受压/拉方向沿 -dirSign*x
          const flowSign = dx * -dirSign > 0 ? 1 : -1;
          const ux = (dx / L) * flowSign;
          const uy = (dy / L) * flowSign;
          const p0 = project([mx - ux * 11, my - uy * 11, 18.5]);
          const p1 = project([mx + ux * 13, my + uy * 13, 18.5]);
          drawScreenArrow(p0.x, p0.y, p1.x, p1.y, accentTeal, 2.2);
        };
        drawRodFlow(kin.aL, kin.bL);
        drawRodFlow(kin.aR, kin.bR);
      }
    }
    ctx.restore();
  }

  // 5B. 节圆、节线与四角非遮挡引线标注（彻底告别中心大白框遮挡！）
  if (showAnnotations) {
    ctx.save();
    // 1. 小齿轮节圆虚线
    ctx.strokeStyle = accentBlue;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (let i = 0; i <= 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      const pt = project([Math.cos(a) * r, r + Math.sin(a) * r, 8.6]);
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();

    // 2. 齿条节线 (y = 0)
    const pl1 = project([-95, 0, 8.6]);
    const pl2 = project([95, 0, 8.6]);
    ctx.strokeStyle = accentAmber;
    ctx.beginPath();
    ctx.moveTo(pl1.x, pl1.y);
    ctx.lineTo(pl2.x, pl2.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // 3. 四角玻璃拟态引线标注（绝不压在机构主体上）
    const pPinion = project([0, r, isMeshCloseUp ? 9 : 44]);
    const pRack = project([kin.rackShiftMm, -12, 8]);
    const pLeftW = project([-CHASSIS.kingpinX - 42, CHASSIS.kingpinY, 22]);
    const pRightW = project([CHASSIS.kingpinX + 42, CHASSIS.kingpinY, 22]);

    if (isMeshCloseUp) {
      drawStudioCallout(
        ctx,
        w,
        h,
        14,
        24,
        `渐开线小齿轮 z=${teethZ} · r=${r.toFixed(1)}mm`,
        accentBlue,
        isDark,
        { x: pPinion.x, y: pPinion.y },
        "left"
      );
      drawStudioCallout(
        ctx,
        w,
        h,
        w - 14,
        24,
        `20° 齿条行程 s=${kin.strokeMm >= 0 ? "+" : ""}${kin.strokeMm.toFixed(1)}mm`,
        accentAmber,
        isDark,
        { x: pRack.x, y: pRack.y },
        "right"
      );
    } else {
      drawStudioCallout(
        ctx,
        w,
        h,
        14,
        24,
        `左前轮 δL = ${kin.deltaLDeg >= 0 ? "+" : ""}${kin.deltaLDeg.toFixed(1)}°`,
        accentTeal,
        isDark,
        { x: pLeftW.x, y: pLeftW.y },
        "left"
      );
      drawStudioCallout(
        ctx,
        w,
        h,
        w - 14,
        24,
        `右前轮 δR = ${kin.deltaRDeg >= 0 ? "+" : ""}${kin.deltaRDeg.toFixed(1)}°`,
        accentTeal,
        isDark,
        { x: pRightW.x, y: pRightW.y },
        "right"
      );
      drawStudioCallout(
        ctx,
        w,
        h,
        14,
        h - 24,
        `小齿轮 θ=${kin.steerDeg >= 0 ? "+" : ""}${kin.steerDeg.toFixed(0)}° (r=${r.toFixed(1)}mm)`,
        accentBlue,
        isDark,
        { x: pPinion.x, y: pPinion.y },
        "left"
      );
      drawStudioCallout(
        ctx,
        w,
        h,
        w - 14,
        h - 24,
        `齿条位移 s=${kin.strokeMm >= 0 ? "+" : ""}${kin.strokeMm.toFixed(1)}mm`,
        accentAmber,
        isDark,
        { x: pRack.x, y: pRack.y },
        "right"
      );
    }
    ctx.restore();
  }
}
