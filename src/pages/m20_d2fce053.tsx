import {
  Button,
  Callout,
  Equation,
  Frac,
  Grid,
  Metrics,
  Page,
  Section,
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

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function normalizeDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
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

// 生成带真实矩形通槽的半圆瓣 2D 轮廓（在 YZ 局部平面，槽沿 u 轴，瓣位于 +v 或 -v 侧）
function buildSlottedCheek2D(radius: number, halfSlotW: number, side: 1 | -1): Array<{ u: number; v: number }> {
  const pts: Array<{ u: number; v: number }> = [];
  const sinA = Math.min(0.95, halfSlotW / radius);
  const a0 = Math.asin(sinA);
  const a1 = Math.PI - a0;
  const segs = 18;
  for (let i = 0; i <= segs; i += 1) {
    const a = a0 + (i / segs) * (a1 - a0);
    pts.push({
      u: radius * Math.cos(a),
      v: side * radius * Math.sin(a),
    });
  }
  return pts;
}

export default function OldhamCouplingLab() {
  const theme = useGrokTheme();

  const [eccentricity, setEccentricity] = useState<number>(16); // 两轴径向偏心距 e (mm)
  const [omega, setOmega] = useState<number>(1.8); // 转速 rad/s
  const [exploded, setExploded] = useState<boolean>(false);
  const [playing, setPlaying] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);

  const [thetaDeg, setThetaDeg] = useState<number>(32);
  const [viewHud, setViewHud] = useState<{ yaw: number; pitch: number; zoom: number }>({
    yaw: -36,
    pitch: 20,
    zoom: 1,
  });

  const canvas3DRef = useRef<HTMLCanvasElement | null>(null);
  const chartCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingChartRef = useRef<boolean>(false);

  // 3D 阻尼相机 + 爆炸视图平滑插值
  const camRef = useRef({
    yaw: -36,
    pitch: 20,
    zoom: 1,
    targetYaw: -36,
    targetPitch: 20,
    targetZoom: 1,
    velYaw: 0,
    velPitch: 0,
    explodeVal: 0,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

  const playingRef = useRef<boolean>(playing);
  playingRef.current = playing;
  const omegaRef = useRef<number>(omega);
  omegaRef.current = omega;
  const explodedRef = useRef<boolean>(exploded);
  explodedRef.current = exploded;

  // 动画、爆炸平滑插值与相机阻尼循环
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudSync = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (playingRef.current) {
        setThetaDeg((prev) => normalizeDeg(prev + omegaRef.current * RAD2DEG * dt));
      }

      const c = camRef.current;
      const targetEx = explodedRef.current ? 1 : 0;
      c.explodeVal += (targetEx - c.explodeVal) * 0.14;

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
          Math.abs(c.zoom - pz) > 0.002 ||
          Math.abs(c.explodeVal - targetEx) > 0.005)
      ) {
        setViewHud({ yaw: c.yaw, pitch: c.pitch, zoom: c.zoom });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const cheekPos = useMemo(() => buildSlottedCheek2D(40, 6.8, 1), []);
  const cheekNeg = useMemo(() => buildSlottedCheek2D(40, 6.8, -1), []);

  // 实时运动学指标
  const kin = useMemo(() => {
    const th = thetaDeg * DEG2RAD;
    const s1 = eccentricity * Math.cos(th); // 主动槽内相对滑动位移 mm
    const s2 = -eccentricity * Math.sin(th); // 从动槽内相对滑动位移 mm
    const vs1 = -eccentricity * omega * Math.sin(th); // mm/s
    const vs2 = -eccentricity * omega * Math.cos(th); // mm/s
    const vSlideMax = eccentricity * omega;
    const diskMassKg = 0.45;
    // 离心力 Fc = m * (e/2) * (2ω)^2 = 2 * m * e * ω^2 (e 换算为米)
    const centrifugalN = 2 * diskMassKg * (eccentricity / 1000) * omega * omega;
    return {
      s1,
      s2,
      vs1,
      vs2,
      vSlideMax,
      centrifugalN,
      centerMy: (eccentricity * 0.5) * Math.cos(2 * th),
      centerMz: (eccentricity * 0.5) * Math.sin(2 * th),
    };
  }, [thetaDeg, eccentricity, omega]);

  // 绘制 3D 十字滑块联轴器（严格轴向分层 + 一键微爆炸视图 + 2ω 中心轨迹圆）
  useEffect(() => {
    const canvas = canvas3DRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 500;
    const cssH = canvas.clientHeight || 430;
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

    const worldScale = Math.min(cssW / 245, cssH / 180) * cState.zoom;
    const cx = cssW * 0.5;
    const cy = cssH * 0.53;
    const cameraDist = 660;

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

    const lightDir = norm3({ x: -0.36, y: 0.66, z: 0.66 });
    const rimDir = norm3({ x: 0.66, y: -0.24, z: 0.5 });

    const computeShade = (v0: Vec3, v1: Vec3, v2: Vec3, base: [number, number, number]): string => {
      const p0 = toView(v0);
      const p1 = toView(v1);
      const p2 = toView(v2);
      const e1 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
      const e2 = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
      let n = norm3(cross3(e1, e2));
      if (n.z < 0) n = { x: -n.x, y: -n.y, z: -n.z };
      const diff = Math.max(0, dot3(n, lightDir));
      const rim = Math.max(0, dot3(n, rimDir)) * 0.24;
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

    // 沿 X 轴挤出 YZ 平面多边形（自动绕轴心 cy0, cz0 旋转 rotRad）
    const pushExtrudedYZ = (
      ptsUV: Array<{ u: number; v: number }>,
      cy0: number,
      cz0: number,
      rotRad: number,
      x0: number,
      x1: number,
      faceBase: [number, number, number],
      sideBase: [number, number, number],
      edgeStroke: string
    ) => {
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);
      const left: Vec3[] = [];
      const right: Vec3[] = [];
      for (const p of ptsUV) {
        const wy = cy0 + p.u * cosR - p.v * sinR;
        const wz = cz0 + p.u * sinR + p.v * cosR;
        left.push({ x: x0, y: wy, z: wz });
        right.push({ x: x1, y: wy, z: wz });
      }
      for (let i = 0; i < ptsUV.length; i += 1) {
        const j = (i + 1) % ptsUV.length;
        pushQuad(left[i], left[j], right[j], right[i], sideBase);
      }
      const pL = left.map(project);
      const pR = right.map(project);
      let dL = 0;
      let dR = 0;
      for (const p of pL) dL += p.depth;
      for (const p of pR) dR += p.depth;
      faces.push({
        pts: pL.map((p) => ({ x: p.x, y: p.y })),
        depth: dL / pL.length,
        fill: computeShade(left[0], left[1], left[2], faceBase),
        stroke: edgeStroke,
        lineWidth: 0.85,
      });
      faces.push({
        pts: pR.map((p) => ({ x: p.x, y: p.y })),
        depth: dR / pR.length,
        fill: computeShade(right[0], right[2], right[1], faceBase),
        stroke: edgeStroke,
        lineWidth: 0.85,
      });
    };

    const pushCylinderX = (
      cy0: number,
      cz0: number,
      r: number,
      x0: number,
      x1: number,
      segs: number,
      faceBase: [number, number, number],
      sideBase: [number, number, number],
      edgeStroke: string
    ) => {
      const circle: Array<{ u: number; v: number }> = [];
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        circle.push({ u: r * Math.cos(a), v: r * Math.sin(a) });
      }
      pushExtrudedYZ(circle, cy0, cz0, 0, x0, x1, faceBase, sideBase, edgeStroke);
    };

    const pushRectBarX = (
      cy0: number,
      cz0: number,
      rotRad: number,
      halfU: number,
      halfV: number,
      x0: number,
      x1: number,
      faceBase: [number, number, number],
      sideBase: [number, number, number],
      edgeStroke: string
    ) => {
      const rect = [
        { u: -halfU, v: -halfV },
        { u: halfU, v: -halfV },
        { u: halfU, v: halfV },
        { u: -halfU, v: halfV },
      ];
      pushExtrudedYZ(rect, cy0, cz0, rotRad, x0, x1, faceBase, sideBase, edgeStroke);
    };

    const pushBoxWorld = (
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

    // 工业金属色板
    const inputFace: [number, number, number] = isDark ? [66, 138, 224] : [52, 114, 198];
    const inputSide: [number, number, number] = isDark ? [86, 158, 240] : [68, 130, 214];
    const sliderFace: [number, number, number] = isDark ? [232, 184, 68] : [214, 158, 42];
    const sliderSide: [number, number, number] = isDark ? [242, 198, 92] : [224, 172, 58];
    const outputFace: [number, number, number] = isDark ? [48, 176, 196] : [32, 146, 166];
    const outputSide: [number, number, number] = isDark ? [68, 196, 216] : [48, 166, 186];
    const steelBase: [number, number, number] = isDark ? [170, 184, 200] : [140, 152, 168];
    const frameBase: [number, number, number] = isDark ? [68, 78, 92] : [96, 108, 122];
    const edgeColor = isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.22)";

    // 底部透视参考网格
    const floorY = -64;
    ctx.save();
    ctx.strokeStyle = theme.border.subtle;
    ctx.lineWidth = 1;
    for (let gx = -150; gx <= 150; gx += 30) {
      const a = project({ x: gx, y: floorY, z: -70 });
      const b = project({ x: gx, y: floorY, z: 70 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let gz = -70; gz <= 70; gz += 35) {
      const a = project({ x: -150, y: floorY, z: gz });
      const b = project({ x: 150, y: floorY, z: gz });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    const th = thetaDeg * DEG2RAD;
    const ex = cState.explodeVal * 32; // 一键轴向微爆炸偏移量
    const y1 = -eccentricity * 0.5;
    const y2 = eccentricity * 0.5;
    const my = kin.centerMy;
    const mz = kin.centerMz;

    // ===== 1. 主动半联轴器（左侧，中心 O1 = (y1, 0)，真实开槽沿 θ 方向） =====
    // 轴承支座 + 输入轴
    pushBoxWorld(-76 - ex, -56 - ex, floorY, y1 - 12, -14, 14, frameBase, edgeColor);
    pushCylinderX(y1, 0, 14, -76 - ex, -56 - ex, 18, frameBase, frameBase, edgeColor);
    pushCylinderX(y1, 0, 8.8, -94 - ex, -28 - ex, 16, steelBase, steelBase, edgeColor);
    pushCylinderX(y1, 0, 16, -38 - ex, -26 - ex, 20, inputFace, inputSide, edgeColor);
    // 主动盘背板 (x: -26-ex ~ -18-ex)
    pushCylinderX(y1, 0, 40, -26 - ex, -18 - ex, 32, inputFace, inputSide, edgeColor);
    // 主动盘双半圆槽瓣 (x: -18-ex ~ -8-ex，中间留出 13.6mm 真实空槽！)
    pushExtrudedYZ(cheekPos, y1, 0, th, -18 - ex, -8 - ex, inputFace, inputSide, edgeColor);
    pushExtrudedYZ(cheekNeg, y1, 0, th, -18 - ex, -8 - ex, inputFace, inputSide, edgeColor);

    // ===== 2. 中间十字滑块盘（中心 M = (my, mz)，正反面 90° 正交凸榫） =====
    // 左侧凸榫（沿 θ 方向，精确嵌入主动盘槽内，留 0.6mm 间隙零穿模）
    pushRectBarX(my, mz, th, 37.5, 6.2, -17.4, -7.2, sliderFace, sliderSide, edgeColor);
    // 中央圆盘本体 (x: -7.2 ~ +7.2)
    pushCylinderX(my, mz, 38.5, -7.2, 7.2, 32, sliderFace, sliderSide, edgeColor);
    // 右侧凸榫（沿 θ + 90° 方向，与左侧严格正交，精确嵌入从动盘槽内！）
    pushRectBarX(my, mz, th + Math.PI * 0.5, 37.5, 6.2, 7.2, 17.4, sliderFace, sliderSide, edgeColor);

    // ===== 3. 从动半联轴器（右侧，中心 O2 = (y2, 0)，真实开槽沿 θ + 90° 方向） =====
    // 从动盘双半圆槽瓣 (x: +8+ex ~ +18+ex)
    pushExtrudedYZ(cheekPos, y2, 0, th + Math.PI * 0.5, 8 + ex, 18 + ex, outputFace, outputSide, edgeColor);
    pushExtrudedYZ(cheekNeg, y2, 0, th + Math.PI * 0.5, 8 + ex, 18 + ex, outputFace, outputSide, edgeColor);
    // 从动盘背板 (x: +18+ex ~ +26+ex)
    pushCylinderX(y2, 0, 40, 18 + ex, 26 + ex, 32, outputFace, outputSide, edgeColor);
    // 轮毂 + 输出轴 + 轴承支座
    pushCylinderX(y2, 0, 16, 26 + ex, 38 + ex, 20, outputFace, outputSide, edgeColor);
    pushCylinderX(y2, 0, 8.8, 28 + ex, 94 + ex, 16, steelBase, steelBase, edgeColor);
    pushCylinderX(y2, 0, 14, 56 + ex, 76 + ex, 18, frameBase, frameBase, edgeColor);
    pushBoxWorld(56 + ex, 76 + ex, floorY, y2 - 12, -14, 14, frameBase, edgeColor);

    // 深度排序绘制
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

    // ===== 3D 中心轨迹圆（直径 e，2ω 转速）与关键标注 =====
    if (showLabels && !pureMode) {
      // 两平行轴中心线（虚线）
      const p1a = project({ x: -102 - ex, y: y1, z: 0 });
      const p1b = project({ x: 8, y: y1, z: 0 });
      const p2a = project({ x: -8, y: y2, z: 0 });
      const p2b = project({ x: 102 + ex, y: y2, z: 0 });

      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = blue;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(p1a.x, p1a.y);
      ctx.lineTo(p1b.x, p1b.y);
      ctx.stroke();

      ctx.strokeStyle = cyan;
      ctx.beginPath();
      ctx.moveTo(p2a.x, p2a.y);
      ctx.lineTo(p2b.x, p2b.y);
      ctx.stroke();
      ctx.restore();

      // 中间滑块盘中心 M 的 2ω 圆周轨迹（在 x = 0 平面，半径 = e/2，直径 = e）
      if (eccentricity > 0.5) {
        const rTrack = eccentricity * 0.5;
        ctx.save();
        ctx.strokeStyle = yellow;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        for (let i = 0; i <= 48; i += 1) {
          const a = (i / 48) * Math.PI * 2;
          const pt = project({ x: 0, y: rTrack * Math.cos(a), z: rTrack * Math.sin(a) });
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.stroke();

        // 中点到 M 的 2ω 旋转半径线 + 高亮圆点
        const pMid = project({ x: 0, y: 0, z: 0 });
        const pM = project({ x: 0, y: my, z: mz });
        ctx.strokeStyle = yellow;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pMid.x, pMid.y);
        ctx.lineTo(pM.x, pM.y);
        ctx.stroke();
        ctx.fillStyle = yellow;
        ctx.strokeStyle = theme.bg.base;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pM.x, pM.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 分散布置标签（远离中心防遮挡）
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

      drawTag({ x: -64 - ex, y: y1 + 36, z: 0 }, "主动半联轴器 ω₁", blue);
      drawTag({ x: 0, y: 54, z: 0 }, `十字滑块盘（中心 2ω 走 ⌀e=${eccentricity}mm 圆）`, yellow);
      drawTag({ x: 64 + ex, y: y2 + 36, z: 0 }, "从动半联轴器 ω₂ = ω₁", cyan);
    }

    if (!pureMode) {
      ctx.save();
      ctx.fillStyle = theme.text.primary;
      ctx.font = `600 13px ${theme.font.family}`;
      ctx.fillText(`十字滑块联轴器 · θ = ${thetaDeg.toFixed(1)}° · 偏心距 e = ${eccentricity} mm`, 14, 24);
      ctx.fillStyle = theme.text.secondary;
      ctx.font = `500 11px ${theme.font.mono}`;
      ctx.fillText(
        `ω₂ = ω₁ = ${omega.toFixed(1)} rad/s（严格等速） · 中间盘中心公转角速度 = ${(omega * 2).toFixed(1)} rad/s`,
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
  }, [thetaDeg, eccentricity, omega, kin, showLabels, pureMode, theme, viewHud]);

  // 绘制联动曲线：等角速度验证 + 正交榫槽滑动位移 s1/s2 + 相对滑速 vs1/vs2
  useEffect(() => {
    const canvas = chartCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 440;
    const cssH = canvas.clientHeight || 430;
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
    const gap = 18;
    const subH = (cssH - padT - padB - gap * 2) / 3;
    const xOf = (deg: number) => padL + (deg / 360) * plotW;

    // 1. 等角速度验证图 ω1 vs ω2
    const t1 = padT;
    const b1 = t1 + subH;
    const wMax = Math.max(4, omega * 1.6);
    const yOf1 = (v: number) => b1 - (v / wMax) * subH;
    ctx.strokeStyle = theme.border.weak;
    ctx.strokeRect(padL, t1, plotW, subH);

    const yW = yOf1(omega);
    ctx.save();
    ctx.strokeStyle = blue;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(padL, yW);
    ctx.lineTo(padL + plotW, yW);
    ctx.stroke();

    ctx.strokeStyle = cyan;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yW);
    ctx.lineTo(padL + plotW, yW);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.family}`;
    ctx.fillText("输入 ω₁（实）与输出 ω₂（虚）严格重合", padL + 6, t1 + 14);
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.mono}`;
    ctx.textAlign = "right";
    ctx.fillText(`${wMax.toFixed(1)}`, padL - 5, t1 + 10);
    ctx.fillText("0.0", padL - 5, b1 - 2);
    ctx.fillStyle = cyan;
    ctx.font = `600 11px ${theme.font.mono}`;
    ctx.fillText(`ω₂/ω₁ = 1.000`, padL + plotW - 6, t1 + 14);
    ctx.textAlign = "left";

    // 2. 两正交槽内滑移位移 s1(θ)=e cosθ 与 s2(θ)=-e sinθ
    const t2 = b1 + gap;
    const b2 = t2 + subH;
    const sBound = Math.max(8, eccentricity * 1.25);
    const yOf2 = (v: number) => b2 - ((v + sBound) / (2 * sBound)) * subH;
    ctx.strokeStyle = theme.border.weak;
    ctx.strokeRect(padL, t2, plotW, subH);
    ctx.save();
    ctx.strokeStyle = theme.border.default;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yOf2(0));
    ctx.lineTo(padL + plotW, yOf2(0));
    ctx.stroke();
    ctx.restore();

    const drawCurve = (fn: (d: number) => number, yFn: (v: number) => number, color: string) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let d = 0; d <= 360; d += 2) {
        const x = xOf(d);
        const y = yFn(fn(d));
        if (d === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    };

    drawCurve((d) => eccentricity * Math.cos(d * DEG2RAD), yOf2, blue);
    drawCurve((d) => -eccentricity * Math.sin(d * DEG2RAD), yOf2, cyan);

    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.family}`;
    ctx.fillText("槽内相对滑移 s₁（蓝） / s₂（青）mm", padL + 6, t2 + 14);
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.mono}`;
    ctx.textAlign = "right";
    ctx.fillText(`+${sBound.toFixed(0)}`, padL - 5, t2 + 10);
    ctx.fillText(`-${sBound.toFixed(0)}`, padL - 5, b2 - 2);
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 10px ${theme.font.mono}`;
    ctx.fillText(`s₁=${kin.s1.toFixed(1)} s₂=${kin.s2.toFixed(1)}`, padL + plotW - 6, t2 + 14);
    ctx.textAlign = "left";

    // 3. 槽内相对滑移速度 vs1 / vs2
    const t3 = b2 + gap;
    const b3 = t3 + subH;
    const vBound = Math.max(10, kin.vSlideMax * 1.25);
    const yOf3 = (v: number) => b3 - ((v + vBound) / (2 * vBound)) * subH;
    ctx.strokeStyle = theme.border.weak;
    ctx.strokeRect(padL, t3, plotW, subH);
    ctx.save();
    ctx.strokeStyle = theme.border.default;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yOf3(0));
    ctx.lineTo(padL + plotW, yOf3(0));
    ctx.stroke();
    ctx.restore();

    drawCurve((d) => -eccentricity * omega * Math.sin(d * DEG2RAD), yOf3, yellow);
    drawCurve((d) => -eccentricity * omega * Math.cos(d * DEG2RAD), yOf3, cyan);

    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.family}`;
    ctx.fillText("槽内相对滑速 v₁（黄） / v₂（青）mm/s", padL + 6, t3 + 14);
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.mono}`;
    ctx.textAlign = "right";
    ctx.fillText(`+${vBound.toFixed(0)}`, padL - 5, t3 + 10);
    ctx.fillText(`-${vBound.toFixed(0)}`, padL - 5, b3 - 2);
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 10px ${theme.font.mono}`;
    ctx.fillText(`vmax=${kin.vSlideMax.toFixed(1)}`, padL + plotW - 6, t3 + 14);
    ctx.textAlign = "left";

    // 同步游标线与圆点
    const curX = xOf(thetaDeg);
    ctx.save();
    ctx.strokeStyle = theme.text.primary;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(curX, padT - 4);
    ctx.lineTo(curX, cssH - padB + 2);
    ctx.stroke();
    ctx.restore();

    [
      { y: yW, color: cyan },
      { y: yOf2(kin.s1), color: blue },
      { y: yOf2(kin.s2), color: cyan },
      { y: yOf3(kin.vs1), color: yellow },
    ].forEach((dot) => {
      ctx.fillStyle = dot.color;
      ctx.strokeStyle = theme.bg.base;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(curX, dot.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    ctx.fillStyle = theme.text.tertiary;
    ctx.font = `500 10px ${theme.font.mono}`;
    [0, 90, 180, 270, 360].forEach((d) => {
      ctx.textAlign = d === 0 ? "left" : d === 360 ? "right" : "center";
      ctx.fillText(`${d}°`, xOf(d), cssH - 8);
    });
    ctx.textAlign = "left";

    ctx.restore();
  }, [thetaDeg, eccentricity, omega, kin, theme]);

  const scrubChart = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 50;
    const padR = 16;
    const plotW = Math.max(120, rect.width - padL - padR);
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
    setPlaying(false);
    setThetaDeg(ratio * 360);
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
      title="十字滑块联轴器（欧德汉姆联轴器）3D 动态交互页"
      summary="严格轴向分层与一键微爆炸视图，直观展示正交榫槽配合、中间盘中心 2ω 圆周轨迹与偏心平行轴严格等角速度传动。"
      width="wide"
      lang="zh-Hans"
    >
      {!pureMode && (
        <Section heading="偏心等速传动实时监测">
          <Text>
            十字滑块联轴器允许两平行轴存在较大径向偏移 e，通过中间盘正反两面互相垂直（90°）的凸榫在两侧半联轴器凹槽内交替往复滑动，实现严格恒定的等角速度传动（ω₂ ≡ ω₁）。
          </Text>
          <Metrics
            metrics={[
              {
                label: "瞬时传动比 ω₂ / ω₁",
                value: "1.000",
                detail: "任意偏心距下严格等速",
                tone: "success",
              },
              {
                label: "径向偏心距 e",
                value: `${eccentricity} mm`,
                detail: `中间盘中心轨迹圆直径 = ${eccentricity} mm`,
              },
              {
                label: "中间盘中心公转转速",
                value: `${(omega * 2).toFixed(1)} rad/s`,
                detail: `恒为主动轴角速度的 2 倍 (2ω)`,
              },
              {
                label: "最大槽内滑移速度",
                value: `${kin.vSlideMax.toFixed(1)} mm/s`,
                detail: `参考离心力 Fc ≈ ${kin.centrifugalN.toFixed(2)} N`,
                tone: eccentricity >= 20 && omega >= 3.5 ? "warning" : undefined,
              },
            ]}
          />
        </Section>
      )}

      <Section
        heading={pureMode ? "纯净 3D 动态演示模式" : "3D 实体正交榫槽配合与运动曲线联动"}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((v) => !v)}
            />
            <Button
              label={exploded ? "合拢装配" : "轴向微爆炸"}
              variant="quiet"
              onClick={() => setExploded((v) => !v)}
            />
            <Button
              label={pureMode ? "退出纯净模式" : "纯净模式"}
              variant="quiet"
              onClick={() => setPureMode((v) => !v)}
            />
            <Button label="3D 轴测" variant="quiet" onClick={() => setViewPreset(-36, 20, 1)} />
            <Button label="端面看 2ω 圆" variant="quiet" onClick={() => setViewPreset(90, 0, 1.15)} />
          </div>
        }
      >
        {!pureMode && (
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
            <Toggle
              label="显示 3D 轨迹圆与关键标注"
              value={showLabels}
              onChange={(v: boolean) => setShowLabels(v)}
            />
          </div>
        )}

        <Grid columns={pureMode ? 2 : 2}>
          <div
            style={{
              border: `1px solid ${theme.border.default}`,
              borderRadius: theme.radius.xl,
              background: theme.bg.base,
              padding: 12,
              gridColumn: pureMode ? "1 / -1" : undefined,
            }}
          >
            {!pureMode && (
              <div
                style={{
                  fontSize: theme.font.label.fontSize,
                  fontWeight: theme.weight.semibold,
                  color: theme.text.secondary,
                  marginBottom: 6,
                }}
              >
                3D 十字滑块联轴器（点「轴向微爆炸」看清正反 90° 凸榫与凹槽）
              </div>
            )}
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
              onDoubleClick={() => setViewPreset(-36, 20, 1)}
              onWheel={(e: SyntheticEvent<HTMLCanvasElement>) => {
                e.preventDefault();
                const deltaY = (e.nativeEvent as globalThis.WheelEvent).deltaY;
                const next = camRef.current.targetZoom * (deltaY > 0 ? 0.92 : 1.08);
                camRef.current.targetZoom = Math.max(0.65, Math.min(1.9, next));
              }}
              style={{
                width: "100%",
                height: pureMode ? 500 : 410,
                display: "block",
                cursor: "grab",
                touchAction: "none",
              }}
            />
          </div>

          {!pureMode && (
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
                等速验证与正交槽内滑移曲线（点击或拖动定位转角 θ）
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
                style={{ width: "100%", height: 410, display: "block", cursor: "ew-resize", touchAction: "none" }}
              />
            </div>
          )}
        </Grid>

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
                    <span>两轴径向偏心距 e</span>
                    <span style={{ fontFamily: theme.font.mono }}>{eccentricity} mm</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={eccentricity}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setEccentricity(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[1] }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>主动轴转速 ω₁</span>
                    <span style={{ fontFamily: theme.font.mono }}>{omega.toFixed(1)} rad/s</span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={4.5}
                    step={0.1}
                    value={omega}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => setOmega(Number(e.target.value))}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                  />
                </div>

                <div style={sliderRowStyle}>
                  <div style={sliderHeaderStyle}>
                    <span>手动定位转角 θ</span>
                    <span style={{ fontFamily: theme.font.mono }}>{thetaDeg.toFixed(0)}°</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    step={1}
                    value={Math.round(thetaDeg)}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      setPlaying(false);
                      setThetaDeg(Number(e.target.value));
                    }}
                    style={{ width: "100%", accentColor: theme.dataviz.categorical[2] }}
                  />
                </div>
              </Grid>
            </div>

            <div style={{ marginTop: 14 }}>
              <Callout tone="info" lead="为什么中间盘中心转得比主轴快一倍（2ω）？">
                主动槽与从动槽始终互相垂直，由圆周角定理可知：两条互相垂直的直线分别过定点 O₁、O₂，其交点（即中间盘中心 M）必落在以 O₁O₂ 为直径（直径 = e）的圆上；主轴每转半圈 180°，交点 M 便绕该圆完整走完一圈 360°，因此中心公转角速度恒为 2ω。
              </Callout>
            </div>
          </>
        )}
      </Section>

      {!pureMode && (
        <Section heading="核心运动学公式与工程特性">
          <Text>
            设两轴径向偏心距为 e、主动轴角速度为 ω，则中间盘中心坐标 M(θ)、最大相对滑速与偏心离心力满足：
          </Text>
          <Equation>
            M(θ) = (<Frac num="e" den="2" /> cos 2θ, <Frac num="e" den="2" /> sin 2θ)
            {"　　"}
            v_max = e · ω
            {"　　"}
            F_c = 2 m e ω²
          </Equation>

          <Table
            columns={["特性维度", "十字滑块联轴器表现", "工程设计注意点"]}
            rows={[
              ["角速度传动比", { text: "严格恒定 ω₂ = ω₁", tone: "success" }, "适合需要同步相位传动的平行偏心轴"],
              ["径向补偿能力", "较大（通常可达 0.04d）", "两轴偏心越大，槽内相对滑动距离 2e 越大"],
              ["离心惯性力", { text: "随 2ω 平方剧增（2meω²）", tone: "warning" }, "不适合高转速场合，一般限制 n ≤ 250~300 rpm"],
              ["润滑与磨损", "榫槽间存在往复滑动摩擦", "需加注润滑脂或采用自润滑工程塑料中间盘"],
            ]}
          />
        </Section>
      )}
    </Page>
  );
}
