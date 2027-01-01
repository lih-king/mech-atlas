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

type ViewPreset = "iso" | "front" | "mesh" | "top";
type HandType = "right" | "left";

const VIEW_PRESETS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: 0.42, pitch: 0.24, zoom: 1.08, label: "3D 立体视角" },
  front: { yaw: 0, pitch: 0, zoom: 1.12, label: "正视啮合面" },
  mesh: { yaw: 0.06, pitch: 0.05, zoom: 2.05, label: "啮合区特写" },
  top: { yaw: 0, pitch: 1.18, zoom: 1.05, label: "俯视包角喉部" },
};

function shadeRgb(base: [number, number, number], nx: number, ny: number, nz: number, specBoost = 0.36): string {
  return shadeStudioMetal(base, nx, ny, nz, specBoost, false);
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

  const [z1, setZ1] = useState<number>(1);
  const [z2, setZ2] = useState<number>(22);
  const [qFactor, setQFactor] = useState<number>(8);
  const [phiVDeg, setPhiVDeg] = useState<number>(8.5);
  const [hand, setHand] = useState<HandType>("right");
  const [rpm1, setRpm1] = useState<number>(54);
  const [playing, setPlaying] = useState<boolean>(true);
  const [reverseTest, setReverseTest] = useState<boolean>(false);

  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [dragging, setDragging] = useState<boolean>(false);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [sectionMidplane, setSectionMidplane] = useState<boolean>(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const theta1Ref = useRef<number>(0);
  const jamPhaseRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  useCanvasWheel(canvasRef, (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = Math.max(0.65, Math.min(2.8, camRef.current.targetZoom * factor));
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
    const m = 5.0; // 标准模数 (mm)
    const alphaRad = (20 * Math.PI) / 180;
    const tanAlpha = Math.tan(alphaRad);
    const ha = 1.0 * m; // 标准齿顶高 1.0m
    const hf = 1.2 * m; // 标准齿根高 1.2m（顶隙 c = 0.2m）

    const r1 = (qFactor * m) / 2;
    const ra1 = r1 + ha;
    const rf1 = r1 - hf;

    const r2 = (m * z2) / 2;
    const ra2Mid = r2 + ha;
    const rf2Mid = r2 - hf;

    const centerDist = r1 + r2; // 标准中心距 a = (d1 + d2)/2
    const px = Math.PI * m;
    const pz = z1 * px;
    const tanGamma = z1 / qFactor;
    const gammaRad = Math.atan(tanGamma);
    const gammaDeg = (gammaRad * 180) / Math.PI;
    const phiVRad = (phiVDeg * Math.PI) / 180;
    const selfLocked = gammaDeg <= phiVDeg;

    const ratio = z2 / z1;
    const rpm2 = rpm1 / ratio;
    const etaForward = (Math.tan(gammaRad) / Math.tan(gammaRad + phiVRad)) * 100;
    const etaReverse = selfLocked ? 0 : (Math.tan(gammaRad - phiVRad) / Math.tan(gammaRad)) * 100;

    // 蜗轮真实喉部包角圆弧半径（绕蜗杆轴心 (0, -a, 0)）
    // 蜗轮齿顶喉圆弧：距蜗杆根圆留出精确 0.2m 顶隙 => R_tipArc = rf1 + 0.2m = r1 - 1.0m
    // 蜗轮齿根喉圆弧：距蜗杆顶圆留出精确 0.2m 顶隙 => R_rootArc = ra1 + 0.2m = r1 + 1.2m
    const RTipArc = r1 - ha;
    const RRootArc = r1 + hf;
    const wheelHalfB = Math.min(RTipArc * 0.72, 13.5); // 安全保证 z ∈ [-wheelHalfB, +wheelHalfB] 始终有实根且包角饱满
    const wormHalfL = Math.max(3.6 * px, 56);

    return {
      m,
      tanAlpha,
      ha,
      hf,
      r1,
      ra1,
      rf1,
      r2,
      ra2Mid,
      rf2Mid,
      centerDist,
      px,
      pz,
      tanGamma,
      gammaDeg,
      selfLocked,
      ratio,
      rpm2,
      etaForward,
      etaReverse,
      RTipArc,
      RRootArc,
      wheelHalfB,
      wormHalfL,
    };
  }, [z1, z2, qFactor, phiVDeg, rpm1]);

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
        camRef.current.targetZoom = Math.max(0.65, Math.min(2.8, camRef.current.targetZoom * scaleRatio));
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

    const wormCoreRgb: [number, number, number] = isDark ? [116, 152, 196] : [86, 118, 158];
    const wormFlankRgb: [number, number, number] = isDark ? [156, 198, 240] : [112, 156, 206];
    const wormCrestRgb: [number, number, number] = isDark ? [220, 238, 255] : [176, 208, 242];
    const wheelToothRgb: [number, number, number] = isDark ? [232, 168, 72] : [206, 138, 42];
    const wheelRimRgb: [number, number, number] = isDark ? [196, 134, 52] : [172, 112, 34];
    const shaftRgb: [number, number, number] = isDark ? [150, 164, 186] : [118, 132, 152];

    const palette = {
      bgTop: isDark ? "#0d1322" : "#f1f5f9",
      bgBottom: isDark ? "#060913" : "#e2e8f0",
      grid: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
      stroke: isDark ? "rgba(8,14,26,0.52)" : "rgba(15,23,42,0.28)",
      label: isDark ? "#f1f5f9" : "#0f172a",
      muted: isDark ? "#94a3b8" : "#475569",
      accent: isDark ? "#38bdf8" : "#0284c7",
      warn: isDark ? "#fb7185" : "#e11d48",
      ok: isDark ? "#34d399" : "#059669",
    };

    const handSign = hand === "right" ? 1 : -1;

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
        if (!reverseTest) {
          theta1Ref.current += omega1 * dt;
          jamPhaseRef.current = 0;
        } else if (geom.selfLocked) {
          jamPhaseRef.current += dt * 16;
        } else {
          theta1Ref.current -= omega1 * 0.65 * dt;
        }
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

      drawStudioBackdrop(ctx, W, H, isDark, {
        cx: W * 0.5,
        cy: H * 0.85,
        rx: Math.min(W, H) * 0.36,
        ry: Math.min(W, H) * 0.08,
      });

      const span = geom.centerDist + geom.ra1 + geom.ra2Mid + 54;
      const baseScale = (Math.min(W - 48, H - 68) / span) * 1.12 * cam.zoom;
      const camDist = span * 3.3;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      // 啮合区特写时将视点中心精准对准节点 P = (0, -r2, 0)，一眼看清 3 个齿深入牙槽！
      const focusY = viewPreset === "mesh" ? -geom.r2 : -geom.centerDist * 0.34;

      const toView = (x: number, y: number, z: number): Vec3 => {
        const py = y - focusY;
        const rx = x * cosY + z * sinY;
        const rz0 = -x * sinY + z * cosY;
        const ry = py * cosP - rz0 * sinP;
        const rz = py * sinP + rz0 * cosP;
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

      // 地面网格
      const floorY = geom.ra2Mid + 26;
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -120; gx <= 120; gx += 24) {
        const p1 = project(toView(gx, floorY, -72));
        const p2 = project(toView(gx, floorY, 72));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      for (let gz = -72; gz <= 72; gz += 24) {
        const p1 = project(toView(-120, floorY, gz));
        const p2 = project(toView(120, floorY, gz));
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
          lineWidth: stroke ? 0.65 : undefined,
        });
      };

      const jamJitter = reverseTest && geom.selfLocked ? Math.sin(jamPhaseRef.current) * 0.018 : 0;
      const theta1 = theta1Ref.current;
      // 严格 1:1 运动学相位同步：
      // 蜗杆底部 (u = PI/2) 的第 k 条螺旋牙峰在 x = handSign * (pz/(2*PI)) * (PI/2 - theta1) + k*px
      // 当 theta1 = 0 时，我们令底部 u = PI/2 处牙峰正好位于 x = 0，则蜗轮齿槽中心在 phi = -PI/2（齿峰在 -PI/2 ± PI/z2）！
      const theta2 = -handSign * (z1 / z2) * theta1 + jamJitter;

      const wormY = -geom.centerDist; // 蜗杆轴心在 (0, -a, 0)

      // 剖视模式：截去 z > 0 的前半部分，直接露出 z = 0 中间平面上的梯形牙与青铜齿 1:1 贴合剖面！
      const zMaxVisible = sectionMidplane ? 0.0 : geom.wheelHalfB;

      // ---------- 1. 蜗轮（带真实凹圆弧喉部包角 + 沿齿宽按导程角 γ 倾斜 + 标准 ha=1.0m, hf=1.2m） ----------
      const step2 = (Math.PI * 2) / z2;
      const nzSlices = sectionMidplane ? 5 : 10;
      const zSlices: number[] = [];
      for (let s = 0; s <= nzSlices; s += 1) {
        zSlices.push(-geom.wheelHalfB + (s / nzSlices) * (zMaxVisible - -geom.wheelHalfB));
      }

      // 在任意轴向截面 z 处计算蜗轮喉部真实凹圆弧齿顶半径与齿根半径
      const wheelRaAt = (z: number) => geom.centerDist - Math.sqrt(Math.max(1, geom.RTipArc * geom.RTipArc - z * z));
      const wheelRfAt = (z: number) => geom.centerDist - Math.sqrt(Math.max(1, geom.RRootArc * geom.RRootArc - z * z));

      // 标准 20° 压力角梯形齿半宽（在分度圆处精确等于 px/4，齿顶收窄 ha*tan20°，齿根加宽 hf*tan20°）
      const halfPitchX = geom.px * 0.25;
      const halfTipX = Math.max(0.18 * geom.m, halfPitchX - geom.ha * geom.tanAlpha);
      const halfRootX = Math.min(geom.px * 0.45, halfPitchX + geom.hf * geom.tanAlpha);

      const dAngTip = halfTipX / geom.r2;
      const dAngRoot = halfRootX / geom.r2;

      const rHub2 = Math.min(geom.rf2Mid * 0.46, 22);
      const rWeb2 = geom.rf2Mid - 5;

      // 蜗轮轮毂凸台、辐板、轮缘台阶与实心中心轴（全封闭端盖，绝无空心管）
      const rShaft2 = Math.min(rHub2 * 0.48, 9);
      const shaft2Z = geom.wheelHalfB + 11;
      const zShaftFront = sectionMidplane ? 0 : shaft2Z;
      const zWebBack = -geom.wheelHalfB * 0.72;
      const zWebFront = sectionMidplane ? 0 : geom.wheelHalfB * 0.72;
      const zHubBack = -geom.wheelHalfB * 0.94;
      const zHubFront = sectionMidplane ? 0 : geom.wheelHalfB * 0.94;
      const wheelShaftCenterF = toView(0, 0, zShaftFront);
      const wheelShaftCenterB = toView(0, 0, -shaft2Z);
      const rfRimBack = wheelRfAt(-geom.wheelHalfB);
      const rfRimFront = wheelRfAt(zMaxVisible);

      for (let k = 0; k < z2; k += 1) {
        const a0 = -Math.PI / 2 + theta2 + k * step2;
        const a1 = a0 + step2;
        const c0 = Math.cos(a0);
        const s0 = Math.sin(a0);
        const c1 = Math.cos(a1);
        const s1 = Math.sin(a1);

        // 实心中心轴圆柱 + 前后实心端盖
        const sB0 = toView(rShaft2 * c0, rShaft2 * s0, -shaft2Z);
        const sB1 = toView(rShaft2 * c1, rShaft2 * s1, -shaft2Z);
        const sF0 = toView(rShaft2 * c0, rShaft2 * s0, zShaftFront);
        const sF1 = toView(rShaft2 * c1, rShaft2 * s1, zShaftFront);
        pushDoubleSidedQuad([sB0, sF0, sF1, sB1], shaftRgb, 0.36);
        pushDoubleSidedQuad([wheelShaftCenterF, sF0, sF1, wheelShaftCenterF], shaftRgb, 0.28);
        pushDoubleSidedQuad([wheelShaftCenterB, sB1, sB0, wheelShaftCenterB], shaftRgb, 0.28);

        // 实心轮毂凸台（rShaft2 -> rHub2，含外圆柱壁 + 前后环形端面）
        const hB0 = toView(rHub2 * c0, rHub2 * s0, zHubBack);
        const hB1 = toView(rHub2 * c1, rHub2 * s1, zHubBack);
        const hF0 = toView(rHub2 * c0, rHub2 * s0, zHubFront);
        const hF1 = toView(rHub2 * c1, rHub2 * s1, zHubFront);
        const hInF0 = toView(rShaft2 * c0, rShaft2 * s0, zHubFront);
        const hInF1 = toView(rShaft2 * c1, rShaft2 * s1, zHubFront);
        const hInB0 = toView(rShaft2 * c0, rShaft2 * s0, zHubBack);
        const hInB1 = toView(rShaft2 * c1, rShaft2 * s1, zHubBack);
        pushDoubleSidedQuad([hB0, hF0, hF1, hB1], wheelRimRgb, 0.3);
        pushDoubleSidedQuad([hInF0, hF0, hF1, hInF1], wheelRimRgb, 0.26);
        pushDoubleSidedQuad([hInB0, hInB1, hB1, hB0], wheelRimRgb, 0.26);

        // 前后辐板扇区（rHub2 -> rWeb2）
        const w0F = toView(rHub2 * c0, rHub2 * s0, zWebFront);
        const w1F = toView(rWeb2 * c0, rWeb2 * s0, zWebFront);
        const w2F = toView(rWeb2 * c1, rWeb2 * s1, zWebFront);
        const w3F = toView(rHub2 * c1, rHub2 * s1, zWebFront);
        pushDoubleSidedQuad([w0F, w1F, w2F, w3F], wheelRimRgb, 0.22);

        const w0B = toView(rHub2 * c0, rHub2 * s0, zWebBack);
        const w1B = toView(rWeb2 * c0, rWeb2 * s0, zWebBack);
        const w2B = toView(rWeb2 * c1, rWeb2 * s1, zWebBack);
        const w3B = toView(rHub2 * c1, rHub2 * s1, zWebBack);
        pushDoubleSidedQuad([w0B, w3B, w2B, w1B], wheelRimRgb, 0.22);

        // 轮缘内台阶圆柱壁 + 前后轮缘封闭端面（rWeb2 -> rfRim，彻底封死辐板与齿根间的空隙）
        const rimInF0 = toView(rWeb2 * c0, rWeb2 * s0, zMaxVisible);
        const rimInF1 = toView(rWeb2 * c1, rWeb2 * s1, zMaxVisible);
        const rimOutF0 = toView(rfRimFront * c0, rfRimFront * s0, zMaxVisible);
        const rimOutF1 = toView(rfRimFront * c1, rfRimFront * s1, zMaxVisible);
        pushDoubleSidedQuad([w1F, rimInF0, rimInF1, w2F], wheelRimRgb, 0.28);
        pushDoubleSidedQuad([rimInF0, rimOutF0, rimOutF1, rimInF1], sectionMidplane ? [242, 188, 92] : wheelRimRgb, 0.3);

        const rimInB0 = toView(rWeb2 * c0, rWeb2 * s0, -geom.wheelHalfB);
        const rimInB1 = toView(rWeb2 * c1, rWeb2 * s1, -geom.wheelHalfB);
        const rimOutB0 = toView(rfRimBack * c0, rfRimBack * s0, -geom.wheelHalfB);
        const rimOutB1 = toView(rfRimBack * c1, rfRimBack * s1, -geom.wheelHalfB);
        pushDoubleSidedQuad([rimInB0, w1B, w2B, rimInB1], wheelRimRgb, 0.28);
        pushDoubleSidedQuad([rimInB0, rimInB1, rimOutB1, rimOutB0], wheelRimRgb, 0.26);
      }

      // 蜗轮逐齿 3D 凹弧喉部齿体（齿槽在 k*step2，齿中心在 (k+0.5)*step2，严格匹配蜗杆底部牙峰在 x=0！）
      for (let k = 0; k < z2; k += 1) {
        const toothCenterMid = -Math.PI / 2 + theta2 + (k + 0.5) * step2;
        const valleyCenterMid = -Math.PI / 2 + theta2 + k * step2;

        // 沿 Z 向做 nzSlices 段真实凹圆弧喉部挤出 + 导程角 γ 螺旋倾角
        for (let s = 0; s < nzSlices; s += 1) {
          const z0 = zSlices[s];
          const z1s = zSlices[s + 1];
          const ra0 = wheelRaAt(z0);
          const rf0 = wheelRfAt(z0);
          const ra1 = wheelRaAt(z1s);
          const rf1 = wheelRfAt(z1s);

          // 蜗轮齿沿齿宽倾斜角严格等于蜗杆导程角 γ：Δφ(z) = -handSign * (tan γ / r2) * z
          const skew0 = (-handSign * geom.tanGamma * z0) / geom.r2;
          const skew1 = (-handSign * geom.tanGamma * z1s) / geom.r2;

          const c0 = toothCenterMid + skew0;
          const c1 = toothCenterMid + skew1;

          // 凹弧齿槽底面（把相邻两齿的根圆弧连起来）
          const v0L = valleyCenterMid + skew0 - (step2 * 0.5 - dAngRoot);
          const v0R = valleyCenterMid + skew0 + (step2 * 0.5 - dAngRoot);
          const v1L = valleyCenterMid + skew1 - (step2 * 0.5 - dAngRoot);
          const v1R = valleyCenterMid + skew1 + (step2 * 0.5 - dAngRoot);
          pushDoubleSidedQuad(
            [
              toView(rf0 * Math.cos(v0L), rf0 * Math.sin(v0L), z0),
              toView(rf1 * Math.cos(v1L), rf1 * Math.sin(v1L), z1s),
              toView(rf1 * Math.cos(v1R), rf1 * Math.sin(v1R), z1s),
              toView(rf0 * Math.cos(v0R), rf0 * Math.sin(v0R), z0),
            ],
            wheelRimRgb,
            0.26,
          );

          // 梯形齿 4 个角点（在 z0 和 z1s 两个喉部切片上）
          const p0RL = toView(rf0 * Math.cos(c0 - dAngRoot), rf0 * Math.sin(c0 - dAngRoot), z0);
          const p0TL = toView(ra0 * Math.cos(c0 - dAngTip), ra0 * Math.sin(c0 - dAngTip), z0);
          const p0TR = toView(ra0 * Math.cos(c0 + dAngTip), ra0 * Math.sin(c0 + dAngTip), z0);
          const p0RR = toView(rf0 * Math.cos(c0 + dAngRoot), rf0 * Math.sin(c0 + dAngRoot), z0);

          const p1RL = toView(rf1 * Math.cos(c1 - dAngRoot), rf1 * Math.sin(c1 - dAngRoot), z1s);
          const p1TL = toView(ra1 * Math.cos(c1 - dAngTip), ra1 * Math.sin(c1 - dAngTip), z1s);
          const p1TR = toView(ra1 * Math.cos(c1 + dAngTip), ra1 * Math.sin(c1 + dAngTip), z1s);
          const p1RR = toView(rf1 * Math.cos(c1 + dAngRoot), rf1 * Math.sin(c1 + dAngRoot), z1s);

          // 齿顶凹弧面 + 左右啮合工作齿面
          pushDoubleSidedQuad([p0TL, p1TL, p1TR, p0TR], wheelToothRgb, 0.44, palette.stroke);
          pushDoubleSidedQuad([p0RL, p1RL, p1TL, p0TL], wheelToothRgb, 0.36);
          pushDoubleSidedQuad([p0TR, p1TR, p1RR, p0RR], wheelToothRgb, 0.36);

          // 后端面（s=0）与前端面/中平面剖面（s=nzSlices-1）
          if (s === 0) {
            pushDoubleSidedQuad([p0RL, p0RR, p0TR, p0TL], wheelRimRgb, 0.3, palette.stroke);
          }
          if (s === nzSlices - 1) {
            pushDoubleSidedQuad(
              [p1RL, p1TL, p1TR, p1RR],
              sectionMidplane ? [252, 206, 110] : wheelToothRgb,
              0.38,
              palette.stroke,
            );
          }
        }
      }

      // ---------- 2. 精钢阿基米德多头蜗杆（轴心 (0, -a, 0)，标准 ha=1.0m, hf=1.2m，与蜗轮中平面 1:1 啮合） ----------
      // 蜗杆核心细分为 16 段圆柱（局部深度排序，绝不压盖深入牙槽的青铜蜗轮齿）
      const coreSegsX = 16;
      const coreSegsU = 32;
      const dxCore = (geom.wormHalfL * 2) / coreSegsX;
      for (let ix = 0; ix < coreSegsX; ix += 1) {
        const xA = -geom.wormHalfL + ix * dxCore;
        const xB = xA + dxCore;
        for (let iu = 0; iu < coreSegsU; iu += 1) {
          const u0 = (iu / coreSegsU) * Math.PI * 2;
          const u1 = ((iu + 1) / coreSegsU) * Math.PI * 2;
          // 剖视模式下切掉 z > 0 的前半圆，露出中平面内部啮合！
          const zMid = geom.rf1 * Math.cos((u0 + u1) * 0.5);
          if (sectionMidplane && zMid > 0.5) continue;

          const p0 = toView(xA, wormY + geom.rf1 * Math.sin(u0), geom.rf1 * Math.cos(u0));
          const p1 = toView(xB, wormY + geom.rf1 * Math.sin(u0), geom.rf1 * Math.cos(u0));
          const p2 = toView(xB, wormY + geom.rf1 * Math.sin(u1), geom.rf1 * Math.cos(u1));
          const p3 = toView(xA, wormY + geom.rf1 * Math.sin(u1), geom.rf1 * Math.cos(u1));
          pushDoubleSidedQuad([p0, p1, p2, p3], wormCoreRgb, 0.28);
        }
      }

      // 蜗杆核心实心端盖（左 x = -wormHalfL，右 x = +wormHalfL）+ 剖视中平面实心切面
      const wormCapL = toView(-geom.wormHalfL, wormY, 0);
      const wormCapR = toView(geom.wormHalfL, wormY, 0);
      for (let iu = 0; iu < coreSegsU; iu += 1) {
        const u0 = (iu / coreSegsU) * Math.PI * 2;
        const u1 = ((iu + 1) / coreSegsU) * Math.PI * 2;
        const zMid = geom.rf1 * Math.cos((u0 + u1) * 0.5);
        if (sectionMidplane && zMid > 0.5) continue;
        const l0 = toView(-geom.wormHalfL, wormY + geom.rf1 * Math.sin(u0), geom.rf1 * Math.cos(u0));
        const l1 = toView(-geom.wormHalfL, wormY + geom.rf1 * Math.sin(u1), geom.rf1 * Math.cos(u1));
        const r0 = toView(geom.wormHalfL, wormY + geom.rf1 * Math.sin(u0), geom.rf1 * Math.cos(u0));
        const r1 = toView(geom.wormHalfL, wormY + geom.rf1 * Math.sin(u1), geom.rf1 * Math.cos(u1));
        pushDoubleSidedQuad([wormCapL, l0, l1, wormCapL], wormCoreRgb, 0.26);
        pushDoubleSidedQuad([wormCapR, r1, r0, wormCapR], wormCoreRgb, 0.26);
      }
      if (sectionMidplane) {
        const cutRgb: [number, number, number] = isDark ? [136, 178, 224] : [108, 146, 190];
        for (let ix = 0; ix < coreSegsX; ix += 1) {
          const xA = -geom.wormHalfL + ix * dxCore;
          const xB = xA + dxCore;
          pushDoubleSidedQuad(
            [
              toView(xA, wormY - geom.rf1, 0),
              toView(xB, wormY - geom.rf1, 0),
              toView(xB, wormY + geom.rf1, 0),
              toView(xA, wormY + geom.rf1, 0),
            ],
            cutRgb,
            0.22,
          );
        }
      }

      // 蜗杆两端伸出实心光轴（含左右端盖与高细分圆柱 + 轴肩止推环）
      const shaftExt = 26;
      const rWormShaft = geom.rf1 * 0.58;
      const rCollar = geom.rf1 * 0.88;
      for (const side of [-1, 1]) {
        const x0 = side * geom.wormHalfL;
        const xCol = side * (geom.wormHalfL + 5.5);
        const x1 = side * (geom.wormHalfL + shaftExt);
        const capC = toView(x1, wormY, 0);
        const shaftSegs = 28;
        for (let iu = 0; iu < shaftSegs; iu += 1) {
          const u0 = theta1 + (iu / shaftSegs) * Math.PI * 2;
          const u1 = theta1 + ((iu + 1) / shaftSegs) * Math.PI * 2;
          const cA0 = toView(x0, wormY + rCollar * Math.sin(u0), rCollar * Math.cos(u0));
          const cA1 = toView(xCol, wormY + rCollar * Math.sin(u0), rCollar * Math.cos(u0));
          const cA2 = toView(xCol, wormY + rCollar * Math.sin(u1), rCollar * Math.cos(u1));
          const cA3 = toView(x0, wormY + rCollar * Math.sin(u1), rCollar * Math.cos(u1));
          pushDoubleSidedQuad([cA0, cA1, cA2, cA3], wormCoreRgb, 0.42);
          const q0 = toView(xCol, wormY + rWormShaft * Math.sin(u0), rWormShaft * Math.cos(u0));
          const q1 = toView(x1, wormY + rWormShaft * Math.sin(u0), rWormShaft * Math.cos(u0));
          const q2 = toView(x1, wormY + rWormShaft * Math.sin(u1), rWormShaft * Math.cos(u1));
          const q3 = toView(xCol, wormY + rWormShaft * Math.sin(u1), rWormShaft * Math.cos(u1));
          pushDoubleSidedQuad([cA1, q0, q3, cA2], wormCoreRgb, 0.34);
          pushDoubleSidedQuad([q0, q1, q2, q3], shaftRgb, 0.42);
          pushDoubleSidedQuad([capC, q1, q2, capC], shaftRgb, 0.32);
        }
      }

      // 蜗杆立体梯形螺旋牙（相位对 2π 取模 + 车削退刀收尾锥度，两端自然过渡到基圆，无锯齿断茬！）
      const stepsPerTurn = 44;
      const du = (Math.PI * 2) / stepsPerTurn;
      const turnsEachSide = Math.ceil(geom.wormHalfL / geom.pz) + 2;
      const twoPi = Math.PI * 2;
      const theta1Phase = ((theta1 % twoPi) + twoPi) % twoPi;
      const xLimit = geom.wormHalfL - 1.5;
      const taperZone = Math.min(geom.px * 0.85, 12);
      const threadTipRAt = (x: number): number => {
        const distFromEnd = xLimit - Math.abs(x);
        if (distFromEnd <= 0) return geom.rf1;
        if (distFromEnd >= taperZone) return geom.ra1;
        const t = distFromEnd / taperZone;
        const smooth = t * t * (3 - 2 * t);
        return geom.rf1 + (geom.ra1 - geom.rf1) * smooth;
      };

      for (let h = 0; h < z1; h += 1) {
        const startShiftX = h * geom.px;
        const uStart = Math.PI / 2 - turnsEachSide * twoPi;
        const uEnd = Math.PI / 2 + turnsEachSide * twoPi;
        const totalSteps = Math.round((uEnd - uStart) / du);

        for (let st = 0; st < totalSteps; st += 1) {
          const uA = uStart + st * du;
          const uB = uA + du;

          const xCA = handSign * (geom.pz / twoPi) * (uA - Math.PI / 2 - theta1Phase) + startShiftX;
          const xCB = handSign * (geom.pz / twoPi) * (uB - Math.PI / 2 - theta1Phase) + startShiftX;
          if (Math.max(xCA, xCB) < -xLimit || Math.min(xCA, xCB) > xLimit) continue;

          const zMidTip = geom.ra1 * Math.cos((uA + uB) * 0.5);
          if (sectionMidplane && zMidTip > 0.5) continue;

          const sinA = Math.sin(uA);
          const cosA = Math.cos(uA);
          const sinB = Math.sin(uB);
          const cosB = Math.cos(uB);

          const xClA = Math.max(-xLimit, Math.min(xLimit, xCA));
          const xClB = Math.max(-xLimit, Math.min(xLimit, xCB));
          const raA = threadTipRAt(xClA);
          const raB = threadTipRAt(xClB);
          if (raA <= geom.rf1 + 0.08 && raB <= geom.rf1 + 0.08) continue;

          const pRL_A = toView(Math.max(-xLimit, xClA - halfRootX), wormY + geom.rf1 * sinA, geom.rf1 * cosA);
          const pTL_A = toView(Math.max(-xLimit, xClA - halfTipX), wormY + raA * sinA, raA * cosA);
          const pTR_A = toView(Math.min(xLimit, xClA + halfTipX), wormY + raA * sinA, raA * cosA);
          const pRR_A = toView(Math.min(xLimit, xClA + halfRootX), wormY + geom.rf1 * sinA, geom.rf1 * cosA);

          const pRL_B = toView(Math.max(-xLimit, xClB - halfRootX), wormY + geom.rf1 * sinB, geom.rf1 * cosB);
          const pTL_B = toView(Math.max(-xLimit, xClB - halfTipX), wormY + raB * sinB, raB * cosB);
          const pTR_B = toView(Math.min(xLimit, xClB + halfTipX), wormY + raB * sinB, raB * cosB);
          const pRR_B = toView(Math.min(xLimit, xClB + halfRootX), wormY + geom.rf1 * sinB, geom.rf1 * cosB);

          pushDoubleSidedQuad([pTL_A, pTL_B, pTR_B, pTR_A], wormCrestRgb, 0.56);
          pushDoubleSidedQuad([pRL_A, pRL_B, pTL_B, pTL_A], wormFlankRgb, 0.42);
          pushDoubleSidedQuad([pTR_A, pTR_B, pRR_B, pRR_A], wormFlankRgb, 0.42);
        }
      }

      // 画家算法由远到近绘制所有 3D 微面片（带亚像素无缝封边，告别径向缝隙）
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
        fillAndSealFace(ctx, f.fill, f.stroke, f.lineWidth ?? 0.65);
      }

      // ---------- 3. 啮合节点与推进方向 3D 标注（高对比圆角胶囊，不遮挡蜗轮中心） ----------
      if (!pureMode && showLabels) {
        const pMesh = project(toView(0, -geom.r2, 0));
        const pWormTop = project(toView(0, wormY - geom.ra1, 0));
        const pWheelAnchor = project(toView(geom.r2 * 0.48, geom.r2 * 0.42, geom.wheelHalfB));

        ctx.save();
        const pushDir = reverseTest ? (geom.selfLocked ? 0 : handSign) : -handSign;
        if (pushDir !== 0) {
          const a0 = project(toView(-pushDir * 14, -geom.r2, geom.wheelHalfB + 6));
          const a1 = project(toView(pushDir * 14, -geom.r2, geom.wheelHalfB + 6));
          ctx.strokeStyle = palette.accent;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(a0.sx, a0.sy);
          ctx.lineTo(a1.sx, a1.sy);
          ctx.stroke();
          ctx.fillStyle = palette.accent;
          ctx.beginPath();
          ctx.arc(a1.sx, a1.sy, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        drawStudioCallout(
          ctx,
          W,
          H,
          14,
          24,
          `中心距 a = ${geom.centerDist.toFixed(1)} mm · 顶隙 0.2m = ${(0.2 * geom.m).toFixed(1)} mm`,
          palette.accent,
          isDark,
          { x: pWormTop.sx, y: pWormTop.sy },
          "left",
        );

        drawStudioCallout(
          ctx,
          W,
          H,
          W - 14,
          H - 44,
          reverseTest
            ? geom.selfLocked
              ? "反驱自锁卡死（γ ≤ φ_v）"
              : "反驱解锁可逆（γ > φ_v）"
            : `喉部蜗轮 z₂ = ${z2} · 传动比 i = ${geom.ratio.toFixed(1)}`,
          reverseTest && geom.selfLocked ? palette.warn : palette.accent,
          isDark,
          { x: pWheelAnchor.sx, y: pWheelAnchor.sy },
          "right",
        );

        if (viewPreset === "mesh") {
          drawStudioCallout(
            ctx,
            W,
            H,
            W * 0.5,
            24,
            "啮合区：蜗杆牙深入喉部齿槽，齿侧相切推进",
            palette.ok,
            isDark,
            { x: pMesh.sx, y: pMesh.sy },
            "center",
          );
        }
      }

      ctx.font = "500 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.fillText("拖动 360° 丝滑旋转 · 滚轮/双指缩放 · 双击复位", 14, H - 12);
      ctx.textAlign = "right";
      ctx.fillStyle = geom.selfLocked ? palette.warn : palette.ok;
      ctx.fillText(
        `导程角 γ = ${geom.gammaDeg.toFixed(1)}° ${geom.selfLocked ? "≤" : ">"} φ_v = ${phiVDeg.toFixed(1)}°（${geom.selfLocked ? "自锁" : "可逆"}）`,
        W - 14,
        H - 12,
      );

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [geom, z1, z2, hand, rpm1, playing, reverseTest, pureMode, showLabels, sectionMidplane, viewPreset, phiVDeg, isDark]);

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
      title="蜗轮蜗杆传动 3D 动态交互页"
      summary="带真实凹圆弧喉部包角蜗轮的 90° 交错轴 3D 蜗杆传动实验台：严格按标准中心距 a=(d₁+d₂)/2、h_a=1.0m、h_f=1.2m（顶隙 0.2m）实现多齿深入啮合与齿侧相切推进，支持一键剖视与反驱自锁实验。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="喉部蜗轮与多头蜗杆 3D 啮合实验台"
        caption="点「啮合区特写」或开启「中间平面剖视」，可直接观察 2～3 个凹弧青铜蜗轮齿深入精钢蜗杆牙槽、齿侧相切推进并留有 0.2m 标准顶隙。"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((p) => !p)}
            />
            <Button
              label={reverseTest ? "切回蜗杆主动" : "测试蜗轮反驱"}
              variant={reverseTest ? "primary" : "quiet"}
              icon="refresh"
              onClick={() => setReverseTest((r) => !r)}
            />
          </div>
        }
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
          <Segmented<ViewPreset>
            options={[
              { value: "iso", label: VIEW_PRESETS.iso.label },
              { value: "front", label: VIEW_PRESETS.front.label },
              { value: "mesh", label: VIEW_PRESETS.mesh.label },
              { value: "top", label: VIEW_PRESETS.top.label },
            ]}
            value={viewPreset}
            onChange={(v: ViewPreset) => applyView(v)}
          />
          <Segmented<HandType>
            options={[
              { value: "right", label: "右旋蜗杆" },
              { value: "left", label: "左旋蜗杆" },
            ]}
            value={hand}
            onChange={(v: HandType) => setHand(v)}
          />
        </div>

        <div
          style={{
            width: "100%",
            height: 460,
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
          <Toggle label="中间平面剖视（直看齿槽咬合）" value={sectionMidplane} onChange={setSectionMidplane} />
          <Toggle label="显示 3D 标注与推进方向" value={showLabels} onChange={setShowLabels} disabled={pureMode} />
        </div>
      </Section>

      <Section heading="蜗杆头数、齿数与自锁参数调节">
        <Grid columns={2} plain>
          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>蜗杆头数 z₁（决定导程角 γ 与自锁性）</span>
              <span style={valueMonoStyle}>{z1} 头</span>
            </div>
            <input
              type="range"
              min={1}
              max={4}
              step={1}
              value={z1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ1(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>蜗轮齿数 z₂</span>
              <span style={valueMonoStyle}>{z2} 齿</span>
            </div>
            <input
              type="range"
              min={18}
              max={34}
              step={1}
              value={z2}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ2(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>特性系数 q = d₁ / m</span>
              <span style={valueMonoStyle}>q = {qFactor}</span>
            </div>
            <input
              type="range"
              min={7}
              max={12}
              step={1}
              value={qFactor}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setQFactor(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>当量摩擦角 φ_v</span>
              <span style={valueMonoStyle}>{phiVDeg.toFixed(1)}°</span>
            </div>
            <input
              type="range"
              min={3}
              max={15}
              step={0.5}
              value={phiVDeg}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setPhiVDeg(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>蜗杆输入转速 n₁</span>
              <span style={valueMonoStyle}>{rpm1} rpm</span>
            </div>
            <input
              type="range"
              min={15}
              max={150}
              step={5}
              value={rpm1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setRpm1(Number(e.target.value))}
            />
          </div>
        </Grid>
      </Section>

      <Section heading="传动比、效率与反驱自锁判据">
        <Metrics
          metrics={[
            {
              label: "单级传动比 i = z₂ / z₁",
              value: `${geom.ratio.toFixed(1)} : 1`,
              detail: `蜗轮转速 n₂ = ${geom.rpm2.toFixed(1)} rpm`,
            },
            {
              label: "分度圆导程角 γ",
              value: `${geom.gammaDeg.toFixed(2)}°`,
              detail: `tan γ = z₁ / q = ${z1} / ${qFactor}`,
            },
            {
              label: "反驱自锁状态",
              value: geom.selfLocked ? "可靠自锁" : "可逆运转",
              detail: geom.selfLocked ? `γ ≤ φ_v (${phiVDeg.toFixed(1)}°)` : `γ > φ_v (${phiVDeg.toFixed(1)}°)`,
              tone: geom.selfLocked ? "warning" : "success",
            },
            {
              label: "正向啮合效率 η",
              value: `${geom.etaForward.toFixed(1)}%`,
              detail: geom.selfLocked ? "反驱效率 0%（自锁）" : `反驱效率 ${geom.etaReverse.toFixed(1)}%`,
            },
          ]}
        />

        <Callout
          lead={geom.selfLocked ? "当前处于自锁区（γ ≤ φ_v）" : "当前处于可逆区（γ > φ_v）"}
          tone={geom.selfLocked ? "warning" : "success"}
        >
          {geom.selfLocked
            ? `单头/低导程角蜗杆的导程角 γ = ${geom.gammaDeg.toFixed(1)}° 小于等于当量摩擦角 φ_v = ${phiVDeg.toFixed(1)}°，点击「测试蜗轮反驱」会看到蜗轮被摩擦力死死卡住无法倒转，广泛用于起重卷扬、舞台吊挂等防坠场合。`
            : `多头蜗杆导程角 γ = ${geom.gammaDeg.toFixed(1)}° 大于当量摩擦角 φ_v = ${phiVDeg.toFixed(1)}°，传动效率提升至 ${geom.etaForward.toFixed(1)}%，此时蜗轮可反驱带动蜗杆反转。`}
        </Callout>

        <Table
          columns={["几何校核项", "计算值", "标准规范"]}
          align={["start", "end", "start"]}
          rows={[
            ["标准中心距 a", `${geom.centerDist.toFixed(1)} mm`, "a = (d₁ + d₂) / 2 = m(q + z₂) / 2"],
            ["蜗杆齿顶/齿根高", `${geom.ha.toFixed(1)} / ${geom.hf.toFixed(1)} mm`, "h_a = 1.0m，h_f = 1.2m"],
            ["中间平面顶隙 c", `${(0.2 * geom.m).toFixed(1)} mm`, "c = 0.2m（零悬空、零穿模）"],
            ["喉部蜗轮包角齿宽", `${(geom.wheelHalfB * 2).toFixed(1)} mm`, "齿顶/齿根沿 Z 向呈包住蜗杆的凹圆弧"],
          ]}
        />
      </Section>

      <Section heading="蜗杆传动核心公式" collapsible defaultOpen={false}>
        <Equation>
          i = <Frac num="z₂" den="z₁" />,
          {"   "}
          tan γ = <Frac num="z₁" den="q" />,
          {"   "}
          η = <Frac num="tan γ" den="tan(γ + φ_v)" />
        </Equation>
      </Section>
    </Page>
  );
}
