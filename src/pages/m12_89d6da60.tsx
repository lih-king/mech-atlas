import {
  Button,
  Callout,
  Equation,
  Frac,
  Grid,
  Metrics,
  Page,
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

type JointMode = "single" | "double";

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

function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scale3(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function shadeRgb(base: [number, number, number], intensity: number): string {
  const k = Math.max(0.2, Math.min(1.42, intensity));
  const r = Math.min(255, Math.round(base[0] * k));
  const g = Math.min(255, Math.round(base[1] * k));
  const b = Math.min(255, Math.round(base[2] * k));
  return `rgb(${r},${g},${b})`;
}

// 计算单万向节瞬时传动比 ω2 / ω1
function omegaRatioAt(phi1Deg: number, alphaDeg: number): number {
  const a = alphaDeg * DEG2RAD;
  const p = phi1Deg * DEG2RAD;
  const sinA = Math.sin(a);
  const cosP = Math.cos(p);
  return Math.cos(a) / Math.max(1e-6, 1 - sinA * sinA * cosP * cosP);
}

// 计算输出角 φ2（deg）与输入角 φ1（deg）的相位差（度）
function phaseLeadDeg(phi1Deg: number, alphaDeg: number): number {
  const a = alphaDeg * DEG2RAD;
  const p = phi1Deg * DEG2RAD;
  const phi2 = Math.atan2(Math.sin(p), Math.cos(a) * Math.cos(p));
  let diff = (phi2 - p) * RAD2DEG;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;
  return diff;
}

export default function UniversalJointLab() {
  const theme = useGrokTheme();

  const [mode, setMode] = useState<JointMode>("single");
  const [alphaDeg, setAlphaDeg] = useState<number>(30);
  const [omega1, setOmega1] = useState<number>(1.6);
  const [playing, setPlaying] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [phi1Deg, setPhi1Deg] = useState<number>(28);
  const [viewHud, setViewHud] = useState<{ yaw: number; pitch: number; zoom: number }>({
    yaw: -24,
    pitch: 20,
    zoom: 1,
  });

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

  const camRef = useRef({
    yaw: -24,
    pitch: 20,
    zoom: 1,
    targetYaw: -24,
    targetPitch: 20,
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

  // 动画 + 3D 相机平滑阻尼循环
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let hudSync = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (playingRef.current) {
        setPhi1Deg((prev) => normalizeDeg(prev + omega1Ref.current * RAD2DEG * dt));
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

  const metrics = useMemo(() => {
    const aRad = alphaDeg * DEG2RAD;
    const cosA = Math.cos(aRad);
    const ratioNow = omegaRatioAt(phi1Deg, alphaDeg);
    const omegaMidNow = omega1 * ratioNow;
    const omegaOutNow = mode === "single" ? omegaMidNow : omega1;
    const maxRatio = 1 / Math.max(1e-4, cosA);
    const minRatio = cosA;
    const fluctuationPct = ((maxRatio - minRatio) / 1) * 100;
    const phaseErr = mode === "single" ? phaseLeadDeg(phi1Deg, alphaDeg) : 0;
    return {
      ratioNow,
      omegaMidNow,
      omegaOutNow,
      maxRatio,
      minRatio,
      fluctuationPct,
      phaseErr,
    };
  }, [phi1Deg, alphaDeg, omega1, mode]);

  // 绘制 3D 实体万向节（单万向节 / 双万向节等速传动）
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

    const baseSpan = mode === "double" ? 290 : 210;
    const worldScale = Math.min(cssW / baseSpan, cssH / 185) * cState.zoom;
    const cx = cssW * 0.5;
    const cy = cssH * 0.54;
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

    const lightDir = norm3({ x: -0.38, y: 0.65, z: 0.65 });
    const rimDir = norm3({ x: 0.65, y: -0.25, z: 0.5 });

    const computeShade = (v0: Vec3, v1: Vec3, v2: Vec3, base: [number, number, number]): string => {
      const p0 = toView(v0);
      const p1 = toView(v1);
      const p2 = toView(v2);
      const e1 = sub3(p1, p0);
      const e2 = sub3(p2, p0);
      let n = norm3(cross3(e1, e2));
      if (n.z < 0) n = scale3(n, -1);
      const diff = Math.max(0, dot3(n, lightDir));
      const rim = Math.max(0, dot3(n, rimDir)) * 0.24;
      const spec = Math.pow(Math.max(0, n.z * 0.68 + diff * 0.52), 9) * 0.3;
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

    const pushPoly = (verts: Vec3[], base: [number, number, number], stroke?: string, lineWidth = 0.8) => {
      if (verts.length < 3) return;
      const proj = verts.map(project);
      let dSum = 0;
      for (const p of proj) dSum += p.depth;
      faces.push({
        pts: proj.map((p) => ({ x: p.x, y: p.y })),
        depth: dSum / proj.length,
        fill: computeShade(verts[0], verts[1], verts[2], base),
        stroke,
        lineWidth,
      });
    };

    // 在局部正交坐标系 (origin, ex, ey, ez) 中构造任意方向 3D 立方体
    const pushOrientedBox = (
      origin: Vec3,
      ex: Vec3,
      ey: Vec3,
      ez: Vec3,
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      z0: number,
      z1: number,
      base: [number, number, number],
      edgeStroke: string
    ) => {
      const pt = (lx: number, ly: number, lz: number): Vec3 =>
        add3(origin, add3(scale3(ex, lx), add3(scale3(ey, ly), scale3(ez, lz))));
      const v000 = pt(x0, y0, z0);
      const v100 = pt(x1, y0, z0);
      const v110 = pt(x1, y1, z0);
      const v010 = pt(x0, y1, z0);
      const v001 = pt(x0, y0, z1);
      const v101 = pt(x1, y0, z1);
      const v111 = pt(x1, y1, z1);
      const v011 = pt(x0, y1, z1);
      pushQuad(v001, v101, v111, v011, base, edgeStroke, 0.75);
      pushQuad(v100, v000, v010, v110, base, edgeStroke, 0.75);
      pushQuad(v010, v110, v111, v011, base, edgeStroke, 0.75);
      pushQuad(v000, v001, v101, v100, base, edgeStroke, 0.75);
      pushQuad(v101, v100, v110, v111, base, edgeStroke, 0.75);
      pushQuad(v000, v001, v011, v010, base, edgeStroke, 0.75);
    };

    // 沿任意方向 axis 从 center + axis*t0 到 center + axis*t1 构造 3D 圆柱
    const pushCylinderAlong = (
      center: Vec3,
      axis: Vec3,
      r: number,
      t0: number,
      t1: number,
      segs: number,
      base: [number, number, number],
      edgeStroke: string
    ) => {
      const ax = norm3(axis);
      const helper = Math.abs(ax.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
      const u = norm3(cross3(ax, helper));
      const v = norm3(cross3(ax, u));
      const cap0: Vec3[] = [];
      const cap1: Vec3[] = [];
      const c0 = add3(center, scale3(ax, t0));
      const c1 = add3(center, scale3(ax, t1));
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        const radVec = add3(scale3(u, r * Math.cos(a)), scale3(v, r * Math.sin(a)));
        cap0.push(add3(c0, radVec));
        cap1.push(add3(c1, radVec));
      }
      for (let i = 0; i < segs; i += 1) {
        const j = (i + 1) % segs;
        pushQuad(cap0[i], cap0[j], cap1[j], cap1[i], base);
      }
      pushPoly(cap0, base, edgeStroke, 0.75);
      pushPoly(cap1, base, edgeStroke, 0.75);
    };

    // 工业金属色板
    const inputColor: [number, number, number] = isDark ? [66, 138, 224] : [52, 114, 198];
    const midColor: [number, number, number] = isDark ? [126, 146, 174] : [104, 122, 148];
    const outputColor: [number, number, number] = isDark ? [48, 176, 196] : [32, 146, 166];
    const brassColor: [number, number, number] = isDark ? [232, 184, 68] : [214, 158, 42];
    const steelColor: [number, number, number] = isDark ? [174, 188, 204] : [144, 156, 172];
    const frameColor: [number, number, number] = isDark ? [70, 80, 94] : [96, 108, 122];
    const edgeColor = isDark ? "rgba(255,255,255,0.18)" : "rgba(15,23,42,0.22)";

    // 构造一个标准 U 型万向节叉头（严格留足内部净空，绝不与对侧叉头穿模）
    // dir = -1 表示叉头位于 -axis 侧（如主动叉）；dir = +1 表示叉头位于 +axis 侧（如从动叉）
    const pushYoke = (
      jointCenter: Vec3,
      axis: Vec3,
      pinAxis: Vec3,
      dir: 1 | -1,
      yokeBase: [number, number, number]
    ) => {
      const ex = scale3(norm3(axis), dir); // 指向叉座方向
      const ey = norm3(pinAxis); // 销轴方向
      const ez = norm3(cross3(ex, ey)); // 垂直于叉面方向

      // 叉座横梁（a: 15 ~ 23, u: -20 ~ +20, w: -6.5 ~ +6.5）
      pushOrientedBox(jointCenter, ex, ey, ez, 15, 23, -20, 20, -6.5, 6.5, yokeBase, edgeColor);
      // 两侧叉耳（u: +14.5 ~ +20 与 -20 ~ -14.5, a: -4.5 ~ +15.5, w: -6.5 ~ +6.5）
      pushOrientedBox(jointCenter, ex, ey, ez, -4.5, 15.5, 14.5, 20, -6.5, 6.5, yokeBase, edgeColor);
      pushOrientedBox(jointCenter, ex, ey, ez, -4.5, 15.5, -20, -14.5, -6.5, 6.5, yokeBase, edgeColor);
      // 叉耳外侧轴承座凸台
      pushCylinderAlong(jointCenter, ey, 6.6, 14.5, 21.2, 14, yokeBase, edgeColor);
      pushCylinderAlong(jointCenter, ey, 6.6, -21.2, -14.5, 14, yokeBase, edgeColor);
      // 叉尾圆柱过渡套
      pushCylinderAlong(jointCenter, ex, 9.2, 22, 31, 16, yokeBase, edgeColor);
    };

    // 构造十字轴（Cross Spider）+ 4 个黄铜轴承杯
    const pushCrossSpider = (jointCenter: Vec3, u1: Vec3, u2: Vec3) => {
      const e1 = norm3(u1);
      const e2 = norm3(u2);
      const e3 = norm3(cross3(e1, e2));
      // 中央锻造方体
      pushOrientedBox(jointCenter, e1, e2, e3, -6.2, 6.2, -6.2, 6.2, -6.2, 6.2, brassColor, edgeColor);
      // 两条正交轴颈（精确伸入对应叉耳孔内）
      pushCylinderAlong(jointCenter, e1, 4.3, -22.2, 22.2, 14, brassColor, edgeColor);
      pushCylinderAlong(jointCenter, e2, 4.3, -22.2, 22.2, 14, brassColor, edgeColor);
      // 4 个端面挡圈帽
      pushCylinderAlong(jointCenter, e1, 5.1, 21.2, 22.8, 12, steelColor, edgeColor);
      pushCylinderAlong(jointCenter, e1, 5.1, -22.8, -21.2, 12, steelColor, edgeColor);
      pushCylinderAlong(jointCenter, e2, 5.1, 21.2, 22.8, 12, steelColor, edgeColor);
      pushCylinderAlong(jointCenter, e2, 5.1, -22.8, -21.2, 12, steelColor, edgeColor);
    };

    // 绘制底部参考网格
    const floorY = -56;
    ctx.save();
    ctx.strokeStyle = theme.border.subtle;
    ctx.lineWidth = 1;
    for (let gx = -160; gx <= 160; gx += 32) {
      const a = project({ x: gx, y: floorY, z: -80 });
      const b = project({ x: gx, y: floorY, z: 80 });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let gz = -80; gz <= 80; gz += 32) {
      const a = project({ x: -160, y: floorY, z: gz });
      const b = project({ x: 160, y: floorY, z: gz });
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    const aRad = alphaDeg * DEG2RAD;
    const p1Rad = phi1Deg * DEG2RAD;
    const a1: Vec3 = { x: 1, y: 0, z: 0 };
    const u1: Vec3 = { x: 0, y: Math.cos(p1Rad), z: Math.sin(p1Rad) };

    const labelAnchors: Array<{ pos: Vec3; text: string; color: string }> = [];

    if (mode === "single") {
      const J1: Vec3 = { x: 0, y: 0, z: 0 };
      const a2: Vec3 = { x: Math.cos(aRad), y: Math.sin(aRad), z: 0 };
      const u2 = norm3(cross3(a2, u1));

      // 主动轴 + 左侧轴承支座
      pushCylinderAlong(J1, a1, 7.2, -92, -30, 16, steelColor, edgeColor);
      pushCylinderAlong(J1, a1, 13.5, -74, -56, 16, frameColor, edgeColor);
      pushOrientedBox(
        { x: -65, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
        -10,
        10,
        floorY,
        -11,
        -14,
        14,
        frameColor,
        edgeColor
      );

      // 主动叉 + 十字轴 + 从动叉
      pushYoke(J1, a1, u1, -1, inputColor);
      pushCrossSpider(J1, u1, u2);
      pushYoke(J1, a2, u2, 1, outputColor);

      // 从动轴 + 右侧轴承支座
      pushCylinderAlong(J1, a2, 7.2, 30, 92, 16, steelColor, edgeColor);
      const outSup = scale3(a2, 68);
      pushCylinderAlong(J1, a2, 13.5, 58, 76, 16, frameColor, edgeColor);
      pushOrientedBox(
        { x: outSup.x, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
        -10,
        10,
        floorY,
        outSup.y - 11,
        -14,
        14,
        frameColor,
        edgeColor
      );

      labelAnchors.push(
        { pos: { x: -58, y: 20, z: 0 }, text: "主动轴 ω₁（恒速）", color: blue },
        { pos: { x: 0, y: 28, z: 0 }, text: "十字轴", color: yellow },
        { pos: add3(scale3(a2, 62), { x: 0, y: 22, z: 0 }), text: "从动轴 ω₂（脉动）", color: cyan }
      );
    } else {
      // 双万向节 Z 型等速布置：a1=(1,0,0), am=(cosα,sinα,0), a3=(1,0,0)
      const midLen = 84;
      const J1: Vec3 = {
        x: -midLen * 0.5 * Math.cos(aRad),
        y: -midLen * 0.5 * Math.sin(aRad),
        z: 0,
      };
      const am: Vec3 = { x: Math.cos(aRad), y: Math.sin(aRad), z: 0 };
      const J2: Vec3 = add3(J1, scale3(am, midLen));
      const a3: Vec3 = { x: 1, y: 0, z: 0 };

      // 关键等速条件：中间轴两端叉面在同一平面 -> u_m2 === u_m1
      const um = norm3(cross3(am, u1));
      const u3 = norm3(cross3(um, a3));

      // 输入轴 + 支座
      pushCylinderAlong(J1, a1, 6.8, -76, -30, 14, steelColor, edgeColor);
      pushCylinderAlong(J1, a1, 12.5, -62, -46, 14, frameColor, edgeColor);
      pushOrientedBox(
        { x: J1.x - 54, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
        -9,
        9,
        floorY,
        J1.y - 10,
        -12,
        12,
        frameColor,
        edgeColor
      );

      // 万向节 1：主动叉 + 十字轴 1 + 中间轴左叉
      pushYoke(J1, a1, u1, -1, inputColor);
      pushCrossSpider(J1, u1, um);
      pushYoke(J1, am, um, 1, midColor);

      // 中间传动轴（连接两个同平面叉头）
      pushCylinderAlong(J1, am, 6.8, 30, midLen - 30, 14, midColor, edgeColor);

      // 万向节 2：中间轴右叉（与左叉同平面 um）+ 十字轴 2 + 输出叉
      pushYoke(J2, am, um, -1, midColor);
      pushCrossSpider(J2, um, u3);
      pushYoke(J2, a3, u3, 1, outputColor);

      // 输出轴 + 支座
      pushCylinderAlong(J2, a3, 6.8, 30, 76, 14, steelColor, edgeColor);
      pushCylinderAlong(J2, a3, 12.5, 46, 62, 14, frameColor, edgeColor);
      pushOrientedBox(
        { x: J2.x + 54, y: 0, z: 0 },
        { x: 1, y: 0, z: 0 },
        { x: 0, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
        -9,
        9,
        floorY,
        J2.y - 10,
        -12,
        12,
        frameColor,
        edgeColor
      );

      labelAnchors.push(
        { pos: { x: J1.x - 46, y: J1.y + 22, z: 0 }, text: "输入轴 ω₁", color: blue },
        { pos: { x: 0, y: 24, z: 0 }, text: "中间轴 ωm（脉动）", color: yellow },
        { pos: { x: J2.x + 44, y: J2.y + 22, z: 0 }, text: "输出轴 ω₃ = ω₁（等速）", color: cyan }
      );
    }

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

    // 可开关 3D 标注层（轴线、轴间夹角 α 扇形、关键部位标签）
    if (showLabels) {
      const originMark: Vec3 =
        mode === "single"
          ? { x: 0, y: 0, z: 0 }
          : { x: -42 * Math.cos(aRad), y: -42 * Math.sin(aRad), z: 0 };

      // 轴间夹角 α 虚线延长线与扇形弧
      if (alphaDeg > 1) {
        const p0 = project(originMark);
        const pRef = project(add3(originMark, { x: 56, y: 0, z: 0 }));
        const pTilt = project(
          add3(originMark, { x: 56 * Math.cos(aRad), y: 56 * Math.sin(aRad), z: 0 })
        );
        ctx.save();
        ctx.strokeStyle = yellow;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(pRef.x, pRef.y);
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(pTilt.x, pTilt.y);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        for (let i = 0; i <= 16; i += 1) {
          const a = (i / 16) * aRad;
          const pt = project(add3(originMark, { x: 38 * Math.cos(a), y: 38 * Math.sin(a), z: 0 }));
          ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();
        ctx.fillStyle = `${yellow}${theme.dataviz.areaAlpha}`;
        ctx.fill();
        ctx.strokeStyle = yellow;
        ctx.stroke();

        const pTxt = project(
          add3(originMark, { x: 46 * Math.cos(aRad * 0.5), y: 46 * Math.sin(aRad * 0.5), z: 0 })
        );
        ctx.fillStyle = yellow;
        ctx.font = `600 11px ${theme.font.mono}`;
        ctx.fillText(`α=${alphaDeg}°`, pTxt.x + 4, pTxt.y + 4);
        ctx.restore();
      }

      // 关键部位标签胶囊
      for (const item of labelAnchors) {
        const pt = project(item.pos);
        ctx.save();
        ctx.font = `600 11px ${theme.font.family}`;
        const w = ctx.measureText(item.text).width + 10;
        const tx = pt.x - w * 0.5;
        const ty = pt.y;
        ctx.fillStyle = isDark ? "rgba(18,22,30,0.82)" : "rgba(255,255,255,0.88)";
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tx, ty - 13, w, 18, 5);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = theme.text.primary;
        ctx.fillText(item.text, tx + 5, ty);
        ctx.restore();
      }
    }

    // 左上角与左下角 HUD
    ctx.save();
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 13px ${theme.font.family}`;
    ctx.fillText(
      mode === "single"
        ? `单万向节 · φ₁ = ${phi1Deg.toFixed(1)}° · α = ${alphaDeg}°`
        : `双万向节等速传动 (Z型) · φ₁ = ${phi1Deg.toFixed(1)}° · α₁=α₂=${alphaDeg}°`,
      14,
      24
    );
    ctx.fillStyle = mode === "double" ? cyan : theme.text.secondary;
    ctx.font = `500 11px ${theme.font.mono}`;
    ctx.fillText(
      mode === "single"
        ? `ω₂ / ω₁ = ${metrics.ratioNow.toFixed(3)}（波动范围 ${metrics.minRatio.toFixed(2)} ~ ${metrics.maxRatio.toFixed(2)}）`
        : `中间轴 ωm/ω₁ = ${metrics.ratioNow.toFixed(3)}（波动） → 输出轴 ω₃/ω₁ = 1.000（严格等速）`,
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
  }, [phi1Deg, alphaDeg, mode, showLabels, theme, viewHud, metrics, canvas3DResizeRev]);

  // 绘制联动角速度波动曲线 ω2 / ω1 与相位差曲线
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
    const padT = 22;
    const padB = 28;
    const plotW = Math.max(120, cssW - padL - padR);
    const gap = 24;
    const subH = (cssH - padT - padB - gap) / 2;

    const xOf = (deg: number) => padL + (deg / 360) * plotW;

    // --- 上图：角速度传动比曲线 ω/ω1 ---
    const top1 = padT;
    const bot1 = top1 + subH;
    const yMin1 = 0.55;
    const yMax1 = 1.55;
    const yOf1 = (v: number) => bot1 - ((v - yMin1) / (yMax1 - yMin1)) * subH;

    ctx.strokeStyle = theme.border.weak;
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, top1, plotW, subH);

    // 基准等速线 ω/ω1 = 1.0
    const yOne = yOf1(1.0);
    ctx.save();
    ctx.strokeStyle = theme.border.strong;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yOne);
    ctx.lineTo(padL + plotW, yOne);
    ctx.stroke();
    ctx.restore();

    // 波动曲线（单万向节为从动轴 ω2/ω1；双万向节为中间轴 ωm/ω1）
    ctx.save();
    ctx.strokeStyle = mode === "single" ? cyan : yellow;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let deg = 0; deg <= 360; deg += 1) {
      const r = omegaRatioAt(deg, alphaDeg);
      const x = xOf(deg);
      const y = yOf1(Math.max(yMin1, Math.min(yMax1, r)));
      if (deg === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // 双万向节输出轴等速线 ω3/ω1 ≡ 1.0
    if (mode === "double") {
      ctx.save();
      ctx.strokeStyle = cyan;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(padL, yOne);
      ctx.lineTo(padL + plotW, yOne);
      ctx.stroke();
      ctx.restore();
    }

    // 上图文字与当前点
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.family}`;
    ctx.fillText(
      mode === "single" ? "从动轴角速度比 ω₂ / ω₁（每圈 2 次周期波动）" : "中间轴 ωm/ω₁（黄）与输出轴 ω₃/ω₁ = 1（青）",
      padL + 6,
      top1 + 15
    );
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.mono}`;
    ctx.textAlign = "right";
    ctx.fillText("1.55", padL - 6, top1 + 10);
    ctx.fillText("1.00", padL - 6, yOne + 3);
    ctx.fillText("0.55", padL - 6, bot1 - 2);
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.mono}`;
    ctx.fillText(
      mode === "single" ? `${metrics.ratioNow.toFixed(3)}×` : `ω₃ = 1.000×`,
      padL + plotW - 6,
      top1 + 15
    );
    ctx.textAlign = "left";

    const curX = xOf(phi1Deg);
    const curY1 = yOf1(Math.max(yMin1, Math.min(yMax1, metrics.ratioNow)));
    ctx.fillStyle = mode === "single" ? cyan : yellow;
    ctx.strokeStyle = theme.bg.base;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(curX, curY1, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (mode === "double") {
      ctx.fillStyle = cyan;
      ctx.beginPath();
      ctx.arc(curX, yOne, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // --- 下图：转角相位差 φ2 - φ1 (°) ---
    const top2 = bot1 + gap;
    const bot2 = top2 + subH;
    const maxErrBound = Math.max(4, Math.abs(phaseLeadDeg(45, alphaDeg)) * 1.45);
    const yOf2 = (v: number) => bot2 - ((v + maxErrBound) / (2 * maxErrBound)) * subH;

    ctx.strokeStyle = theme.border.weak;
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, top2, plotW, subH);

    const yZero2 = yOf2(0);
    ctx.save();
    ctx.strokeStyle = theme.border.default;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, yZero2);
    ctx.lineTo(padL + plotW, yZero2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = blue;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    for (let deg = 0; deg <= 360; deg += 1) {
      const err = mode === "single" ? phaseLeadDeg(deg, alphaDeg) : 0;
      const x = xOf(deg);
      const y = yOf2(err);
      if (deg === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.family}`;
    ctx.fillText(
      mode === "single" ? "输出轴超前/滞后相位差 φ₂ − φ₁ (°)" : "双万向节输出相位差 φ₃ − φ₁ ≡ 0°",
      padL + 6,
      top2 + 15
    );
    ctx.fillStyle = theme.text.secondary;
    ctx.font = `500 10px ${theme.font.mono}`;
    ctx.textAlign = "right";
    ctx.fillText(`+${maxErrBound.toFixed(1)}°`, padL - 6, top2 + 10);
    ctx.fillText("0°", padL - 6, yZero2 + 3);
    ctx.fillText(`-${maxErrBound.toFixed(1)}°`, padL - 6, bot2 - 2);
    ctx.fillStyle = theme.text.primary;
    ctx.font = `600 11px ${theme.font.mono}`;
    ctx.fillText(`${metrics.phaseErr >= 0 ? "+" : ""}${metrics.phaseErr.toFixed(2)}°`, padL + plotW - 6, top2 + 15);
    ctx.textAlign = "left";

    const curY2 = yOf2(metrics.phaseErr);
    ctx.fillStyle = blue;
    ctx.strokeStyle = theme.bg.base;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(curX, curY2, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 贯穿两图的同步扫描游标
    ctx.save();
    ctx.strokeStyle = theme.text.primary;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(curX, padT - 4);
    ctx.lineTo(curX, cssH - padB + 2);
    ctx.stroke();
    ctx.restore();

    // 横轴刻度
    ctx.fillStyle = theme.text.tertiary;
    ctx.font = `500 10px ${theme.font.mono}`;
    [0, 90, 180, 270, 360].forEach((d) => {
      ctx.textAlign = d === 0 ? "left" : d === 360 ? "right" : "center";
      ctx.fillText(`${d}°`, xOf(d), cssH - 8);
    });
    ctx.textAlign = "left";

    ctx.restore();
  }, [phi1Deg, alphaDeg, mode, metrics, theme, chartResizeRev]);

  const scrubChart = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const padL = 50;
    const padR = 16;
    const plotW = Math.max(120, rect.width - padL - padR);
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
    setPlaying(false);
    setPhi1Deg(ratio * 360);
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
      title="万向节（虎克铰）3D 交互实验台"
      summary="立体呈现主动叉、十字轴与从动叉的空间正交啮合，调节轴间夹角 α 实时观察单万向节不等速波动与双万向节等速传动原理。"
      width="wide"
      lang="zh-Hans"
    >
      <Section heading="实时传动比与不等速性监测">
        <Text>
          单个万向节在轴间存在夹角 α 时，从动轴角速度 ω₂ 每转一圈会出现两次周期性波动；成对布置为双万向节（α₁ = α₂ 且中间轴两叉同平面）即可完全抵消波动实现等速传动。
        </Text>
        <Metrics
          metrics={[
            {
              label: "轴间夹角 α",
              value: `${alphaDeg}°`,
              detail: mode === "double" ? "Z 型布置 α₁ = α₂" : "单节偏转角",
            },
            {
              label: mode === "single" ? "瞬时输出 ω₂" : "输出轴转速 ω₃",
              value: `${metrics.omegaOutNow.toFixed(2)} rad/s`,
              detail: mode === "single" ? `输入 ω₁ = ${omega1.toFixed(1)} rad/s` : "严格恒等于 ω₁",
              tone: mode === "double" ? "success" : undefined,
            },
            {
              label: "单节速度波动范围",
              value: `${metrics.minRatio.toFixed(2)} ~ ${metrics.maxRatio.toFixed(2)}×`,
              detail: `cos α ~ 1 / cos α`,
            },
            {
              label: "输出速度不均匀度",
              value: mode === "double" ? "0.0%" : `${metrics.fluctuationPct.toFixed(1)}%`,
              detail: mode === "double" ? "已由第二万向节完全补偿" : alphaDeg >= 35 ? "夹角过大，动载荷剧增" : "随夹角 α 增大而急剧上升",
              tone: mode === "double" ? "success" : alphaDeg >= 35 ? "danger" : undefined,
            },
          ]}
        />
      </Section>

      <Section
        heading="3D 空间联动与角速度波动曲线"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((v) => !v)}
            />
            <Button label="3D 轴测" variant="quiet" onClick={() => setViewPreset(-24, 20, 1)} />
            <Button label="俯视看摆动" variant="quiet" onClick={() => setViewPreset(0, 60, 1)} />
            <Button label="正视看夹角" variant="quiet" onClick={() => setViewPreset(0, 0, 1.05)} />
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
          <Segmented<JointMode>
            value={mode}
            onChange={(val: JointMode) => setMode(val)}
            options={[
              { value: "single", label: "单万向节（不等速）" },
              { value: "double", label: "双万向节（等速传动）" },
            ]}
          />
          <Toggle
            label="显示 3D 夹角与部位标注"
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
              3D 实体虎克铰模型（主动叉 + 十字轴 + 从动叉空间正交锁合）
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
              onDoubleClick={() => setViewPreset(-24, 20, 1)}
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
              角速度波动 ω/ω₁ 与相位差曲线（点击或拖动定位 φ₁）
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
          <Grid columns={3} plain>
            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>轴间夹角 α</span>
                <span style={{ fontFamily: theme.font.mono }}>{alphaDeg}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={45}
                step={1}
                value={alphaDeg}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setAlphaDeg(Number(e.target.value))}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[1] }}
              />
            </div>

            <div style={sliderRowStyle}>
              <div style={sliderHeaderStyle}>
                <span>主动轴转速 ω₁</span>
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
                <span>手动定位转角 φ₁</span>
                <span style={{ fontFamily: theme.font.mono }}>{phi1Deg.toFixed(0)}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                step={1}
                value={Math.round(phi1Deg)}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  setPlaying(false);
                  setPhi1Deg(Number(e.target.value));
                }}
                style={{ width: "100%", accentColor: theme.dataviz.categorical[2] }}
              />
            </div>
          </Grid>
        </div>

        <div style={{ marginTop: 14 }}>
          {mode === "double" ? (
            <Callout tone="success" lead="双万向节等速传动的两个必要条件">
              ① 主动轴、从动轴与中间轴的夹角相等（α₁ = α₂ = {alphaDeg}°）；② 中间轴两端的两个叉面必须位于同一平面内。满足这两条时，尽管中间轴仍在脉动，输出轴转速 ω₃ 严格恒等于 ω₁。
            </Callout>
          ) : alphaDeg >= 35 ? (
            <Callout tone="danger" lead="单万向节夹角偏大，不等速冲击剧烈">
              当 α = {alphaDeg}° 时，输出角速度在 {metrics.minRatio.toFixed(2)}ω₁ ~ {metrics.maxRatio.toFixed(2)}ω₁ 间剧烈脉动（不均匀度 {metrics.fluctuationPct.toFixed(1)}%），会产生显著附加动载荷与振动，工程上高速传动通常限制 α ≤ 15°~20° 或改用双万向节。
            </Callout>
          ) : (
            <Callout tone="info" lead="尝试拖动 α 或切换到「双万向节」">
              拖动轴间夹角 α 可以看到：夹角越大，十字轴空间摆幅越明显、ω₂ 波动越剧烈；点击上方切换「双万向节（等速传动）」即可直观对比两节如何把波动完全抵消。
            </Callout>
          )}
        </div>
      </Section>

      <Section heading="万向节运动学公式与工程特性">
        <Text>
          设主动轴以恒定角速度 ω₁ 转动、转角为 φ₁，两轴间夹角为 α，则单万向节从动轴瞬时角速度 ω₂ 与主动轴角速度 ω₁ 之比为：
        </Text>
        <Equation>
          <Frac num="ω₂" den="ω₁" /> ={" "}
          <Frac
            num="cos α"
            den={
              <>
                1 − <Pow base="sin" exp="2" />α · <Pow base="cos" exp="2" />φ₁
              </>
            }
          />
        </Equation>

        <Table
          columns={["轴间夹角 α", "最小速比 cos α", "最大速比 1/cos α", "速度不均匀度", "工程建议"]}
          rows={[
            ["0°", "1.000", "1.000", "0.0%", "同轴直连，无速度波动"],
            ["15°", "0.966", "1.035", "6.9%", { text: "波动较小，汽车传动轴常用工作区", tone: "success" }],
            ["30°", "0.866", "1.155", "28.9%", { text: "明显脉动，建议成对使用双万向节", tone: "warning" }],
            ["45°", "0.707", "1.414", "70.7%", { text: "剧烈脉动与附加动载荷，仅限低速", tone: "danger" }],
          ]}
        />
      </Section>
    </Page>
  );
}
