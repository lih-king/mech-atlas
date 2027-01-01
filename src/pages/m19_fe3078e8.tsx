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
  useCanvasWheel,
  useGrokTheme,
  type ChangeEvent,
  type CSSProperties,
  type PointerEvent,
} from "grok/canvas";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Face3D {
  pts: Vec3[];
  depth: number;
  fill: string;
  stroke?: string;
  lineWidth?: number;
}

interface PathPt {
  x: number;
  y: number;
  s: number;
}

type ViewPreset = "iso" | "front" | "polygon" | "top";

const VIEW_PRESETS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: 0.44, pitch: 0.30, zoom: 1.0, label: "3D 立体视角" },
  front: { yaw: 0, pitch: 0, zoom: 1.02, label: "正视传动面" },
  polygon: { yaw: 0.14, pitch: 0.08, zoom: 1.62, label: "小链轮特写" },
  top: { yaw: 0, pitch: 1.24, zoom: 1.08, label: "俯视链板分层" },
};

function shadeRgb(base: [number, number, number], nx: number, ny: number, nz: number, specBoost = 0.38): string {
  const lx = 0.42;
  const ly = -0.58;
  const lz = 0.69;
  const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
  const rim = Math.max(0, -nx * 0.4 + ny * 0.3 - nz * 0.35) * 0.22;
  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen), 20) * specBoost;
  const k = 0.34 + diff * 0.66 + rim;
  const r = Math.min(255, Math.round(base[0] * k + 255 * spec));
  const g = Math.min(255, Math.round(base[1] * k + 255 * spec));
  const b = Math.min(255, Math.round(base[2] * k + 255 * spec));
  return `rgb(${r},${g},${b})`;
}

function faceNormal(p0: Vec3, p1: Vec3, p2: Vec3): Vec3 {
  const ux = p1.x - p0.x;
  const uy = p1.y - p0.y;
  const uz = p1.z - p0.z;
  const vx = p2.x - p0.x;
  const vy = p2.y - p0.y;
  const vz = p2.z - p0.z;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

function sampleClosedLoop(
  x1: number,
  R1: number,
  x2: number,
  R2: number,
  sag: number,
): { pts: PathPt[]; totalLen: number; topStartS: number; topEndS: number } {
  const a = x2 - x1;
  const sinPhi = Math.max(-0.85, Math.min(0.85, (R2 - R1) / a));
  const phi = Math.asin(sinPhi);

  // 顺时针闭合轨迹：小链轮左圆弧 -> 上紧边切线 -> 大链轮右圆弧 -> 下松边垂度曲线
  // 角度定义：0 为 +X，-PI/2 为顶部(-Y)，+PI/2 为底部(+Y)
  const a1Top = -Math.PI / 2 - phi;
  const a1Bot = Math.PI / 2 + phi;
  const a2Top = -Math.PI / 2 - phi;
  const a2Bot = Math.PI / 2 + phi;

  const raw: { x: number; y: number }[] = [];

  // 1. 小链轮包角圆弧（从底切点 a1Bot 顺时针经左侧 PI 到顶切点 a1Top + 2*PI）
  const arc1Start = a1Bot;
  const arc1End = a1Top + Math.PI * 2;
  const nArc1 = 64;
  for (let i = 0; i < nArc1; i += 1) {
    const ang = arc1Start + (i / nArc1) * (arc1End - arc1Start);
    raw.push({ x: x1 + R1 * Math.cos(ang), y: R1 * Math.sin(ang) });
  }

  const topStartIdx = raw.length;
  // 2. 上紧边（直线切线，略带多边形弦长跳动在绘制时实时叠加）
  const p1Top = { x: x1 + R1 * Math.cos(a1Top), y: R1 * Math.sin(a1Top) };
  const p2Top = { x: x2 + R2 * Math.cos(a2Top), y: R2 * Math.sin(a2Top) };
  const nTop = 40;
  for (let i = 0; i < nTop; i += 1) {
    const t = i / nTop;
    raw.push({ x: p1Top.x + (p2Top.x - p1Top.x) * t, y: p1Top.y + (p2Top.y - p1Top.y) * t });
  }
  const topEndIdx = raw.length;

  // 3. 大链轮包角圆弧（从顶切点 a2Top 顺时针经右侧 0 到底切点 a2Bot）
  const nArc2 = 80;
  for (let i = 0; i < nArc2; i += 1) {
    const ang = a2Top + (i / nArc2) * (a2Bot - a2Top);
    raw.push({ x: x2 + R2 * Math.cos(ang), y: R2 * Math.sin(ang) });
  }

  // 4. 下松边（抛物线悬链垂度）
  const p2Bot = { x: x2 + R2 * Math.cos(a2Bot), y: R2 * Math.sin(a2Bot) };
  const p1Bot = { x: x1 + R1 * Math.cos(a1Bot), y: R1 * Math.sin(a1Bot) };
  const nBot = 48;
  for (let i = 0; i < nBot; i += 1) {
    const t = i / nBot;
    const drop = 4 * sag * t * (1 - t);
    raw.push({
      x: p2Bot.x + (p1Bot.x - p2Bot.x) * t,
      y: p2Bot.y + (p1Bot.y - p2Bot.y) * t + drop,
    });
  }

  const pts: PathPt[] = [];
  let acc = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (i > 0) {
      acc += Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y);
    }
    pts.push({ x: raw[i].x, y: raw[i].y, s: acc });
  }
  const closeSeg = Math.hypot(raw[0].x - raw[raw.length - 1].x, raw[0].y - raw[raw.length - 1].y);
  const totalLen = acc + closeSeg;
  return {
    pts,
    totalLen,
    topStartS: pts[topStartIdx].s,
    topEndS: pts[topEndIdx].s,
  };
}

function evalLoop(pts: PathPt[], totalLen: number, sInput: number): { x: number; y: number } {
  const s = ((sInput % totalLen) + totalLen) % totalLen;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid].s <= s) lo = mid;
    else hi = mid - 1;
  }
  const p0 = pts[lo];
  const p1 = pts[(lo + 1) % pts.length];
  const s1 = lo + 1 < pts.length ? p1.s : totalLen;
  const span = Math.max(1e-6, s1 - p0.s);
  const t = (s - p0.s) / span;
  return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
}

export default function App() {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";

  const [z1, setZ1] = useState<number>(9);
  const [z2, setZ2] = useState<number>(23);
  const [rpm1, setRpm1] = useState<number>(36);
  const [sagFactor, setSagFactor] = useState<number>(10);
  const [playing, setPlaying] = useState<boolean>(true);

  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [dragging, setDragging] = useState<boolean>(false);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [showPolygonGuide, setShowPolygonGuide] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const theta1Ref = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  useCanvasWheel(canvasRef, (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = Math.max(0.65, Math.min(2.3, camRef.current.targetZoom * factor));
  });

  const camRef = useRef({
    yaw: VIEW_PRESETS.iso.yaw,
    pitch: VIEW_PRESETS.iso.pitch,
    zoom: VIEW_PRESETS.iso.zoom,
    targetYaw: VIEW_PRESETS.iso.yaw,
    targetPitch: VIEW_PRESETS.iso.pitch,
    targetZoom: VIEW_PRESETS.iso.zoom,
    velYaw: 0,
    velPitch: 0,
  });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const geom = useMemo(() => {
    const p = 15.875; // 国标 10A 链节距 (mm)
    const R1 = p / (2 * Math.sin(Math.PI / z1));
    const R2 = p / (2 * Math.sin(Math.PI / z2));
    const ratio = z2 / z1;
    const rpm2 = rpm1 / ratio;

    // 精确求中心距，使闭合链条周长恰好等于偶数倍节距（保证滚子 1:1 严丝合缝落入两链轮齿槽）
    const baseCenter = Math.max((R1 + R2) * 1.48, 130);
    const roughLoop = sampleClosedLoop(-baseCenter * 0.52, R1, baseCenter * 0.48, R2, sagFactor);
    const linkCount = Math.max(24, Math.round(roughLoop.totalLen / p / 2) * 2);

    // 二分法精确收敛中心距 a，使得闭合路径周长 === linkCount * p
    let loA = R1 + R2 + 24;
    let hiA = R1 + R2 + 260;
    for (let iter = 0; iter < 24; iter += 1) {
      const mid = (loA + hiA) * 0.5;
      const test = sampleClosedLoop(-mid * 0.52, R1, mid * 0.48, R2, sagFactor);
      if (test.totalLen < linkCount * p) loA = mid;
      else hiA = mid;
    }
    const centerDist = (loA + hiA) * 0.5;
    const x1 = -centerDist * 0.52;
    const x2 = centerDist * 0.48;
    const loop = sampleClosedLoop(x1, R1, x2, R2, sagFactor);

    const omega1 = (rpm1 * Math.PI * 2) / 60;
    const vAvg = (z1 * p * rpm1) / 60000; // m/s
    const vMax = (R1 * omega1) / 1000; // m/s
    const vMin = vMax * Math.cos(Math.PI / z1); // m/s
    const speedFluctPct = (1 - Math.cos(Math.PI / z1)) * 100;
    const chordalBounceMm = R1 * (1 - Math.cos(Math.PI / z1));
    const wrap1Deg = 180 - 2 * ((Math.asin(Math.min(0.85, (R2 - R1) / centerDist)) * 180) / Math.PI);

    return {
      p,
      R1,
      R2,
      ratio,
      rpm2,
      linkCount,
      centerDist,
      x1,
      x2,
      loop,
      vAvg,
      vMax,
      vMin,
      speedFluctPct,
      chordalBounceMm,
      wrap1Deg,
    };
  }, [z1, z2, rpm1, sagFactor]);

  const applyView = (v: ViewPreset) => {
    setViewPreset(v);
    const cam = camRef.current;
    const twoPi = Math.PI * 2;
    const rawDiff = (((VIEW_PRESETS[v].yaw - cam.targetYaw) % twoPi) + twoPi * 1.5) % twoPi - Math.PI;
    cam.targetYaw = cam.targetYaw + rawDiff;
    cam.targetPitch = VIEW_PRESETS[v].pitch;
    cam.targetZoom = VIEW_PRESETS[v].zoom;
    cam.velYaw = 0;
    cam.velPitch = 0;
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
    setDragging(true);
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const prev = pointersRef.current.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchDistRef.current && pinchDistRef.current > 10) {
        const scaleRatio = dist / pinchDistRef.current;
        camRef.current.targetZoom = Math.max(0.65, Math.min(2.3, camRef.current.targetZoom * scaleRatio));
      }
      pinchDistRef.current = dist;
      return;
    }

    const sens = 0.0065;
    const dYaw = dx * sens;
    const dPitch = -dy * sens;
    camRef.current.targetYaw += dYaw;
    camRef.current.targetPitch = Math.max(-1.35, Math.min(1.35, camRef.current.targetPitch + dPitch));
    camRef.current.velYaw = dYaw * 18;
    camRef.current.velPitch = dPitch * 18;
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (pointersRef.current.size < 2) pinchDistRef.current = null;
    if (pointersRef.current.size === 0) setDragging(false);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let rafId = 0;

    const sprocket1Rgb: [number, number, number] = isDark ? [104, 174, 232] : [64, 132, 192];
    const sprocket2Rgb: [number, number, number] = isDark ? [132, 162, 202] : [96, 126, 166];
    const rollerRgb: [number, number, number] = isDark ? [232, 238, 248] : [206, 214, 226];
    const innerPlateRgb: [number, number, number] = isDark ? [238, 176, 72] : [206, 144, 42];
    const outerPlateRgb: [number, number, number] = isDark ? [84, 98, 124] : [66, 80, 104];
    const pinRgb: [number, number, number] = isDark ? [246, 114, 128] : [214, 62, 86];
    const shaftRgb: [number, number, number] = isDark ? [148, 162, 184] : [118, 132, 152];

    const palette = {
      bgTop: isDark ? "#0d1322" : "#f1f5f9",
      bgBottom: isDark ? "#060913" : "#e2e8f0",
      grid: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
      shadow: isDark ? "rgba(0,0,0,0.38)" : "rgba(15,23,42,0.14)",
      stroke: isDark ? "rgba(8,14,26,0.46)" : "rgba(15,23,42,0.22)",
      label: isDark ? "#f1f5f9" : "#0f172a",
      muted: isDark ? "#94a3b8" : "#475569",
      tightColor: isDark ? "#fb7185" : "#e11d48",
      slackColor: isDark ? "#38bdf8" : "#0284c7",
      polyColor: isDark ? "#fbbf24" : "#d97706",
    };

    const draw = (now: number) => {
      if (document.hidden) {
        lastTimeRef.current = now;
        rafId = requestAnimationFrame(draw);
        return;
      }
      const dt = lastTimeRef.current ? Math.min(0.05, (now - lastTimeRef.current) / 1000) : 0.016;
      lastTimeRef.current = now;

      const cam = camRef.current;
      if (pointersRef.current.size === 0) {
        cam.targetYaw += cam.velYaw * dt;
        cam.targetPitch = Math.max(-1.35, Math.min(1.35, cam.targetPitch + cam.velPitch * dt));
        const friction = Math.exp(-7.5 * dt);
        cam.velYaw *= friction;
        cam.velPitch *= friction;
        if (Math.abs(cam.velYaw) < 0.001) cam.velYaw = 0;
        if (Math.abs(cam.velPitch) < 0.001) cam.velPitch = 0;
      }
      const ease = 1 - Math.exp(-15 * dt);
      cam.yaw += (cam.targetYaw - cam.yaw) * ease;
      cam.pitch += (cam.targetPitch - cam.pitch) * ease;
      cam.zoom += (cam.targetZoom - cam.zoom) * ease;

      if (playing) {
        const omega1 = (rpm1 * Math.PI * 2) / 60;
        theta1Ref.current += omega1 * dt;
      }

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.max(300, rect.width);
      const H = Math.max(340, rect.height);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
      bgGrad.addColorStop(0, palette.bgTop);
      bgGrad.addColorStop(1, palette.bgBottom);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const span = geom.centerDist + geom.R1 + geom.R2 + 60;
      const baseScale = (Math.min(W - 44, H - 64) / span) * 1.18 * cam.zoom;
      const camDist = span * 3.2;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      // 小链轮特写时将镜头中心微微偏向小链轮
      const focusX = viewPreset === "polygon" ? geom.x1 + 12 : 0;

      const toView = (x: number, y: number, z: number): Vec3 => {
        const px = x - focusX;
        const rx = px * cosY + z * sinY;
        const rz0 = -px * sinY + z * cosY;
        const ry = y * cosP - rz0 * sinP;
        const rz = y * sinP + rz0 * cosP;
        return { x: rx, y: ry, z: rz };
      };

      const project = (v: Vec3): { sx: number; sy: number; k: number } => {
        const k = camDist / Math.max(camDist * 0.25, camDist - v.z);
        return {
          sx: W / 2 + v.x * baseScale * k,
          sy: H / 2 + v.y * baseScale * k,
          k,
        };
      };

      // 地面参考网格
      const floorY = Math.max(geom.R1, geom.R2) + 34;
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -160; gx <= 160; gx += 32) {
        const p1 = project(toView(gx, floorY, -80));
        const p2 = project(toView(gx, floorY, 80));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      for (let gz = -80; gz <= 80; gz += 32) {
        const p1 = project(toView(-160, floorY, gz));
        const p2 = project(toView(160, floorY, gz));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      ctx.stroke();

      const faces: Face3D[] = [];
      const pushDoubleSidedQuad = (pts: Vec3[], rgb: [number, number, number], spec = 0.36, stroke?: string) => {
        const n = faceNormal(pts[0], pts[1], pts[2]);
        const sign = n.z >= 0 ? 1 : -1;
        const depth = (pts[0].z + pts[1].z + pts[2].z + pts[3].z) * 0.25;
        faces.push({
          pts,
          depth,
          fill: shadeRgb(rgb, n.x * sign, n.y * sign, n.z * sign, spec),
          stroke,
          lineWidth: stroke ? 0.6 : undefined,
        });
      };

      // ---------- 运动学同步相位：滚子严格落入链轮弧形齿槽 ----------
      const theta1 = theta1Ref.current; // 小链轮顺时针转角
      // 滚子沿闭合轨迹的线位移 sOffset = (theta1 / (2*PI/z1)) * p
      const sOffset = (theta1 / ((Math.PI * 2) / z1)) * geom.p;

      // 计算两链轮精确啮合转角，使齿槽中心与位于圆弧上的滚子 1:1 严格对齐
      const sinPhi = Math.max(-0.85, Math.min(0.85, (geom.R2 - geom.R1) / geom.centerDist));
      const phi = Math.asin(sinPhi);
      const a1Bot = Math.PI / 2 + phi;
      const a2Top = -Math.PI / 2 - phi;

      // 第 0 颗滚子在 s=0 时恰位于小链轮底切点 a1Bot，因此小链轮齿槽角度 = a1Bot + theta1
      const sprocket1Rot = a1Bot + theta1;
      // 大链轮顶切点对应路径弧长 topEndS，保证大链轮齿槽与落入的滚子 1:1 相位同步
      const phase2Offset = ((sOffset - geom.loop.topEndS) / geom.p) * ((Math.PI * 2) / z2);
      const sprocket2Rot = a2Top + phase2Offset;

      // ---------- 1. 立体链轮绘制（严格分层 z ∈ [-3.0, +3.0]，绝不与内外链板穿模） ----------
      const pushSprocket = (
        cx: number,
        zCount: number,
        R: number,
        rot: number,
        rgb: [number, number, number],
      ) => {
        const halfW = 3.0;
        const rRoller = 4.5;
        const rRoot = R - rRoller;
        const rTip = R + 4.0;
        const rHub = Math.min(rRoot * 0.62, 16);
        const step = (Math.PI * 2) / zCount;

        // 轮毂与传动轴
        const hubW = 8.5;
        const shaftW = 15.5;
        const rShaft = Math.min(rHub * 0.52, 7.5);
        const segs = 14;
        const hF: Vec3[] = [];
        const hB: Vec3[] = [];
        const sF: Vec3[] = [];
        const sB: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const a = rot + (i / segs) * Math.PI * 2;
          hF.push(toView(cx + rHub * Math.cos(a), rHub * Math.sin(a), hubW));
          hB.push(toView(cx + rHub * Math.cos(a), rHub * Math.sin(a), -hubW));
          sF.push(toView(cx + rShaft * Math.cos(a), rShaft * Math.sin(a), shaftW));
          sB.push(toView(cx + rShaft * Math.cos(a), rShaft * Math.sin(a), -shaftW));
        }
        const hInF: Vec3[] = [];
        const hInB: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const a = rot + (i / segs) * Math.PI * 2;
          hInF.push(toView(cx + rShaft * Math.cos(a), rShaft * Math.sin(a), hubW));
          hInB.push(toView(cx + rShaft * Math.cos(a), rShaft * Math.sin(a), -hubW));
        }
        const cF = toView(cx, 0, shaftW);
        const cB = toView(cx, 0, -shaftW);
        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          pushDoubleSidedQuad([hB[i], hF[i], hF[next], hB[next]], rgb, 0.3);
          pushDoubleSidedQuad([hInF[i], hF[i], hF[next], hInF[next]], rgb, 0.26);
          pushDoubleSidedQuad([hInB[i], hInB[next], hB[next], hB[i]], rgb, 0.26);
          pushDoubleSidedQuad([sB[i], sF[i], sF[next], sB[next]], shaftRgb, 0.38);
          pushDoubleSidedQuad([cF, sF[i], sF[next], cF], shaftRgb, 0.25);
          pushDoubleSidedQuad([cB, sB[next], sB[i], cB], shaftRgb, 0.25);
        }

        // 逐齿立体扇区（齿槽在 k*step，尖齿峰在 (k+0.5)*step，确保每个滚子恰好卡进凹槽！）
        for (let k = 0; k < zCount; k += 1) {
          const aValley = rot + k * step;
          const aNextValley = rot + (k + 1) * step;
          const aMid = rot + (k + 0.5) * step;

          // 轮盘扇区
          const p0F = toView(cx + rHub * Math.cos(aValley), rHub * Math.sin(aValley), halfW);
          const p1F = toView(cx + rRoot * Math.cos(aValley), rRoot * Math.sin(aValley), halfW);
          const p2F = toView(cx + rRoot * Math.cos(aNextValley), rRoot * Math.sin(aNextValley), halfW);
          const p3F = toView(cx + rHub * Math.cos(aNextValley), rHub * Math.sin(aNextValley), halfW);

          const p0B = toView(cx + rHub * Math.cos(aValley), rHub * Math.sin(aValley), -halfW);
          const p1B = toView(cx + rRoot * Math.cos(aValley), rRoot * Math.sin(aValley), -halfW);
          const p2B = toView(cx + rRoot * Math.cos(aNextValley), rRoot * Math.sin(aNextValley), -halfW);
          const p3B = toView(cx + rHub * Math.cos(aNextValley), rHub * Math.sin(aNextValley), -halfW);

          pushDoubleSidedQuad([p0F, p1F, p2F, p3F], rgb, 0.24);
          pushDoubleSidedQuad([p0B, p3B, p2B, p1B], rgb, 0.24);
          // 轮盘齿根圆弧外侧壁（封死相邻两齿间的空腔）
          pushDoubleSidedQuad([p1B, p1F, p2F, p2B], rgb, 0.3);

          // 独立 3D 链齿块（位于两滚子之间）
          const aBaseL = aMid - step * 0.26;
          const aTipL = aMid - step * 0.09;
          const aTipR = aMid + step * 0.09;
          const aBaseR = aMid + step * 0.26;

          const fBL = toView(cx + rRoot * Math.cos(aBaseL), rRoot * Math.sin(aBaseL), halfW);
          const fTL = toView(cx + rTip * Math.cos(aTipL), rTip * Math.sin(aTipL), halfW);
          const fTR = toView(cx + rTip * Math.cos(aTipR), rTip * Math.sin(aTipR), halfW);
          const fBR = toView(cx + rRoot * Math.cos(aBaseR), rRoot * Math.sin(aBaseR), halfW);

          const bBL = toView(cx + rRoot * Math.cos(aBaseL), rRoot * Math.sin(aBaseL), -halfW);
          const bTL = toView(cx + rTip * Math.cos(aTipL), rTip * Math.sin(aTipL), -halfW);
          const bTR = toView(cx + rTip * Math.cos(aTipR), rTip * Math.sin(aTipR), -halfW);
          const bBR = toView(cx + rRoot * Math.cos(aBaseR), rRoot * Math.sin(aBaseR), -halfW);

          pushDoubleSidedQuad([fBL, fTL, fTR, fBR], rgb, 0.36, palette.stroke);
          pushDoubleSidedQuad([bBL, bBR, bTR, bTL], rgb, 0.30, palette.stroke);
          pushDoubleSidedQuad([fTL, bTL, bTR, fTR], rgb, 0.44);
          pushDoubleSidedQuad([fBL, bBL, bTL, fTL], rgb, 0.32);
          pushDoubleSidedQuad([fTR, bTR, bBR, fBR], rgb, 0.32);
        }
      };

      pushSprocket(geom.x1, z1, geom.R1, sprocket1Rot, sprocket1Rgb);
      pushSprocket(geom.x2, z2, geom.R2, sprocket2Rot, sprocket2Rgb);

      // ---------- 2. 逐节立体滚子链（滚子 + 内链板 + 外链板 + 销轴，严格 Z 轴分层零穿模） ----------
      // 多边形效应实时弦长跳动：小链轮当前咬合齿偏角 beta ∈ [-PI/z1, +PI/z1]
      const pitchStep1 = (Math.PI * 2) / z1;
      const beta1 = (((theta1 % pitchStep1) + pitchStep1) % pitchStep1) - pitchStep1 * 0.5;
      const chordalDrop = geom.R1 * (1 - Math.cos(beta1)); // 顶部链节随多边形旋转上下跳动量！

      const rollerPos: { x: number; y: number }[] = [];
      for (let i = 0; i < geom.linkCount; i += 1) {
        const s = (sOffset + i * geom.p) % geom.loop.totalLen;
        const pt = evalLoop(geom.loop.pts, geom.loop.totalLen, s);
        // 在上紧边施加真实多边形弦长上下跳动
        let dy = 0;
        if (s >= geom.loop.topStartS && s <= geom.loop.topEndS) {
          const u = (s - geom.loop.topStartS) / Math.max(1, geom.loop.topEndS - geom.loop.topStartS);
          dy = chordalDrop * (1 - u * 0.65);
        }
        rollerPos.push({ x: pt.x, y: pt.y + dy });
      }

      // 绘制每一节的滚子、销轴和交替内外链板
      for (let i = 0; i < geom.linkCount; i += 1) {
        const pA = rollerPos[i];
        const pB = rollerPos[(i + 1) % geom.linkCount];
        const dx = pB.x - pA.x;
        const dy = pB.y - pA.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;

        // 2a. 圆柱滚子（z ∈ [-4.2, +4.2]，卡在链轮凹槽里）
        const rRol = 4.1;
        const zRol = 4.2;
        const rSegs = 8;
        const rf: Vec3[] = [];
        const rb: Vec3[] = [];
        for (let j = 0; j < rSegs; j += 1) {
          const a = (j / rSegs) * Math.PI * 2;
          rf.push(toView(pA.x + rRol * Math.cos(a), pA.y + rRol * Math.sin(a), zRol));
          rb.push(toView(pA.x + rRol * Math.cos(a), pA.y + rRol * Math.sin(a), -zRol));
        }
        const rCF = toView(pA.x, pA.y, zRol);
        const rCB = toView(pA.x, pA.y, -zRol);
        for (let j = 0; j < rSegs; j += 1) {
          const next = (j + 1) % rSegs;
          pushDoubleSidedQuad([rb[j], rf[j], rf[next], rb[next]], rollerRgb, 0.48);
          pushDoubleSidedQuad([rCF, rf[j], rf[next], rCF], rollerRgb, 0.32);
          pushDoubleSidedQuad([rCB, rb[next], rb[j], rCB], rollerRgb, 0.32);
        }

        // 2b. 实心圆柱销轴（贯穿内外链板 z ∈ [-9.4, +9.4]，含侧壁与红宝石端面）
        const rPin = 2.0;
        const zPin = 9.4;
        const pF0 = toView(pA.x - rPin, pA.y - rPin, zPin);
        const pF1 = toView(pA.x + rPin, pA.y - rPin, zPin);
        const pF2 = toView(pA.x + rPin, pA.y + rPin, zPin);
        const pF3 = toView(pA.x - rPin, pA.y + rPin, zPin);
        const pB0 = toView(pA.x - rPin, pA.y - rPin, -zPin);
        const pB1 = toView(pA.x + rPin, pA.y - rPin, -zPin);
        const pB2 = toView(pA.x + rPin, pA.y + rPin, -zPin);
        const pB3 = toView(pA.x - rPin, pA.y + rPin, -zPin);
        pushDoubleSidedQuad([pF0, pF1, pF2, pF3], pinRgb, 0.5);
        pushDoubleSidedQuad([pB0, pB3, pB2, pB1], pinRgb, 0.5);
        pushDoubleSidedQuad([pB0, pF0, pF1, pB1], pinRgb, 0.4);
        pushDoubleSidedQuad([pB1, pF1, pF2, pB2], pinRgb, 0.4);
        pushDoubleSidedQuad([pB2, pF2, pF3, pB3], pinRgb, 0.4);
        pushDoubleSidedQuad([pB3, pF3, pF0, pB0], pinRgb, 0.4);

        // 2c. 交替内外链板（严格 Z 分层：内链板 ±[4.6, 6.4]，外链板 ±[6.7, 8.6]，绝对不与链轮 ±3.0 穿模！）
        const isOuter = i % 2 === 0;
        const zIn = isOuter ? 6.7 : 4.6;
        const zOut = isOuter ? 8.6 : 6.4;
        const plateRgb = isOuter ? outerPlateRgb : innerPlateRgb;
        const halfH = isOuter ? 4.8 : 4.3;
        const ext = 3.2;

        const c0 = { x: pA.x - ux * ext + nx * halfH, y: pA.y - uy * ext + ny * halfH };
        const c1 = { x: pB.x + ux * ext + nx * halfH, y: pB.y + uy * ext + ny * halfH };
        const c2 = { x: pB.x + ux * ext - nx * halfH, y: pB.y + uy * ext - ny * halfH };
        const c3 = { x: pA.x - ux * ext - nx * halfH, y: pA.y - uy * ext - ny * halfH };

        for (const side of [1, -1]) {
          const za = side * zIn;
          const zb = side * zOut;
          const qA = [
            toView(c0.x, c0.y, za),
            toView(c1.x, c1.y, za),
            toView(c2.x, c2.y, za),
            toView(c3.x, c3.y, za),
          ];
          const qB = [
            toView(c0.x, c0.y, zb),
            toView(c1.x, c1.y, zb),
            toView(c2.x, c2.y, zb),
            toView(c3.x, c3.y, zb),
          ];
          pushDoubleSidedQuad(qB, plateRgb, 0.36, palette.stroke);
          pushDoubleSidedQuad(qA, plateRgb, 0.28);
          pushDoubleSidedQuad([qA[0], qB[0], qB[1], qA[1]], plateRgb, 0.34);
          pushDoubleSidedQuad([qA[2], qB[2], qB[3], qA[3]], plateRgb, 0.34);
          pushDoubleSidedQuad([qA[1], qB[1], qB[2], qA[2]], plateRgb, 0.32);
          pushDoubleSidedQuad([qA[3], qB[3], qB[0], qA[0]], plateRgb, 0.32);
        }
      }

      // 画家算法由远到近绘制所有 3D 面片
      faces.sort((a, b) => a.depth - b.depth);
      for (let i = 0; i < faces.length; i += 1) {
        const f = faces[i];
        ctx.beginPath();
        for (let j = 0; j < f.pts.length; j += 1) {
          const pr = project(f.pts[j]);
          if (j === 0) ctx.moveTo(pr.sx, pr.sy);
          else ctx.lineTo(pr.sx, pr.sy);
        }
        ctx.closePath();
        ctx.fillStyle = f.fill;
        ctx.fill();
        if (f.stroke) {
          ctx.strokeStyle = f.stroke;
          ctx.lineWidth = f.lineWidth ?? 0.65;
          ctx.stroke();
        }
      }

      // ---------- 3. 多边形效应正 z₁ 边形高亮辅助线 + 可开关 3D 标注 ----------
      if (!pureMode && showPolygonGuide) {
        ctx.save();
        ctx.strokeStyle = palette.polyColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        for (let k = 0; k <= z1; k += 1) {
          const a = sprocket1Rot + k * ((Math.PI * 2) / z1);
          const pr = project(toView(geom.x1 + geom.R1 * Math.cos(a), geom.R1 * Math.sin(a), 10.5));
          if (k === 0) ctx.moveTo(pr.sx, pr.sy);
          else ctx.lineTo(pr.sx, pr.sy);
        }
        ctx.stroke();
        ctx.restore();
      }

      if (!pureMode && showLabels) {
        const pTight = project(toView(0, -(geom.R1 + geom.R2) * 0.52 - 14, 10));
        const pSlack = project(toView(0, (geom.R1 + geom.R2) * 0.52 + sagFactor + 16, 10));
        const pS1 = project(toView(geom.x1, 0, 18));
        const pS2 = project(toView(geom.x2, 0, 18));

        ctx.save();
        ctx.font = "700 12px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = palette.tightColor;
        ctx.fillText("紧边（承载拉力 + 多边形弦跳）→", pTight.sx, Math.max(20, pTight.sy));
        ctx.fillStyle = palette.slackColor;
        ctx.fillText(`← 松边（垂度 ${sagFactor} mm）`, pSlack.sx, Math.min(H - 28, pSlack.sy));
        ctx.fillStyle = palette.label;
        ctx.fillText(`主动小链轮 z₁=${z1}`, pS1.sx, pS1.sy + 26);
        ctx.fillText(`从动大链轮 z₂=${z2}`, pS2.sx, pS2.sy + 26);
        ctx.restore();
      }

      ctx.font = "500 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.fillText("拖动 360° 丝滑旋转 · 滚轮/双指缩放 · 双击复位", 14, H - 12);
      ctx.textAlign = "right";
      ctx.fillStyle = palette.label;
      ctx.fillText(`速度不均率 δ_v = ${geom.speedFluctPct.toFixed(1)}% · 弦跳 ${geom.chordalBounceMm.toFixed(2)} mm`, W - 14, H - 12);

      // ---------- 4. 联动绘制下方实时多边形效应链速周期脉动波形 ----------
      const wCanvas = waveCanvasRef.current;
      if (wCanvas) {
        const wRect = wCanvas.getBoundingClientRect();
        const wW = Math.max(280, wRect.width);
        const wH = Math.max(116, wRect.height);
        if (wCanvas.width !== Math.round(wW * dpr) || wCanvas.height !== Math.round(wH * dpr)) {
          wCanvas.width = Math.round(wW * dpr);
          wCanvas.height = Math.round(wH * dpr);
        }
        const wCtx = wCanvas.getContext("2d");
        if (wCtx) {
          wCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          wCtx.clearRect(0, 0, wW, wH);
          wCtx.fillStyle = isDark ? "#0b1120" : "#f8fafc";
          wCtx.fillRect(0, 0, wW, wH);

          const padL = 52;
          const padR = 16;
          const padT = 16;
          const padB = 22;
          const plotW = wW - padL - padR;
          const plotH = wH - padT - padB;

          const vTop = geom.vMax * 1.04;
          const vBot = geom.vMax * Math.min(0.84, Math.cos(Math.PI / 7) * 0.96);
          const toY = (v: number) => padT + ((vTop - v) / Math.max(1e-5, vTop - vBot)) * plotH;

          // 基准线 v_max / v_min
          wCtx.strokeStyle = palette.grid;
          wCtx.lineWidth = 1;
          wCtx.beginPath();
          wCtx.moveTo(padL, toY(geom.vMax));
          wCtx.lineTo(wW - padR, toY(geom.vMax));
          wCtx.moveTo(padL, toY(geom.vMin));
          wCtx.lineTo(wW - padR, toY(geom.vMin));
          wCtx.stroke();

          // 4 个啮合周期的余弦拱形速度脉动曲线 v(β) = R1·ω1·cos(β)
          const cycles = 4;
          wCtx.strokeStyle = palette.polyColor;
          wCtx.lineWidth = 2.2;
          wCtx.beginPath();
          for (let px = 0; px <= plotW; px += 2) {
            const u = (px / plotW) * cycles;
            const frac = u - Math.floor(u);
            const b = (frac - 0.5) * pitchStep1;
            const vVal = geom.vMax * Math.cos(b);
            const py = toY(vVal);
            if (px === 0) wCtx.moveTo(padL + px, py);
            else wCtx.lineTo(padL + px, py);
          }
          wCtx.stroke();

          // 实时红点（与 3D 小链轮当前咬合相位完全同步）
          const curCycleFrac = ((theta1 % (pitchStep1 * cycles)) / (pitchStep1 * cycles) + 1) % 1;
          const dotX = padL + curCycleFrac * plotW;
          const curV = geom.vMax * Math.cos(beta1);
          const dotY = toY(curV);
          wCtx.fillStyle = palette.tightColor;
          wCtx.beginPath();
          wCtx.arc(dotX, dotY, 4.5, 0, Math.PI * 2);
          wCtx.fill();

          wCtx.font = "600 11px system-ui, -apple-system, sans-serif";
          wCtx.fillStyle = palette.muted;
          wCtx.textAlign = "right";
          wCtx.fillText(`${geom.vMax.toFixed(2)}`, padL - 6, toY(geom.vMax) + 4);
          wCtx.fillText(`${geom.vMin.toFixed(2)}`, padL - 6, toY(geom.vMin) + 4);
          wCtx.textAlign = "left";
          wCtx.fillStyle = palette.label;
          wCtx.fillText(`实时瞬时链速 v(t) = ${curV.toFixed(3)} m/s（每转 ${z1} 次脉动）`, padL + 6, padT + 10);
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [geom, z1, z2, rpm1, sagFactor, playing, pureMode, showLabels, showPolygonGuide, viewPreset, isDark]);

  const sliderRowStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: "10px 12px",
    borderRadius: 10,
    border: `1px solid ${theme.border.default}`,
    background: theme.bg.subtle,
  };

  const sliderHeaderStyle: CSSProperties = {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    fontSize: "13px",
    color: theme.text.primary,
  };

  const valueMonoStyle: CSSProperties = {
    fontFamily: theme.font.mono,
    fontWeight: 600,
    fontSize: "13px",
    color: theme.text.primary,
  };

  const rangeStyle: CSSProperties = {
    width: "100%",
    accentColor: theme.dataviz.categorical[0],
    cursor: "pointer",
  };

  return (
    <Page
      title="滚子链传动与多边形效应 3D 动态交互页"
      summary="严格按节距 p 落槽零穿模的 3D 滚子链传动实验台：将小链轮齿数 z₁ 从 9 调到 25，直观对比正多边形弦长跳动与链速周期脉动（多边形效应）。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="滚子链 3D 分层啮合实验台"
        caption="滚子、金黄色内链板、深灰外链板与红色销轴严格按 Z 轴独立分层，与链轮齿槽 1:1 严丝合缝咬合。"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((p) => !p)}
            />
            <Button
              label="极少齿对比 (z₁=7)"
              variant="quiet"
              icon="refresh"
              onClick={() => {
                setZ1(7);
                applyView("polygon");
              }}
            />
          </div>
        }
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
          <Segmented<ViewPreset>
            options={[
              { value: "iso", label: VIEW_PRESETS.iso.label },
              { value: "front", label: VIEW_PRESETS.front.label },
              { value: "polygon", label: VIEW_PRESETS.polygon.label },
              { value: "top", label: VIEW_PRESETS.top.label },
            ]}
            value={viewPreset}
            onChange={(v: ViewPreset) => applyView(v)}
          />
        </div>

        <div
          style={{
            width: "100%",
            height: 430,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            touchAction: "none",
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={() => applyView("iso")}
            style={{ width: "100%", height: "100%", display: "block", cursor: dragging ? "grabbing" : "grab" }}
          />
        </div>

        <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
          <Toggle label="一键纯净动态视角" value={pureMode} onChange={setPureMode} />
          <Toggle label="高亮正 z₁ 边形轮廓" value={showPolygonGuide} onChange={setShowPolygonGuide} disabled={pureMode} />
          <Toggle label="显示紧边/松边标注" value={showLabels} onChange={setShowLabels} disabled={pureMode} />
        </div>

        <div
          style={{
            width: "100%",
            height: 124,
            borderRadius: 12,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
          }}
        >
          <canvas ref={waveCanvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
        </div>
      </Section>

      <Section heading="链轮齿数与运行参数调节">
        <Grid columns={2} plain>
          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动小链轮齿数 z₁（调小可放大多边形效应！）</span>
              <span style={valueMonoStyle}>{z1} 齿</span>
            </div>
            <input
              type="range"
              min={7}
              max={25}
              step={1}
              value={z1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ1(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>从动大链轮齿数 z₂</span>
              <span style={valueMonoStyle}>{z2} 齿</span>
            </div>
            <input
              type="range"
              min={15}
              max={38}
              step={1}
              value={z2}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ2(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动小链轮转速 n₁</span>
              <span style={valueMonoStyle}>{rpm1} rpm</span>
            </div>
            <input
              type="range"
              min={10}
              max={90}
              step={2}
              value={rpm1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setRpm1(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>松边垂度（下垂量）</span>
              <span style={valueMonoStyle}>{sagFactor} mm</span>
            </div>
            <input
              type="range"
              min={0}
              max={22}
              step={1}
              value={sagFactor}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setSagFactor(Number(e.target.value))}
            />
          </div>
        </Grid>
      </Section>

      <Section heading="多边形效应实时数据与工程判据">
        <Metrics
          metrics={[
            {
              label: "平均传动比 i = z₂ / z₁",
              value: `${geom.ratio.toFixed(2)} : 1`,
              detail: `大链轮 n₂ = ${geom.rpm2.toFixed(1)} rpm`,
            },
            {
              label: "链速不均匀率 δ_v",
              value: `${geom.speedFluctPct.toFixed(1)}%`,
              detail: z1 < 13 ? "齿数偏少，脉动与冲击明显！" : "多边形效应显著缓和",
              tone: z1 < 13 ? "warning" : "success",
            },
            {
              label: "多边形弦长上下跳动",
              value: `${geom.chordalBounceMm.toFixed(2)} mm`,
              detail: `R₁·(1 - cos(π/z₁))`,
            },
            {
              label: "闭合链节总数 L_p",
              value: `${geom.linkCount} 节`,
              detail: `小链轮包角 α₁ ≈ ${geom.wrap1Deg.toFixed(0)}°`,
            },
          ]}
        />

        <Callout
          lead={z1 < 13 ? "少齿链轮多边形效应强烈" : "工程推荐齿数区间"}
          tone={z1 < 13 ? "warning" : "success"}
        >
          {z1 < 13
            ? `当前 z₁ = ${z1} 齿，链条绕在小链轮上呈明显正 ${z1} 边形，链速在 ${geom.vMin.toFixed(3)}～${geom.vMax.toFixed(3)} m/s 间剧烈脉动（不均率 ${geom.speedFluctPct.toFixed(1)}%），高速时会引发严重动载荷与噪声。试着把 z₁ 调到 17～21 齿对比波形变化！`
            : `当前 z₁ = ${z1} 齿，速度不均率已降至 ${geom.speedFluctPct.toFixed(1)}%，弦长跳动仅 ${geom.chordalBounceMm.toFixed(2)} mm。工程设计通常取 z₁ ≥ 17（奇数齿配偶数链节以均匀磨损）。`}
        </Callout>

        <Table
          columns={["核心指标", "当前值", "物理意义"]}
          align={["start", "end", "start"]}
          rows={[
            ["节距 p（10A 链）", `${geom.p.toFixed(3)} mm`, "相邻两销轴中心距；越小多边形效应越弱"],
            ["小链轮分度圆半径 R₁", `${geom.R1.toFixed(1)} mm`, "R₁ = p / (2 sin(π/z₁))"],
            ["瞬时链速范围", `${geom.vMin.toFixed(3)} ~ ${geom.vMax.toFixed(3)} m/s`, "每转过 1 个齿距发生 1 次余弦脉动"],
            ["精确中心距 a", `${geom.centerDist.toFixed(1)} mm`, "保证偶数链节闭合无半链节"],
          ]}
        />
      </Section>

      <Section heading="多边形效应公式速查" collapsible defaultOpen={false}>
        <Text>
          刚性链节绕过链轮时形成正 z₁ 边形，驱动紧边水平速度随主动齿偏角 β ∈ [-π/z₁, +π/z₁] 周期变化：
        </Text>
        <Equation>
          v(β) = R₁ ω₁ cos β,
          {"   "}
          δ_v = 1 - cos(<Frac num="π" den="z₁" />)
        </Equation>
      </Section>
    </Page>
  );
}
