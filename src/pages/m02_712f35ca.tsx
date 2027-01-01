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
  drawStudioBackdrop,
  drawStudioCallout,
  fillAndSealFace,
  shadeStudioMetal,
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

interface GearMetrics {
  z: number;
  r: number;
  d: number;
  ra: number;
  da: number;
  rf: number;
  df: number;
  rb: number;
  db: number;
  undercut: boolean;
  xMin: number;
}

interface SystemMetrics {
  m: number;
  b: number;
  alphaDeg: number;
  alphaRad: number;
  ha: number;
  hf: number;
  h: number;
  p: number;
  pb: number;
  s: number;
  a: number;
  ratio: number;
  zMin: number;
  zMinExact: number;
  contactRatio: number;
  sB1: number;
  sB2: number;
  g1: GearMetrics;
  g2: GearMetrics;
}

interface Vec2 {
  x: number;
  y: number;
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

type PresetId = "standard" | "undercut" | "high_ratio" | "heavy_25";
type ViewPreset = "iso" | "front" | "top" | "closeup";

const PRESETS: Record<PresetId, { label: string; m: number; z1: number; z2: number; alphaDeg: number }> = {
  standard: { label: "标准啮合 18:30", m: 3, z1: 18, z2: 30, alphaDeg: 20 },
  undercut: { label: "根切演示 12:24", m: 3.5, z1: 12, z2: 24, alphaDeg: 20 },
  high_ratio: { label: "大传动比 17:48", m: 2.5, z1: 17, z2: 48, alphaDeg: 20 },
  heavy_25: { label: "25° 重载 14:28", m: 3, z1: 14, z2: 28, alphaDeg: 25 },
};

const VIEW_ANGLES: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: -0.52, pitch: 0.48, zoom: 1.0, label: "3D 立体视角" },
  front: { yaw: 0, pitch: 0, zoom: 1.0, label: "正视图" },
  top: { yaw: 0.15, pitch: 1.05, zoom: 1.05, label: "俯视齿宽" },
  closeup: { yaw: -0.35, pitch: 0.36, zoom: 1.48, label: "啮合特写" },
};

function computeSystem(m: number, z1: number, z2: number, alphaDeg: number, faceWidthFactor: number): SystemMetrics {
  const alphaRad = (alphaDeg * Math.PI) / 180;
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const tanA = Math.tan(alphaRad);

  const ha = m;
  const hf = 1.25 * m;
  const h = 2.25 * m;
  const b = m * faceWidthFactor;
  const p = Math.PI * m;
  const pb = p * cosA;
  const s = p / 2;
  const zMinExact = 2 / (sinA * sinA);
  const zMin = Math.ceil(zMinExact - 1e-6);

  const makeGear = (z: number): GearMetrics => {
    const r = (m * z) / 2;
    const ra = r + ha;
    const rf = Math.max(0.35 * m, r - hf);
    const rb = r * cosA;
    const undercut = z < zMin;
    const xMin = undercut ? (zMinExact - z) / zMinExact : 0;
    return {
      z,
      r,
      d: 2 * r,
      ra,
      da: 2 * ra,
      rf,
      df: 2 * rf,
      rb,
      db: 2 * rb,
      undercut,
      xMin,
    };
  };

  const g1 = makeGear(z1);
  const g2 = makeGear(z2);
  const a = g1.r + g2.r;
  const ratio = z2 / z1;

  const alphaA1 = Math.acos(Math.min(1, g1.rb / g1.ra));
  const alphaA2 = Math.acos(Math.min(1, g2.rb / g2.ra));
  const contactRatio =
    (z1 * (Math.tan(alphaA1) - tanA) + z2 * (Math.tan(alphaA2) - tanA)) / (2 * Math.PI);

  const sB1 = Math.sqrt(Math.max(0, g1.ra * g1.ra - g1.rb * g1.rb)) - g1.r * sinA;
  const sB2 = -(Math.sqrt(Math.max(0, g2.ra * g2.ra - g2.rb * g2.rb)) - g2.r * sinA);

  return {
    m,
    b,
    alphaDeg,
    alphaRad,
    ha,
    hf,
    h,
    p,
    pb,
    s,
    a,
    ratio,
    zMin,
    zMinExact,
    contactRatio,
    sB1,
    sB2,
    g1,
    g2,
  };
}

/** 生成标准渐开线齿轮 2D 外轮廓顶点（逆时针，供 3D 挤出侧面与前后端面使用）。 */
function buildInvoluteProfilePoints(gear: GearMetrics, alphaRad: number): Vec2[] {
  const { z, rb, ra, rf } = gear;
  const invA = Math.tan(alphaRad) - alphaRad;
  const psiB = Math.PI / (2 * z) + invA;
  const pitchStep = (2 * Math.PI) / z;
  const tMax = Math.sqrt(Math.max(0, (ra / rb) * (ra / rb) - 1));
  const tMin = rf > rb ? Math.sqrt(Math.max(0, (rf / rb) * (rf / rb) - 1)) : 0;
  const steps = z > 36 ? 4 : 6;
  const pts: Vec2[] = [];

  for (let k = 0; k < z; k += 1) {
    const baseAngle = k * pitchStep;
    const rightStart = baseAngle - psiB + (tMin - Math.atan(tMin));
    pts.push({ x: rf * Math.cos(rightStart), y: rf * Math.sin(rightStart) });

    if (rf < rb) {
      pts.push({ x: rb * Math.cos(baseAngle - psiB), y: rb * Math.sin(baseAngle - psiB) });
    }

    for (let i = 1; i <= steps; i += 1) {
      const t = tMin + ((tMax - tMin) * i) / steps;
      const r = rb * Math.sqrt(1 + t * t);
      const ang = baseAngle - psiB + (t - Math.atan(t));
      pts.push({ x: r * Math.cos(ang), y: r * Math.sin(ang) });
    }

    for (let i = steps; i >= 0; i -= 1) {
      const t = tMin + ((tMax - tMin) * i) / steps;
      const r = rb * Math.sqrt(1 + t * t);
      const ang = baseAngle + psiB - (t - Math.atan(t));
      pts.push({ x: r * Math.cos(ang), y: r * Math.sin(ang) });
    }

    if (rf < rb) {
      pts.push({ x: rf * Math.cos(baseAngle + psiB), y: rf * Math.sin(baseAngle + psiB) });
    }
  }
  return pts;
}

function shadeRgb(base: [number, number, number], nx: number, ny: number, nz: number, specBoost = 0.32): string {
  return shadeStudioMetal(base, nx, ny, nz, specBoost, false);
}

export default function App() {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";

  const [m, setM] = useState<number>(3);
  const [z1, setZ1] = useState<number>(18);
  const [z2, setZ2] = useState<number>(30);
  const [alphaStr, setAlphaStr] = useState<"14.5" | "20" | "25">("20");
  const [faceFactor, setFaceFactor] = useState<number>(6);
  const [playing, setPlaying] = useState<boolean>(true);
  const [rpm, setRpm] = useState<number>(10);
  const [reverse, setReverse] = useState<boolean>(false);
  const [manualDeg, setManualDeg] = useState<number>(0);

  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [dragging, setDragging] = useState<boolean>(false);
  const [showPitch, setShowPitch] = useState<boolean>(true);
  const [showAddendum, setShowAddendum] = useState<boolean>(false);
  const [showBase, setShowBase] = useState<boolean>(true);
  const [showLineOfAction, setShowLineOfAction] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const angleRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  useCanvasWheel(canvasRef, (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = Math.max(0.65, Math.min(2.2, camRef.current.targetZoom * factor));
  });

  const camRef = useRef<{
    yaw: number;
    pitch: number;
    zoom: number;
    targetYaw: number;
    targetPitch: number;
    targetZoom: number;
    velYaw: number;
    velPitch: number;
  }>({
    yaw: VIEW_ANGLES.iso.yaw,
    pitch: VIEW_ANGLES.iso.pitch,
    zoom: VIEW_ANGLES.iso.zoom,
    targetYaw: VIEW_ANGLES.iso.yaw,
    targetPitch: VIEW_ANGLES.iso.pitch,
    targetZoom: VIEW_ANGLES.iso.zoom,
    velYaw: 0,
    velPitch: 0,
  });
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const alphaDeg = Number(alphaStr);
  const sys = useMemo(() => computeSystem(m, z1, z2, alphaDeg, faceFactor), [m, z1, z2, alphaDeg, faceFactor]);
  const prof1 = useMemo(() => buildInvoluteProfilePoints(sys.g1, sys.alphaRad), [sys.g1, sys.alphaRad]);
  const prof2 = useMemo(() => buildInvoluteProfilePoints(sys.g2, sys.alphaRad), [sys.g2, sys.alphaRad]);

  const activePreset = useMemo<PresetId | "custom">(() => {
    for (const key of Object.keys(PRESETS) as PresetId[]) {
      const p = PRESETS[key];
      if (p.m === m && p.z1 === z1 && p.z2 === z2 && p.alphaDeg === alphaDeg) {
        return key;
      }
    }
    return "custom";
  }, [m, z1, z2, alphaDeg]);

  const applyPreset = (id: PresetId) => {
    const p = PRESETS[id];
    setM(p.m);
    setZ1(p.z1);
    setZ2(p.z2);
    setAlphaStr(String(p.alphaDeg) as "14.5" | "20" | "25");
  };

  const applyView = (v: ViewPreset) => {
    setViewPreset(v);
    const cam = camRef.current;
    // 沿最短角路径平滑过渡到目标视角，不生硬跳变
    const twoPi = Math.PI * 2;
    const rawDiff = ((VIEW_ANGLES[v].yaw - cam.targetYaw) % twoPi + twoPi * 1.5) % twoPi - Math.PI;
    cam.targetYaw = cam.targetYaw + rawDiff;
    cam.targetPitch = VIEW_ANGLES[v].pitch;
    cam.targetZoom = VIEW_ANGLES[v].zoom;
    cam.velYaw = 0;
    cam.velPitch = 0;
  };

  useEffect(() => {
    if (!playing) {
      angleRef.current = (manualDeg * Math.PI) / 180;
    }
  }, [playing, manualDeg]);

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

    // 修正上下拖拽方向（与手势同向自然翻转）并记录轻惯性速度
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

    // 精加工合金钢（蓝灰）与磷青铜（暖金）双材质配色
    const steelColor: [number, number, number] = isDark ? [92, 178, 232] : [56, 138, 196];
    const steelHub: [number, number, number] = isDark ? [136, 196, 238] : [90, 158, 208];
    const bronzeColor: [number, number, number] = isDark ? [234, 174, 72] : [206, 142, 42];
    const bronzeHub: [number, number, number] = isDark ? [246, 198, 108] : [224, 166, 68];
    const shaftColor: [number, number, number] = isDark ? [156, 170, 190] : [132, 146, 166];

    const palette = {
      bgTop: isDark ? "#0d1322" : "#f1f5f9",
      bgBottom: isDark ? "#060912" : "#e2e8f0",
      floorGrid: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
      shadow: isDark ? "rgba(0,0,0,0.42)" : "rgba(15,23,42,0.14)",
      pitch: isDark ? "#34d399" : "#059669",
      addendum: isDark ? "rgba(148,163,184,0.52)" : "rgba(71,85,105,0.52)",
      base: isDark ? "#c084fc" : "#9333ea",
      loa: isDark ? "#fb7185" : "#e11d48",
      loaActive: isDark ? "#ff3b6b" : "#be123c",
      undercut: isDark ? "rgba(244,63,94,0.34)" : "rgba(225,29,72,0.24)",
      label: isDark ? "#f1f5f9" : "#0f172a",
      muted: isDark ? "#94a3b8" : "#475569",
      strokeDark: isDark ? "rgba(8,14,26,0.55)" : "rgba(15,23,42,0.28)",
    };

    const draw = (now: number) => {
      if (document.hidden) {
        lastTimeRef.current = now;
        rafId = requestAnimationFrame(draw);
        return;
      }
      const dt = lastTimeRef.current ? Math.min(0.05, (now - lastTimeRef.current) / 1000) : 0.016;
      lastTimeRef.current = now;

      // 平滑阻尼轨道相机（松手后带轻惯性衰减，切换视角丝滑过渡）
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
        const dir = reverse ? -1 : 1;
        const omega1 = ((rpm * 2 * Math.PI) / 60) * dir;
        angleRef.current = (angleRef.current + omega1 * dt) % (2 * Math.PI);
      }

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const W = Math.max(300, rect.width);
      const H = Math.max(320, rect.height);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 渐变工作台背景
      drawStudioBackdrop(ctx, W, H, isDark);

      // 3D 透视相机参数（世界坐标以两轮外接矩形中心为原点，单位 mm）
      const minXmm = -sys.g1.r - sys.g1.ra;
      const maxXmm = sys.g2.r + sys.g2.ra;
      const centerShiftX = (minXmm + maxXmm) / 2;
      const spanX = maxXmm - minXmm;
      const spanY = Math.max(sys.g1.ra, sys.g2.ra) * 2;
      const baseScale = Math.min((W - 64) / spanX, (H - 86) / spanY) * camRef.current.zoom;
      const camDist = Math.max(spanX, spanY) * 2.95;

      const cosY = Math.cos(camRef.current.yaw);
      const sinY = Math.sin(camRef.current.yaw);
      const cosP = Math.cos(camRef.current.pitch);
      const sinP = Math.sin(camRef.current.pitch);

      const toView = (x: number, y: number, z: number): Vec3 => {
        const wx = x - centerShiftX;
        const rx = wx * cosY + z * sinY;
        const rz0 = -wx * sinY + z * cosY;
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

      const rotNormal = (nx: number, ny: number, nz: number): Vec3 => {
        const rx = nx * cosY + nz * sinY;
        const rz0 = -nx * sinY + nz * cosY;
        const ry = ny * cosP - rz0 * sinP;
        const rz = ny * sinP + rz0 * cosP;
        return { x: rx, y: ry, z: rz };
      };

      // 3D 地面参考网格（位于齿轮下方）
      const floorY = Math.max(sys.g1.ra, sys.g2.ra) + sys.m * 3.2;
      const gridHalf = Math.max(spanX, spanY) * 0.65;
      const gridStep = Math.max(12, Math.round(gridHalf / 5));
      ctx.strokeStyle = palette.floorGrid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -gridHalf; gx <= gridHalf; gx += gridStep) {
        const p1 = project(toView(centerShiftX + gx, floorY, -gridHalf * 0.7));
        const p2 = project(toView(centerShiftX + gx, floorY, gridHalf * 0.7));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      for (let gz = -gridHalf * 0.7; gz <= gridHalf * 0.7; gz += gridStep) {
        const p1 = project(toView(centerShiftX - gridHalf, floorY, gz));
        const p2 = project(toView(centerShiftX + gridHalf, floorY, gz));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      ctx.stroke();

      // 地面软阴影椭圆
      for (const [cx, ra] of [
        [-sys.g1.r, sys.g1.ra],
        [sys.g2.r, sys.g2.ra],
      ] as const) {
        const sp = project(toView(cx, floorY, 0));
        ctx.fillStyle = palette.shadow;
        ctx.beginPath();
        ctx.ellipse(
          sp.sx,
          sp.sy,
          ra * baseScale * sp.k * 0.92,
          Math.max(6, sys.b * baseScale * sp.k * 0.55),
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      const theta1 = angleRef.current;
      const theta2 = Math.PI + Math.PI / sys.g2.z - (theta1 * sys.g1.z) / sys.g2.z;
      const halfB = sys.b / 2;

      const faces: Face3D[] = [];

      // 构造单个 3D 圆柱凸台 / 阶梯轴
      const pushCylinder = (
        cx: number,
        r: number,
        z0: number,
        z1: number,
        baseRgb: [number, number, number],
        segs: number,
        theta: number,
        drawCaps: boolean,
        drawKeyway: boolean,
      ) => {
        const frontRing: Vec3[] = [];
        const backRing: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const a = theta + (i / segs) * Math.PI * 2;
          const x = cx + r * Math.cos(a);
          const y = r * Math.sin(a);
          frontRing.push(toView(x, y, z1));
          backRing.push(toView(x, y, z0));
        }

        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          const midA = theta + ((i + 0.5) / segs) * Math.PI * 2;
          const n = rotNormal(Math.cos(midA), Math.sin(midA), 0);
          if (n.z < -0.45) continue;
          const q = [backRing[i], backRing[next], frontRing[next], frontRing[i]];
          const depth = (q[0].z + q[1].z + q[2].z + q[3].z) * 0.25;
          faces.push({
            pts: q,
            depth,
            fill: shadeRgb(baseRgb, n.x, n.y, n.z, 0.35),
          });
        }

        if (drawCaps) {
          const nf = rotNormal(0, 0, 1);
          const nb = rotNormal(0, 0, -1);
          const cFront = toView(cx, 0, z1);
          const cBack = toView(cx, 0, z0);
          const fillF = shadeRgb(baseRgb, nf.x, nf.y, nf.z, 0.3);
          const fillB = shadeRgb(baseRgb, nb.x, nb.y, nb.z, 0.3);
          // 扇形三角化端盖，每个扇片按局部质心深度排序，杜绝大圆盘切穿阶梯轴/轮毂
          for (let i = 0; i < segs; i += 1) {
            const next = (i + 1) % segs;
            if (nf.z > -0.35) {
              const tri = [cFront, frontRing[i], frontRing[next]];
              faces.push({
                pts: tri,
                depth: (tri[0].z + tri[1].z + tri[2].z) / 3 + 0.08 * nf.z,
                fill: fillF,
              });
            }
            if (nb.z > -0.35) {
              const tri = [cBack, backRing[next], backRing[i]];
              faces.push({
                pts: tri,
                depth: (tri[0].z + tri[1].z + tri[2].z) / 3 + 0.08 * nb.z,
                fill: fillB,
              });
            }
          }

          // 轴端键槽槽口（直观显示转动角速度与相位）
          if (drawKeyway) {
            const capZ = nf.z >= nb.z ? z1 + 0.18 : z0 - 0.18;
            const kw = r * 0.34;
            const kd = r * 0.28;
            const cosT = Math.cos(theta);
            const sinT = Math.sin(theta);
            const localPts: Vec2[] = [
              { x: r - kd, y: -kw / 2 },
              { x: r * 1.02, y: -kw / 2 },
              { x: r * 1.02, y: kw / 2 },
              { x: r - kd, y: kw / 2 },
            ];
            const kPts = localPts.map((lp) =>
              toView(cx + lp.x * cosT - lp.y * sinT, lp.x * sinT + lp.y * cosT, capZ),
            );
            faces.push({
              pts: kPts,
              depth: kPts.reduce((acc, p) => acc + p.z, 0) / 4 + 0.45,
              fill: isDark ? "#0f172a" : "#334155",
            });
          }
        }
      };

      // 构造完整 3D 挤出渐开线齿轮（按单齿局部三角化端面 + 真镂空四辐轮毂，360° 绝对零穿模/自遮挡）
      const pushGear3D = (
        cx: number,
        gear: GearMetrics,
        profile: Vec2[],
        theta: number,
        bodyRgb: [number, number, number],
        hubRgb: [number, number, number],
      ) => {
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const frontPts: Vec3[] = [];
        const backPts: Vec3[] = [];

        for (let i = 0; i < profile.length; i += 1) {
          const lx = profile[i].x;
          const ly = profile[i].y;
          const wx = cx + lx * cosT - ly * sinT;
          const wy = lx * sinT + ly * cosT;
          frontPts.push(toView(wx, wy, halfB));
          backPts.push(toView(wx, wy, -halfB));
        }

        // 1. 所有挤出齿廓侧面（齿顶面、渐开线齿面、齿根槽）
        const nPts = profile.length;
        for (let i = 0; i < nPts; i += 1) {
          const next = (i + 1) % nPts;
          const p0 = profile[i];
          const p1 = profile[next];
          const dx = p1.x - p0.x;
          const dy = p1.y - p0.y;
          const len = Math.hypot(dx, dy);
          if (len < 1e-4) continue;
          const lnx = dy / len;
          const lny = -dx / len;
          const wnx = lnx * cosT - lny * sinT;
          const wny = lnx * sinT + lny * cosT;
          const n = rotNormal(wnx, wny, 0);
          if (n.z < -0.45) continue;

          const q = [backPts[i], backPts[next], frontPts[next], frontPts[i]];
          const depth = (q[0].z + q[1].z + q[2].z + q[3].z) * 0.25;
          faces.push({
            pts: q,
            depth,
            fill: shadeRgb(bodyRgb, n.x, n.y, n.z, 0.42),
          });
        }

        // 2. 按单齿/扇区局部三角化齿轮前后端面（彻底消除整体大圆盘自遮挡轮毂与齿侧的缺陷！）
        const nf = rotNormal(0, 0, 1);
        const nb = rotNormal(0, 0, -1);
        const fillFront = shadeRgb(bodyRgb, nf.x, nf.y, nf.z, 0.28);
        const fillBack = shadeRgb(bodyRgb, nb.x, nb.y, nb.z, 0.28);
        const webR = gear.rf * 0.78;
        const hubR = Math.max(sys.m * 1.9, Math.min(gear.rf * 0.44, sys.m * 5.2));
        const shaftR = Math.max(sys.m * 1.0, hubR * 0.54);
        const hasSpokes = webR > hubR * 1.48;
        const rimInnerR = hasSpokes ? webR : hubR * 0.92;
        const ptsPerTooth = Math.round(nPts / gear.z);
        const pitchStep = (2 * Math.PI) / gear.z;

        for (let k = 0; k < gear.z; k += 1) {
          const iStart = k * ptsPerTooth;
          const iEnd = Math.min(nPts, (k + 1) * ptsPerTooth);
          const aMid = theta + k * pitchStep;
          const rootAnchorF = toView(cx + gear.rf * 0.97 * Math.cos(aMid), gear.rf * 0.97 * Math.sin(aMid), halfB);
          const rootAnchorB = toView(cx + gear.rf * 0.97 * Math.cos(aMid), gear.rf * 0.97 * Math.sin(aMid), -halfB);

          // 每个齿廓的局部前后端面三角扇
          for (let i = iStart; i < iEnd; i += 1) {
            const next = (i + 1) % nPts;
            if (nf.z > -0.35) {
              const tri = [rootAnchorF, frontPts[i], frontPts[next]];
              faces.push({
                pts: tri,
                depth: (tri[0].z + tri[1].z + tri[2].z) / 3 + 0.14 * nf.z,
                fill: fillFront,
              });
            }
            if (nb.z > -0.35) {
              const tri = [rootAnchorB, backPts[next], backPts[i]];
              faces.push({
                pts: tri,
                depth: (tri[0].z + tri[1].z + tri[2].z) / 3 + 0.14 * nb.z,
                fill: fillBack,
              });
            }
          }

          // 轮缘环形端面扇片 (rimInnerR -> rf) + 轮缘内圆柱壁
          const a0 = theta + (k - 0.5) * pitchStep;
          const a1 = theta + (k + 0.5) * pitchStep;
          const rInF0 = toView(cx + rimInnerR * Math.cos(a0), rimInnerR * Math.sin(a0), halfB);
          const rInF1 = toView(cx + rimInnerR * Math.cos(a1), rimInnerR * Math.sin(a1), halfB);
          const rOutF0 = toView(cx + gear.rf * Math.cos(a0), gear.rf * Math.sin(a0), halfB);
          const rOutF1 = toView(cx + gear.rf * Math.cos(a1), gear.rf * Math.sin(a1), halfB);

          const rInB0 = toView(cx + rimInnerR * Math.cos(a0), rimInnerR * Math.sin(a0), -halfB);
          const rInB1 = toView(cx + rimInnerR * Math.cos(a1), rimInnerR * Math.sin(a1), -halfB);
          const rOutB0 = toView(cx + gear.rf * Math.cos(a0), gear.rf * Math.sin(a0), -halfB);
          const rOutB1 = toView(cx + gear.rf * Math.cos(a1), gear.rf * Math.sin(a1), -halfB);

          if (nf.z > -0.35) {
            const qF = [rInF0, rOutF0, rOutF1, rInF1];
            faces.push({
              pts: qF,
              depth: (qF[0].z + qF[1].z + qF[2].z + qF[3].z) * 0.25 + 0.12 * nf.z,
              fill: fillFront,
            });
          }
          if (nb.z > -0.35) {
            const qB = [rInB0, rInB1, rOutB1, rOutB0];
            faces.push({
              pts: qB,
              depth: (qB[0].z + qB[1].z + qB[2].z + qB[3].z) * 0.25 + 0.12 * nb.z,
              fill: fillBack,
            });
          }

          if (hasSpokes) {
            const nIn = rotNormal(-Math.cos(aMid), -Math.sin(aMid), 0);
            if (nIn.z > -0.45) {
              const qWall = [rInB0, rInB1, rInF1, rInF0];
              faces.push({
                pts: qWall,
                depth: (qWall[0].z + qWall[1].z + qWall[2].z + qWall[3].z) * 0.25,
                fill: shadeRgb(
                  [Math.round(bodyRgb[0] * 0.72), Math.round(bodyRgb[1] * 0.72), Math.round(bodyRgb[2] * 0.72)],
                  nIn.x,
                  nIn.y,
                  nIn.z,
                  0.22,
                ),
              });
            }
          }
        }

        // 3. 大齿轮真镂空四辐加强筋（真实穿透窗口 + 封闭六面辐条，绝无假孔凸出穿模）
        if (hasSpokes) {
          const spokeHalfZ = halfB * 0.62;
          const spokeHalfW = Math.max(sys.m * 0.75, (webR - hubR) * 0.2);
          const spokeRgb: [number, number, number] = [
            Math.round(bodyRgb[0] * 0.86),
            Math.round(bodyRgb[1] * 0.86),
            Math.round(bodyRgb[2] * 0.86),
          ];
          for (let sIdx = 0; sIdx < 4; sIdx += 1) {
            const sa = theta + (sIdx * Math.PI) / 2;
            const ux = Math.cos(sa);
            const uy = Math.sin(sa);
            const vx = -uy;
            const vy = ux;
            const r0 = hubR * 0.92;
            const r1 = webR * 1.02;
            const corners: Vec2[] = [
              { x: cx + ux * r0 - vx * spokeHalfW, y: uy * r0 - vy * spokeHalfW },
              { x: cx + ux * r1 - vx * spokeHalfW, y: uy * r1 - vy * spokeHalfW },
              { x: cx + ux * r1 + vx * spokeHalfW, y: uy * r1 + vy * spokeHalfW },
              { x: cx + ux * r0 + vx * spokeHalfW, y: uy * r0 + vy * spokeHalfW },
            ];
            const fP = corners.map((c) => toView(c.x, c.y, spokeHalfZ));
            const bP = corners.map((c) => toView(c.x, c.y, -spokeHalfZ));
            if (nf.z > -0.35) {
              faces.push({
                pts: fP,
                depth: (fP[0].z + fP[1].z + fP[2].z + fP[3].z) * 0.25 + 0.06 * nf.z,
                fill: shadeRgb(spokeRgb, nf.x, nf.y, nf.z, 0.24),
              });
            }
            if (nb.z > -0.35) {
              faces.push({
                pts: [bP[0], bP[3], bP[2], bP[1]],
                depth: (bP[0].z + bP[1].z + bP[2].z + bP[3].z) * 0.25 + 0.06 * nb.z,
                fill: shadeRgb(spokeRgb, nb.x, nb.y, nb.z, 0.24),
              });
            }
            const nSide1 = rotNormal(-vx, -vy, 0);
            const nSide2 = rotNormal(vx, vy, 0);
            if (nSide1.z > -0.45) {
              const q1 = [bP[0], bP[1], fP[1], fP[0]];
              faces.push({
                pts: q1,
                depth: (q1[0].z + q1[1].z + q1[2].z + q1[3].z) * 0.25,
                fill: shadeRgb(spokeRgb, nSide1.x, nSide1.y, nSide1.z, 0.28),
              });
            }
            if (nSide2.z > -0.45) {
              const q2 = [bP[2], bP[3], fP[3], fP[2]];
              faces.push({
                pts: q2,
                depth: (q2[0].z + q2[1].z + q2[2].z + q2[3].z) * 0.25,
                fill: shadeRgb(spokeRgb, nSide2.x, nSide2.y, nSide2.z, 0.28),
              });
            }
          }
        }

        // 4. 根切警示高亮环（当 z < z_min 时在齿根圆与基圆之间局部环形标出）
        if (gear.undercut && gear.rf < gear.rb) {
          const capZ = nf.z >= nb.z ? halfB + 0.12 : -halfB - 0.12;
          const uSegs = 28;
          for (let i = 0; i < uSegs; i += 1) {
            const a0 = (i / uSegs) * Math.PI * 2;
            const a1 = ((i + 1) / uSegs) * Math.PI * 2;
            const qU = [
              toView(cx + gear.rf * Math.cos(a0), gear.rf * Math.sin(a0), capZ),
              toView(cx + gear.rb * Math.cos(a0), gear.rb * Math.sin(a0), capZ),
              toView(cx + gear.rb * Math.cos(a1), gear.rb * Math.sin(a1), capZ),
              toView(cx + gear.rf * Math.cos(a1), gear.rf * Math.sin(a1), capZ),
            ];
            faces.push({
              pts: qU,
              depth: (qU[0].z + qU[1].z + qU[2].z + qU[3].z) * 0.25 + 0.22,
              fill: palette.undercut,
            });
          }
        }

        // 5. 高细分 3D 凸台轮毂与双侧伸出阶梯轴（带键槽）
        const hubHalf = halfB + sys.m * 0.9;
        const shaftHalf = halfB + sys.m * 2.4;
        pushCylinder(cx, hubR, -hubHalf, hubHalf, hubRgb, 36, theta, true, false);
        pushCylinder(cx, shaftR, -shaftHalf, shaftHalf, shaftColor, 32, theta, true, true);
      };

      pushGear3D(-sys.g1.r, sys.g1, prof1, theta1, steelColor, steelHub);
      pushGear3D(sys.g2.r, sys.g2, prof2, theta2, bronzeColor, bronzeHub);

      // 画家算法按视空间深度由远到近绘制所有 3D 面片（带亚像素封边）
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
        const isTranslucent = f.fill.startsWith("rgba");
        fillAndSealFace(ctx, f.fill, f.stroke, f.lineWidth ?? 1, isTranslucent ? 0.94 : 1);
      }

      // 3D 空间特征圆叠层（绘于靠相机一侧端面）
      const overlayZ = rotNormal(0, 0, 1).z >= 0 ? halfB + 0.4 : -halfB - 0.4;
      const drawCircle3D = (cx: number, rMm: number, color: string, dash: number[], lw: number) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.setLineDash(dash);
        ctx.beginPath();
        const segs = 64;
        for (let i = 0; i <= segs; i += 1) {
          const a = (i / segs) * Math.PI * 2;
          const p = project(toView(cx + rMm * Math.cos(a), rMm * Math.sin(a), overlayZ));
          if (i === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        }
        ctx.stroke();
        ctx.restore();
      };

      if (showAddendum) {
        drawCircle3D(-sys.g1.r, sys.g1.ra, palette.addendum, [3, 4], 1.1);
        drawCircle3D(sys.g2.r, sys.g2.ra, palette.addendum, [3, 4], 1.1);
      }
      if (showBase) {
        drawCircle3D(-sys.g1.r, sys.g1.rb, palette.base, [6, 4], 1.35);
        drawCircle3D(sys.g2.r, sys.g2.rb, palette.base, [6, 4], 1.35);
      }
      if (showPitch) {
        drawCircle3D(-sys.g1.r, sys.g1.r, palette.pitch, [10, 4, 2, 4], 1.7);
        drawCircle3D(sys.g2.r, sys.g2.r, palette.pitch, [10, 4, 2, 4], 1.7);
      }

      // 3D 啮合线 N1-N2、实际啮合段 B1-B2 及贯穿全齿宽的实时接触线！
      if (showLineOfAction) {
        const dirSign = reverse ? -1 : 1;
        const ux = Math.sin(sys.alphaRad);
        const uy = Math.cos(sys.alphaRad) * dirSign;

        const sN1 = -sys.g1.r * Math.sin(sys.alphaRad);
        const sN2 = sys.g2.r * Math.sin(sys.alphaRad);

        const n1 = project(toView(sN1 * ux, sN1 * uy, overlayZ));
        const n2 = project(toView(sN2 * ux, sN2 * uy, overlayZ));
        const b1 = project(toView(sys.sB1 * ux, sys.sB1 * uy, overlayZ));
        const b2 = project(toView(sys.sB2 * ux, sys.sB2 * uy, overlayZ));

        ctx.save();
        ctx.strokeStyle = palette.loa;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(n1.sx, n1.sy);
        ctx.lineTo(n2.sx, n2.sy);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.strokeStyle = palette.loaActive;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(b2.sx, b2.sy);
        ctx.lineTo(b1.sx, b1.sy);
        ctx.stroke();
        ctx.restore();

        // 实时沿啮合面移动的「3D 接触线」（直齿轮为平行于轴线的线接触，贯穿全齿宽 b）
        const phaseOffset = (((sys.g1.rb * theta1 * dirSign) % sys.pb) + sys.pb) % sys.pb;
        const sLow = Math.min(sys.sB1, sys.sB2);
        const sHigh = Math.max(sys.sB1, sys.sB2);
        const kStart = Math.floor((sLow - phaseOffset) / sys.pb) - 1;
        const kEnd = Math.ceil((sHigh - phaseOffset) / sys.pb) + 1;
        for (let k = kStart; k <= kEnd; k += 1) {
          const s = phaseOffset + k * sys.pb;
          if (s >= sLow - 0.05 && s <= sHigh + 0.05) {
            const cFront = project(toView(s * ux, s * uy, halfB + 0.4));
            const cBack = project(toView(s * ux, s * uy, -halfB - 0.4));
            ctx.strokeStyle = palette.loaActive;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(cBack.sx, cBack.sy);
            ctx.lineTo(cFront.sx, cFront.sy);
            ctx.stroke();

            ctx.fillStyle = "#ffffff";
            ctx.strokeStyle = palette.loaActive;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(cFront.sx, cFront.sy, 4.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      // 节点 P 与轴心标签
      const pNode = project(toView(0, 0, overlayZ));
      ctx.fillStyle = palette.pitch;
      ctx.beginPath();
      ctx.arc(pNode.sx, pNode.sy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = palette.label;
      ctx.font = "700 12px system-ui, -apple-system, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("P", pNode.sx + 7, pNode.sy - 7);

      const o1Anchor = project(toView(-sys.g1.r, -sys.g1.ra * 0.72, 0));
      const o2Anchor = project(toView(sys.g2.r, -sys.g2.ra * 0.72, 0));
      drawStudioCallout(
        ctx,
        W,
        H,
        14,
        24,
        `主动钢轮 O₁ (z₁=${sys.g1.z})`,
        isDark ? "#38bdf8" : "#0284c7",
        isDark,
        { x: o1Anchor.sx, y: o1Anchor.sy },
        "left",
      );
      drawStudioCallout(
        ctx,
        W,
        H,
        W - 14,
        24,
        `从动铜轮 O₂ (z₂=${sys.g2.z})`,
        isDark ? "#fbbf24" : "#b45309",
        isDark,
        { x: o2Anchor.sx, y: o2Anchor.sy },
        "right",
      );

      // 左下角操作提示 + 右下角中心距
      ctx.font = "500 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.fillText("拖动 360° 丝滑旋转 · 滚轮/双指缩放 · 双击复位", 14, H - 12);
      ctx.textAlign = "right";
      ctx.fillStyle = palette.label;
      ctx.fillText(`a = ${sys.a.toFixed(2)} mm · 齿宽 b = ${sys.b.toFixed(1)} mm`, W - 14, H - 12);

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [sys, prof1, prof2, playing, rpm, reverse, showPitch, showAddendum, showBase, showLineOfAction, isDark]);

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

  const undercutTone = sys.g1.undercut || sys.g2.undercut ? "danger" : "success";
  const undercutLabel =
    sys.g1.undercut || sys.g2.undercut
      ? `发生根切（z < ${sys.zMin}）`
      : `无根切（z ≥ ${sys.zMin}）`;

  return (
    <Page
      title="渐开线齿轮啮合 3D 动态交互页"
      summary="支持 360° 拖动旋转的立体渐开线齿轮副：实时调节模数 m、齿数 z₁/z₂、齿宽 b 与压力角 α，观察立体齿廓啮合、贯穿齿宽的接触线、特征圆及根切风险。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="3D 立体啮合实验台"
        caption="可直接在画布上按住拖动 360° 观察齿面、轮毂、减重孔与阶梯键槽轴；红线为沿实际啮合段 B₁B₂ 贯穿全齿宽的实时线接触。"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              label={playing ? "暂停" : "播放"}
              variant="primary"
              icon="play"
              onClick={() => {
                if (playing) {
                  const deg = Math.round((((angleRef.current * 180) / Math.PI) % 360 + 360) % 360);
                  setManualDeg(deg);
                }
                setPlaying((prev) => !prev);
              }}
            />
            <Button
              label={reverse ? "切为正转" : "切为反转"}
              variant="quiet"
              icon="refresh"
              onClick={() => setReverse((prev) => !prev)}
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
              { value: "iso", label: VIEW_ANGLES.iso.label },
              { value: "front", label: VIEW_ANGLES.front.label },
              { value: "top", label: VIEW_ANGLES.top.label },
              { value: "closeup", label: VIEW_ANGLES.closeup.label },
            ]}
            value={viewPreset}
            onChange={(v: ViewPreset) => applyView(v)}
          />
          <Segmented<PresetId>
            options={[
              { value: "standard", label: PRESETS.standard.label },
              { value: "undercut", label: PRESETS.undercut.label },
              { value: "high_ratio", label: PRESETS.high_ratio.label },
              { value: "heavy_25", label: PRESETS.heavy_25.label },
            ]}
            value={activePreset === "custom" ? "standard" : activePreset}
            onChange={(v: PresetId) => applyPreset(v)}
          />
        </div>

        <div
          style={{
            width: "100%",
            height: 440,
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
          <Toggle label="分度圆 (d)" value={showPitch} onChange={setShowPitch} />
          <Toggle label="齿顶圆 (d_a)" value={showAddendum} onChange={setShowAddendum} />
          <Toggle label="基圆 (d_b)" value={showBase} onChange={setShowBase} />
          <Toggle label="啮合线与 3D 接触线 (B₁B₂)" value={showLineOfAction} onChange={setShowLineOfAction} />
        </div>
      </Section>

      <Section heading="参数调节">
        <Grid columns={2} plain>
          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>模数 m（决定轮齿尺寸）</span>
              <span style={valueMonoStyle}>{m.toFixed(1)} mm</span>
            </div>
            <input
              type="range"
              min={1.5}
              max={6}
              step={0.5}
              value={m}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setM(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>压力角 α（决定基圆大小与最少齿数）</span>
              <span style={valueMonoStyle}>{alphaDeg}°</span>
            </div>
            <Segmented<"14.5" | "20" | "25">
              options={[
                { value: "14.5", label: "14.5°（旧标准）" },
                { value: "20", label: "20°（国标）" },
                { value: "25", label: "25°（重载）" },
              ]}
              value={alphaStr}
              onChange={(v: "14.5" | "20" | "25") => setAlphaStr(v)}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动轮齿数 z₁</span>
              <span style={valueMonoStyle}>{z1} 齿</span>
            </div>
            <input
              type="range"
              min={8}
              max={40}
              step={1}
              value={z1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ1(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>从动轮齿数 z₂</span>
              <span style={valueMonoStyle}>{z2} 齿</span>
            </div>
            <input
              type="range"
              min={10}
              max={60}
              step={1}
              value={z2}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ2(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>齿宽 b（立体厚度，{faceFactor}m）</span>
              <span style={valueMonoStyle}>{sys.b.toFixed(1)} mm</span>
            </div>
            <input
              type="range"
              min={3}
              max={10}
              step={0.5}
              value={faceFactor}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setFaceFactor(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>{playing ? "主动轮转速 n₁" : "主动轮手动转角 θ₁（已暂停）"}</span>
              <span style={valueMonoStyle}>{playing ? `${rpm} rpm` : `${manualDeg}°`}</span>
            </div>
            {playing ? (
              <input
                type="range"
                min={2}
                max={30}
                step={1}
                value={rpm}
                style={rangeStyle}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setRpm(Number(e.target.value))}
              />
            ) : (
              <input
                type="range"
                min={0}
                max={360}
                step={1}
                value={manualDeg}
                style={rangeStyle}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setManualDeg(Number(e.target.value))}
              />
            )}
          </div>
        </Grid>
      </Section>

      <Section heading="实时计算结果与根切诊断">
        <Text>
          标准渐开线直齿轮外啮合为平行于轴线的线接触，公法线恒与两基圆相切并通过节点 P。以下指标随上方滑块实时更新。
        </Text>

        <Metrics
          metrics={[
            {
              label: "传动比 i₁₂ = z₂ / z₁",
              value: sys.ratio.toFixed(3),
              detail: `n₂ = ${(rpm / sys.ratio).toFixed(1)} rpm`,
            },
            {
              label: "标准中心距 a",
              value: `${sys.a.toFixed(2)} mm`,
              detail: `r₁=${sys.g1.r.toFixed(1)} + r₂=${sys.g2.r.toFixed(1)}`,
            },
            {
              label: "端面重合度 ε_α",
              value: sys.contactRatio.toFixed(3),
              detail: sys.contactRatio >= 1.2 ? "连续平稳传动 (≥ 1.2)" : "偏低，建议增大齿数",
              tone: sys.contactRatio >= 1.2 ? "success" : "warning",
            },
            {
              label: "根切状态校验",
              value: undercutLabel,
              detail: `当前 α=${alphaDeg}° 下 z_min = ${sys.zMin}`,
              tone: undercutTone,
            },
          ]}
        />

        {sys.g1.undercut || sys.g2.undercut ? (
          <Callout lead="检测到根切风险" tone="danger">
            {sys.g1.undercut
              ? `主动轮 z₁ = ${sys.g1.z} 小于 α = ${alphaDeg}° 时的最少不根切齿数 z_min = ${sys.zMin}（理论值 ${sys.zMinExact.toFixed(2)}），范成法切齿时刀具齿顶会切去齿根渐开线（3D 端面已用红晕标出基圆内侧区域）。建议增大 z₁ 至 ${sys.zMin} 以上，或采用最小正变位系数 x₁ ≥ ${sys.g1.xMin.toFixed(3)}。`
              : ""}
            {sys.g1.undercut && sys.g2.undercut ? " " : ""}
            {sys.g2.undercut
              ? `从动轮 z₂ = ${sys.g2.z} < ${sys.zMin}，同样存在根切风险，建议最小变位系数 x₂ ≥ ${sys.g2.xMin.toFixed(3)}。`
              : ""}
          </Callout>
        ) : (
          <Callout lead="齿形几何安全" tone="success">
            当前主动轮 z₁ = {sys.g1.z}、从动轮 z₂ = {sys.g2.z} 均不小于最少齿数 z_min = {sys.zMin}，标准直齿范成加工不会发生根切，且端面重合度 ε_α = {sys.contactRatio.toFixed(3)} 保证至少 1~2 对轮齿沿齿宽持续线接触传动。
          </Callout>
        )}

        <Table
          columns={["几何参数", "主动钢轮 (齿轮 1)", "从动铜轮 (齿轮 2)", "公式说明"]}
          align={["start", "end", "end", "start"]}
          rows={[
            ["齿数 z", `${sys.g1.z}`, `${sys.g2.z}`, "决定传动比与根切下限"],
            ["分度圆直径 d", `${sys.g1.d.toFixed(2)} mm`, `${sys.g2.d.toFixed(2)} mm`, "d = m · z"],
            ["齿顶圆直径 d_a", `${sys.g1.da.toFixed(2)} mm`, `${sys.g2.da.toFixed(2)} mm`, "d_a = m · (z + 2h_a*)"],
            ["齿根圆直径 d_f", `${sys.g1.df.toFixed(2)} mm`, `${sys.g2.df.toFixed(2)} mm`, "d_f = m · (z - 2h_a* - 2c*)"],
            ["基圆直径 d_b", `${sys.g1.db.toFixed(2)} mm`, `${sys.g2.db.toFixed(2)} mm`, "d_b = d · cos α"],
            ["齿宽 b", `${sys.b.toFixed(1)} mm`, `${sys.b.toFixed(1)} mm`, "直齿轮接触线长度"],
            ["基圆齿距 p_b", `${sys.pb.toFixed(2)} mm`, `${sys.pb.toFixed(2)} mm`, "p_b = πm · cos α"],
            [
              "推荐最小变位系数 x_min",
              sys.g1.undercut
                ? { text: `+${sys.g1.xMin.toFixed(3)}`, tone: "danger" }
                : { text: "0.000", tone: "success" },
              sys.g2.undercut
                ? { text: `+${sys.g2.xMin.toFixed(3)}`, tone: "danger" }
                : { text: "0.000", tone: "success" },
              "x_min = (z_min - z) / z_min",
            ],
          ]}
        />
      </Section>

      <Section heading="核心原理公式速查" collapsible defaultOpen={false}>
        <Text>
          标准直齿圆柱齿轮取齿顶高系数 h_a* = 1、顶隙系数 c* = 0.25，外啮合中心距、传动比与不根切最少齿数公式如下：
        </Text>
        <Equation>
          a = <Frac num={<>m<Paren>z₁ + z₂</Paren></>} den="2" />
          {" ,   "}
          i₁₂ = <Frac num="ω₁" den="ω₂" /> = <Frac num="z₂" den="z₁" />
          {" ,   "}
          z_min = <Frac num="2 h_a*" den={<Pow base="sin" exp="2" />} />α
        </Equation>
        <Text>
          压力角 α = 20° 时 z_min = 2 / sin²(20°) ≈ 17.1，故标准直齿不发生根切的最少齿数为 17；改用 25° 压力角时 z_min 降至 12，轮齿更厚实但径向分力更大。
        </Text>
      </Section>
    </Page>
  );
}
