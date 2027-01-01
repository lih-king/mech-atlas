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
  Sqrt,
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

interface BevelSystem {
  m: number;
  z1: number;
  z2: number;
  phiR: number;
  ratio: number;
  d1: number;
  d2: number;
  R: number;
  Rm: number;
  b: number;
  Rin: number;
  ha: number;
  hf: number;
  delta1: number;
  delta2: number;
  delta1Deg: number;
  delta2Deg: number;
  thetaA: number;
  thetaF: number;
  da1Angle: number;
  df1Angle: number;
  da2Angle: number;
  df2Angle: number;
  dm1: number;
  dm2: number;
  zv1: number;
  zv2: number;
  // 归一化受力比（以 Ft = 1.0 为基准，α = 20°）
  fr1Ratio: number;
  fa1Ratio: number;
  fr2Ratio: number;
  fa2Ratio: number;
}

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

type ViewPreset = "iso" | "plane" | "back" | "mesh";
type PresetId = "std" | "miter" | "high";

const PRESETS: Record<PresetId, { label: string; z1: number; z2: number; m: number }> = {
  std: { label: "标准减速 16:24", z1: 16, z2: 24, m: 4 },
  miter: { label: "等速伞齿 20:20", z1: 20, z2: 20, m: 4 },
  high: { label: "大减速比 14:35", z1: 14, z2: 35, m: 3.5 },
};

const VIEW_PRESETS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: 0.62, pitch: 0.42, zoom: 1.0, label: "3D 立体视角" },
  plane: { yaw: 0, pitch: 0, zoom: 1.0, label: "正交轴面视图" },
  back: { yaw: -0.78, pitch: 0.36, zoom: 1.02, label: "背锥观察视角" },
  mesh: { yaw: 0.38, pitch: 0.24, zoom: 1.48, label: "啮合区特写" },
};

function computeBevelSystem(m: number, z1: number, z2: number, phiR: number): BevelSystem {
  const ratio = z2 / z1;
  const d1 = m * z1;
  const d2 = m * z2;
  const R = (m / 2) * Math.sqrt(z1 * z1 + z2 * z2);
  const b = phiR * R;
  const Rin = Math.max(R * 0.52, R - b);
  const Rm = R - b / 2;

  const ha = m;
  const hf = 1.2 * m;
  const delta1 = Math.atan2(z1, z2);
  const delta2 = Math.PI / 2 - delta1;
  const delta1Deg = (delta1 * 180) / Math.PI;
  const delta2Deg = (delta2 * 180) / Math.PI;

  const thetaA = Math.atan2(ha, R);
  const thetaF = Math.atan2(hf, R);
  const da1Angle = Math.min(Math.PI / 2 - 0.04, delta1 + thetaA);
  const df1Angle = Math.max(0.08, delta1 - thetaF);
  const da2Angle = Math.min(Math.PI / 2 - 0.04, delta2 + thetaA);
  const df2Angle = Math.max(0.08, delta2 - thetaF);

  const dm1 = d1 * (1 - 0.5 * phiR);
  const dm2 = d2 * (1 - 0.5 * phiR);
  // 当量齿数 zv = z / cos(delta)
  const zv1 = z1 / Math.cos(delta1);
  const zv2 = z2 / Math.cos(delta2);

  const tanAlpha = Math.tan((20 * Math.PI) / 180);
  const fr1Ratio = tanAlpha * Math.cos(delta1);
  const fa1Ratio = tanAlpha * Math.sin(delta1);

  return {
    m,
    z1,
    z2,
    phiR,
    ratio,
    d1,
    d2,
    R,
    Rm,
    b,
    Rin,
    ha,
    hf,
    delta1,
    delta2,
    delta1Deg,
    delta2Deg,
    thetaA,
    thetaF,
    da1Angle,
    df1Angle,
    da2Angle,
    df2Angle,
    dm1,
    dm2,
    zv1,
    zv2,
    fr1Ratio,
    fa1Ratio,
    fr2Ratio: fa1Ratio,
    fa2Ratio: fr1Ratio,
  };
}

function shadeRgb(base: [number, number, number], nx: number, ny: number, nz: number, specBoost = 0.36): string {
  const lx = 0.48;
  const ly = -0.58;
  const lz = 0.66;
  const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
  const backRim = Math.max(0, -nx * 0.45 + ny * 0.35 - nz * 0.4) * 0.22;
  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen), 20) * specBoost;

  const intensity = 0.34 + diff * 0.66 + backRim;
  const r = Math.min(255, Math.round(base[0] * intensity + 255 * spec));
  const g = Math.min(255, Math.round(base[1] * intensity + 255 * spec));
  const b = Math.min(255, Math.round(base[2] * intensity + 255 * spec));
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

export default function App() {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";

  const [z1, setZ1] = useState<number>(16);
  const [z2, setZ2] = useState<number>(24);
  const [m, setM] = useState<number>(4);
  const [phiR, setPhiR] = useState<number>(0.3);
  const [rpm, setRpm] = useState<number>(14);
  const [reverse, setReverse] = useState<boolean>(false);
  const [playing, setPlaying] = useState<boolean>(true);

  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [dragging, setDragging] = useState<boolean>(false);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [showPitchCones, setShowPitchCones] = useState<boolean>(true);
  const [showForces, setShowForces] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const theta1Ref = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  useCanvasWheel(canvasRef, (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = Math.max(0.65, Math.min(2.2, camRef.current.targetZoom * factor));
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

  const sys = useMemo(() => computeBevelSystem(m, z1, z2, phiR), [m, z1, z2, phiR]);

  const activePreset = useMemo<PresetId | "custom">(() => {
    for (const key of Object.keys(PRESETS) as PresetId[]) {
      const p = PRESETS[key];
      if (p.z1 === z1 && p.z2 === z2 && p.m === m) return key;
    }
    return "custom";
  }, [z1, z2, m]);

  const applyPreset = (id: PresetId) => {
    const p = PRESETS[id];
    setZ1(p.z1);
    setZ2(p.z2);
    setM(p.m);
  };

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
        camRef.current.targetZoom = Math.max(0.65, Math.min(2.2, camRef.current.targetZoom * scaleRatio));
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
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    if (pointersRef.current.size === 0) {
      setDragging(false);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let rafId = 0;

    const steelRgb: [number, number, number] = isDark ? [108, 182, 236] : [62, 138, 198];
    const steelToothRgb: [number, number, number] = isDark ? [146, 206, 248] : [92, 162, 218];
    const bronzeRgb: [number, number, number] = isDark ? [232, 170, 68] : [204, 140, 38];
    const bronzeToothRgb: [number, number, number] = isDark ? [246, 196, 102] : [222, 162, 62];
    const shaftRgb: [number, number, number] = isDark ? [154, 168, 190] : [126, 140, 162];

    const palette = {
      bgTop: isDark ? "#0d1322" : "#f1f5f9",
      bgBottom: isDark ? "#060913" : "#e2e8f0",
      grid: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
      shadow: isDark ? "rgba(0,0,0,0.40)" : "rgba(15,23,42,0.14)",
      stroke: isDark ? "rgba(8,14,26,0.45)" : "rgba(15,23,42,0.24)",
      pitch: isDark ? "#34d399" : "#059669",
      forceFt: isDark ? "#38bdf8" : "#0284c7",
      forceFr: isDark ? "#fbbf24" : "#d97706",
      forceFa: isDark ? "#fb7185" : "#e11d48",
      label: isDark ? "#f1f5f9" : "#0f172a",
      muted: isDark ? "#94a3b8" : "#475569",
    };

    const draw = (now: number) => {
      if (document.hidden) {
        lastTimeRef.current = now;
        rafId = requestAnimationFrame(draw);
        return;
      }
      const dt = lastTimeRef.current ? Math.min(0.05, (now - lastTimeRef.current) / 1000) : 0.016;
      lastTimeRef.current = now;

      // 平滑阻尼轨道相机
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

      const dirSign = reverse ? -1 : 1;
      if (playing) {
        const omega1 = ((rpm * 2 * Math.PI) / 60) * dirSign;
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

      // 空间坐标系：公共锥顶 O = (0, 0, 0)
      // 主动小锥齿轮（钢轮）轴线沿 -X；从动大锥齿轮（铜轮）轴线沿 +Y，正交 90°
      const centerShiftX = -sys.R * 0.44;
      const centerShiftY = sys.R * 0.36;
      const span = sys.R * 2.55;
      const baseScale = (Math.min(W - 44, H - 56) / span) * 1.05 * cam.zoom;
      const camDist = span * 2.9;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      const toView = (x: number, y: number, z: number): Vec3 => {
        const wx = x - centerShiftX;
        const wy = y - centerShiftY;
        const rx = wx * cosY + z * sinY;
        const rz0 = -wx * sinY + z * cosY;
        const ry = wy * cosP - rz0 * sinP;
        const rz = wy * sinP + rz0 * cosP;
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

      // 地面参考网格（位于大锥齿轮输出轴下方）
      const floorY = sys.R * Math.cos(sys.delta2) + sys.m * 8.5;
      const gridHalf = span * 0.52;
      const gridStep = Math.max(14, Math.round(gridHalf / 4));
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -gridHalf; gx <= gridHalf; gx += gridStep) {
        const p1 = project(toView(centerShiftX + gx, floorY, -gridHalf * 0.8));
        const p2 = project(toView(centerShiftX + gx, floorY, gridHalf * 0.8));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      for (let gz = -gridHalf * 0.8; gz <= gridHalf * 0.8; gz += gridStep) {
        const p1 = project(toView(centerShiftX - gridHalf, floorY, gz));
        const p2 = project(toView(centerShiftX + gridHalf, floorY, gz));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      ctx.stroke();

      // 地面柔和投影
      const shP = project(toView(centerShiftX * 0.5, floorY, 0));
      ctx.fillStyle = palette.shadow;
      ctx.beginPath();
      ctx.ellipse(shP.sx, shP.sy, sys.R * baseScale * shP.k * 0.62, sys.R * baseScale * shP.k * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      const theta1 = theta1Ref.current;
      // 严格同步相位：两锥齿轮在公共切线 φ=0 处沿 +Z 等速推进，齿与齿槽精准咬合
      const theta2 = Math.PI / sys.z2 + (theta1 * sys.z1) / sys.z2;

      const faces: Face3D[] = [];

      const pushQuad = (pts: Vec3[], rgb: [number, number, number], spec = 0.34, stroke?: string) => {
        const n = faceNormal(pts[0], pts[1], pts[2]);
        // 双面安全法向校正（确保视角旋转到任意方向时始终取朝向相机的法向分量着色）
        const nz = n.z;
        if (nz < -0.45) return;
        const depth = (pts[0].z + pts[1].z + pts[2].z + pts[3].z) * 0.25;
        faces.push({
          pts,
          depth,
          fill: shadeRgb(rgb, n.x, n.y, Math.max(0.05, nz), spec),
          stroke,
          lineWidth: stroke ? 0.7 : undefined,
        });
      };

      const pushDoubleSidedQuad = (pts: Vec3[], rgb: [number, number, number], spec = 0.34, stroke?: string) => {
        const n = faceNormal(pts[0], pts[1], pts[2]);
        const sign = n.z >= 0 ? 1 : -1;
        const depth = (pts[0].z + pts[1].z + pts[2].z + pts[3].z) * 0.25;
        faces.push({
          pts,
          depth,
          fill: shadeRgb(rgb, n.x * sign, n.y * sign, n.z * sign, spec),
          stroke,
          lineWidth: stroke ? 0.7 : undefined,
        });
      };

      // 坐标映射函数：把 (锥距 s, 锥角 psi, 方位角 phi) 转为各自齿轮的 3D 世界坐标
      const ptGear1 = (s: number, psi: number, phi: number): Vec3 =>
        toView(-s * Math.cos(psi), s * Math.sin(psi) * Math.cos(phi), s * Math.sin(psi) * Math.sin(phi));

      const ptGear2 = (s: number, psi: number, phi: number): Vec3 =>
        toView(-s * Math.sin(psi) * Math.cos(phi), s * Math.cos(psi), s * Math.sin(psi) * Math.sin(phi));

      // 构造单个 3D 锥齿轮（根锥体 + 完整 3D 锥形直齿 + 背锥端盘 + 轮毂与传动轴）
      const buildBevelGear3D = (
        isGear1: boolean,
        z: number,
        dfAngle: number,
        daAngle: number,
        theta: number,
        bodyRgb: [number, number, number],
        toothRgb: [number, number, number],
      ) => {
        const ptFn = isGear1 ? ptGear1 : ptGear2;
        const step = (Math.PI * 2) / z;
        const backDepth = sys.m * 1.9;
        const hubR = Math.max(sys.m * 2.1, sys.R * Math.sin(dfAngle) * 0.42);
        const shaftR = hubR * 0.52;

        // 1. 根锥主体圆台（从内端 Rin 到外端 R，再到背盘底面）
        const segs = Math.max(24, z);
        const outerRootRing: Vec3[] = [];
        const innerRootRing: Vec3[] = [];
        const backPlateRing: Vec3[] = [];
        const backXOrY = sys.R * Math.cos(dfAngle) + backDepth;
        const outerR = sys.R * Math.sin(dfAngle);

        for (let i = 0; i < segs; i += 1) {
          const phi = theta + (i / segs) * Math.PI * 2;
          outerRootRing.push(ptFn(sys.R, dfAngle, phi));
          innerRootRing.push(ptFn(sys.Rin, dfAngle, phi));
          backPlateRing.push(
            isGear1
              ? toView(-backXOrY, outerR * Math.cos(phi), outerR * Math.sin(phi))
              : toView(-outerR * Math.cos(phi), backXOrY, outerR * Math.sin(phi)),
          );
        }

        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          // 根锥侧面
          pushDoubleSidedQuad([innerRootRing[i], outerRootRing[i], outerRootRing[next], innerRootRing[next]], bodyRgb, 0.24);
          // 齿轮背缘外圈圆柱
          pushDoubleSidedQuad([outerRootRing[i], backPlateRing[i], backPlateRing[next], outerRootRing[next]], bodyRgb, 0.28);
        }

        // 前锥内端封闭盖与背面大端封闭盖
        const innerCenter = ptFn(sys.Rin, 0, 0);
        const backCenter = isGear1 ? toView(-backXOrY, 0, 0) : toView(0, backXOrY, 0);
        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          pushDoubleSidedQuad([innerCenter, innerRootRing[i], innerRootRing[next], innerCenter], bodyRgb, 0.2);
          pushDoubleSidedQuad([backCenter, backPlateRing[next], backPlateRing[i], backCenter], bodyRgb, 0.2);
        }

        // 2. 逐齿生成完整 3D 渐缩锥形直齿（齿顶面、左右两齿廓面、大端背锥端面、小端前锥端面）
        for (let k = 0; k < z; k += 1) {
          const basePhi = theta + k * step;
          const phiRL = basePhi - step * 0.34;
          const phiTL = basePhi - step * 0.16;
          const phiTR = basePhi + step * 0.16;
          const phiRR = basePhi + step * 0.34;

          const oRL = ptFn(sys.R, dfAngle, phiRL);
          const oTL = ptFn(sys.R, daAngle, phiTL);
          const oTR = ptFn(sys.R, daAngle, phiTR);
          const oRR = ptFn(sys.R, dfAngle, phiRR);

          const iRL = ptFn(sys.Rin, dfAngle, phiRL);
          const iTL = ptFn(sys.Rin, daAngle, phiTL);
          const iTR = ptFn(sys.Rin, daAngle, phiTR);
          const iRR = ptFn(sys.Rin, dfAngle, phiRR);

          // 齿顶面
          pushDoubleSidedQuad([iTL, oTL, oTR, iTR], toothRgb, 0.44);
          // 左侧渐缩齿面
          pushDoubleSidedQuad([iRL, oRL, oTL, iTL], toothRgb, 0.34);
          // 右侧渐缩齿面
          pushDoubleSidedQuad([iTR, oTR, oRR, iRR], toothRgb, 0.34);
          // 大端端面
          pushDoubleSidedQuad([oRL, oRR, oTR, oTL], toothRgb, 0.3, palette.stroke);
          // 小端端面
          pushDoubleSidedQuad([iRL, iTL, iTR, iRR], toothRgb, 0.26, palette.stroke);
        }

        // 3. 背面轮毂凸台与正交传动轴（含键槽参考标记）
        const hubEnd = backXOrY + sys.m * 2.4;
        const shaftEnd = hubEnd + sys.m * 5.2;
        const pushAxialCyl = (a0: number, a1: number, r: number, rgb: [number, number, number], keyway: boolean) => {
          const cSegs = 16;
          const r0: Vec3[] = [];
          const r1: Vec3[] = [];
          for (let i = 0; i < cSegs; i += 1) {
            const phi = theta + (i / cSegs) * Math.PI * 2;
            r0.push(
              isGear1
                ? toView(-a0, r * Math.cos(phi), r * Math.sin(phi))
                : toView(-r * Math.cos(phi), a0, r * Math.sin(phi)),
            );
            r1.push(
              isGear1
                ? toView(-a1, r * Math.cos(phi), r * Math.sin(phi))
                : toView(-r * Math.cos(phi), a1, r * Math.sin(phi)),
            );
          }
          for (let i = 0; i < cSegs; i += 1) {
            const next = (i + 1) % cSegs;
            pushDoubleSidedQuad([r0[i], r1[i], r1[next], r0[next]], rgb, 0.35);
          }
          const capC0 = isGear1 ? toView(-a0, 0, 0) : toView(0, a0, 0);
          const capC = isGear1 ? toView(-a1, 0, 0) : toView(0, a1, 0);
          for (let i = 0; i < cSegs; i += 1) {
            const next = (i + 1) % cSegs;
            pushDoubleSidedQuad([capC0, r0[i], r0[next], capC0], rgb, 0.25);
            pushDoubleSidedQuad([capC, r1[next], r1[i], capC], rgb, 0.25);
          }
          if (keyway) {
            const kp0 = isGear1
              ? toView(-a1 - 0.15, r * 0.65 * Math.cos(theta), r * 0.65 * Math.sin(theta))
              : toView(-r * 0.65 * Math.cos(theta), a1 + 0.15, r * 0.65 * Math.sin(theta));
            const kp1 = isGear1
              ? toView(-a1 - 0.15, r * 0.98 * Math.cos(theta - 0.18), r * 0.98 * Math.sin(theta - 0.18))
              : toView(-r * 0.98 * Math.cos(theta - 0.18), a1 + 0.15, r * 0.98 * Math.sin(theta - 0.18));
            const kp2 = isGear1
              ? toView(-a1 - 0.15, r * 0.98 * Math.cos(theta + 0.18), r * 0.98 * Math.sin(theta + 0.18))
              : toView(-r * 0.98 * Math.cos(theta + 0.18), a1 + 0.15, r * 0.98 * Math.sin(theta + 0.18));
            faces.push({
              pts: [kp0, kp1, kp2],
              depth: (kp0.z + kp1.z + kp2.z) / 3 + 0.6,
              fill: isDark ? "#0f172a" : "#334155",
            });
          }
        };

        pushAxialCyl(backXOrY, hubEnd, hubR, shaftRgb, false);
        pushAxialCyl(hubEnd, shaftEnd, shaftR, shaftRgb, true);
      };

      buildBevelGear3D(true, sys.z1, sys.df1Angle, sys.da1Angle, theta1, steelRgb, steelToothRgb);
      buildBevelGear3D(false, sys.z2, sys.df2Angle, sys.da2Angle, theta2, bronzeRgb, bronzeToothRgb);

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
          ctx.lineWidth = f.lineWidth ?? 0.8;
          ctx.stroke();
        }
      }

      // ---------- 叠加层（一键纯净模式下全部隐藏） ----------
      if (!pureMode) {
        // 1. 分度圆锥与公共锥顶 O、节锥角 δ1 / δ2
        if (showPitchCones) {
          const apexP = project(toView(0, 0, 0));
          const pitchOuterP = project(ptGear1(sys.R, sys.delta1, 0));
          const axis1End = project(toView(-sys.R * 1.15, 0, 0));
          const axis2End = project(toView(0, sys.R * 1.15, 0));

          ctx.save();
          // 两正交轴中心线
          ctx.strokeStyle = palette.muted;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(apexP.sx, apexP.sy);
          ctx.lineTo(axis1End.sx, axis1End.sy);
          ctx.moveTo(apexP.sx, apexP.sy);
          ctx.lineTo(axis2End.sx, axis2End.sy);
          ctx.stroke();

          // 公共分度圆锥切线（啮合节点线）
          ctx.strokeStyle = palette.pitch;
          ctx.lineWidth = 2.2;
          ctx.setLineDash([8, 4, 2, 4]);
          ctx.beginPath();
          ctx.moveTo(apexP.sx, apexP.sy);
          ctx.lineTo(pitchOuterP.sx, pitchOuterP.sy);
          ctx.stroke();
          ctx.setLineDash([]);

          // 两个大端分度圆轮廓
          for (const [fn, delta] of [
            [ptGear1, sys.delta1],
            [ptGear2, sys.delta2],
          ] as const) {
            ctx.strokeStyle = palette.pitch;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            for (let i = 0; i <= 48; i += 1) {
              const pr = project(fn(sys.R, delta, (i / 48) * Math.PI * 2));
              if (i === 0) ctx.moveTo(pr.sx, pr.sy);
              else ctx.lineTo(pr.sx, pr.sy);
            }
            ctx.stroke();
          }

          // 公共锥顶 O 标记
          ctx.fillStyle = palette.pitch;
          ctx.beginPath();
          ctx.arc(apexP.sx, apexP.sy, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = palette.label;
          ctx.font = "700 12px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "left";
          ctx.fillText("O（公共锥顶）", apexP.sx + 7, apexP.sy - 6);
          ctx.restore();
        }

        // 2. 齿宽中点 M 处的主动小轮三维受力分解矢量（Ft / Fr1 / Fa1）
        if (showForces) {
          const mx = -sys.Rm * Math.cos(sys.delta1);
          const my = sys.Rm * Math.sin(sys.delta1);
          const pM = project(toView(mx, my, 0));
          const fLen = sys.m * 7.5;

          const drawArrow = (target: Vec3, color: string, label: string) => {
            const pE = project(target);
            const ang = Math.atan2(pE.sy - pM.sy, pE.sx - pM.sx);
            ctx.save();
            ctx.strokeStyle = color;
            ctx.fillStyle = color;
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(pM.sx, pM.sy);
            ctx.lineTo(pE.sx, pE.sy);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(pE.sx, pE.sy);
            ctx.lineTo(pE.sx - 9 * Math.cos(ang - 0.42), pE.sy - 9 * Math.sin(ang - 0.42));
            ctx.lineTo(pE.sx - 9 * Math.cos(ang + 0.42), pE.sy - 9 * Math.sin(ang + 0.42));
            ctx.closePath();
            ctx.fill();

            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.textAlign = "center";
            ctx.fillText(label, pE.sx, pE.sy - 8);
            ctx.restore();
          };

          // 圆周力 Ft1（与主动轮转向相反，沿 -Z*dirSign）、径向力 Fr1（指向轴心 -Y）、轴向力 Fa1（推向大端 -X）
          drawArrow(toView(mx, my, -dirSign * fLen), palette.forceFt, "Ft₁ (圆周力)");
          drawArrow(toView(mx, my - fLen * 0.72, 0), palette.forceFr, "Fr₁ (径向力)");
          drawArrow(toView(mx - fLen * 0.72, my, 0), palette.forceFa, "Fa₁ (轴向力)");
        }

        // 3. 3D 关键部位标注
        if (showLabels) {
          const g1Lbl = project(toView(-sys.R * 1.05, -sys.d1 * 0.55, 0));
          const g2Lbl = project(toView(sys.d2 * 0.42, sys.R * Math.cos(sys.delta2) + sys.m * 3.5, 0));
          ctx.save();
          ctx.font = "600 12px system-ui, -apple-system, sans-serif";
          ctx.fillStyle = palette.label;
          ctx.textAlign = "center";
          ctx.fillText(`主动小锥齿轮 z₁=${sys.z1} · δ₁=${sys.delta1Deg.toFixed(1)}°`, g1Lbl.sx, Math.max(18, g1Lbl.sy));
          ctx.fillText(`从动大锥齿轮 z₂=${sys.z2} · δ₂=${sys.delta2Deg.toFixed(1)}°`, g2Lbl.sx, Math.min(H - 28, g2Lbl.sy));
          ctx.restore();
        }
      }

      // 底部操作提示
      ctx.font = "500 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.fillText("拖动 360° 丝滑旋转 · 滚轮/双指缩放 · 双击复位", 14, H - 12);
      ctx.textAlign = "right";
      ctx.fillStyle = palette.label;
      ctx.fillText(`Σ = 90° · δ₁+δ₂ = ${(sys.delta1Deg + sys.delta2Deg).toFixed(1)}° · R = ${sys.R.toFixed(1)} mm`, W - 14, H - 12);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [sys, rpm, reverse, playing, pureMode, showPitchCones, showForces, showLabels, isDark]);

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
      title="圆锥齿轮（伞齿轮）正交传动 3D 交互页"
      summary="90° 正交直齿圆锥齿轮立体啮合实验台：支持 360° 阻尼旋转、一键纯净动态视角，实时调节齿数 z₁/z₂、大端模数 m 与齿宽系数，展示节锥角 δ₁/δ₂、分度圆锥与三维受力分解。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="90° 正交锥齿轮 3D 啮合实验台"
        caption="两锥齿轮共顶于原点 O、轴交角 Σ = 90°；开启「纯净动态视角」可一键隐藏所有辅助线与标注，纯享立体金属啮合。"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((p) => !p)}
            />
            <Button
              label={reverse ? "切为正转" : "切为反转"}
              variant="quiet"
              icon="refresh"
              onClick={() => setReverse((p) => !p)}
            />
          </div>
        }
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Segmented<ViewPreset>
            options={[
              { value: "iso", label: VIEW_PRESETS.iso.label },
              { value: "plane", label: VIEW_PRESETS.plane.label },
              { value: "back", label: VIEW_PRESETS.back.label },
              { value: "mesh", label: VIEW_PRESETS.mesh.label },
            ]}
            value={viewPreset}
            onChange={(v: ViewPreset) => applyView(v)}
          />
          <Segmented<PresetId>
            options={[
              { value: "std", label: PRESETS.std.label },
              { value: "miter", label: PRESETS.miter.label },
              { value: "high", label: PRESETS.high.label },
            ]}
            value={activePreset === "custom" ? "std" : activePreset}
            onChange={(v: PresetId) => applyPreset(v)}
          />
        </div>

        <div
          style={{
            width: "100%",
            height: 450,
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
          <Toggle label="分度圆锥与公共锥顶 O" value={showPitchCones} onChange={setShowPitchCones} disabled={pureMode} />
          <Toggle label="主动轮受力矢量 (Ft₁ / Fr₁ / Fa₁)" value={showForces} onChange={setShowForces} disabled={pureMode} />
          <Toggle label="3D 节锥角标注" value={showLabels} onChange={setShowLabels} disabled={pureMode} />
        </div>
      </Section>

      <Section heading="结构与运动参数调节">
        <Grid columns={2} plain>
          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动小锥齿轮齿数 z₁</span>
              <span style={valueMonoStyle}>{z1} 齿</span>
            </div>
            <input
              type="range"
              min={12}
              max={32}
              step={1}
              value={z1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ1(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>从动大锥齿轮齿数 z₂</span>
              <span style={valueMonoStyle}>{z2} 齿</span>
            </div>
            <input
              type="range"
              min={14}
              max={42}
              step={1}
              value={z2}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ2(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>大端标准模数 m</span>
              <span style={valueMonoStyle}>{m.toFixed(1)} mm</span>
            </div>
            <input
              type="range"
              min={2}
              max={6}
              step={0.5}
              value={m}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setM(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>齿宽系数 φ_R（b = φ_R · R）</span>
              <span style={valueMonoStyle}>{phiR.toFixed(2)}（b={sys.b.toFixed(1)} mm）</span>
            </div>
            <input
              type="range"
              min={0.22}
              max={0.35}
              step={0.01}
              value={phiR}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setPhiR(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动轮转速 n₁</span>
              <span style={valueMonoStyle}>{rpm} rpm</span>
            </div>
            <input
              type="range"
              min={4}
              max={36}
              step={1}
              value={rpm}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setRpm(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>从动轮实时转速 n₂</span>
              <span style={valueMonoStyle}>{(rpm / sys.ratio).toFixed(2)} rpm</span>
            </div>
            <Text>
              正交传动比 i = z₂ / z₁ = {sys.ratio.toFixed(3)}，两节锥角恒满足 δ₁ + δ₂ = 90°。
            </Text>
          </div>
        </Grid>
      </Section>

      <Section heading="节锥几何与三维受力实时计算">
        <Text>
          直齿圆锥齿轮的轴向推力 Fa 恒指向各自齿轮的大端方向（试图将两轮推离锥顶），且在 90° 正交传动中满足 Fa₁ = Fr₂、Fr₁ = Fa₂。
        </Text>

        <Metrics
          metrics={[
            {
              label: "传动比 i = z₂ / z₁",
              value: sys.ratio.toFixed(3),
              detail: `Σ = 90° 正交相交轴`,
            },
            {
              label: "节锥角 δ₁ / δ₂",
              value: `${sys.delta1Deg.toFixed(1)}° / ${sys.delta2Deg.toFixed(1)}°`,
              detail: "tan δ₁ = z₁ / z₂",
            },
            {
              label: "外锥距 R / 齿宽 b",
              value: `${sys.R.toFixed(1)} / ${sys.b.toFixed(1)} mm`,
              detail: `φ_R = ${sys.phiR.toFixed(2)}`,
            },
            {
              label: "当量齿数 z_v1（根切校验）",
              value: sys.zv1.toFixed(1),
              detail: sys.zv1 >= 17 ? "大于 17，无根切风险" : "偏小，建议增大 z₁",
              tone: sys.zv1 >= 17 ? "success" : "warning",
            },
          ]}
        />

        <Callout lead="正交锥齿轮受力规律（α = 20°）" tone="info">
          设齿宽中点处圆周力为 Ft，则主动小轮所受径向力 Fr₁ = {sys.fr1Ratio.toFixed(3)}·Ft、轴向推力 Fa₁ = {sys.fa1Ratio.toFixed(3)}·Ft（推向小轮大端）；从动大轮恰好互换：Fr₂ = Fa₁ = {sys.fr2Ratio.toFixed(3)}·Ft、Fa₂ = Fr₁ = {sys.fa2Ratio.toFixed(3)}·Ft（推向大轮大端），因此双轴均需配置圆锥滚子或角接触球轴承承受轴向推力。
        </Callout>

        <Table
          columns={["几何与力学参数", "主动小锥齿轮 (齿轮 1)", "从动大锥齿轮 (齿轮 2)", "计算说明"]}
          align={["start", "end", "end", "start"]}
          rows={[
            ["齿数 z", `${sys.z1}`, `${sys.z2}`, "决定节锥角与传动比"],
            ["分度圆节锥角 δ", `${sys.delta1Deg.toFixed(2)}°`, `${sys.delta2Deg.toFixed(2)}°`, "δ₁ + δ₂ = 90°"],
            ["大端分度圆直径 d", `${sys.d1.toFixed(2)} mm`, `${sys.d2.toFixed(2)} mm`, "d = m · z"],
            ["齿宽中点平均直径 d_m", `${sys.dm1.toFixed(2)} mm`, `${sys.dm2.toFixed(2)} mm`, "d_m = d · (1 - 0.5 φ_R)"],
            ["背锥当量齿数 z_v", `${sys.zv1.toFixed(1)}`, `${sys.zv2.toFixed(1)}`, "z_v = z / cos δ"],
            ["径向力比 Fr / Ft", `${sys.fr1Ratio.toFixed(3)}`, `${sys.fr2Ratio.toFixed(3)}`, "Fr = Ft · tan α · cos δ"],
            ["轴向力比 Fa / Ft", `${sys.fa1Ratio.toFixed(3)}`, `${sys.fa2Ratio.toFixed(3)}`, "Fa = Ft · tan α · sin δ（指向大端）"],
          ]}
        />
      </Section>

      <Section heading="核心公式速查" collapsible defaultOpen={false}>
        <Text>
          轴交角 Σ = 90° 的标准直齿圆锥齿轮（大端模数 m，压力角 α = 20°）基本几何与当量齿数公式如下：
        </Text>
        <Equation>
          tan δ₁ = <Frac num="z₁" den="z₂" />
          {" ,   "}
          R = <Frac num="m" den="2" />
          <Sqrt>z₁² + z₂²</Sqrt>
          {" ,   "}
          z_v = <Frac num="z" den="cos δ" />
        </Equation>
      </Section>
    </Page>
  );
}
