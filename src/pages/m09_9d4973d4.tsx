import {
  Button,
  Callout,
  Divider,
  Grid,
  LineChart,
  Metrics,
  Page,
  Section,
  Segmented,
  Select,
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
// 滚珠丝杠副 (Ball Screw Assembly) 3D 交互实验台
// 严格同心/径向/轴向分层防穿模 + 阻尼平滑 3D 轨道旋转 + 钢球外循环动画
// ============================================================================

type ViewPreset = "iso" | "front" | "end" | "top";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Projected {
  sx: number;
  sy: number;
  depth: number;
  wx: number;
  wy: number;
  wz: number;
}

interface Face3D {
  pts: { sx: number; sy: number }[];
  depth: number;
  fill: string;
  stroke?: string;
  lineWidth?: number;
  alpha?: number;
}

interface Ball3D {
  kind: "ball";
  sx: number;
  sy: number;
  r: number;
  depth: number;
  inTube: boolean;
}

type DrawItem = ({ kind: "face" } & Face3D) | Ball3D;

interface CamState {
  yaw: number;
  pitch: number;
  zoom: number;
  targetYaw: number;
  targetPitch: number;
  targetZoom: number;
  velYaw: number;
  velPitch: number;
}

const PRESET_VIEWS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: -0.52, pitch: 0.34, zoom: 1.0, label: "3D 轴测" },
  front: { yaw: 0.0, pitch: 0.06, zoom: 1.08, label: "正视剖面" },
  end: { yaw: -1.48, pitch: 0.14, zoom: 1.18, label: "端面视角" },
  top: { yaw: -0.05, pitch: 1.25, zoom: 1.0, label: "俯视视角" },
};

const DIAMETER_OPTIONS = [
  { value: "16", label: "d₀ = 16 mm" },
  { value: "20", label: "d₀ = 20 mm" },
  { value: "25", label: "d₀ = 25 mm" },
  { value: "32", label: "d₀ = 32 mm" },
  { value: "40", label: "d₀ = 40 mm" },
];

const LEAD_OPTIONS = [
  { value: "4", label: "Ph = 4 mm (精密细导程)" },
  { value: "5", label: "Ph = 5 mm (标准常用)" },
  { value: "8", label: "Ph = 8 mm (中速进给)" },
  { value: "10", label: "Ph = 10 mm (高速进给)" },
  { value: "16", label: "Ph = 16 mm (大导程)" },
  { value: "20", label: "Ph = 20 mm (超大导程)" },
];

const TURNS_OPTIONS = [
  { value: "2", label: "2 圈有效循环" },
  { value: "3", label: "3 圈有效循环" },
  { value: "4", label: "4 圈有效循环" },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function shadeColor(baseRgb: [number, number, number], nx: number, ny: number, nz: number, specStrength = 0.45): string {
  // Key light from top-front-right, rim light from bottom-left
  const lx = 0.48;
  const ly = 0.72;
  const lz = 0.50;
  const len = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;

  const ndl = Math.max(0, ux * lx + uy * ly + uz * lz);
  const rim = Math.max(0, -(ux * 0.5 + uy * 0.3 - uz * 0.8)) * 0.22;

  // Blinn-Phong specular toward camera (0, 0, 1)
  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hlen = Math.hypot(hx, hy, hz);
  const ndh = Math.max(0, (ux * hx + uy * hy + uz * hz) / hlen);
  const spec = Math.pow(ndh, 20) * specStrength * 255;

  const ambient = 0.30;
  const diff = ambient + ndl * 0.68 + rim;

  const r = clamp(Math.round(baseRgb[0] * diff + spec), 0, 255);
  const g = clamp(Math.round(baseRgb[1] * diff + spec), 0, 255);
  const b = clamp(Math.round(baseRgb[2] * diff + spec), 0, 255);
  return `rgb(${r},${g},${b})`;
}

export default function App() {
  const theme = useGrokTheme();

  // Engineering parameters
  const [diameterStr, setDiameterStr] = useState<string>("25");
  const [leadStr, setLeadStr] = useState<string>("10");
  const [turnsStr, setTurnsStr] = useState<string>("3");
  const [rpm, setRpm] = useState<number>(120);
  const [axialLoadN, setAxialLoadN] = useState<number>(2500);
  const [frictionMu, setFrictionMu] = useState<number>(0.005);

  // Interactive display controls
  const [playing, setPlaying] = useState<boolean>(true);
  const [cutaway, setCutaway] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [nutPosMm, setNutPosMm] = useState<number>(0);

  const d0 = Number(diameterStr);
  const lead = Number(leadStr);
  const turns = Number(turnsStr);

  // Derived kinematics & efficiency metrics
  const metricsData = useMemo(() => {
    const lambdaRad = Math.atan(lead / (Math.PI * d0));
    const lambdaDeg = (lambdaRad * 180) / Math.PI;
    const phiRad = Math.atan(frictionMu);
    const phiDeg = (phiRad * 180) / Math.PI;
    const efficiency = (Math.tan(lambdaRad) / Math.tan(lambdaRad + phiRad)) * 100;
    const linearSpeedMmS = (Math.abs(rpm) * lead) / 60;
    // T = Fa * Ph / (2 * pi * eta) in N*m (Ph in meters = lead / 1000)
    const torqueNm = (axialLoadN * (lead / 1000)) / (2 * Math.PI * (efficiency / 100));
    const powerW = (torqueNm * Math.abs(rpm) * 2 * Math.PI) / 60;
    const selfLocking = lambdaDeg <= phiDeg;

    // Compare against traditional ACME/Trapezoidal screw (mu = 0.10)
    const acmePhiRad = Math.atan(0.10);
    const acmeEff = (Math.tan(lambdaRad) / Math.tan(lambdaRad + acmePhiRad)) * 100;
    const acmeTorqueNm = (axialLoadN * (lead / 1000)) / (2 * Math.PI * (acmeEff / 100));

    return {
      lambdaDeg,
      phiDeg,
      efficiency,
      linearSpeedMmS,
      torqueNm,
      powerW,
      selfLocking,
      acmeEff,
      acmeTorqueNm,
    };
  }, [d0, lead, rpm, axialLoadN, frictionMu]);

  // Efficiency vs Lead Angle curve data (Ball Screw vs Trapezoidal Screw)
  const efficiencyCurve = useMemo(() => {
    const angles = [1, 2, 3, 4, 6, 8, 10, 12, 15, 20, 25, 30];
    const ballValues: number[] = [];
    const acmeValues: number[] = [];
    const phiBall = Math.atan(frictionMu);
    const phiAcme = Math.atan(0.10);
    const points = angles.map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const etaBall = (Math.tan(rad) / Math.tan(rad + phiBall)) * 100;
      const etaAcme = (Math.tan(rad) / Math.tan(rad + phiAcme)) * 100;
      ballValues.push(Number(etaBall.toFixed(1)));
      acmeValues.push(Number(etaAcme.toFixed(1)));
      return { label: `${deg}°`, value: Number(etaBall.toFixed(1)) };
    });
    return { points, acmeValues };
  }, [frictionMu]);

  // 3D Canvas & animation refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<CamState>({
    yaw: PRESET_VIEWS.iso.yaw,
    pitch: PRESET_VIEWS.iso.pitch,
    zoom: PRESET_VIEWS.iso.zoom,
    targetYaw: PRESET_VIEWS.iso.yaw,
    targetPitch: PRESET_VIEWS.iso.pitch,
    targetZoom: PRESET_VIEWS.iso.zoom,
    velYaw: 0,
    velPitch: 0,
  });

  const dragRef = useRef<{
    active: boolean;
    pointers: Map<number, { x: number; y: number }>;
    lastX: number;
    lastY: number;
    lastPinchDist: number;
    lastTapTime: number;
  }>({
    active: false,
    pointers: new Map(),
    lastX: 0,
    lastY: 0,
    lastPinchDist: 0,
    lastTapTime: 0,
  });

  const animRef = useRef<{
    theta: number; // screw rotation radians
    dir: number;   // auto-reverse direction for reciprocating stroke
    lastTime: number;
    uiTick: number;
  }>({
    theta: 0,
    dir: 1,
    lastTime: 0,
    uiTick: 0,
  });

  // Live parameters ref for requestAnimationFrame loop
  const paramsRef = useRef({
    d0,
    lead,
    turns,
    rpm,
    playing,
    cutaway,
    showLabels,
    pureMode,
  });
  paramsRef.current = { d0, lead, turns, rpm, playing, cutaway, showLabels, pureMode };

  const applyViewPreset = useCallback((preset: ViewPreset) => {
    setViewPreset(preset);
    const p = PRESET_VIEWS[preset];
    camRef.current.targetYaw = p.yaw;
    camRef.current.targetPitch = p.pitch;
    camRef.current.targetZoom = p.zoom;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  }, []);

  const resetCamera = useCallback(() => {
    applyViewPreset("iso");
  }, [applyViewPreset]);

  // Pointer handlers for CAD-like damped orbit + pinch zoom + double-tap reset
  const handlePointerDown = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const d = dragRef.current;
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (d.pointers.size === 1) {
      const now = Date.now();
      if (now - d.lastTapTime < 280) {
        resetCamera();
        d.lastTapTime = 0;
      } else {
        d.lastTapTime = now;
      }
      d.active = true;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      camRef.current.velYaw = 0;
      camRef.current.velPitch = 0;
    } else if (d.pointers.size === 2) {
      const pts = Array.from(d.pointers.values());
      d.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  }, [resetCamera]);

  const handlePointerMove = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d.pointers.has(e.pointerId)) return;
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (d.pointers.size === 2) {
      const pts = Array.from(d.pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (d.lastPinchDist > 0) {
        const scale = dist / d.lastPinchDist;
        camRef.current.targetZoom = clamp(camRef.current.targetZoom * scale, 0.58, 2.2);
      }
      d.lastPinchDist = dist;
      return;
    }

    if (!d.active) return;
    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX;
    d.lastY = e.clientY;

    // Natural CAD orbit: drag right rotates yaw right; drag down tilts view down (natural pitch)
    const sens = 0.0075;
    camRef.current.targetYaw += dx * sens;
    camRef.current.targetPitch = clamp(camRef.current.targetPitch + dy * sens, -1.25, 1.38);
    camRef.current.velYaw = dx * sens * 0.35;
    camRef.current.velPitch = dy * sens * 0.35;
  }, []);

  const handlePointerUp = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    d.pointers.delete(e.pointerId);
    if (d.pointers.size === 0) {
      d.active = false;
    }
    if (d.pointers.size < 2) {
      d.lastPinchDist = 0;
    }
  }, []);

  const handleWheel = useCallback((e: { deltaY: number; preventDefault: () => void }) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.58, 2.2);
  }, []);

  // Main 3D rendering loop
  useEffect(() => {
    let rafId = 0;

    const renderFrame = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(300, Math.round(rect.width));
      const cssH = Math.max(260, Math.round(rect.height));

      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const dt = animRef.current.lastTime ? Math.min((now - animRef.current.lastTime) / 1000, 0.05) : 0.016;
      animRef.current.lastTime = now;

      const p = paramsRef.current;
      const cam = camRef.current;

      // Damped inertia & smooth camera interpolation
      if (!dragRef.current.active) {
        cam.targetYaw += cam.velYaw;
        cam.targetPitch = clamp(cam.targetPitch + cam.velPitch, -1.25, 1.38);
        cam.velYaw *= 0.88;
        cam.velPitch *= 0.88;
        if (Math.abs(cam.velYaw) < 0.0002) cam.velYaw = 0;
        if (Math.abs(cam.velPitch) < 0.0002) cam.velPitch = 0;
      }
      const smooth = 1 - Math.exp(-dt * 12);
      cam.yaw += (cam.targetYaw - cam.yaw) * smooth;
      cam.pitch += (cam.targetPitch - cam.pitch) * smooth;
      cam.zoom += (cam.targetZoom - cam.zoom) * smooth;

      // Advance screw rotation & reciprocating nut travel within safe stroke limits
      // Visual world units: 1 unit = 1 mm, centered at x = 0, screw usable length = -145..+145
      const maxStrokeHalf = 82; // mm each side from center
      const leadScale = p.lead; // mm per rev
      if (p.playing && p.rpm !== 0) {
        const omega = (p.rpm * 2 * Math.PI) / 60; // rad/s
        // Visual time-scaling so 120 rpm looks smooth and clear to inspect balls
        const visualSpeedFactor = 0.25;
        animRef.current.theta += omega * dt * visualSpeedFactor * animRef.current.dir;
        const curX = (animRef.current.theta / (2 * Math.PI)) * leadScale;
        if (curX > maxStrokeHalf) {
          animRef.current.theta = (maxStrokeHalf / leadScale) * 2 * Math.PI;
          animRef.current.dir = -animRef.current.dir;
        } else if (curX < -maxStrokeHalf) {
          animRef.current.theta = (-maxStrokeHalf / leadScale) * 2 * Math.PI;
          animRef.current.dir = -animRef.current.dir;
        }
      }

      const nutX = clamp((animRef.current.theta / (2 * Math.PI)) * leadScale, -maxStrokeHalf, maxStrokeHalf);

      // Update React position readout smoothly at ~10 Hz
      if (now - animRef.current.uiTick > 100) {
        animRef.current.uiTick = now;
        setNutPosMm(Number(nutX.toFixed(1)));
      }

      // Setup drawing context
      ctx.save();
      ctx.scale(dpr, dpr);

      // Studio workshop background gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, cssH);
      bgGrad.addColorStop(0, "#0b111c");
      bgGrad.addColorStop(0.55, "#111a2b");
      bgGrad.addColorStop(1, "#090e18");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, cssW, cssH);

      // Camera projection helper
      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);
      const focal = Math.min(cssW, cssH) * 1.45 * cam.zoom;
      const camDist = 520;
      const cx = cssW * 0.5;
      const cy = cssH * 0.52;

      const project = (x: number, y: number, z: number): Projected => {
        // Rotate around Y (yaw)
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        // Rotate around X (pitch)
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const depth = camDist - z2;
        const scale = focal / Math.max(80, depth);
        return {
          sx: cx + x1 * scale,
          sy: cy - y2 * scale,
          depth,
          wx: x1,
          wy: y2,
          wz: z2,
        };
      };

      const transformNormal = (nx: number, ny: number, nz: number): Vec3 => {
        const x1 = nx * cosY + nz * sinY;
        const z1 = -nx * sinY + nz * cosY;
        const y2 = ny * cosP - z1 * sinP;
        const z2 = ny * sinP + z1 * cosP;
        return { x: x1, y: y2, z: z2 };
      };

      // Subtle floor reference grid at y = -58
      const baseTopY = -44;
      const floorY = -58;
      ctx.strokeStyle = "rgba(148, 178, 224, 0.11)";
      ctx.lineWidth = 1;
      for (let gx = -220; gx <= 220; gx += 40) {
        const a = project(gx, floorY, -110);
        const b = project(gx, floorY, 110);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
      for (let gz = -100; gz <= 100; gz += 40) {
        const a = project(-220, floorY, gz);
        const b = project(220, floorY, gz);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      const items: DrawItem[] = [];

      // Helper to push an axis-aligned 3D box (strictly non-overlapping coordinates)
      const pushBox = (
        x0: number,
        x1: number,
        y0: number,
        y1: number,
        z0: number,
        z1: number,
        rgb: [number, number, number],
        spec = 0.25,
        strokeCol?: string
      ) => {
        const verts = [
          project(x0, y0, z0), // 0
          project(x1, y0, z0), // 1
          project(x1, y1, z0), // 2
          project(x0, y1, z0), // 3
          project(x0, y0, z1), // 4
          project(x1, y0, z1), // 5
          project(x1, y1, z1), // 6
          project(x0, y1, z1), // 7
        ];
        const faces: { idx: [number, number, number, number]; n: [number, number, number] }[] = [
          { idx: [4, 5, 6, 7], n: [0, 0, 1] },   // +Z
          { idx: [1, 0, 3, 2], n: [0, 0, -1] },  // -Z
          { idx: [3, 7, 6, 2], n: [0, 1, 0] },   // +Y
          { idx: [0, 1, 5, 4], n: [0, -1, 0] },  // -Y
          { idx: [5, 1, 2, 6], n: [1, 0, 0] },   // +X
          { idx: [0, 4, 7, 3], n: [-1, 0, 0] },  // -X
        ];
        for (const f of faces) {
          const tn = transformNormal(f.n[0], f.n[1], f.n[2]);
          if (tn.z < -0.18) continue; // Back-face culling
          const pts = f.idx.map((i) => ({ sx: verts[i].sx, sy: verts[i].sy }));
          const depth = (verts[f.idx[0]].depth + verts[f.idx[1]].depth + verts[f.idx[2]].depth + verts[f.idx[3]].depth) * 0.25;
          items.push({
            kind: "face",
            pts,
            depth,
            fill: shadeColor(rgb, tn.x, tn.y, tn.z, spec),
            stroke: strokeCol,
            lineWidth: strokeCol ? 0.7 : undefined,
          });
        }
      };

      // Helper to push a horizontal cylinder along X-axis (supports partial arc for cutaway!)
      const pushCylinderX = (
        x0: number,
        x1: number,
        r: number,
        segs: number,
        rgb: [number, number, number],
        spec = 0.55,
        angleStart = 0,
        angleEnd = Math.PI * 2,
        caps = true,
        alpha = 1
      ) => {
        const span = angleEnd - angleStart;
        const step = span / segs;
        const ring0: Projected[] = [];
        const ring1: Projected[] = [];
        for (let i = 0; i <= segs; i++) {
          const a = angleStart + i * step;
          const cy0 = Math.sin(a) * r;
          const cz0 = Math.cos(a) * r;
          ring0.push(project(x0, cy0, cz0));
          ring1.push(project(x1, cy0, cz0));
        }

        for (let i = 0; i < segs; i++) {
          const am = angleStart + (i + 0.5) * step;
          const tn = transformNormal(0, Math.sin(am), Math.cos(am));
          if (alpha >= 0.99 && tn.z < -0.15) continue;
          const p0 = ring0[i];
          const p1 = ring1[i];
          const p2 = ring1[i + 1];
          const p3 = ring0[i + 1];
          items.push({
            kind: "face",
            pts: [
              { sx: p0.sx, sy: p0.sy },
              { sx: p1.sx, sy: p1.sy },
              { sx: p2.sx, sy: p2.sy },
              { sx: p3.sx, sy: p3.sy },
            ],
            depth: (p0.depth + p1.depth + p2.depth + p3.depth) * 0.25,
            fill: shadeColor(rgb, tn.x, tn.y, tn.z, spec),
            alpha,
          });
        }

        if (caps) {
          const c0 = project(x0, 0, 0);
          const c1 = project(x1, 0, 0);
          const nLeft = transformNormal(-1, 0, 0);
          const nRight = transformNormal(1, 0, 0);
          if (nLeft.z > -0.1) {
            const pts = ring0.map((pt) => ({ sx: pt.sx, sy: pt.sy }));
            if (span < Math.PI * 1.99) pts.push({ sx: c0.sx, sy: c0.sy });
            items.push({
              kind: "face",
              pts,
              depth: c0.depth,
              fill: shadeColor(rgb, nLeft.x, nLeft.y, nLeft.z, spec * 0.7),
              alpha,
            });
          }
          if (nRight.z > -0.1) {
            const pts = ring1.slice().reverse().map((pt) => ({ sx: pt.sx, sy: pt.sy }));
            if (span < Math.PI * 1.99) pts.push({ sx: c1.sx, sy: c1.sy });
            items.push({
              kind: "face",
              pts,
              depth: c1.depth,
              fill: shadeColor(rgb, nRight.x, nRight.y, nRight.z, spec * 0.7),
              alpha,
            });
          }
        }
      };

      // Helper to push a hollow ring (flange or thick cutaway nut shell) along X-axis
      const pushHollowCylinderX = (
        x0: number,
        x1: number,
        rIn: number,
        rOut: number,
        segs: number,
        rgb: [number, number, number],
        cutRgb: [number, number, number],
        spec = 0.5,
        angleStart = 0,
        angleEnd = Math.PI * 2,
        alpha = 1
      ) => {
        const span = angleEnd - angleStart;
        const step = span / segs;
        const out0: Projected[] = [];
        const out1: Projected[] = [];
        const in0: Projected[] = [];
        const in1: Projected[] = [];

        for (let i = 0; i <= segs; i++) {
          const a = angleStart + i * step;
          const sa = Math.sin(a);
          const ca = Math.cos(a);
          out0.push(project(x0, sa * rOut, ca * rOut));
          out1.push(project(x1, sa * rOut, ca * rOut));
          in0.push(project(x0, sa * rIn, ca * rIn));
          in1.push(project(x1, sa * rIn, ca * rIn));
        }

        const nL = transformNormal(-1, 0, 0);
        const nR = transformNormal(1, 0, 0);

        for (let i = 0; i < segs; i++) {
          const am = angleStart + (i + 0.5) * step;
          const sa = Math.sin(am);
          const ca = Math.cos(am);

          // Outer curved wall
          const tnOut = transformNormal(0, sa, ca);
          if (alpha < 0.99 || tnOut.z >= -0.15) {
            items.push({
              kind: "face",
              pts: [
                { sx: out0[i].sx, sy: out0[i].sy },
                { sx: out1[i].sx, sy: out1[i].sy },
                { sx: out1[i + 1].sx, sy: out1[i + 1].sy },
                { sx: out0[i + 1].sx, sy: out0[i + 1].sy },
              ],
              depth: (out0[i].depth + out1[i].depth + out1[i + 1].depth + out0[i + 1].depth) * 0.25,
              fill: shadeColor(rgb, tnOut.x, tnOut.y, tnOut.z, spec),
              alpha,
            });
          }

          // Inner curved wall (visible when cutaway is open!)
          const tnIn = transformNormal(0, -sa, -ca);
          if (span < Math.PI * 1.99 && tnIn.z >= -0.15) {
            items.push({
              kind: "face",
              pts: [
                { sx: in0[i].sx, sy: in0[i].sy },
                { sx: in0[i + 1].sx, sy: in0[i + 1].sy },
                { sx: in1[i + 1].sx, sy: in1[i + 1].sy },
                { sx: in1[i].sx, sy: in1[i].sy },
              ],
              depth: (in0[i].depth + in0[i + 1].depth + in1[i + 1].depth + in1[i].depth) * 0.25,
              fill: shadeColor([rgb[0] * 0.72, rgb[1] * 0.75, rgb[2] * 0.82], tnIn.x, tnIn.y, tnIn.z, spec * 0.4),
              alpha,
            });
          }

          // Left annular end cap
          if (nL.z > -0.1) {
            items.push({
              kind: "face",
              pts: [
                { sx: in0[i].sx, sy: in0[i].sy },
                { sx: out0[i].sx, sy: out0[i].sy },
                { sx: out0[i + 1].sx, sy: out0[i + 1].sy },
                { sx: in0[i + 1].sx, sy: in0[i + 1].sy },
              ],
              depth: (in0[i].depth + out0[i].depth + out0[i + 1].depth + in0[i + 1].depth) * 0.25,
              fill: shadeColor(rgb, nL.x, nL.y, nL.z, spec * 0.6),
              alpha,
            });
          }

          // Right annular end cap
          if (nR.z > -0.1) {
            items.push({
              kind: "face",
              pts: [
                { sx: in1[i].sx, sy: in1[i].sy },
                { sx: in1[i + 1].sx, sy: in1[i + 1].sy },
                { sx: out1[i + 1].sx, sy: out1[i + 1].sy },
                { sx: out1[i].sx, sy: out1[i].sy },
              ],
              depth: (in1[i].depth + in1[i + 1].depth + out1[i + 1].depth + out1[i].depth) * 0.25,
              fill: shadeColor(rgb, nR.x, nR.y, nR.z, spec * 0.6),
              alpha,
            });
          }
        }

        // Section cut faces (warm anodized bronze/orange cut-plane highlight when cutaway active)
        if (span < Math.PI * 1.99) {
          const nStart = transformNormal(0, -Math.cos(angleStart), Math.sin(angleStart));
          items.push({
            kind: "face",
            pts: [
              { sx: in0[0].sx, sy: in0[0].sy },
              { sx: out0[0].sx, sy: out0[0].sy },
              { sx: out1[0].sx, sy: out1[0].sy },
              { sx: in1[0].sx, sy: in1[0].sy },
            ],
            depth: (in0[0].depth + out0[0].depth + out1[0].depth + in1[0].depth) * 0.25,
            fill: shadeColor(cutRgb, nStart.x, nStart.y, nStart.z, 0.35),
            stroke: "rgba(255,210,160,0.55)",
            lineWidth: 0.9,
          });

          const nEnd = transformNormal(0, Math.cos(angleEnd), -Math.sin(angleEnd));
          items.push({
            kind: "face",
            pts: [
              { sx: in0[segs].sx, sy: in0[segs].sy },
              { sx: in1[segs].sx, sy: in1[segs].sy },
              { sx: out1[segs].sx, sy: out1[segs].sy },
              { sx: out0[segs].sx, sy: out0[segs].sy },
            ],
            depth: (in0[segs].depth + in1[segs].depth + out1[segs].depth + out0[segs].depth) * 0.25,
            fill: shadeColor(cutRgb, nEnd.x, nEnd.y, nEnd.z, 0.35),
            stroke: "rgba(255,210,160,0.55)",
            lineWidth: 0.9,
          });
        }
      };

      // ======================================================================
      // STRICT LAYERED GEOMETRY (Zero interpenetration / 零穿模尺寸链)
      // ======================================================================
      // Visual radius scaling for clarity across d0 = 16..40 mm
      const rPitch = 11 + (p.d0 - 16) * 0.32;       // Pitch circle radius (11..18.7)
      const rBall = clamp(p.lead * 0.24, 2.2, 4.2); // Steel ball radius
      const rScrewRoot = rPitch - rBall * 0.72;     // Screw core radius (strictly inside balls)
      const rScrewCrest = rPitch - rBall * 0.12;    // Thread crest radius
      const rNutInner = rPitch + rBall * 0.62;      // Nut inner bore (strictly outside balls)
      const rNutOuter = rNutInner + 9.5;            // Nut outer barrel
      const rFlange = rNutOuter + 11;               // Mounting flange outer radius

      // 1. Cast-iron Base Plate (strictly below y = baseTopY = -44)
      pushBox(-205, 205, floorY, baseTopY, -54, 54, [42, 50, 62], 0.15, "rgba(148,163,184,0.18)");
      // Twin linear guide rails seated on top of base plate (y = -44..-36, z = ±34..±42)
      pushBox(-150, 150, baseTopY, baseTopY + 7, 31, 41, [130, 144, 162], 0.55, "rgba(255,255,255,0.12)");
      pushBox(-150, 150, baseTopY, baseTopY + 7, -41, -31, [130, 144, 162], 0.55, "rgba(255,255,255,0.12)");

      // 2. Left Fixed Bearing Block (BK 固定端轴承座: x = -188..-156) & Right Support Block (BF 支撑端: x = 156..184)
      pushBox(-190, -156, baseTopY, 26, -34, 34, [56, 68, 86], 0.28, "rgba(148,163,184,0.22)");
      pushBox(156, 186, baseTopY, 24, -32, 32, [56, 68, 86], 0.28, "rgba(148,163,184,0.22)");
      // Bearing retainer bronze/dark caps concentric with screw
      pushHollowCylinderX(-193, -190, rScrewRoot * 0.72, 22, 16, [186, 146, 86], [186, 146, 86], 0.55);
      pushHollowCylinderX(186, 189, rScrewRoot * 0.68, 20, 16, [186, 146, 86], [186, 146, 86], 0.55);

      // 3. Motor Input Journal + Coupling End on left (x = -222..-193)
      pushCylinderX(-224, -193, rScrewRoot * 0.68, 16, [185, 198, 216], 0.65);
      // Keyway flat indicator rotating with screw on input shaft
      const keyAng = animRef.current.theta;
      const ky = Math.sin(keyAng) * (rScrewRoot * 0.68);
      const kz = Math.cos(keyAng) * (rScrewRoot * 0.68);
      const kp0 = project(-220, ky, kz);
      const kp1 = project(-198, ky, kz);
      const kp2 = project(-198, ky + Math.cos(keyAng) * 2.5, kz - Math.sin(keyAng) * 2.5);
      const kp3 = project(-220, ky + Math.cos(keyAng) * 2.5, kz - Math.sin(keyAng) * 2.5);
      items.push({
        kind: "face",
        pts: [
          { sx: kp0.sx, sy: kp0.sy },
          { sx: kp1.sx, sy: kp1.sy },
          { sx: kp2.sx, sy: kp2.sy },
          { sx: kp3.sx, sy: kp3.sy },
        ],
        depth: (kp0.depth + kp1.depth + kp2.depth + kp3.depth) * 0.25 - 1,
        fill: "#f59e0b",
      });

      // 4. Hardened Steel Screw Core Shaft (x = -156..+156)
      pushCylinderX(-156, 156, rScrewRoot, 20, [168, 182, 202], 0.68, 0, Math.PI * 2, false);

      // 5. Helical Ball Raceway Ridges along the Screw Shaft (strictly between rScrewRoot and rScrewCrest)
      // Visual pitch P_vis proportional to lead
      const visualPitch = clamp(p.lead * 1.45, 7.5, 22);
      const totalScrewLen = 304; // -152..+152
      const numHelixSteps = Math.min(260, Math.round((totalScrewLen / visualPitch) * 14));
      const dTheta = ((totalScrewLen / visualPitch) * Math.PI * 2) / numHelixSteps;
      const dxStep = totalScrewLen / numHelixSteps;
      const ridgeHalfW = visualPitch * 0.24;

      for (let i = 0; i < numHelixSteps; i++) {
        const a0 = i * dTheta + animRef.current.theta;
        const a1 = (i + 1) * dTheta + animRef.current.theta;
        const x0 = -152 + i * dxStep;
        const x1 = x0 + dxStep;
        const am = (a0 + a1) * 0.5;
        const tn = transformNormal(0.15, Math.sin(am), Math.cos(am));
        if (tn.z < -0.18) continue;

        const q0 = project(x0 - ridgeHalfW, Math.sin(a0) * rScrewCrest, Math.cos(a0) * rScrewCrest);
        const q1 = project(x0 + ridgeHalfW, Math.sin(a0) * rScrewCrest, Math.cos(a0) * rScrewCrest);
        const q2 = project(x1 + ridgeHalfW, Math.sin(a1) * rScrewCrest, Math.cos(a1) * rScrewCrest);
        const q3 = project(x1 - ridgeHalfW, Math.sin(a1) * rScrewCrest, Math.cos(a1) * rScrewCrest);

        items.push({
          kind: "face",
          pts: [
            { sx: q0.sx, sy: q0.sy },
            { sx: q1.sx, sy: q1.sy },
            { sx: q2.sx, sy: q2.sy },
            { sx: q3.sx, sy: q3.sy },
          ],
          depth: (q0.depth + q1.depth + q2.depth + q3.depth) * 0.25,
          fill: shadeColor([206, 218, 234], tn.x, tn.y, tn.z, 0.78),
        });
      }

      // 6. Ball Nut Assembly & Carriage Slider (centered at nutX)
      const activeSpan = p.turns * visualPitch;
      const nutHalfLen = Math.max(24, activeSpan * 0.5 + 10);
      const nutX0 = nutX - nutHalfLen;
      const nutX1 = nutX + nutHalfLen;

      // Linear guide carriage saddle underneath nut (strictly connects bottom of nut flange to linear rails, zero overlap with shaft)
      const carriageTopY = -rNutOuter + 1;
      pushBox(nutX - 20, nutX + 20, baseTopY + 7, carriageTopY, -43, -29, [78, 108, 148], 0.35, "rgba(180,210,255,0.22)");
      pushBox(nutX - 20, nutX + 20, baseTopY + 7, carriageTopY, 29, 43, [78, 108, 148], 0.35, "rgba(180,210,255,0.22)");
      // Cross bridge plate linking both linear carriages to the nut flange bottom
      pushBox(nutX - 18, nutX + 18, baseTopY + 11, -rNutOuter, -32, 32, [68, 92, 128], 0.3);

      // Cutaway angle window: when cutaway is ON, remove front-top quadrant (-0.25..1.95 rad) so interior raceway & balls shine clearly!
      const nutAngStart = p.cutaway ? 1.92 : 0;
      const nutAngEnd = p.cutaway ? Math.PI * 2 - 0.22 : Math.PI * 2;
      const nutColor: [number, number, number] = [66, 122, 198];
      const cutColor: [number, number, number] = [218, 124, 58];

      // Main cylindrical nut body
      pushHollowCylinderX(nutX0, nutX1, rNutInner, rNutOuter, 24, nutColor, cutColor, 0.55, nutAngStart, nutAngEnd, 1);

      // Mounting flange on left end of nut (x = nutX0 - 9 .. nutX0)
      pushHollowCylinderX(
        nutX0 - 9,
        nutX0,
        rNutInner,
        rFlange,
        24,
        [82, 138, 212],
        cutColor,
        0.55,
        p.cutaway ? 1.92 : 0,
        p.cutaway ? Math.PI * 2 - 0.22 : Math.PI * 2,
        1
      );

      // Dust wiper seals (black elastomer rings at both ends of nut, strictly outside rScrewCrest)
      pushHollowCylinderX(nutX0 - 11.5, nutX0 - 9, rScrewCrest + 0.6, rNutInner + 1.5, 18, [34, 40, 50], [34, 40, 50], 0.2, nutAngStart, nutAngEnd);
      pushHollowCylinderX(nutX1, nutX1 + 2.5, rScrewCrest + 0.6, rNutInner + 1.5, 18, [34, 40, 50], [34, 40, 50], 0.2, nutAngStart, nutAngEnd);

      // 7. Recirculating Chrome Steel Balls (Active Helical Path + External Return Tube!)
      // Active path spans x = nutX - activeSpan/2 .. nutX + activeSpan/2
      const activeBallsCount = Math.round(p.turns * 10);
      const returnBallsCount = 7;
      const totalBalls = activeBallsCount + returnBallsCount;

      // Balls roll at half screw angular speed along the closed loop
      const ballLoopAdvance = (animRef.current.theta * 0.5) / (Math.PI * 2 * p.turns);

      // External return tube geometry (arched copper/brass tube perched on top-front of nut at angle ~1.18 rad)
      const tubeAngle = 1.18; // upper-front visible arch
      const tubeStartX = nutX - activeSpan * 0.48;
      const tubeEndX = nutX + activeSpan * 0.48;
      const tubeArchR = rNutOuter + 8.5;

      // Draw return tube segments as semi-translucent metallic arch so balls inside are visible!
      const tubeSegs = 14;
      for (let i = 0; i < tubeSegs; i++) {
        const u0 = i / tubeSegs;
        const u1 = (i + 1) / tubeSegs;
        const tx0 = tubeStartX + (tubeEndX - tubeStartX) * u0;
        const tx1 = tubeStartX + (tubeEndX - tubeStartX) * u1;
        const r0 = rPitch + (tubeArchR - rPitch) * Math.sin(u0 * Math.PI);
        const r1 = rPitch + (tubeArchR - rPitch) * Math.sin(u1 * Math.PI);
        const halfT = 3.2;
        const sa = Math.sin(tubeAngle);
        const ca = Math.cos(tubeAngle);
        const perpY = ca * halfT;
        const perpZ = -sa * halfT;

        const pA = project(tx0, sa * r0 - perpY, ca * r0 - perpZ);
        const pB = project(tx0, sa * r0 + perpY, ca * r0 + perpZ);
        const pC = project(tx1, sa * r1 + perpY, ca * r1 + perpZ);
        const pD = project(tx1, sa * r1 - perpY, ca * r1 - perpZ);

        items.push({
          kind: "face",
          pts: [
            { sx: pA.sx, sy: pA.sy },
            { sx: pB.sx, sy: pB.sy },
            { sx: pC.sx, sy: pC.sy },
            { sx: pD.sx, sy: pD.sy },
          ],
          depth: (pA.depth + pB.depth + pC.depth + pD.depth) * 0.25 + 2,
          fill: "rgba(234, 179, 8, 0.30)",
          stroke: "rgba(250, 204, 21, 0.72)",
          lineWidth: 1.1,
        });
      }

      // Place each chrome steel ball along the closed loop [0..1)
      for (let i = 0; i < totalBalls; i++) {
        let s = (i / totalBalls + ballLoopAdvance) % 1;
        if (s < 0) s += 1;

        const activeFraction = activeBallsCount / totalBalls;
        let bx = 0;
        let by = 0;
        let bz = 0;
        let inTube = false;

        if (s < activeFraction) {
          // Rolling in helical raceway between screw and nut
          const u = s / activeFraction; // 0..1 along active turns
          bx = tubeStartX + (tubeEndX - tubeStartX) * u;
          const phi = tubeAngle + u * p.turns * Math.PI * 2;
          by = Math.sin(phi) * rPitch;
          bz = Math.cos(phi) * rPitch;
        } else {
          // Returning through the external return tube arch
          inTube = true;
          const u = (s - activeFraction) / (1 - activeFraction); // 0..1 from right end back to left end
          bx = tubeEndX + (tubeStartX - tubeEndX) * u;
          const archR = rPitch + (tubeArchR - rPitch) * Math.sin(u * Math.PI);
          by = Math.sin(tubeAngle) * archR;
          bz = Math.cos(tubeAngle) * archR;
        }

        const pr = project(bx, by, bz);
        const screenR = Math.max(2.6, (rBall * focal) / Math.max(80, pr.depth));
        items.push({
          kind: "ball",
          sx: pr.sx,
          sy: pr.sy,
          r: screenR,
          depth: pr.depth,
          inTube,
        });
      }

      // Painter's algorithm sort: farthest depth first
      items.sort((a, b) => b.depth - a.depth);

      for (const item of items) {
        if (item.kind === "face") {
          if (item.alpha !== undefined && item.alpha < 1) {
            ctx.globalAlpha = item.alpha;
          }
          ctx.beginPath();
          ctx.moveTo(item.pts[0].sx, item.pts[0].sy);
          for (let k = 1; k < item.pts.length; k++) {
            ctx.lineTo(item.pts[k].sx, item.pts[k].sy);
          }
          ctx.closePath();
          ctx.fillStyle = item.fill;
          ctx.fill();
          if (item.stroke) {
            ctx.strokeStyle = item.stroke;
            ctx.lineWidth = item.lineWidth ?? 0.8;
            ctx.stroke();
          }
          if (item.alpha !== undefined && item.alpha < 1) {
            ctx.globalAlpha = 1;
          }
        } else {
          // Glossy chrome steel ball with radial specular highlight
          const grad = ctx.createRadialGradient(
            item.sx - item.r * 0.32,
            item.sy - item.r * 0.34,
            item.r * 0.1,
            item.sx,
            item.sy,
            item.r
          );
          if (item.inTube) {
            grad.addColorStop(0, "#fef9c3");
            grad.addColorStop(0.42, "#facc15");
            grad.addColorStop(1, "#854d0e");
          } else {
            grad.addColorStop(0, "#ffffff");
            grad.addColorStop(0.35, "#dce6f5");
            grad.addColorStop(0.78, "#64748b");
            grad.addColorStop(1, "#1e293b");
          }
          ctx.beginPath();
          ctx.arc(item.sx, item.sy, item.r, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = "rgba(15, 23, 42, 0.55)";
          ctx.lineWidth = 0.7;
          ctx.stroke();
        }
      }

      // 8. Optional 3D Engineering Callout Annotations (hidden in Pure Mode or when toggled off)
      if (p.showLabels && !p.pureMode) {
        const drawCallout = (
          wx: number,
          wy: number,
          wz: number,
          dx: number,
          dy: number,
          text: string,
          color: string,
          fixedPos?: { x: number; y: number }
        ) => {
          const anchor = project(wx, wy, wz);
          ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
          const tw = ctx.measureText(text).width;
          const padX = 8;
          const boxW = tw + padX * 2;
          const boxH = 22;
          const lx = fixedPos
            ? clamp(fixedPos.x, 12, cssW - boxW - 12)
            : clamp(anchor.sx + dx, 12, cssW - boxW - 12);
          const ly = fixedPos
            ? clamp(fixedPos.y, 20, cssH - 22)
            : clamp(anchor.sy + dy, 20, cssH - 22);

          const attachX = anchor.sx < lx ? lx : anchor.sx > lx + boxW ? lx + boxW : lx + boxW * 0.5;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(anchor.sx, anchor.sy);
          ctx.lineTo(attachX, ly);
          ctx.stroke();

          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(anchor.sx, anchor.sy, 3.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "rgba(11, 17, 28, 0.88)";
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(lx, ly - boxH / 2, boxW, boxH, 6);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = "#f1f5f9";
          ctx.textBaseline = "middle";
          ctx.fillText(text, lx + padX, ly);
        };

        const isEndView = Math.abs(Math.sin(cam.yaw)) > 0.78;
        if (isEndView) {
          // End-on view: keep 3 crisp cross-section labels placed cleanly in outer corners away from the model
          drawCallout(
            nutX,
            Math.sin(tubeAngle) * tubeArchR,
            Math.cos(tubeAngle) * tubeArchR,
            0,
            0,
            "外循环回珠管 (钢球回流)",
            "#facc15",
            { x: cssW - 178, y: 46 }
          );
          drawCallout(
            nutX - nutHalfLen - 4,
            rFlange * 0.78,
            -rFlange * 0.45,
            0,
            0,
            "滚珠螺母 & 安装法兰",
            "#60a5fa",
            { x: 18, y: 46 }
          );
          drawCallout(
            nutX + 6,
            rPitch * 0.2,
            rPitch * 0.95,
            0,
            0,
            "精密滚道钢球 (滚动摩擦)",
            "#38bdf8",
            { x: cssW - 182, y: cssH - 64 }
          );
        } else {
          drawCallout(nutX, Math.sin(tubeAngle) * tubeArchR, Math.cos(tubeAngle) * tubeArchR, 28, -42, "外循环回珠管 (钢球回流)", "#facc15");
          drawCallout(nutX - nutHalfLen - 4, rFlange * 0.78, 0, -148, -46, "滚珠螺母 & 安装法兰", "#60a5fa");
          drawCallout(nutX + 6, rPitch * 0.35, rPitch * 0.92, 46, 36, "精密滚道钢球 (滚动摩擦)", "#38bdf8");
          drawCallout(-173, 24, 0, -34, -46, "BK 固定端轴承座", "#94a3b8");
          drawCallout(170, 22, 0, -96, -42, "BF 支撑端轴承座", "#94a3b8");
          drawCallout(nutX > 0 ? -90 : 90, rScrewCrest, 0, -40, 48, `丝杠轴 (d₀=${p.d0} / Ph=${p.lead})`, "#cbd5e1");
        }

        // Linear feed direction arrow above nut
        const arrowDir = animRef.current.dir * (p.rpm >= 0 ? 1 : -1);
        if (p.playing && p.rpm !== 0) {
          const a0 = project(nutX - 18 * arrowDir, rFlange + 18, 0);
          const a1 = project(nutX + 24 * arrowDir, rFlange + 18, 0);
          ctx.strokeStyle = "#34d399";
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(a0.sx, a0.sy);
          ctx.lineTo(a1.sx, a1.sy);
          ctx.stroke();

          const ang = Math.atan2(a1.sy - a0.sy, a1.sx - a0.sx);
          ctx.fillStyle = "#34d399";
          ctx.beginPath();
          ctx.moveTo(a1.sx, a1.sy);
          ctx.lineTo(a1.sx - Math.cos(ang - 0.45) * 9, a1.sy - Math.sin(ang - 0.45) * 9);
          ctx.lineTo(a1.sx - Math.cos(ang + 0.45) * 9, a1.sy - Math.sin(ang + 0.45) * 9);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Bottom-left compact HUD hint (hidden in Pure Mode)
      if (!p.pureMode) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.beginPath();
        ctx.roundRect(12, cssH - 34, 248, 24, 6);
        ctx.fill();
        ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
        ctx.font = "500 11px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText("拖拽 360° 旋转 · 滚轮/双指缩放 · 双击复位", 20, cssH - 22);
      }

      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleRpmChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setRpm(Number(e.target.value));
  }, []);

  const handleLoadChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setAxialLoadN(Number(e.target.value));
  }, []);

  const handleMuChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setFrictionMu(Number(e.target.value));
  }, []);

  return (
    <Page
      title="滚珠丝杠副 · 3D 动态交互实验台"
      summary="拖动 360° 观察滚珠丝杠、剖视螺母与外循环回珠管内钢球的实时滚动循环，调节公称直径、导程、转速与轴向负载，即时计算进给速度、导程角、传动效率与驱动转矩。"
      width="wide"
      lang="zh-Hans"
    >
      {/* 1. 3D Interactive Viewport */}
      <Section
        heading="3D 实体装配与钢球外循环演示"
        caption={`当前螺母轴向位移 x = ${nutPosMm > 0 ? `+${nutPosMm}` : nutPosMm} mm · 公称直径 d₀ = ${d0} mm · 导程 Ph = ${lead} mm`}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              onClick={() => setPlaying((v) => !v)}
              variant="primary"
              icon="play"
            />
            <Button label="复位视角" onClick={resetCamera} variant="quiet" icon="refresh" />
          </div>
        }
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 10,
          }}
        >
          <Segmented<ViewPreset>
            value={viewPreset}
            onChange={applyViewPreset}
            options={[
              { value: "iso", label: "3D 轴测" },
              { value: "front", label: "正视剖面" },
              { value: "end", label: "端面视角" },
              { value: "top", label: "俯视视角" },
            ]}
          />
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
            <Toggle label="螺母剖视" value={cutaway} onChange={setCutaway} />
            <Toggle label="3D 标注" value={showLabels} onChange={setShowLabels} />
            <Toggle label="纯净模式" value={pureMode} onChange={setPureMode} />
          </div>
        </div>

        <div
          style={{
            position: "relative",
            width: "100%",
            height: 450,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            background: "#0b111c",
            userSelect: "none",
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            style={{
              width: "100%",
              height: "100%",
              display: "block",
              cursor: "grab",
              touchAction: "none",
            }}
          />
        </div>
      </Section>

      {/* 2. Key Engineering Parameters */}
      <Section heading="结构与工况参数调节">
        <Grid columns={3}>
          <Select<string>
            label="公称直径 d₀"
            value={diameterStr}
            onChange={setDiameterStr}
            options={DIAMETER_OPTIONS}
          />
          <Select<string>
            label="导程 Ph"
            value={leadStr}
            onChange={setLeadStr}
            options={LEAD_OPTIONS}
          />
          <Select<string>
            label="钢球有效循环圈数 i"
            value={turnsStr}
            onChange={setTurnsStr}
            options={TURNS_OPTIONS}
          />
        </Grid>

        <Grid columns={3}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>输入转速 n</span>
              <strong style={{ color: theme.text.primary }}>{rpm} rpm</strong>
            </div>
            <input
              type="range"
              min={-300}
              max={300}
              step={10}
              value={rpm}
              onChange={handleRpmChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>轴向工作负载 Fa</span>
              <strong style={{ color: theme.text.primary }}>{axialLoadN} N</strong>
            </div>
            <input
              type="range"
              min={500}
              max={10000}
              step={250}
              value={axialLoadN}
              onChange={handleLoadChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>当量摩擦系数 μ</span>
              <strong style={{ color: theme.text.primary }}>{frictionMu.toFixed(3)}</strong>
            </div>
            <input
              type="range"
              min={0.003}
              max={0.012}
              step={0.001}
              value={frictionMu}
              onChange={handleMuChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>
        </Grid>
      </Section>

      {/* 3. Real-time Calculations */}
      <Section heading="实时运动学与力学计算">
        <Text>
          滚珠丝杠以钢球滚动摩擦取代滑动摩擦，当量摩擦角 φv 仅约 0.17°–0.69°，因此正传动效率普遍高达 90% 以上，同时几乎不具备自锁能力。
        </Text>
        <Metrics
          metrics={[
            {
              value: `${metricsData.linearSpeedMmS.toFixed(1)} mm/s`,
              label: "直线进给速度 v",
              detail: `v = |n| · Ph / 60`,
            },
            {
              value: `${metricsData.lambdaDeg.toFixed(2)}°`,
              label: "导程角 λ",
              detail: `φv = ${metricsData.phiDeg.toFixed(2)}°`,
            },
            {
              value: `${metricsData.efficiency.toFixed(1)}%`,
              label: "理论传动效率 η",
              detail: `同尺寸梯形丝杠约 ${metricsData.acmeEff.toFixed(1)}%`,
              tone: "success",
            },
            {
              value: `${metricsData.torqueNm.toFixed(2)} N·m`,
              label: "所需驱动转矩 T",
              detail: `输入功率 ${metricsData.powerW.toFixed(1)} W`,
            },
          ]}
        />

        <Callout
          lead={metricsData.selfLocking ? "当前处于自锁区 (λ ≤ φv)" : "无自锁提示 (λ > φv，可逆传动)"}
          tone={metricsData.selfLocking ? "info" : "warning"}
        >
          {metricsData.selfLocking
            ? "导程角小于当量摩擦角，反向轴向力不会驱使丝杠自行反转。"
            : `当前导程角 λ = ${metricsData.lambdaDeg.toFixed(2)}° 远大于当量摩擦角 φv = ${metricsData.phiDeg.toFixed(2)}°，滚珠丝杠可高效实现直线→旋转的逆传动；若用于垂直升降轴（如数控机床 Z 轴），断电时工作台会因重力下滑，必须配置失电电磁制动器。`}
        </Callout>
      </Section>

      <Divider />

      {/* 4. Efficiency Curve & Comparison */}
      <Section heading="传动效率随导程角变化对比（滚珠丝杠 vs 梯形滑动丝杠）">
        <Grid columns={2}>
          <LineChart
            points={efficiencyCurve.points}
            ceiling={100}
            floor={0}
            unit="%"
            labels={["滚珠丝杠 (当前 μ)", "梯形滑动丝杠 (μ=0.10)"]}
            secondary={{ label: "梯形滑动丝杠 (μ=0.10)", values: efficiencyCurve.acmeValues }}
          />
          <Table
            columns={["对比项", "滚珠丝杠副", "梯形滑动丝杠"]}
            rows={[
              ["摩擦形式", "钢球滚动摩擦", "螺纹面滑动摩擦"],
              ["当量摩擦系数 μ", frictionMu.toFixed(3), "0.100 (典型润滑)"],
              ["当前工况效率 η", { text: `${metricsData.efficiency.toFixed(1)}%`, tone: "success" }, `${metricsData.acmeEff.toFixed(1)}%`],
              ["当前驱动转矩 T", `${metricsData.torqueNm.toFixed(2)} N·m`, `${metricsData.acmeTorqueNm.toFixed(2)} N·m`],
              ["反向自锁能力", { text: "不能自锁（需制动器）", tone: "warning" }, "小导程可自锁"],
              ["典型应用", "CNC 机床、机器人模组", "千斤顶、普通台虎钳"],
            ]}
          />
        </Grid>
      </Section>
    </Page>
  );
}
