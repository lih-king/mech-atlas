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
// 深沟球滚动轴承 (Deep-Groove Ball Bearing) 3D 动态交互实验台
// 严格同心零穿模装配 + 纯滚动精确运动学 + 底部承载区 Stribeck 受力分布
// ============================================================================

type DriveMode = "inner" | "outer";
type ViewPreset = "iso" | "front" | "section" | "side";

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
  kind: "face";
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
  loadRatio: number; // 0..1
  spinAngle: number;
  orbitAngle: number;
}

interface Arrow3D {
  kind: "arrow";
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  depth: number;
  color: string;
  width: number;
}

type DrawItem = Face3D | Ball3D | Arrow3D;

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
  iso: { yaw: 0.56, pitch: 0.34, zoom: 1.0 },
  front: { yaw: 0.0, pitch: 0.0, zoom: 1.06 },
  section: { yaw: 0.88, pitch: 0.22, zoom: 1.12 },
  side: { yaw: 1.52, pitch: 0.08, zoom: 1.08 },
};

const BALL_COUNT_OPTIONS = [
  { value: "7", label: "Z = 7 颗钢球（轻载高速）" },
  { value: "8", label: "Z = 8 颗钢球（6206 标准型）" },
  { value: "9", label: "Z = 9 颗钢球（标准通用）" },
  { value: "10", label: "Z = 10 颗钢球（加强承载）" },
  { value: "12", label: "Z = 12 颗钢球（重载多球）" },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function shadeColor(baseRgb: [number, number, number], nx: number, ny: number, nz: number, specStrength = 0.5): string {
  const lx = 0.45;
  const ly = 0.72;
  const lz = 0.52;
  const len = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;

  const ndl = Math.max(0, ux * lx + uy * ly + uz * lz);
  const rim = Math.max(0, -(ux * 0.45 + uy * 0.35 - uz * 0.82)) * 0.24;

  const hx = lx;
  const hy = ly;
  const hz = lz + 1;
  const hlen = Math.hypot(hx, hy, hz);
  const ndh = Math.max(0, (ux * hx + uy * hy + uz * hz) / hlen);
  const spec = Math.pow(ndh, 22) * specStrength * 255;

  const ambient = 0.30;
  const diff = ambient + ndl * 0.68 + rim;

  const r = clamp(Math.round(baseRgb[0] * diff + spec), 0, 255);
  const g = clamp(Math.round(baseRgb[1] * diff + spec), 0, 255);
  const b = clamp(Math.round(baseRgb[2] * diff + spec), 0, 255);
  return `rgb(${r},${g},${b})`;
}

export default function App() {
  const theme = useGrokTheme();

  // Engineering parameters (Modeled after 6208 series proportions: d=40mm, D=80mm, Dm=60mm, Dw=12.7mm)
  const [driveMode, setDriveMode] = useState<DriveMode>("inner");
  const [ballCountStr, setBallCountStr] = useState<string>("9");
  const [rpm, setRpm] = useState<number>(180);
  const [radialLoadN, setRadialLoadN] = useState<number>(4000);

  // Display controls
  const [playing, setPlaying] = useState<boolean>(true);
  const [cutaway, setCutaway] = useState<boolean>(true);
  const [dustShield, setDustShield] = useState<boolean>(false);
  const [showForces, setShowForces] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");

  const Z = Number(ballCountStr);
  const Dm = 60; // Pitch diameter (mm)
  const Dw = 12.7; // Ball diameter (mm)
  const gamma = Dw / Dm; // ~0.2117

  // Exact pure-rolling kinematics & Stribeck radial load distribution
  const engineering = useMemo(() => {
    const absRpm = Math.abs(rpm);
    const omegaIn = (rpm * 2 * Math.PI) / 60;
    const cageRatio = driveMode === "inner" ? 0.5 * (1 - gamma) : 0.5 * (1 + gamma);
    const cageRpm = rpm * cageRatio;
    const cageOmega = omegaIn * cageRatio;

    // Ball self-spin speed relative to cage: n_b = (n / 2) * (Dm/Dw - Dw/Dm)
    const ballSpinRatio = 0.5 * (Dm / Dw - Dw / Dm);
    const ballSpinRpm = (driveMode === "inner" ? -1 : 1) * rpm * ballSpinRatio;

    // Stribeck maximum ball load Q_max (zero-clearance ball bearing: exact Stribeck factor ~ 4.37)
    const qMaxN = (4.37 * radialLoadN) / Z;

    // Dynamic load rating C scaled with Z^(2/3) (reference 6208 C ≈ 29500 N at Z=9)
    const dynamicC = 29500 * Math.pow(Z / 9, 2 / 3);
    const l10Million = Math.pow(dynamicC / Math.max(100, radialLoadN), 3);
    const l10Hours = absRpm > 0 ? (l10Million * 1e6) / (60 * absRpm) : Infinity;

    // Characteristic fault frequencies (Hz)
    const shaftHz = absRpm / 60;
    const ftfHz = shaftHz * cageRatio;
    const bpfoHz = Z * shaftHz * 0.5 * (1 - gamma);
    const bpfiHz = Z * shaftHz * 0.5 * (1 + gamma);

    return {
      cageRatio,
      cageRpm,
      cageOmega,
      ballSpinRpm,
      qMaxN,
      dynamicC,
      l10Million,
      l10Hours,
      ftfHz,
      bpfoHz,
      bpfiHz,
    };
  }, [driveMode, Z, rpm, radialLoadN, gamma]);

  // Stribeck load distribution curve across lower load zone (-90° to +90°, 0° = bottom)
  const loadCurvePoints = useMemo(() => {
    const angles = [-90, -75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75, 90];
    return angles.map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const c = Math.max(0, Math.cos(rad));
      const q = engineering.qMaxN * Math.pow(c, 1.5);
      return {
        label: deg === 0 ? "0°(底部)" : `${deg > 0 ? `+${deg}` : deg}°`,
        value: Math.round(q),
      };
    });
  }, [engineering.qMaxN]);

  // 3D Canvas refs & smooth orbit camera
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
    ringAngle: number;
    cageAngle: number;
    ballSpin: number;
    lastTime: number;
  }>({
    ringAngle: 0,
    cageAngle: 0,
    ballSpin: 0,
    lastTime: 0,
  });

  const paramsRef = useRef({
    driveMode,
    Z,
    rpm,
    radialLoadN,
    playing,
    cutaway,
    dustShield,
    showForces,
    showLabels,
    pureMode,
    gamma,
  });
  paramsRef.current = {
    driveMode,
    Z,
    rpm,
    radialLoadN,
    playing,
    cutaway,
    dustShield,
    showForces,
    showLabels,
    pureMode,
    gamma,
  };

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
        camRef.current.targetZoom = clamp(camRef.current.targetZoom * (dist / d.lastPinchDist), 0.6, 2.2);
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
    camRef.current.targetPitch = clamp(camRef.current.targetPitch + dy * sens, -1.32, 1.32);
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
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.6, 2.2);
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
      const cssH = Math.max(280, Math.round(rect.height));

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
        cam.targetPitch = clamp(cam.targetPitch + cam.velPitch, -1.32, 1.32);
        cam.velYaw *= 0.88;
        cam.velPitch *= 0.88;
        if (Math.abs(cam.velYaw) < 0.0002) cam.velYaw = 0;
        if (Math.abs(cam.velPitch) < 0.0002) cam.velPitch = 0;
      }
      const smooth = 1 - Math.exp(-dt * 12);
      cam.yaw += (cam.targetYaw - cam.yaw) * smooth;
      cam.pitch += (cam.targetPitch - cam.pitch) * smooth;
      cam.zoom += (cam.targetZoom - cam.zoom) * smooth;

      // Pure-rolling kinematic integration (time-scaled for crisp visual inspection)
      if (p.playing && p.rpm !== 0) {
        const omegaVisual = ((p.rpm * 2 * Math.PI) / 60) * 0.14;
        const cageRatio = p.driveMode === "inner" ? 0.5 * (1 - p.gamma) : 0.5 * (1 + p.gamma);
        const spinRatio = (p.driveMode === "inner" ? -1 : 1) * 0.5 * (1 / p.gamma - p.gamma);
        animRef.current.ringAngle += omegaVisual * dt;
        animRef.current.cageAngle += omegaVisual * cageRatio * dt;
        animRef.current.ballSpin += omegaVisual * spinRatio * dt;
      }

      const innerRot = p.driveMode === "inner" ? animRef.current.ringAngle : 0;
      const outerRot = p.driveMode === "outer" ? animRef.current.ringAngle : 0;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Studio workshop dark radial backdrop
      const bg = ctx.createRadialGradient(cssW * 0.5, cssH * 0.45, 30, cssW * 0.5, cssH * 0.5, Math.max(cssW, cssH) * 0.72);
      bg.addColorStop(0, "#152136");
      bg.addColorStop(0.6, "#0d1524");
      bg.addColorStop(1, "#070b14");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // Projection setup (bearing axis is along Z-axis so front view looks straight into bore!)
      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);
      const focal = Math.min(cssW, cssH) * 1.65 * cam.zoom;
      const camDist = 420;
      const cx = cssW * 0.5;
      const cy = cssH * 0.51;

      const project = (x: number, y: number, z: number): Projected => {
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
        const depth = camDist - z2;
        const scale = focal / Math.max(70, depth);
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

      // Subtle reference shadow grid under bearing
      const floorY = -108;
      ctx.strokeStyle = "rgba(148, 178, 224, 0.10)";
      ctx.lineWidth = 1;
      for (let gx = -150; gx <= 150; gx += 30) {
        const a = project(gx, floorY, -90);
        const b = project(gx, floorY, 90);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
      for (let gz = -90; gz <= 90; gz += 30) {
        const a = project(-150, floorY, gz);
        const b = project(150, floorY, gz);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      const items: DrawItem[] = [];

      // ======================================================================
      // STRICT CONCENTRIC RADIAL & AXIAL DIMENSIONS (ZERO CLIPPING)
      // Bearing axis = Z, bearing width B = 42 (-21..+21)
      // ======================================================================
      const rBore = 44;         // Inner ring bore radius
      const rInnerOuter = 61;   // Inner ring outer shoulder radius
      const rPitch = 74;        // Ball pitch circle radius
      const rBall = 13.8;       // Ball radius (nestled cleanly between rInnerOuter & rOuterInner)
      const rOuterInner = 87;   // Outer ring inner shoulder radius
      const rOuter = 104;       // Outer ring outer diameter radius
      const halfB = 21;         // Half bearing width along Z

      // Helper: hollow concentric ring extruded along Z (supports cutaway arc & rotation marker!)
      const pushRingZ = (
        z0: number,
        z1: number,
        rIn: number,
        rOut: number,
        segs: number,
        rgb: [number, number, number],
        cutRgb: [number, number, number],
        spec: number,
        angStart: number,
        angEnd: number,
        rotOffset: number,
        withMarker: boolean,
        markerColor: string,
        alpha = 1
      ) => {
        const span = angEnd - angStart;
        const step = span / segs;
        const outF: Projected[] = [];
        const outB: Projected[] = [];
        const inF: Projected[] = [];
        const inB: Projected[] = [];

        for (let i = 0; i <= segs; i++) {
          const a = angStart + i * step;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          outF.push(project(ca * rOut, sa * rOut, z1));
          outB.push(project(ca * rOut, sa * rOut, z0));
          inF.push(project(ca * rIn, sa * rIn, z1));
          inB.push(project(ca * rIn, sa * rIn, z0));
        }

        const nFront = transformNormal(0, 0, 1);
        const nBack = transformNormal(0, 0, -1);

        for (let i = 0; i < segs; i++) {
          const am = angStart + (i + 0.5) * step;
          const ca = Math.cos(am);
          const sa = Math.sin(am);

          // Check if this segment carries a rotation index mark
          let rel = (am - rotOffset) % (Math.PI * 2);
          if (rel < 0) rel += Math.PI * 2;
          const isMark = withMarker && (rel < 0.16 || Math.abs(rel - Math.PI) < 0.16);
          const faceRgb: [number, number, number] = isMark
            ? markerColor === "amber"
              ? [235, 168, 48]
              : [56, 189, 248]
            : rgb;

          // Outer cylindrical surface
          const tnOut = transformNormal(ca, sa, 0);
          if (alpha < 0.99 || tnOut.z > -0.18) {
            items.push({
              kind: "face",
              pts: [
                { sx: outB[i].sx, sy: outB[i].sy },
                { sx: outF[i].sx, sy: outF[i].sy },
                { sx: outF[i + 1].sx, sy: outF[i + 1].sy },
                { sx: outB[i + 1].sx, sy: outB[i + 1].sy },
              ],
              depth: (outB[i].depth + outF[i].depth + outF[i + 1].depth + outB[i + 1].depth) * 0.25,
              fill: shadeColor(faceRgb, tnOut.x, tnOut.y, tnOut.z, spec),
              alpha,
            });
          }

          // Inner cylindrical surface
          const tnIn = transformNormal(-ca, -sa, 0);
          if (alpha < 0.99 || tnIn.z > -0.18) {
            items.push({
              kind: "face",
              pts: [
                { sx: inB[i].sx, sy: inB[i].sy },
                { sx: inB[i + 1].sx, sy: inB[i + 1].sy },
                { sx: inF[i + 1].sx, sy: inF[i + 1].sy },
                { sx: inF[i].sx, sy: inF[i].sy },
              ],
              depth: (inB[i].depth + inB[i + 1].depth + inF[i + 1].depth + inF[i].depth) * 0.25,
              fill: shadeColor([faceRgb[0] * 0.84, faceRgb[1] * 0.86, faceRgb[2] * 0.9], tnIn.x, tnIn.y, tnIn.z, spec * 0.65),
              alpha,
            });
          }

          // Front annular face (+Z)
          if (nFront.z > -0.15) {
            items.push({
              kind: "face",
              pts: [
                { sx: inF[i].sx, sy: inF[i].sy },
                { sx: outF[i].sx, sy: outF[i].sy },
                { sx: outF[i + 1].sx, sy: outF[i + 1].sy },
                { sx: inF[i + 1].sx, sy: inF[i + 1].sy },
              ],
              depth: (inF[i].depth + outF[i].depth + outF[i + 1].depth + inF[i + 1].depth) * 0.25,
              fill: shadeColor(faceRgb, nFront.x, nFront.y, nFront.z, spec * 0.8),
              stroke: isMark ? "rgba(255,255,255,0.28)" : undefined,
              alpha,
            });
          }

          // Back annular face (-Z)
          if (nBack.z > -0.15) {
            items.push({
              kind: "face",
              pts: [
                { sx: inB[i].sx, sy: inB[i].sy },
                { sx: inB[i + 1].sx, sy: inB[i + 1].sy },
                { sx: outB[i + 1].sx, sy: outB[i + 1].sy },
                { sx: outB[i].sx, sy: outB[i].sy },
              ],
              depth: (inB[i].depth + inB[i + 1].depth + outB[i + 1].depth + outB[i].depth) * 0.25,
              fill: shadeColor(faceRgb, nBack.x, nBack.y, nBack.z, spec * 0.8),
              alpha,
            });
          }
        }

        // Section cut planes when cutaway is open
        if (span < Math.PI * 1.99) {
          const nS = transformNormal(Math.sin(angStart), -Math.cos(angStart), 0);
          items.push({
            kind: "face",
            pts: [
              { sx: inB[0].sx, sy: inB[0].sy },
              { sx: outB[0].sx, sy: outB[0].sy },
              { sx: outF[0].sx, sy: outF[0].sy },
              { sx: inF[0].sx, sy: inF[0].sy },
            ],
            depth: (inB[0].depth + outB[0].depth + outF[0].depth + inF[0].depth) * 0.25,
            fill: shadeColor(cutRgb, nS.x, nS.y, nS.z, 0.35),
            stroke: "rgba(255, 215, 165, 0.65)",
            lineWidth: 1,
          });

          const nE = transformNormal(-Math.sin(angEnd), Math.cos(angEnd), 0);
          items.push({
            kind: "face",
            pts: [
              { sx: inB[segs].sx, sy: inB[segs].sy },
              { sx: inF[segs].sx, sy: inF[segs].sy },
              { sx: outF[segs].sx, sy: outF[segs].sy },
              { sx: outB[segs].sx, sy: outB[segs].sy },
            ],
            depth: (inB[segs].depth + inF[segs].depth + outF[segs].depth + outB[segs].depth) * 0.25,
            fill: shadeColor(cutRgb, nE.x, nE.y, nE.z, 0.35),
            stroke: "rgba(255, 215, 165, 0.65)",
            lineWidth: 1,
          });
        }
      };

      // 1. Inner Ring (内圈: r = 44..61, Z = -21..+21)
      pushRingZ(
        -halfB,
        halfB,
        rBore,
        rInnerOuter,
        36,
        [152, 168, 192],
        [218, 128, 60],
        0.72,
        0,
        Math.PI * 2,
        innerRot,
        true,
        "cyan",
        1
      );

      // 2. Outer Ring (外圈: r = 87..104, Z = -21..+21; cutaway opens upper-right/front window -0.25..1.65 rad)
      const outerStart = p.cutaway ? 1.52 : 0;
      const outerEnd = p.cutaway ? Math.PI * 2 - 0.18 : Math.PI * 2;
      pushRingZ(
        -halfB,
        halfB,
        rOuterInner,
        rOuter,
        40,
        [118, 136, 164],
        [224, 130, 56],
        0.65,
        outerStart,
        outerEnd,
        outerRot,
        true,
        "amber",
        1
      );

      // 3. Stamped Wavy Ribbon Cage (冲压浪形保持架, brass/bronze alloy weaving smoothly around each ball!)
      // Front & back ribbon halves sit at z = ±(rBall * 0.52) around ball pockets and meet at z = ±2.5 between balls
      const cageSegs = p.Z * 8;
      const cageRIn = rPitch - 4.2;
      const cageROut = rPitch + 4.2;
      for (let side of [-1, 1]) {
        const ringIn: Projected[] = [];
        const ringOut: Projected[] = [];
        const zVals: number[] = [];

        for (let i = 0; i <= cageSegs; i++) {
          const a = animRef.current.cageAngle + (i / cageSegs) * Math.PI * 2;
          // Wave peaks at each ball center (k * 2pi/Z) and dips toward z=0 between balls!
          const ballPhase = (i / cageSegs) * p.Z * Math.PI * 2;
          const wave = 0.5 + 0.5 * Math.cos(ballPhase); // 1 at ball, 0 between balls
          const z = side * (2.6 + wave * 10.6);
          zVals.push(z);
          ringIn.push(project(Math.cos(a) * cageRIn, Math.sin(a) * cageRIn, z));
          ringOut.push(project(Math.cos(a) * cageROut, Math.sin(a) * cageROut, z));
        }

        for (let i = 0; i < cageSegs; i++) {
          const p0 = ringIn[i];
          const p1 = ringOut[i];
          const p2 = ringOut[i + 1];
          const p3 = ringIn[i + 1];
          const tn = transformNormal(0, 0, side);
          items.push({
            kind: "face",
            pts: [
              { sx: p0.sx, sy: p0.sy },
              { sx: p1.sx, sy: p1.sy },
              { sx: p2.sx, sy: p2.sy },
              { sx: p3.sx, sy: p3.sy },
            ],
            depth: (p0.depth + p1.depth + p2.depth + p3.depth) * 0.25,
            fill: shadeColor([212, 168, 86], tn.x, tn.y, tn.z, 0.55),
            stroke: "rgba(120, 82, 24, 0.45)",
            lineWidth: 0.7,
          });
        }
      }

      // 4. Chrome Steel Balls (Z spheres strictly on rPitch = 74, z = 0) + Stribeck Load Zone Coloring & Force Vectors
      for (let k = 0; k < p.Z; k++) {
        const theta = animRef.current.cageAngle + (k / p.Z) * Math.PI * 2;
        const bx = Math.cos(theta) * rPitch;
        const by = Math.sin(theta) * rPitch;
        const pr = project(bx, by, 0);
        const screenR = Math.max(4, (rBall * focal) / Math.max(70, pr.depth));

        // Bottom load zone: downward radial load Fr acts toward -Y (angle = -pi/2)
        // cos(psi) = -sin(theta) > 0 when ball is in lower half (by < 0)
        const cosPsi = Math.max(0, -Math.sin(theta));
        const loadRatio = Math.pow(cosPsi, 1.5); // 0..1 Stribeck normalized load

        items.push({
          kind: "ball",
          sx: pr.sx,
          sy: pr.sy,
          r: screenR,
          depth: pr.depth,
          loadRatio,
          spinAngle: animRef.current.ballSpin,
          orbitAngle: theta,
        });

        // Radial contact force arrows in bottom load zone
        if (p.showForces && !p.pureMode && loadRatio > 0.08) {
          const arrowLen = 14 + loadRatio * 30 * (0.65 + (p.radialLoadN / 12000) * 0.55);
          const aStart = project(Math.cos(theta) * (rOuter + 3), Math.sin(theta) * (rOuter + 3), 0);
          const aEnd = project(Math.cos(theta) * (rOuter + 3 + arrowLen), Math.sin(theta) * (rOuter + 3 + arrowLen), 0);
          const col = loadRatio > 0.65 ? "#f87171" : loadRatio > 0.3 ? "#fb923c" : "#facc15";
          items.push({
            kind: "arrow",
            x0: aStart.sx,
            y0: aStart.sy,
            x1: aEnd.sx,
            y1: aEnd.sy,
            depth: (aStart.depth + aEnd.depth) * 0.5 - 6,
            color: col,
            width: 1.8 + loadRatio * 1.4,
          });
        }
      }

      // 5. Optional ZZ Dust Shields (端面防尘盖: thin stainless steel shields seated strictly at z = ±17.5..±19.5, r = 63..88)
      if (p.dustShield) {
        const shieldStart = p.cutaway ? 1.52 : 0;
        const shieldEnd = p.cutaway ? Math.PI * 2 - 0.18 : Math.PI * 2;
        pushRingZ(
          halfB - 3.2,
          halfB - 1.2,
          rInnerOuter + 2.2,
          rOuterInner + 1.5,
          36,
          [178, 190, 206],
          [190, 140, 86],
          0.75,
          shieldStart,
          shieldEnd,
          outerRot,
          false,
          "amber",
          0.92
        );
        pushRingZ(
          -halfB + 1.2,
          -halfB + 3.2,
          rInnerOuter + 2.2,
          rOuterInner + 1.5,
          36,
          [178, 190, 206],
          [190, 140, 86],
          0.75,
          0,
          Math.PI * 2,
          outerRot,
          false,
          "amber",
          0.92
        );
      }

      // Painter's algorithm depth sort (farthest first)
      items.sort((a, b) => b.depth - a.depth);

      for (const item of items) {
        if (item.kind === "face") {
          if (item.alpha !== undefined && item.alpha < 1) ctx.globalAlpha = item.alpha;
          ctx.beginPath();
          ctx.moveTo(item.pts[0].sx, item.pts[0].sy);
          for (let i = 1; i < item.pts.length; i++) {
            ctx.lineTo(item.pts[i].sx, item.pts[i].sy);
          }
          ctx.closePath();
          ctx.fillStyle = item.fill;
          ctx.fill();
          if (item.stroke) {
            ctx.strokeStyle = item.stroke;
            ctx.lineWidth = item.lineWidth ?? 0.8;
            ctx.stroke();
          }
          if (item.alpha !== undefined && item.alpha < 1) ctx.globalAlpha = 1;
        } else if (item.kind === "ball") {
          // Thermal stress highlight in bottom load zone + glossy chrome finish
          const grad = ctx.createRadialGradient(
            item.sx - item.r * 0.34,
            item.sy - item.r * 0.36,
            item.r * 0.08,
            item.sx,
            item.sy,
            item.r
          );
          if (p.showForces && item.loadRatio > 0.08) {
            if (item.loadRatio > 0.65) {
              grad.addColorStop(0, "#fff5f5");
              grad.addColorStop(0.32, "#fca5a5");
              grad.addColorStop(0.68, "#ef4444");
              grad.addColorStop(1, "#7f1d1d");
            } else if (item.loadRatio > 0.3) {
              grad.addColorStop(0, "#fffbeb");
              grad.addColorStop(0.35, "#fdba74");
              grad.addColorStop(0.72, "#ea580c");
              grad.addColorStop(1, "#7c2d12");
            } else {
              grad.addColorStop(0, "#fefce8");
              grad.addColorStop(0.38, "#fde047");
              grad.addColorStop(0.75, "#ca8a04");
              grad.addColorStop(1, "#713f12");
            }
          } else {
            grad.addColorStop(0, "#ffffff");
            grad.addColorStop(0.34, "#e2e8f0");
            grad.addColorStop(0.74, "#64748b");
            grad.addColorStop(1, "#1e293b");
          }

          ctx.beginPath();
          ctx.arc(item.sx, item.sy, item.r, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.strokeStyle = "rgba(15, 23, 42, 0.55)";
          ctx.lineWidth = 0.8;
          ctx.stroke();

          // Spin indicator dot on ball surface so pure-rolling self-spin is clearly visible!
          const dotA = item.spinAngle + item.orbitAngle;
          const dx = Math.cos(dotA) * item.r * 0.52;
          const dy = -Math.sin(dotA) * item.r * 0.52;
          ctx.beginPath();
          ctx.arc(item.sx + dx, item.sy + dy, Math.max(1.4, item.r * 0.17), 0, Math.PI * 2);
          ctx.fillStyle = "rgba(15, 23, 42, 0.62)";
          ctx.fill();
        } else if (item.kind === "arrow") {
          ctx.strokeStyle = item.color;
          ctx.lineWidth = item.width;
          ctx.beginPath();
          ctx.moveTo(item.x0, item.y0);
          ctx.lineTo(item.x1, item.y1);
          ctx.stroke();

          const ang = Math.atan2(item.y1 - item.y0, item.x1 - item.x0);
          const head = 7.5;
          ctx.fillStyle = item.color;
          ctx.beginPath();
          ctx.moveTo(item.x1, item.y1);
          ctx.lineTo(item.x1 - Math.cos(ang - 0.45) * head, item.y1 - Math.sin(ang - 0.45) * head);
          ctx.lineTo(item.x1 - Math.cos(ang + 0.45) * head, item.y1 - Math.sin(ang + 0.45) * head);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Main downward radial load Fr arrow at top of inner ring (when showForces & not pureMode)
      if (p.showForces && !p.pureMode) {
        const fTop = project(0, 32, 0);
        const fBot = project(0, -14, 0);
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(fTop.sx, fTop.sy);
        ctx.lineTo(fBot.sx, fBot.sy);
        ctx.stroke();

        const ang = Math.atan2(fBot.sy - fTop.sy, fBot.sx - fTop.sx);
        ctx.fillStyle = "#f43f5e";
        ctx.beginPath();
        ctx.moveTo(fBot.sx, fBot.sy);
        ctx.lineTo(fBot.sx - Math.cos(ang - 0.45) * 11, fBot.sy - Math.sin(ang - 0.45) * 11);
        ctx.lineTo(fBot.sx - Math.cos(ang + 0.45) * 11, fBot.sy - Math.sin(ang + 0.45) * 11);
        ctx.closePath();
        ctx.fill();

        ctx.font = "700 12px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillStyle = "#fda4af";
        ctx.textBaseline = "middle";
        ctx.fillText(`Fr = ${p.radialLoadN} N`, fTop.sx + 8, fTop.sy + 4);
      }

      // 6. Optional 3D Engineering Callouts
      if (p.showLabels && !p.pureMode) {
        const drawCallout = (wx: number, wy: number, wz: number, dx: number, dy: number, text: string, color: string) => {
          const a = project(wx, wy, wz);
          const lx = clamp(a.sx + dx, 12, cssW - 150);
          const ly = clamp(a.sy + dy, 20, cssH - 20);

          ctx.strokeStyle = color;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(a.sx, a.sy);
          ctx.lineTo(lx, ly);
          ctx.stroke();

          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(a.sx, a.sy, 3.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
          const tw = ctx.measureText(text).width;
          const pad = 8;
          const boxH = 22;
          ctx.fillStyle = "rgba(11, 17, 28, 0.86)";
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(lx - 2, ly - boxH / 2, tw + pad * 2, boxH, 6);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = "#f1f5f9";
          ctx.textBaseline = "middle";
          ctx.fillText(text, lx + pad - 2, ly);
        };

        drawCallout(-74, 68, 12, -110, -34, p.driveMode === "outer" ? "外圈（主动旋转）" : "外圈（固定支承）", "#fbbf24");
        drawCallout(-42, 34, 18, -116, 12, p.driveMode === "inner" ? "内圈（主动旋转）" : "内圈（固定轴颈）", "#38bdf8");
        drawCallout(58, 46, 8, 38, -32, "冲压浪形保持架 (ωc)", "#eab308");
        drawCallout(68, -28, 0, 44, 16, "底部承载区钢球 (Qmax)", "#f87171");
        if (p.dustShield) {
          drawCallout(-54, -54, halfB - 2, -120, 28, "ZZ 端面防尘盖", "#cbd5e1");
        }
      }

      // Bottom-left compact hint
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

  const handleRpmChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setRpm(Number(e.target.value));
  }, []);

  const handleLoadChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setRadialLoadN(Number(e.target.value));
  }, []);

  return (
    <Page
      title="深沟球滚动轴承 · 3D 动态交互实验台"
      summary="严格同心零穿模 3D 立体装配：切换内/外圈固定与旋转，实时观察冲压浪形保持架公转 ωc、钢球纯滚动自转及底部承载区 Stribeck 受力分布。"
      width="wide"
      lang="zh-Hans"
    >
      {/* 1. 3D Interactive Viewport */}
      <Section
        heading="3D 实体装配与纯滚动运动演示"
        caption={`运转模式：${driveMode === "inner" ? "外圈固定 · 内圈旋转" : "内圈固定 · 外圈旋转"} · 钢球数 Z = ${Z} · 径向载荷 Fr = ${radialLoadN} N`}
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
              { value: "front", label: "端面正视" },
              { value: "section", label: "轴向剖视" },
              { value: "side", label: "侧视视角" },
            ]}
          />
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
            <Toggle label="外圈半剖" value={cutaway} onChange={setCutaway} />
            <Toggle label="端面防尘盖" value={dustShield} onChange={setDustShield} />
            <Toggle label="受力分布" value={showForces} onChange={setShowForces} />
            <Toggle label="3D 标注" value={showLabels} onChange={setShowLabels} />
            <Toggle label="纯净模式" value={pureMode} onChange={setPureMode} />
          </div>
        </div>

        <div
          style={{
            position: "relative",
            width: "100%",
            height: 460,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            background: "#070b14",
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

      {/* 2. Kinematics & Load Controls */}
      <Section heading="运转模式与工况参数调节">
        <div style={{ marginBottom: 14 }}>
          <Segmented<DriveMode>
            value={driveMode}
            onChange={setDriveMode}
            options={[
              { value: "inner", label: "外圈固定 · 内圈旋转（常见电机/主轴）" },
              { value: "outer", label: "内圈固定 · 外圈旋转（常见滑轮/轮毂）" },
            ]}
          />
        </div>

        <Grid columns={3}>
          <Select<string>
            label="钢球数量 Z"
            value={ballCountStr}
            onChange={setBallCountStr}
            options={BALL_COUNT_OPTIONS}
          />

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>{driveMode === "inner" ? "内圈转速 nᵢ" : "外圈转速 nₒ"}</span>
              <strong style={{ color: theme.text.primary }}>{rpm} rpm</strong>
            </div>
            <input
              type="range"
              min={-600}
              max={600}
              step={20}
              value={rpm}
              onChange={handleRpmChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>径向载荷 Fr</span>
              <strong style={{ color: theme.text.primary }}>{radialLoadN} N</strong>
            </div>
            <input
              type="range"
              min={500}
              max={12000}
              step={250}
              value={radialLoadN}
              onChange={handleLoadChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>
        </Grid>
      </Section>

      {/* 3. Real-time Kinematics & Bearing Life */}
      <Section heading="纯滚动运动学与承载寿命计算">
        <Text>
          在无打滑纯滚动条件下，钢球中心公转速度即保持架转速 ωc，始终慢于主动圈转速（内圈转时约 0.39 倍，外圈转时约 0.61 倍）；钢球自身则以更高转速反向/同向自转。
        </Text>
        <Metrics
          metrics={[
            {
              value: `${engineering.cageRpm.toFixed(1)} rpm`,
              label: "保持架公转转速 nc",
              detail: `传动比 nc/n = ${engineering.cageRatio.toFixed(3)}`,
            },
            {
              value: `${engineering.ballSpinRpm.toFixed(0)} rpm`,
              label: "钢球自转转速 nb",
              detail: "相对保持架纯滚动自转",
            },
            {
              value: `${Math.round(engineering.qMaxN)} N`,
              label: "底部最大单球载荷 Qmax",
              detail: "Stribeck 公式 4.37·Fr / Z",
              tone: engineering.qMaxN > 3500 ? "warning" : undefined,
            },
            {
              value:
                !Number.isFinite(engineering.l10Hours)
                  ? "∞"
                  : engineering.l10Hours > 100000
                  ? ">10 万 h"
                  : `${Math.round(engineering.l10Hours)} h`,
              label: "基本额定寿命 L10h",
              detail: `L10 = ${engineering.l10Million.toFixed(1)}×10⁶ 转`,
              tone: engineering.l10Hours < 5000 ? "danger" : "success",
            },
          ]}
        />

        <Callout lead="为什么只有下半圈的钢球在受力？" tone="info">
          径向载荷 Fr 向下作用在轴承上时，只有处于底部承载区（−90° ~ +90°）内的滚动体受压变形并分担载荷，其中正下方 0° 位置的钢球承受最大接触力 Qmax ≈ 4.37·Fr / Z；上半圈钢球处于非承载区，几乎不受径向压应力。
        </Callout>
      </Section>

      <Divider />

      {/* 4. Stribeck Load Curve & Characteristic Frequencies */}
      <Section heading="底部承载区 Stribeck 载荷分布与特征频率">
        <Grid columns={2}>
          <LineChart
            points={loadCurvePoints}
            ceiling={Math.max(2000, Math.ceil(engineering.qMaxN / 500) * 500 + 500)}
            floor={0}
            unit=" N"
            labels={["单颗钢球径向接触力 Q(ψ)"]}
          />
          <Table
            columns={["参数 / 特征频率", "当前数值", "工程意义"]}
            rows={[
              ["节圆直径 Dm / 球径 Dw", `${Dm} mm / ${Dw} mm`, "6208 深沟球典型几何比例"],
              ["保持架特征频率 FTF", `${engineering.ftfHz.toFixed(2)} Hz`, "保持架每秒公转圈数"],
              ["外圈通过频率 BPFO", `${engineering.bpfoHz.toFixed(2)} Hz`, "钢球每秒滚过外圈某点次数"],
              ["内圈通过频率 BPFI", `${engineering.bpfiHz.toFixed(2)} Hz`, "钢球每秒滚过内圈某点次数"],
              ["额定动载荷 C（估算）", `${Math.round(engineering.dynamicC)} N`, "随钢球数 Z^(2/3) 提升"],
            ]}
          />
        </Grid>
      </Section>
    </Page>
  );
}
