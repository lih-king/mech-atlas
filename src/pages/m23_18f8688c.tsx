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
// 平行连杆机械手夹爪 (Parallel-Linkage Robotic Gripper) 3D 动态交互实验台
// 对称双平行四边形连杆 + 严格 Z 轴分层零穿模 + 虚功原理实时夹持力计算
// ============================================================================

type ViewPreset = "iso" | "front" | "side" | "top";

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Projected {
  sx: number;
  sy: number;
  depth: number;
}

interface Face3D {
  pts: { sx: number; sy: number }[];
  depth: number;
  fill: string;
  stroke?: string;
  lineWidth?: number;
}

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

const PRESET_VIEWS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number }> = {
  iso: { yaw: 0.44, pitch: 0.24, zoom: 1.0 },
  front: { yaw: 0.0, pitch: 0.04, zoom: 1.08 },
  side: { yaw: 1.38, pitch: 0.10, zoom: 1.06 },
  top: { yaw: 0.18, pitch: 1.18, zoom: 0.96 },
};

const WORKPIECE_OPTIONS = [
  { value: "40", label: "窄工件（宽度 40 mm）" },
  { value: "58", label: "标准工件（宽度 58 mm）" },
  { value: "76", label: "宽工件（宽度 76 mm）" },
  { value: "94", label: "大尺寸工件（宽度 94 mm）" },
];

// Core geometric constants (1 world unit = 1 mm)
const X0 = 24;        // Fixed pivot half-spacing
const YA = 54;        // Upper fixed pivot Y
const YB = 16;        // Lower fixed pivot Y (h = 38 mm)
const LINK_L = 66;    // Parallel link length
const DRIVE_R = 32;   // Drive boss distance along upper link L1
const DRIVE_LD = 64;  // Drive link length from central crosshead P to boss E
const JAW_OFFSET = 22;
const ALPHA_MIN_DEG = 12;
const ALPHA_MAX_DEG = 66;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function solveGripperKinematics(alphaDeg: number) {
  const rad = (alphaDeg * Math.PI) / 180;
  const sinA = Math.sin(rad);
  const cosA = Math.cos(rad);

  const cx = X0 + LINK_L * sinA;
  const cy = YA - LINK_L * cosA;
  const dx = cx;
  const dy = YB - LINK_L * cosA;

  const ex = X0 + DRIVE_R * sinA;
  const ey = YA - DRIVE_R * cosA;
  const py = ey + Math.sqrt(Math.max(1, DRIVE_LD * DRIVE_LD - ex * ex));

  const jawGapMm = 2 * (cx - JAW_OFFSET);
  return { cx, cy, dx, dy, ex, ey, py, jawGapMm };
}

function computeGripForceN(alphaDeg: number, actForceN: number, mechEff = 0.88): number {
  const eps = 0.15;
  const kMinus = solveGripperKinematics(alphaDeg - eps);
  const kPlus = solveGripperKinematics(alphaDeg + eps);
  const dPy = Math.abs(kPlus.py - kMinus.py);
  const dCx = Math.max(0.001, Math.abs(kPlus.cx - kMinus.cx));
  // Virtual work: F_act * dPy * eta = 2 * F_grip * dCx
  return ((actForceN * mechEff) / 2) * (dPy / dCx);
}

function findAlphaForGap(targetGapMm: number): number {
  const targetCx = targetGapMm * 0.5 + JAW_OFFSET;
  const sinVal = clamp((targetCx - X0) / LINK_L, Math.sin((ALPHA_MIN_DEG * Math.PI) / 180), Math.sin((ALPHA_MAX_DEG * Math.PI) / 180));
  return (Math.asin(sinVal) * 180) / Math.PI;
}

function shadeColor(baseRgb: [number, number, number], nx: number, ny: number, nz: number, specStrength = 0.45): string {
  const lx = 0.45;
  const ly = 0.72;
  const lz = 0.52;
  const len = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;

  const ndl = Math.max(0, ux * lx + uy * ly + uz * lz);
  const rim = Math.max(0, -(ux * 0.45 + uy * 0.35 - uz * 0.82)) * 0.22;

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
  const [workpieceWidthStr, setWorkpieceWidthStr] = useState<string>("58");
  const [openSliderDeg, setOpenSliderDeg] = useState<number>(42); // Manual opening angle when paused
  const [actForceN, setActForceN] = useState<number>(240);        // Central pushrod axial force (N)
  const [padMu, setPadMu] = useState<number>(0.55);               // Rubber pad friction coefficient
  const [objMassKg, setObjMassKg] = useState<number>(3.5);        // Workpiece mass (kg)

  // Interactive controls
  const [playing, setPlaying] = useState<boolean>(true);
  const [showWorkpiece, setShowWorkpiece] = useState<boolean>(true);
  const [showForces, setShowForces] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [liveAlphaDeg, setLiveAlphaDeg] = useState<number>(42);

  const workpieceW = Number(workpieceWidthStr);
  const clampAlphaDeg = useMemo(() => findAlphaForGap(workpieceW), [workpieceW]);

  // Real-time kinematics & gripping mechanics
  const calc = useMemo(() => {
    const activeAlpha = showWorkpiece ? Math.max(liveAlphaDeg, clampAlphaDeg) : liveAlphaDeg;
    const kin = solveGripperKinematics(activeAlpha);
    const gripForceN = computeGripForceN(activeAlpha, actForceN);
    const isClamped = showWorkpiece && activeAlpha <= clampAlphaDeg + 0.6;
    const maxHoldForceN = 2 * padMu * gripForceN;
    const objWeightN = objMassKg * 9.81;
    const safetyFactor = maxHoldForceN / Math.max(0.1, objWeightN);
    const mechGain = gripForceN / Math.max(1, actForceN);

    return {
      activeAlpha,
      jawGapMm: kin.jawGapMm,
      pushrodY: kin.py,
      gripForceN,
      isClamped,
      maxHoldForceN,
      objWeightN,
      safetyFactor,
      mechGain,
    };
  }, [liveAlphaDeg, clampAlphaDeg, showWorkpiece, actForceN, padMu, objMassKg]);

  // Gripping Force vs Jaw Opening Width curve
  const forceCurvePoints = useMemo(() => {
    const sampleAngles = [14, 20, 26, 32, 38, 44, 50, 56, 62];
    return sampleAngles.map((deg) => {
      const kin = solveGripperKinematics(deg);
      const fg = computeGripForceN(deg, actForceN);
      return {
        label: `${Math.round(kin.jawGapMm)}mm`,
        value: Math.round(fg),
      };
    });
  }, [actForceN]);

  // 3D Canvas & Orbit refs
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
    phase: number; // 0..2pi reciprocating open-clamp-hold cycle
    alphaDeg: number;
    lastTime: number;
    uiTick: number;
  }>({
    phase: 0.4,
    alphaDeg: 42,
    lastTime: 0,
    uiTick: 0,
  });

  const paramsRef = useRef({
    workpieceW,
    clampAlphaDeg,
    openSliderDeg,
    actForceN,
    playing,
    showWorkpiece,
    showForces,
    showLabels,
    pureMode,
  });
  paramsRef.current = {
    workpieceW,
    clampAlphaDeg,
    openSliderDeg,
    actForceN,
    playing,
    showWorkpiece,
    showForces,
    showLabels,
    pureMode,
  };

  const applyViewPreset = useCallback((preset: ViewPreset) => {
    setViewPreset(preset);
    const v = PRESET_VIEWS[preset];
    camRef.current.targetYaw = v.yaw;
    camRef.current.targetPitch = v.pitch;
    camRef.current.targetZoom = v.zoom;
    camRef.current.velYaw = 0;
    camRef.current.velPitch = 0;
  }, []);

  const resetCamera = useCallback(() => {
    applyViewPreset("iso");
  }, [applyViewPreset]);

  const handlePointerDown = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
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
        camRef.current.targetZoom = clamp(camRef.current.targetZoom * (dist / d.lastPinchDist), 0.62, 2.2);
      }
      d.lastPinchDist = dist;
      return;
    }

    if (!d.active) return;
    const dx = e.clientX - d.lastX;
    const dy = e.clientY - d.lastY;
    d.lastX = e.clientX;
    d.lastY = e.clientY;

    const sens = 0.0075;
    camRef.current.targetYaw += dx * sens;
    camRef.current.targetPitch = clamp(camRef.current.targetPitch + dy * sens, -0.8, 1.32);
    camRef.current.velYaw = dx * sens * 0.35;
    camRef.current.velPitch = dy * sens * 0.35;
  }, []);

  const handlePointerUp = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    d.pointers.delete(e.pointerId);
    if (d.pointers.size === 0) d.active = false;
    if (d.pointers.size < 2) d.lastPinchDist = 0;
  }, []);

  const handleWheel = useCallback((e: { deltaY: number; preventDefault: () => void }) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.62, 2.2);
  }, []);

  // Main 3D rendering loop
  useEffect(() => {
    let rafId = 0;

    const render = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(300, Math.round(rect.width));
      const cssH = Math.max(300, Math.round(rect.height));

      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dt = animRef.current.lastTime ? Math.min((now - animRef.current.lastTime) / 1000, 0.05) : 0.016;
      animRef.current.lastTime = now;

      const p = paramsRef.current;
      const cam = camRef.current;

      // Damped smooth orbit
      if (!dragRef.current.active) {
        cam.targetYaw += cam.velYaw;
        cam.targetPitch = clamp(cam.targetPitch + cam.velPitch, -0.8, 1.32);
        cam.velYaw *= 0.88;
        cam.velPitch *= 0.88;
        if (Math.abs(cam.velYaw) < 0.0002) cam.velYaw = 0;
        if (Math.abs(cam.velPitch) < 0.0002) cam.velPitch = 0;
      }
      const smooth = 1 - Math.exp(-dt * 12);
      cam.yaw += (cam.targetYaw - cam.yaw) * smooth;
      cam.pitch += (cam.targetPitch - cam.pitch) * smooth;
      cam.zoom += (cam.targetZoom - cam.zoom) * smooth;

      // Update opening angle (smooth open -> close -> dwell-clamp cycle when playing)
      const minA = p.showWorkpiece ? p.clampAlphaDeg : ALPHA_MIN_DEG;
      if (p.playing) {
        animRef.current.phase = (animRef.current.phase + dt * 1.15) % (Math.PI * 2);
        // Flatten bottom of sine wave so jaws visibly pause & hold the workpiece for a moment!
        const raw = 0.5 - 0.5 * Math.cos(animRef.current.phase);
        const shaped = clamp((raw - 0.16) / 0.84, 0, 1);
        animRef.current.alphaDeg = minA + shaped * (ALPHA_MAX_DEG - minA);
      } else {
        animRef.current.alphaDeg = Math.max(minA, p.openSliderDeg);
      }

      const alphaDeg = animRef.current.alphaDeg;
      const kin = solveGripperKinematics(alphaDeg);
      const isClamped = p.showWorkpiece && alphaDeg <= p.clampAlphaDeg + 0.6;
      const liveGripForce = computeGripForceN(alphaDeg, p.actForceN);

      if (now - animRef.current.uiTick > 100) {
        animRef.current.uiTick = now;
        setLiveAlphaDeg(Number(alphaDeg.toFixed(1)));
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Studio workshop background
      const bg = ctx.createLinearGradient(0, 0, 0, cssH);
      bg.addColorStop(0, "#0b111e");
      bg.addColorStop(0.58, "#111b2f");
      bg.addColorStop(1, "#080c16");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // Projection setup (centered around y = 10)
      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);
      const focal = Math.min(cssW, cssH) * 1.48 * cam.zoom;
      const camDist = 470;
      const cx = cssW * 0.5;
      const cy = cssH * 0.52;

      const project = (x: number, y: number, z: number): Projected => {
        const yOff = y - 8;
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = yOff * cosP - z1 * sinP;
        const z2 = yOff * sinP + z1 * cosP;
        const depth = camDist - z2;
        const scale = focal / Math.max(80, depth);
        return {
          sx: cx + x1 * scale,
          sy: cy - y2 * scale,
          depth,
        };
      };

      const transformNormal = (nx: number, ny: number, nz: number): Vec3 => {
        const x1 = nx * cosY + nz * sinY;
        const z1 = -nx * sinY + nz * cosY;
        const y2 = ny * cosP - z1 * sinP;
        const z2 = ny * sinP + z1 * cosP;
        return { x: x1, y: y2, z: z2 };
      };

      // Floor reference grid at y = -102
      const floorY = -102;
      ctx.strokeStyle = "rgba(148, 178, 224, 0.11)";
      ctx.lineWidth = 1;
      for (let gx = -160; gx <= 160; gx += 32) {
        const a = project(gx, floorY, -96);
        const b = project(gx, floorY, 96);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
      for (let gz = -96; gz <= 96; gz += 32) {
        const a = project(-160, floorY, gz);
        const b = project(160, floorY, gz);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      const items: Face3D[] = [];

      // Helper: axis-aligned 3D box
      const pushBox = (
        x0: number,
        x1: number,
        y0: number,
        y1: number,
        z0: number,
        z1: number,
        rgb: [number, number, number],
        spec = 0.35,
        strokeCol?: string
      ) => {
        const verts = [
          project(x0, y0, z0),
          project(x1, y0, z0),
          project(x1, y1, z0),
          project(x0, y1, z0),
          project(x0, y0, z1),
          project(x1, y0, z1),
          project(x1, y1, z1),
          project(x0, y1, z1),
        ];
        const faces: { idx: [number, number, number, number]; n: [number, number, number] }[] = [
          { idx: [4, 5, 6, 7], n: [0, 0, 1] },
          { idx: [1, 0, 3, 2], n: [0, 0, -1] },
          { idx: [3, 7, 6, 2], n: [0, 1, 0] },
          { idx: [0, 1, 5, 4], n: [0, -1, 0] },
          { idx: [5, 1, 2, 6], n: [1, 0, 0] },
          { idx: [0, 4, 7, 3], n: [-1, 0, 0] },
        ];
        for (const f of faces) {
          const tn = transformNormal(f.n[0], f.n[1], f.n[2]);
          if (tn.z < -0.18) continue;
          items.push({
            pts: f.idx.map((i) => ({ sx: verts[i].sx, sy: verts[i].sy })),
            depth: (verts[f.idx[0]].depth + verts[f.idx[1]].depth + verts[f.idx[2]].depth + verts[f.idx[3]].depth) * 0.25,
            fill: shadeColor(rgb, tn.x, tn.y, tn.z, spec),
            stroke: strokeCol,
            lineWidth: strokeCol ? 0.75 : undefined,
          });
        }
      };

      // Helper: oriented 3D link bar in XY plane, strictly occupying [z0, z1]
      const pushLinkBar = (
        xA: number,
        yA: number,
        xB: number,
        yB: number,
        halfW: number,
        z0: number,
        z1: number,
        rgb: [number, number, number],
        spec = 0.55
      ) => {
        const dx = xB - xA;
        const dy = yB - yA;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const px = -uy * halfW;
        const py = ux * halfW;
        // Extend ends slightly around pivot holes for realistic rounded-end bar look
        const ex = ux * (halfW * 0.85);
        const ey = uy * (halfW * 0.85);

        const c0x = xA - ex + px;
        const c0y = yA - ey + py;
        const c1x = xB + ex + px;
        const c1y = yB + ey + py;
        const c2x = xB + ex - px;
        const c2y = yB + ey - py;
        const c3x = xA - ex - px;
        const c3y = yA - ey - py;

        const back = [
          project(c0x, c0y, z0),
          project(c1x, c1y, z0),
          project(c2x, c2y, z0),
          project(c3x, c3y, z0),
        ];
        const front = [
          project(c0x, c0y, z1),
          project(c1x, c1y, z1),
          project(c2x, c2y, z1),
          project(c3x, c3y, z1),
        ];

        const nF = transformNormal(0, 0, 1);
        const nB = transformNormal(0, 0, -1);
        if (nF.z > -0.15) {
          items.push({
            pts: front.map((pt) => ({ sx: pt.sx, sy: pt.sy })),
            depth: (front[0].depth + front[1].depth + front[2].depth + front[3].depth) * 0.25,
            fill: shadeColor(rgb, nF.x, nF.y, nF.z, spec),
            stroke: "rgba(15, 23, 42, 0.35)",
            lineWidth: 0.7,
          });
        }
        if (nB.z > -0.15) {
          items.push({
            pts: back.slice().reverse().map((pt) => ({ sx: pt.sx, sy: pt.sy })),
            depth: (back[0].depth + back[1].depth + back[2].depth + back[3].depth) * 0.25,
            fill: shadeColor(rgb, nB.x, nB.y, nB.z, spec),
          });
        }

        // 4 side edges
        const edgeNormals: [number, number][] = [
          [-uy, ux],
          [ux, uy],
          [uy, -ux],
          [-ux, -uy],
        ];
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          const tn = transformNormal(edgeNormals[i][0], edgeNormals[i][1], 0);
          if (tn.z < -0.18) continue;
          items.push({
            pts: [
              { sx: back[i].sx, sy: back[i].sy },
              { sx: back[j].sx, sy: back[j].sy },
              { sx: front[j].sx, sy: front[j].sy },
              { sx: front[i].sx, sy: front[i].sy },
            ],
            depth: (back[i].depth + back[j].depth + front[j].depth + front[i].depth) * 0.25,
            fill: shadeColor([rgb[0] * 0.85, rgb[1] * 0.88, rgb[2] * 0.92], tn.x, tn.y, tn.z, spec * 0.8),
          });
        }
      };

      // Helper: cylindrical steel pivot pin along Z-axis
      const pushPinZ = (x: number, y: number, r: number, z0: number, z1: number, rgb: [number, number, number]) => {
        const segs = 12;
        const r0: Projected[] = [];
        const r1: Projected[] = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          r0.push(project(x + Math.cos(a) * r, y + Math.sin(a) * r, z0));
          r1.push(project(x + Math.cos(a) * r, y + Math.sin(a) * r, z1));
        }
        for (let i = 0; i < segs; i++) {
          const am = ((i + 0.5) / segs) * Math.PI * 2;
          const tn = transformNormal(Math.cos(am), Math.sin(am), 0);
          if (tn.z < -0.18) continue;
          items.push({
            pts: [
              { sx: r0[i].sx, sy: r0[i].sy },
              { sx: r1[i].sx, sy: r1[i].sy },
              { sx: r1[i + 1].sx, sy: r1[i + 1].sy },
              { sx: r0[i + 1].sx, sy: r0[i + 1].sy },
            ],
            depth: (r0[i].depth + r1[i].depth + r1[i + 1].depth + r0[i + 1].depth) * 0.25,
            fill: shadeColor(rgb, tn.x, tn.y, tn.z, 0.7),
          });
        }
        const nF = transformNormal(0, 0, 1);
        const nB = transformNormal(0, 0, -1);
        if (nF.z > -0.1) {
          items.push({
            pts: r1.map((pt) => ({ sx: pt.sx, sy: pt.sy })),
            depth: r1[0].depth,
            fill: shadeColor(rgb, nF.x, nF.y, nF.z, 0.75),
          });
        }
        if (nB.z > -0.1) {
          items.push({
            pts: r0.slice().reverse().map((pt) => ({ sx: pt.sx, sy: pt.sy })),
            depth: r0[0].depth,
            fill: shadeColor(rgb, nB.x, nB.y, nB.z, 0.75),
          });
        }
      };

      // ======================================================================
      // STRICT 6-LAYER Z-AXIS ASSEMBLY (ZERO CLIPPING AT ALL ANGLES!)
      // Layer 1 (Z = -22..-11): Fixed Wrist Housing & Pivot Backplate
      // Layer 2 (Z = -11..-4):  Lower Parallel Links L2 (B -> D)
      // Layer 3 (Z = -4..+4):   Central Vertical Actuator Pushrod & Crosshead Yoke
      // Layer 4 (Z = +4..+11):  Upper Parallel Links L1 (A -> C)
      // Layer 5 (Z = +11..+17): Drive Links Ld (Crosshead P -> Boss E)
      // Layer 6 (Outboard X):   Parallel Vertical Finger Jaws + Rubber Grip Pads
      // ======================================================================

      // 1. Fixed Wrist Actuator Cylinder & Mounting Frame (Z = -22..-11)
      pushBox(-38, 38, 6, 70, -22, -11, [54, 68, 88], 0.3, "rgba(148,163,184,0.22)");
      // Top pneumatic/electric actuator cylinder block above frame (y = 70..136, Z = -22..+12)
      pushBox(-28, 28, 108, 144, -20, 12, [44, 58, 78], 0.35, "rgba(148,163,184,0.25)");
      pushBox(-36, 36, 144, 152, -24, 16, [82, 98, 120], 0.45); // Robot wrist ISO flange

      // 2. Central Moving Pushrod & Clevis Crosshead (Layer 3: Z = -4..+4, x = -9..+9)
      pushBox(-6, 6, kin.py, 110, -4, 4, [186, 200, 218], 0.72); // Hardened chrome piston rod
      pushBox(-12, 12, kin.py - 9, kin.py + 9, -5, 11, [214, 148, 52], 0.55, "rgba(255,220,160,0.35)"); // Brass clevis yoke
      pushPinZ(0, kin.py, 4.8, -6, 19, [230, 236, 244]);

      // 3. Symmetric Left (-1) and Right (+1) Parallelogram Linkages & Parallel Jaws
      for (const s of [-1, 1]) {
        const ax = s * X0;
        const bx = s * X0;
        const cxJ = s * kin.cx;
        const dxJ = s * kin.dx;
        const exJ = s * kin.ex;

        // Layer 2 (Z = -11..-4): Lower Parallel Link L2 (B -> D)
        pushLinkBar(bx, YB, dxJ, kin.dy, 5.5, -11, -4, [82, 134, 208], 0.58);

        // Layer 4 (Z = +4..+11): Upper Parallel Link L1 (A -> C)
        pushLinkBar(ax, YA, cxJ, kin.cy, 5.5, 4, 11, [96, 152, 226], 0.62);

        // Layer 5 (Z = +11..+17): Drive Link Ld (P -> E)
        pushLinkBar(0, kin.py, exJ, kin.ey, 4.6, 11, 17, [224, 156, 58], 0.58);

        // Steel Pivot Pins with stepped clearance
        pushPinZ(ax, YA, 4.2, -23, 13, [210, 220, 234]);      // Fixed upper pivot A
        pushPinZ(bx, YB, 4.2, -23, -2, [210, 220, 234]);      // Fixed lower pivot B
        pushPinZ(exJ, kin.ey, 3.6, 3, 19, [236, 204, 130]);   // Drive boss pin E
        pushPinZ(cxJ, kin.cy, 4.2, -13, 13, [210, 220, 234]); // Jaw upper pivot C
        pushPinZ(dxJ, kin.dy, 4.2, -13, 13, [210, 220, 234]); // Jaw lower pivot D

        // Layer 6: Parallel Vertical Finger Jaw Carrier (strictly outboard of C/D & spanning Z = -14..+14)
        // Coupler vertical bar connecting C and D on outboard side (so links clear cleanly!)
        const jawInnerX = s > 0 ? cxJ - JAW_OFFSET : cxJ + JAW_OFFSET;
        const barX0 = s > 0 ? cxJ - 7 : cxJ - 9;
        const barX1 = s > 0 ? cxJ + 9 : cxJ + 7;
        pushBox(barX0, barX1, kin.dy - 14, kin.cy + 10, -14, -11.5, [132, 148, 170], 0.55); // Rear cheek plate
        pushBox(barX0, barX1, kin.dy - 14, kin.cy + 10, 11.5, 14, [132, 148, 170], 0.55);  // Front cheek plate

        // Lower L-shaped parallel finger jaw extending down to grip the workpiece cleanly (below dy - 14)
        const fingerTop = kin.dy - 14;
        const fingerBot = -82;
        const jawBackX = s > 0 ? cxJ + 9 : cxJ - 9;
        const padThick = 5;
        const padOuterX = s > 0 ? jawInnerX + padThick : jawInnerX - padThick;

        // Horizontal bridge connecting cheek plates to parallel finger body
        pushBox(
          Math.min(padOuterX, jawBackX),
          Math.max(padOuterX, jawBackX),
          fingerTop - 12,
          fingerTop,
          -14,
          14,
          [148, 164, 186],
          0.6
        );
        // Vertical parallel finger body
        pushBox(
          Math.min(padOuterX, padOuterX + s * 11),
          Math.max(padOuterX, padOuterX + s * 11),
          fingerBot,
          fingerTop - 12,
          -14,
          14,
          [156, 172, 194],
          0.62
        );
        // High-friction rubber grip pad strictly facing the workpiece at x = ±jawGap/2
        pushBox(
          Math.min(jawInnerX, padOuterX),
          Math.max(jawInnerX, padOuterX),
          fingerBot + 2,
          fingerBot + 38,
          -13,
          13,
          isClamped ? [232, 96, 86] : [52, 62, 76],
          0.25,
          isClamped ? "rgba(254,202,202,0.5)" : "rgba(148,163,184,0.25)"
        );
      }

      // 4. Target Workpiece (strictly centered at x = 0, width = workpieceW, y = -96..-44)
      if (p.showWorkpiece) {
        const hw = p.workpieceW * 0.5;
        // Subtle workbench pedestal
        pushBox(-56, 56, floorY, -96, -24, 24, [40, 48, 60], 0.2);
        // Workpiece block (glows emerald when safely clamped!)
        pushBox(
          -hw,
          hw,
          -96,
          -44,
          -16,
          16,
          isClamped ? [46, 168, 128] : [76, 114, 158],
          0.42,
          isClamped ? "rgba(167,243,208,0.65)" : "rgba(186,230,253,0.35)"
        );
      }

      // Sort farthest-first
      items.sort((a, b) => b.depth - a.depth);
      for (const f of items) {
        ctx.beginPath();
        ctx.moveTo(f.pts[0].sx, f.pts[0].sy);
        for (let k = 1; k < f.pts.length; k++) {
          ctx.lineTo(f.pts[k].sx, f.pts[k].sy);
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

      // 5. Force Vectors (Actuator axial force F_act & Horizontal Gripping Forces F_grip)
      if (p.showForces && !p.pureMode) {
        const drawArrow = (p0: Projected, p1: Projected, color: string, label: string, offsetX = 6, offsetY = -4) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.moveTo(p0.sx, p0.sy);
          ctx.lineTo(p1.sx, p1.sy);
          ctx.stroke();

          const ang = Math.atan2(p1.sy - p0.sy, p1.sx - p0.sx);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(p1.sx, p1.sy);
          ctx.lineTo(p1.sx - Math.cos(ang - 0.45) * 10, p1.sy - Math.sin(ang - 0.45) * 10);
          ctx.lineTo(p1.sx - Math.cos(ang + 0.45) * 10, p1.sy - Math.sin(ang + 0.45) * 10);
          ctx.closePath();
          ctx.fill();

          if (label) {
            ctx.font = "700 12px -apple-system, BlinkMacSystemFont, sans-serif";
            ctx.fillStyle = color;
            ctx.textBaseline = "middle";
            ctx.fillText(label, p1.sx + offsetX, p1.sy + offsetY);
          }
        };

        // Pushrod upward clamping force F_act
        const actA = project(0, kin.py + 8, 12);
        const actB = project(0, kin.py + 38, 12);
        drawArrow(actA, actB, "#facc15", `推杆拉力 F = ${p.actForceN} N`, 10, 0);

        // Symmetric horizontal inward gripping forces F_grip on both jaws
        const jx = kin.cx - JAW_OFFSET;
        const fLen = 28;
        drawArrow(
          project(jx + fLen + 14, -64, 0),
          project(jx + 14, -64, 0),
          "#f87171",
          `Fg = ${Math.round(liveGripForce)} N`,
          10,
          -14
        );
        drawArrow(
          project(-jx - fLen - 14, -64, 0),
          project(-jx - 14, -64, 0),
          "#f87171",
          "",
          0,
          0
        );
      }

      // 6. Clean Non-Overlapping 3D Callout Labels (auto-adapts in side view!)
      if (p.showLabels && !p.pureMode) {
        const drawCallout = (
          wx: number,
          wy: number,
          wz: number,
          text: string,
          color: string,
          boxX: number,
          boxY: number
        ) => {
          const anchor = project(wx, wy, wz);
          ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
          const tw = ctx.measureText(text).width;
          const padX = 8;
          const boxW = tw + padX * 2;
          const boxH = 22;
          const lx = clamp(boxX, 12, cssW - boxW - 12);
          const ly = clamp(boxY, 22, cssH - 22);
          const attachX = anchor.sx < lx ? lx : anchor.sx > lx + boxW ? lx + boxW : lx + boxW * 0.5;

          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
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

        const isSideView = Math.abs(Math.sin(cam.yaw)) > 0.72;
        if (isSideView) {
          // Side view: highlight the strict Z-axis layering in clean outer corners!
          drawCallout(X0, YA, 8, "上连杆层 L₁ (Z = +4..+11)", "#60a5fa", cssW - 196, 48);
          drawCallout(X0, YB, -8, "下连杆层 L₂ (Z = -11..-4)", "#93c5fd", 16, 48);
          drawCallout(0, kin.py, 14, "驱动斜连杆层 Ld (Z = +11..+17)", "#facc15", cssW - 210, cssH - 68);
        } else {
          drawCallout(-X0 - 10, 126, 0, "顶部驱动气缸 / 丝杠推杆", "#cbd5e1", 16, 36);
          drawCallout(kin.ex, kin.ey, 14, "中心推杆 & 驱动斜连杆", "#facc15", cssW - 178, 42);
          drawCallout(-kin.cx * 0.65, (YA + kin.cy) * 0.5, 8, "双平行四边形连杆 (0° 倾角)", "#60a5fa", 16, cssH * 0.45);
          drawCallout(kin.cx - JAW_OFFSET, -68, 0, isClamped ? "平行指爪（已平行夹紧）" : "平行指爪（全程水平平动）", isClamped ? "#34d399" : "#38bdf8", cssW - 188, cssH - 72);
        }
      }

      // Clamped status pill (top-left/right clean indicator)
      if (!p.pureMode && isClamped) {
        const msg = `夹紧保压 · 开口 ${Math.round(kin.jawGapMm)} mm · 夹持力 ${Math.round(liveGripForce)} N`;
        ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(msg).width;
        const bx = (cssW - tw - 20) * 0.5;
        ctx.fillStyle = "rgba(16, 185, 129, 0.22)";
        ctx.strokeStyle = "#10b981";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(bx, 12, tw + 20, 26, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#a7f3d0";
        ctx.textBaseline = "middle";
        ctx.fillText(msg, bx + 10, 25);
      }

      // Bottom-left hint
      if (!p.pureMode) {
        ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
        ctx.beginPath();
        ctx.roundRect(12, cssH - 34, 248, 24, 6);
        ctx.fill();
        ctx.fillStyle = "rgba(226, 232, 240, 0.86)";
        ctx.font = "500 11px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textBaseline = "middle";
        ctx.fillText("拖拽 360° 旋转 · 滚轮/双指缩放 · 双击复位", 20, cssH - 22);
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handleOpenChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setPlaying(false);
    setOpenSliderDeg(Number(e.target.value));
  }, []);

  const handleActForceChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setActForceN(Number(e.target.value));
  }, []);

  const handleMuChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setPadMu(Number(e.target.value));
  }, []);

  const handleMassChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setObjMassKg(Number(e.target.value));
  }, []);

  return (
    <Page
      title="平行连杆机械手夹爪 · 3D 动态交互实验台"
      summary="对称双平行四边形连杆与中心推杆严格 Z 轴分层零穿模装配，直观演示指爪全程保持 0° 平行平动夹紧，并按虚功原理实时计算夹持力与防滑安全系数。"
      width="wide"
      lang="zh-Hans"
    >
      {/* 1. 3D Interactive Viewport */}
      <Section
        heading="3D 严格分层装配与平行夹紧演示"
        caption={`当前指爪开口 W = ${calc.jawGapMm.toFixed(1)} mm · 指爪倾角恒为 0.00° · 驱动推杆力 F = ${actForceN} N`}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label={playing ? "暂停开合" : "自动开合"}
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
              { value: "front", label: "正视平动" },
              { value: "side", label: "侧视分层" },
              { value: "top", label: "俯视视角" },
            ]}
          />
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
            <Toggle label="显示工件" value={showWorkpiece} onChange={setShowWorkpiece} />
            <Toggle label="受力矢量" value={showForces} onChange={setShowForces} />
            <Toggle label="3D 标注" value={showLabels} onChange={setShowLabels} />
            <Toggle label="纯净模式" value={pureMode} onChange={setPureMode} />
          </div>
        </div>

        <div
          style={{
            position: "relative",
            width: "100%",
            height: 470,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            background: "#080c16",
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

      {/* 2. Interactive Controls */}
      <Section heading="开合度、驱动力与工件参数调节">
        <Grid columns={2}>
          <Select<string>
            label="待夹持工件宽度"
            value={workpieceWidthStr}
            onChange={setWorkpieceWidthStr}
            options={WORKPIECE_OPTIONS}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>手动开合角 α（拖动自动暂停演示）</span>
              <strong style={{ color: theme.text.primary }}>{calc.activeAlpha.toFixed(1)}°（开口 {calc.jawGapMm.toFixed(1)} mm）</strong>
            </div>
            <input
              type="range"
              min={ALPHA_MIN_DEG}
              max={ALPHA_MAX_DEG}
              step={1}
              value={Math.round(calc.activeAlpha)}
              onChange={handleOpenChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>
        </Grid>

        <Grid columns={3}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>中心推杆驱动力 F</span>
              <strong style={{ color: theme.text.primary }}>{actForceN} N</strong>
            </div>
            <input
              type="range"
              min={60}
              max={600}
              step={20}
              value={actForceN}
              onChange={handleActForceChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>指垫摩擦系数 μ</span>
              <strong style={{ color: theme.text.primary }}>{padMu.toFixed(2)}</strong>
            </div>
            <input
              type="range"
              min={0.25}
              max={0.85}
              step={0.05}
              value={padMu}
              onChange={handleMuChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>工件质量 m</span>
              <strong style={{ color: theme.text.primary }}>{objMassKg.toFixed(1)} kg</strong>
            </div>
            <input
              type="range"
              min={0.5}
              max={15}
              step={0.5}
              value={objMassKg}
              onChange={handleMassChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>
        </Grid>
      </Section>

      {/* 3. Real-time Gripping Mechanics */}
      <Section heading="平行运动学与夹持力校核">
        <Text>
          由于左右两侧均构成平行四边形机构（AB ∥ CD 且 AC = BD），无论推杆上下移动多少，指爪连杆 CD 始终保持绝对竖直（倾角 0°），因此夹持不同宽度工件时指面都能完整平行贴合。
        </Text>
        <Metrics
          metrics={[
            {
              value: `${calc.jawGapMm.toFixed(1)} mm`,
              label: "当前指爪开口 W",
              detail: calc.isClamped ? "已贴合工件夹紧" : "自由开合行程中",
              tone: calc.isClamped ? "success" : undefined,
            },
            {
              value: `${Math.round(calc.gripForceN)} N`,
              label: "单侧指爪夹持力 Fg",
              detail: `力放大比 Fg / F = ${calc.mechGain.toFixed(2)}`,
            },
            {
              value: `${Math.round(calc.maxHoldForceN)} N`,
              label: "双侧最大静摩擦力",
              detail: `工件重力 G = ${calc.objWeightN.toFixed(1)} N`,
            },
            {
              value: `${calc.safetyFactor.toFixed(2)} ×`,
              label: "防滑安全系数 S",
              detail: calc.safetyFactor >= 2.0 ? "满足工业抓取标准 (≥2.0)" : "安全裕度偏低",
              tone: calc.safetyFactor >= 2.0 ? "success" : calc.safetyFactor >= 1.2 ? "warning" : "danger",
            },
          ]}
        />

        <Callout
          lead={calc.safetyFactor >= 2.0 ? "抓取稳固：双指静摩擦力足以抵御重力与加减速惯性" : "风险提示：当前夹持安全系数低于 2.0，高速搬运易滑脱"}
          tone={calc.safetyFactor >= 2.0 ? "info" : "warning"}
        >
          {calc.safetyFactor >= 2.0
            ? "点击上方「侧视分层」可清楚观察 5 层独立 Z 轴平面（固定背板 → 下连杆 L₂ → 中心推杆 → 上连杆 L₁ → 驱动斜连杆 Ld），保证任意开合角下零干涉、零穿模。"
            : "工业机械手抓举一般要求安全系数 S = 2μ·Fg / (m·g) ≥ 2.0（考虑急停惯性力）。可增大推杆驱动力 F 或改用高摩擦橡胶指垫提升 μ。"}
        </Callout>
      </Section>

      <Divider />

      {/* 4. Force Curve & Layering Specification */}
      <Section heading="夹持力随开口宽度变化曲线与分层结构表">
        <Grid columns={2}>
          <LineChart
            points={forceCurvePoints}
            ceiling={Math.max(150, Math.ceil((actForceN * 1.4) / 50) * 50)}
            floor={0}
            unit=" N"
            labels={["单侧夹持力 Fg(W)"]}
          />
          <Table
            columns={["装配层级", "Z 轴区间", "零件与运动特征"]}
            rows={[
              ["第 1 层（基座）", "Z = -22 ~ -11 mm", "固定腕部机架与双侧铰支座 A/B"],
              ["第 2 层（下平行杆）", "Z = -11 ~ -4 mm", "下连杆 L₂，保证指爪竖直不偏转"],
              ["第 3 层（中心推杆）", "Z = -4 ~ +4 mm", "气缸/丝杠驱动推杆与黄铜滑块叉头"],
              ["第 4 层（上平行杆）", "Z = +4 ~ +11 mm", "上连杆 L₁，与 L₂ 构成严格平行四边形"],
              ["第 5 层（驱动连杆）", "Z = +11 ~ +17 mm", "斜连杆 Ld，将竖直推力转为水平夹持力"],
            ]}
          />
        </Grid>
      </Section>
    </Page>
  );
}
