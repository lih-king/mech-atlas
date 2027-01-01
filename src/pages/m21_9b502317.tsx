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

type ViewPreset = "iso" | "front" | "lock" | "top";

const VIEW_PRESETS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: 0.44, pitch: 0.28, zoom: 1.05, label: "3D 立体视角" },
  front: { yaw: 0, pitch: 0, zoom: 1.08, label: "正视啮合/锁止" },
  lock: { yaw: 0.16, pitch: 0.12, zoom: 1.72, label: "锁止弧特写" },
  top: { yaw: 0, pitch: 1.22, zoom: 1.08, label: "俯视双层错位" },
};

function shadeRgb(base: [number, number, number], nx: number, ny: number, nz: number, specBoost = 0.36): string {
  const lx = 0.44;
  const ly = -0.56;
  const lz = 0.70;
  const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
  const rim = Math.max(0, -nx * 0.4 + ny * 0.3 - nz * 0.35) * 0.22;
  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const spec = Math.pow(Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen), 20) * specBoost;
  const k = 0.35 + diff * 0.65 + rim;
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

export default function App() {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";

  const [z1Active, setZ1Active] = useState<number>(4); // 主动轮有效齿数
  const [stations, setStations] = useState<number>(4); // 从动轮每圈分度工位数 N
  const [rpm1, setRpm1] = useState<number>(28);
  const [playing, setPlaying] = useState<boolean>(true);

  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [dragging, setDragging] = useState<boolean>(false);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [showLockDisc, setShowLockDisc] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const theta1Ref = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  useCanvasWheel(canvasRef, (e) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = Math.max(0.65, Math.min(2.4, camRef.current.targetZoom * factor));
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
    const m = 4.6;
    const z1Virtual = 16; // 主动轮名义全周齿数（用于定节圆半径）
    const z2 = stations * z1Active; // 从动轮整圈齿数，保证每次分度精确转过 360°/N 并完美对准下一个锁止凹弧
    const r1 = (m * z1Virtual) / 2;
    const r2 = (m * z2) / 2;
    const centerDist = r1 + r2;
    const ha = 0.95 * m;
    const hf = 1.2 * m;

    const phiAct = (z1Active / z1Virtual) * Math.PI * 2; // 主动轮有效啮合角
    const phiDwell = Math.PI * 2 - phiAct;
    const motionPct = (phiAct / (Math.PI * 2)) * 100;
    const dwellPct = 100 - motionPct;
    const motionDwellRatio = phiAct / phiDwell;
    const indexAngleDeg = 360 / stations;
    const instRatio = z2 / z1Virtual;
    const peakRpm2 = rpm1 / instRatio;

    return {
      m,
      z1Virtual,
      z2,
      r1,
      r2,
      centerDist,
      ha,
      hf,
      phiAct,
      phiDwell,
      motionPct,
      dwellPct,
      motionDwellRatio,
      indexAngleDeg,
      instRatio,
      peakRpm2,
    };
  }, [z1Active, stations, rpm1]);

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
        camRef.current.targetZoom = Math.max(0.65, Math.min(2.4, camRef.current.targetZoom * scaleRatio));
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

    const gear1Rgb: [number, number, number] = isDark ? [96, 170, 232] : [58, 128, 192];
    const gear2Rgb: [number, number, number] = isDark ? [144, 174, 212] : [104, 134, 172];
    const lockConvexRgb: [number, number, number] = isDark ? [242, 178, 68] : [214, 146, 36];
    const lockConcaveRgb: [number, number, number] = isDark ? [92, 206, 168] : [42, 156, 122];
    const shaftRgb: [number, number, number] = isDark ? [152, 166, 188] : [120, 134, 154];

    const palette = {
      bgTop: isDark ? "#0d1322" : "#f1f5f9",
      bgBottom: isDark ? "#060913" : "#e2e8f0",
      grid: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
      stroke: isDark ? "rgba(8,14,26,0.48)" : "rgba(15,23,42,0.24)",
      label: isDark ? "#f1f5f9" : "#0f172a",
      muted: isDark ? "#94a3b8" : "#475569",
      activeColor: isDark ? "#38bdf8" : "#0284c7",
      dwellColor: isDark ? "#fbbf24" : "#d97706",
      curveDisp: isDark ? "#34d399" : "#059669",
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

      const span = geom.centerDist + geom.r1 + geom.r2 + 44;
      const baseScale = (Math.min(W - 44, H - 56) / span) * 1.18 * cam.zoom;
      const camDist = span * 3.2;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      const x1 = -geom.r2 * 0.52;
      const x2 = x1 + geom.centerDist;
      const meshX = x1 + geom.r1;
      const focusX = viewPreset === "lock" ? meshX : (x1 + x2) * 0.5;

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

      // 地面网格
      const floorY = Math.max(geom.r1, geom.r2) + 28;
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -140; gx <= 140; gx += 28) {
        const p1 = project(toView(gx, floorY, -70));
        const p2 = project(toView(gx, floorY, 70));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      for (let gz = -70; gz <= 70; gz += 28) {
        const p1 = project(toView(-140, floorY, gz));
        const p2 = project(toView(140, floorY, gz));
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

      // ---------- 严格间歇运动学计算 ----------
      const t1 = theta1Ref.current; // 主动轮顺时针转角 (0..2π 循环)
      const twoPi = Math.PI * 2;
      const cycleIdx = Math.floor(t1 / twoPi);
      const t1Mod = ((t1 % twoPi) + twoPi) % twoPi;
      const isIndexing = t1Mod < geom.phiAct;
      const stationAngle = twoPi / stations;

      // 从动轮逆时针转角（负号），确保啮合点处两轮切线速度方向严格一致！
      const t2Mag = isIndexing
        ? cycleIdx * stationAngle + (t1Mod / geom.phiAct) * stationAngle
        : (cycleIdx + 1) * stationAngle;
      const theta2 = -t2Mag;

      // ---------- 第 1 层：齿轮啮合层 z ∈ [-6, +6] ----------
      const zGear0 = -6.0;
      const zGear1 = 6.0;
      const step1 = twoPi / geom.z1Virtual;
      const step2 = twoPi / geom.z2;

      const pushExtrudedSector = (
        cx: number,
        rIn: number,
        rOut: number,
        a0: number,
        a1: number,
        zA: number,
        zB: number,
        rgb: [number, number, number],
      ) => {
        const f0 = toView(cx + rIn * Math.cos(a0), rIn * Math.sin(a0), zB);
        const f1 = toView(cx + rOut * Math.cos(a0), rOut * Math.sin(a0), zB);
        const f2 = toView(cx + rOut * Math.cos(a1), rOut * Math.sin(a1), zB);
        const f3 = toView(cx + rIn * Math.cos(a1), rIn * Math.sin(a1), zB);

        const b0 = toView(cx + rIn * Math.cos(a0), rIn * Math.sin(a0), zA);
        const b1 = toView(cx + rOut * Math.cos(a0), rOut * Math.sin(a0), zA);
        const b2 = toView(cx + rOut * Math.cos(a1), rOut * Math.sin(a1), zA);
        const b3 = toView(cx + rIn * Math.cos(a1), rIn * Math.sin(a1), zA);

        pushDoubleSidedQuad([f0, f1, f2, f3], rgb, 0.28);
        pushDoubleSidedQuad([b0, b3, b2, b1], rgb, 0.24);
        pushDoubleSidedQuad([f1, b1, b2, f2], rgb, 0.34);
      };

      const pushGearTooth = (
        cx: number,
        rRoot: number,
        rTip: number,
        centerA: number,
        step: number,
        zA: number,
        zB: number,
        rgb: [number, number, number],
      ) => {
        const aRL = centerA - step * 0.31;
        const aTL = centerA - step * 0.14;
        const aTR = centerA + step * 0.14;
        const aRR = centerA + step * 0.31;

        const fRL = toView(cx + rRoot * Math.cos(aRL), rRoot * Math.sin(aRL), zB);
        const fTL = toView(cx + rTip * Math.cos(aTL), rTip * Math.sin(aTL), zB);
        const fTR = toView(cx + rTip * Math.cos(aTR), rTip * Math.sin(aTR), zB);
        const fRR = toView(cx + rRoot * Math.cos(aRR), rRoot * Math.sin(aRR), zB);

        const bRL = toView(cx + rRoot * Math.cos(aRL), rRoot * Math.sin(aRL), zA);
        const bTL = toView(cx + rTip * Math.cos(aTL), rTip * Math.sin(aTL), zA);
        const bTR = toView(cx + rTip * Math.cos(aTR), rTip * Math.sin(aTR), zA);
        const bRR = toView(cx + rRoot * Math.cos(aRR), rRoot * Math.sin(aRR), zA);

        pushDoubleSidedQuad([fRL, fTL, fTR, fRR], rgb, 0.36, palette.stroke);
        pushDoubleSidedQuad([bRL, bRR, bTR, bTL], rgb, 0.30, palette.stroke);
        pushDoubleSidedQuad([fTL, bTL, bTR, fTR], rgb, 0.44);
        pushDoubleSidedQuad([fRL, bRL, bTL, fTL], rgb, 0.32);
        pushDoubleSidedQuad([fTR, bTR, bRR, fRR], rgb, 0.32);
      };

      // 主动轮（仅保留 z1Active 颗有效齿，位于 t1Mod ∈ [0, phiAct] 通过啮合点 0°）
      // 当 t1 = 0 时，第 0 颗主动齿正好进入啮合点 angle = 0（位于 -k*step1）
      const r1Root = geom.r1 - geom.hf;
      const r1Tip = geom.r1 + geom.ha;
      const r1Recess = r1Root - 2.2;
      const rShaft = 7.5;

      for (let k = 0; k < geom.z1Virtual; k += 1) {
        const a0 = t1 - (k + 1) * step1;
        const a1 = t1 - k * step1;
        const isToothSlot = k < z1Active;
        pushExtrudedSector(x1, rShaft, isToothSlot ? r1Root : r1Recess, a0, a1, zGear0, zGear1, gear1Rgb);
        if (isToothSlot) {
          pushGearTooth(x1, r1Root, r1Tip, t1 - (k + 0.5) * step1, step1, zGear0, zGear1, gear1Rgb);
        }
      }

      // 从动轮（完整 z2 齿圈，在 angle = PI 处与主动轮 1:1 相位咬合，齿槽中心正对主动轮齿峰！）
      const r2Root = geom.r2 - geom.hf;
      const r2Tip = geom.r2 + geom.ha;
      for (let k = 0; k < geom.z2; k += 1) {
        const a0 = Math.PI + theta2 + k * step2;
        const a1 = a0 + step2;
        pushExtrudedSector(x2, rShaft, r2Root, a0, a1, zGear0, zGear1, gear2Rgb);
        // 齿峰在 (k + 0.0) 或偏移半齿距？当 t1=0, k=0 主动齿中心在 -0.5*step1，
        // 当 t1 = +0.5*step1 时该主动齿到达 angle = 0，此时 theta2 = -0.5*step2，
        // 所以令从动齿峰位于 Math.PI + theta2 + (k + 0.5)*step2 => 此时齿峰在 PI + 0 = PI？不！
        // 我们需要 t1 = 0.5*step1 时从动齿槽在 PI，即齿峰在 PI ± 0.5*step2 => k*step2 在 PI+theta2 = PI-0.5*step2，完美避开！
        pushGearTooth(x2, r2Root, r2Tip, Math.PI + theta2 + k * step2, step2, zGear0, zGear1, gear2Rgb);
      }

      // ---------- 第 2 层：独立 Z 轴锁止凸弧 / 锁止凹弧层 z ∈ [+7.5, +12.5]（零穿模！） ----------
      if (showLockDisc) {
        const zL0 = 7.5;
        const zL1 = 12.5;
        const rLockConvex = geom.r1 + 8.5; // 主动锁止凸弧加大伸入从动锁止层，让凸凹咬合深度达 12mm 一眼可见！
        const rLockInner = rShaft + 2;

        // 2a. 主动锁止凸弧盘（仅覆盖停歇区：避开有效齿段 [-phiAct, 0] 并留出让位角）
        const relief = 0.26;
        const arcStart = t1 + relief;
        const arcEnd = t1 + (twoPi - geom.phiAct) - relief;
        const convexSegs = 28;
        if (arcEnd > arcStart) {
          for (let i = 0; i < convexSegs; i += 1) {
            const a0 = arcStart + (i / convexSegs) * (arcEnd - arcStart);
            const a1 = arcStart + ((i + 1) / convexSegs) * (arcEnd - arcStart);
            pushExtrudedSector(x1, rLockInner, rLockConvex, a0, a1, zL0, zL1, lockConvexRgb);
          }
          // 封死锁止凸弧盘起止两侧径向端面
          for (const endA of [arcStart, arcEnd]) {
            const ca = Math.cos(endA);
            const sa = Math.sin(endA);
            pushDoubleSidedQuad(
              [
                toView(x1 + rLockInner * ca, rLockInner * sa, zL0),
                toView(x1 + rLockConvex * ca, rLockConvex * sa, zL0),
                toView(x1 + rLockConvex * ca, rLockConvex * sa, zL1),
                toView(x1 + rLockInner * ca, rLockInner * sa, zL1),
              ],
              lockConvexRgb,
              0.34,
              palette.stroke,
            );
          }
        }

        // 2b. 从动轮锁止凹弧星盘（共 N 个工位，每个停歇位对应一个 12mm 深凹弧月牙槽，精确包合主动锁止凸弧！）
        const rConcaveClear = rLockConvex + 1.0;
        const rPlateOuter = geom.r2 + 2.5;
        const plateSegs = Math.max(72, stations * 20);
        const dA = twoPi / plateSegs;

        // 计算从动星盘在局部角度 psi 处的半径：在每个停歇工位角附近被半径 rConcaveClear 的圆弧削出深月牙凹弧！
        const plateRadiusAt = (localPsi: number): number => {
          const nearest = Math.round(localPsi / stationAngle) * stationAngle;
          const rel = localPsi - nearest;
          const b = -2 * geom.centerDist * Math.cos(rel);
          const c = geom.centerDist * geom.centerDist - rConcaveClear * rConcaveClear;
          const disc = b * b - 4 * c;
          if (disc > 0 && Math.cos(rel) > 0) {
            const rHit = (-b - Math.sqrt(disc)) * 0.5;
            if (rHit > rShaft + 3 && rHit < rPlateOuter) return rHit;
          }
          return rPlateOuter;
        };

        for (let i = 0; i < plateSegs; i += 1) {
          const lp0 = i * dA;
          const lp1 = (i + 1) * dA;
          const rA = plateRadiusAt(lp0);
          const rB = plateRadiusAt(lp1);
          const wa0 = Math.PI + theta2 + lp0;
          const wa1 = Math.PI + theta2 + lp1;

          const f0 = toView(x2 + rShaft * Math.cos(wa0), rShaft * Math.sin(wa0), zL1);
          const f1 = toView(x2 + rA * Math.cos(wa0), rA * Math.sin(wa0), zL1);
          const f2 = toView(x2 + rB * Math.cos(wa1), rB * Math.sin(wa1), zL1);
          const f3 = toView(x2 + rShaft * Math.cos(wa1), rShaft * Math.sin(wa1), zL1);

          const b0 = toView(x2 + rShaft * Math.cos(wa0), rShaft * Math.sin(wa0), zL0);
          const b1 = toView(x2 + rA * Math.cos(wa0), rA * Math.sin(wa0), zL0);
          const b2 = toView(x2 + rB * Math.cos(wa1), rB * Math.sin(wa1), zL0);
          const b3 = toView(x2 + rShaft * Math.cos(wa1), rShaft * Math.sin(wa1), zL0);

          pushDoubleSidedQuad([f0, f1, f2, f3], lockConcaveRgb, 0.3, palette.stroke);
          pushDoubleSidedQuad([b0, b3, b2, b1], lockConcaveRgb, 0.24);
          pushDoubleSidedQuad([f1, b1, b2, f2], lockConcaveRgb, 0.42);
        }
      }

      // 两根中心传动轴
      const pushShaft = (cx: number, rot: number) => {
        const zS0 = -15;
        const zS1 = 18;
        const segs = 12;
        const fRing: Vec3[] = [];
        const bRing: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const a = rot + (i / segs) * twoPi;
          fRing.push(toView(cx + rShaft * Math.cos(a), rShaft * Math.sin(a), zS1));
          bRing.push(toView(cx + rShaft * Math.cos(a), rShaft * Math.sin(a), zS0));
        }
        const cF = toView(cx, 0, zS1);
        const cB = toView(cx, 0, zS0);
        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          pushDoubleSidedQuad([bRing[i], fRing[i], fRing[next], bRing[next]], shaftRgb, 0.38);
          pushDoubleSidedQuad([cF, fRing[i], fRing[next], cF], shaftRgb, 0.26);
          pushDoubleSidedQuad([cB, bRing[next], bRing[i], cB], shaftRgb, 0.26);
        }
      };
      pushShaft(x1, t1);
      pushShaft(x2, theta2);

      // 画家算法由远到近绘制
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

      // ---------- 3D 状态标注（一键纯净模式隐藏） ----------
      if (!pureMode && showLabels) {
        const p1 = project(toView(x1, -geom.r1 - 16, 12));
        const p2 = project(toView(x2, -geom.r2 - 16, 12));
        const pMid = project(toView(meshX, Math.max(geom.r1, geom.r2) + 18, 12));

        ctx.save();
        ctx.font = "700 12px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = palette.activeColor;
        ctx.fillText(`主动不完全齿轮（有效齿 ${z1Active}）`, p1.sx, Math.max(20, p1.sy));
        ctx.fillStyle = palette.label;
        ctx.fillText(`从动分度轮（${stations} 工位 / ${geom.z2} 齿）`, p2.sx, Math.max(20, p2.sy));
        ctx.fillStyle = isIndexing ? palette.activeColor : palette.dwellColor;
        ctx.fillText(
          isIndexing ? "● 当前：有效齿啮合分度转动" : "■ 当前：凸凹锁止弧贴合停歇",
          pMid.sx,
          Math.min(H - 28, pMid.sy),
        );
        ctx.restore();
      }

      ctx.font = "500 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.fillText("拖动 360° 丝滑旋转 · 滚轮/双指缩放 · 双击复位", 14, H - 12);
      ctx.textAlign = "right";
      ctx.fillStyle = isIndexing ? palette.activeColor : palette.dwellColor;
      ctx.fillText(
        isIndexing ? `分度中 · 瞬时从动转速 ${geom.peakRpm2.toFixed(1)} rpm` : "锁止停歇中 · 从动转速 0.0 rpm",
        W - 14,
        H - 12,
      );

      // ---------- 底部联动绘制：间歇阶梯角位移 θ₂(t) 与角速度脉冲 ω₂(t) ----------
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
          wCtx.fillStyle = isDark ? "#0b1120" : "#f8fafc";
          wCtx.fillRect(0, 0, wW, wH);

          const padL = 56;
          const padR = 16;
          const padT = 18;
          const padB = 20;
          const plotW = wW - padL - padR;
          const plotH = wH - padT - padB;
          const cycles = 2;

          // 角速度脉冲矩形波（淡蓝填充）
          wCtx.fillStyle = isDark ? "rgba(56,189,248,0.18)" : "rgba(2,132,199,0.14)";
          for (let c = 0; c < cycles; c += 1) {
            const xStart = padL + (c / cycles) * plotW;
            const xWidth = ((geom.phiAct / twoPi) / cycles) * plotW;
            wCtx.fillRect(xStart, padT + plotH * 0.25, xWidth, plotH * 0.75);
          }

          // 阶梯角位移曲线 θ₂(t)
          wCtx.strokeStyle = palette.curveDisp;
          wCtx.lineWidth = 2.4;
          wCtx.beginPath();
          for (let px = 0; px <= plotW; px += 2) {
            const u = (px / plotW) * cycles;
            const c = Math.floor(u);
            const frac = u - c;
            const actFrac = geom.phiAct / twoPi;
            const disp = c + (frac < actFrac ? frac / actFrac : 1);
            const py = padT + plotH - (disp / cycles) * plotH;
            if (px === 0) wCtx.moveTo(padL + px, py);
            else wCtx.lineTo(padL + px, py);
          }
          wCtx.stroke();

          // 实时同步游标
          const curU = ((t1 % (twoPi * cycles)) / (twoPi * cycles) + 1) % 1;
          const curX = padL + curU * plotW;
          wCtx.strokeStyle = isIndexing ? palette.activeColor : palette.dwellColor;
          wCtx.lineWidth = 1.6;
          wCtx.beginPath();
          wCtx.moveTo(curX, padT);
          wCtx.lineTo(curX, padT + plotH);
          wCtx.stroke();

          wCtx.font = "600 11px system-ui, -apple-system, sans-serif";
          wCtx.fillStyle = palette.label;
          wCtx.textAlign = "left";
          wCtx.fillText(
            `绿线：从动轮阶梯转角 θ₂(t)  |  蓝块：分度转动期 (${geom.motionPct.toFixed(0)}%)  |  空白：锁止停歇期 (${geom.dwellPct.toFixed(0)}%)`,
            padL + 6,
            padT - 4,
          );
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [geom, z1Active, stations, rpm1, playing, pureMode, showLabels, showLockDisc, viewPreset, isDark]);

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
      title="不完全齿轮间歇机构 3D 动态交互页"
      summary="双层轴向独立装配的 3D 不完全齿轮间歇实验台：后层主动局部齿段与从动齿圈精准啮合分度，前层金黄锁止凸弧与翠绿锁止凹弧星盘严丝合缝锁死停歇，实时联动阶梯输出与动停比。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="不完全齿轮 + 凸凹锁止弧 3D 实验台"
        caption="切到「俯视双层错位」可清晰看到齿轮啮合层与锁止弧盘层严格沿 Z 轴错开零穿模；点「锁止弧特写」可近距离观察停歇期凸弧卡入凹弧锁死瞬间。"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((p) => !p)}
            />
            <Button
              label="重置标准 4 工位"
              variant="quiet"
              icon="refresh"
              onClick={() => {
                setZ1Active(4);
                setStations(4);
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
              { value: "lock", label: VIEW_PRESETS.lock.label },
              { value: "top", label: VIEW_PRESETS.top.label },
            ]}
            value={viewPreset}
            onChange={(v: ViewPreset) => applyView(v)}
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
          <Toggle label="一键纯净动态视角" value={pureMode} onChange={setPureMode} />
          <Toggle label="显示前层锁止凸/凹弧盘" value={showLockDisc} onChange={setShowLockDisc} />
          <Toggle label="显示 3D 工况标注" value={showLabels} onChange={setShowLabels} disabled={pureMode} />
        </div>

        <div
          style={{
            width: "100%",
            height: 120,
            borderRadius: 12,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
          }}
        >
          <canvas ref={waveCanvasRef} style={{ width: "100%", height: "100%", display: "block" }} />
        </div>
      </Section>

      <Section heading="有效齿数、工位数与转速调节">
        <Grid columns={3} plain>
          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动有效齿数 z₁e</span>
              <span style={valueMonoStyle}>{z1Active} 齿</span>
            </div>
            <input
              type="range"
              min={2}
              max={6}
              step={1}
              value={z1Active}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setZ1Active(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>从动分度工位数 N</span>
              <span style={valueMonoStyle}>{stations} 工位</span>
            </div>
            <input
              type="range"
              min={3}
              max={6}
              step={1}
              value={stations}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setStations(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主动轴转速 n₁</span>
              <span style={valueMonoStyle}>{rpm1} rpm</span>
            </div>
            <input
              type="range"
              min={10}
              max={60}
              step={2}
              value={rpm1}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setRpm1(Number(e.target.value))}
            />
          </div>
        </Grid>
      </Section>

      <Section heading="间歇分度参数与动停比分析">
        <Metrics
          metrics={[
            {
              label: "单次分度转角 Δθ₂",
              value: `${geom.indexAngleDeg.toFixed(1)}°`,
              detail: `每转 ${stations} 次停歇定位`,
            },
            {
              label: "动停比 τ = t_d / t_s",
              value: geom.motionDwellRatio.toFixed(2),
              detail: `转动 ${geom.motionPct.toFixed(0)}% / 停歇 ${geom.dwellPct.toFixed(0)}%`,
            },
            {
              label: "从动轮总齿数 z₂",
              value: `${geom.z2} 齿`,
              detail: `N × z₁e = ${stations} × ${z1Active}`,
            },
            {
              label: "分度期匀速转速",
              value: `${geom.peakRpm2.toFixed(1)} rpm`,
              detail: "停歇期由锁止弧刚性锁死为 0",
            },
          ]}
        />

        <Callout lead="为什么不完全齿轮多用于中低速自动分度台？" tone="info">
          与槽轮机构相比，不完全齿轮的从动轮在分度期内保持恒定角速度（传动比 i = z₂ / z₁），且动停比 τ 可通过增减主动有效齿数 z₁e 灵活定制；但刚进入和刚退出啮合瞬间存在刚性速度阶跃冲击，因此常用于自动包装机、电影放映机、多工位转盘等中低速场合。
        </Callout>

        <Table
          columns={["运动阶段", "主动轮相位", "机构状态"]}
          align={["start", "start", "start"]}
          rows={[
            ["分度转动期", `0° ~ ${((geom.phiAct * 180) / Math.PI).toFixed(1)}°`, "主动局部齿段拨动从动齿圈匀速转过 Δθ₂，前层锁止凸弧让开"],
            ["锁止停歇期", `${((geom.phiAct * 180) / Math.PI).toFixed(1)}° ~ 360°`, "主动无齿段空转，前层锁止凸弧贴合从动凹弧将转盘刚性锁死"],
          ]}
        />
      </Section>

      <Section heading="不完全齿轮动停比公式" collapsible defaultOpen={false}>
        <Equation>
          τ = <Frac num="t_d" den="t_s" /> = <Frac num="z₁e" den="z₁ - z₁e" />,
          {"   "}
          Δθ₂ = <Frac num="360°" den="N" />
        </Equation>
      </Section>
    </Page>
  );
}
