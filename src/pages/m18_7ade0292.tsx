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
// 螺旋千斤顶 (Trapezoidal Screw Jack) 3D 动态交互实验台
// 严格同心零穿模 + 螺杆/螺母 1:1 梯形牙啮合 + 自锁判据 (λ ≤ φv) 实时测试
// ============================================================================

type ViewPreset = "iso" | "section" | "mesh" | "top";
type MotionMode = "lift" | "lower" | "pause" | "release";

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
  iso: { yaw: 0.52, pitch: 0.28, zoom: 1.0 },
  section: { yaw: 0.0, pitch: 0.08, zoom: 1.12 },
  mesh: { yaw: 0.14, pitch: 0.05, zoom: 1.72 },
  top: { yaw: 0.35, pitch: 1.24, zoom: 0.96 },
};

const D2_OPTIONS = [
  { value: "28", label: "d₂ = 28 mm (Tr32 轻型)" },
  { value: "36", label: "d₂ = 36 mm (Tr40 标准)" },
  { value: "44", label: "d₂ = 44 mm (Tr48 中载)" },
  { value: "52", label: "d₂ = 52 mm (Tr56 重载)" },
];

const LEAD_OPTIONS = [
  { value: "4", label: "Ph = 4 mm（细牙强自锁）" },
  { value: "6", label: "Ph = 6 mm（标准单线）" },
  { value: "8", label: "Ph = 8 mm（标准中载）" },
  { value: "12", label: "Ph = 12 mm（大导程双线）" },
  { value: "18", label: "Ph = 18 mm（超大导程）" },
  { value: "24", label: "Ph = 24 mm（高速非自锁测试）" },
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function shadeColor(baseRgb: [number, number, number], nx: number, ny: number, nz: number, specStrength = 0.45): string {
  const lx = 0.46;
  const ly = 0.72;
  const lz = 0.52;
  const len = Math.hypot(nx, ny, nz) || 1;
  const ux = nx / len;
  const uy = ny / len;
  const uz = nz / len;

  const ndl = Math.max(0, ux * lx + uy * ly + uz * lz);
  const rim = Math.max(0, -(ux * 0.48 + uy * 0.32 - uz * 0.82)) * 0.22;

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
  const [d2Str, setD2Str] = useState<string>("36");
  const [leadStr, setLeadStr] = useState<string>("6");
  const [mu, setMu] = useState<number>(0.10); // Steel screw on bronze nut
  const [loadKn, setLoadKn] = useState<number>(20); // Axial load F (kN)
  const [leverMm, setLeverMm] = useState<number>(400); // Handle arm length L (mm)

  // Interactive controls
  const [motionMode, setMotionMode] = useState<MotionMode>("lift");
  const [cutaway, setCutaway] = useState<boolean>(true);
  const [showForces, setShowForces] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [liftHeightMm, setLiftHeightMm] = useState<number>(26);

  const d2 = Number(d2Str);
  const lead = Number(leadStr);
  const loadN = loadKn * 1000;

  // Exact Trapezoidal Thread (30° thread angle => half angle beta = 15°) Mechanics
  const calc = useMemo(() => {
    const betaRad = (15 * Math.PI) / 180;
    const muV = mu / Math.cos(betaRad); // Equivalent friction coefficient for 30° trapezoidal thread
    const phiVRad = Math.atan(muV);
    const phiVDeg = (phiVRad * 180) / Math.PI;

    const lambdaRad = Math.atan(lead / (Math.PI * d2));
    const lambdaDeg = (lambdaRad * 180) / Math.PI;

    const isSelfLocking = lambdaDeg <= phiVDeg;
    const safetyMarginDeg = phiVDeg - lambdaDeg;

    // Thread torque T1 = F * (d2/2) * tan(lambda + phi_v)  [N*m]
    const t1Nm = loadN * (d2 / 2000) * Math.tan(lambdaRad + phiVRad);
    // Swivel cap thrust bearing friction torque T2 = F * mu_c * r_c  [N*m]
    const muCap = 0.08;
    const rCapM = (d2 * 0.65) / 1000;
    const t2Nm = loadN * muCap * rCapM;
    const totalTorqueNm = t1Nm + t2Nm;

    // Required tangential hand force F_h = T / L  [N]
    const handForceN = totalTorqueNm / (leverMm / 1000);
    const mechAdvantage = loadN / Math.max(1, handForceN);

    // Thread efficiency eta = tan(lambda) / tan(lambda + phi_v)
    const threadEff = (Math.tan(lambdaRad) / Math.tan(lambdaRad + phiVRad)) * 100;
    // Overall efficiency including thrust cap
    const idealWorkPerRev = loadN * (lead / 1000);
    const actualWorkPerRev = totalTorqueNm * 2 * Math.PI;
    const overallEff = (idealWorkPerRev / Math.max(0.001, actualWorkPerRev)) * 100;

    return {
      muV,
      phiVDeg,
      lambdaDeg,
      isSelfLocking,
      safetyMarginDeg,
      t1Nm,
      t2Nm,
      totalTorqueNm,
      handForceN,
      mechAdvantage,
      threadEff,
      overallEff,
    };
  }, [d2, lead, mu, loadN, leverMm]);

  // Efficiency vs Lead Angle curve showing the 50% self-locking barrier
  const effCurve = useMemo(() => {
    const betaRad = (15 * Math.PI) / 180;
    const phiVRad = Math.atan(mu / Math.cos(betaRad));
    const angles = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 18, 22];
    const points = angles.map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const eta = (Math.tan(rad) / Math.tan(rad + phiVRad)) * 100;
      return { label: `${deg}°`, value: Number(eta.toFixed(1)) };
    });
    return points;
  }, [mu]);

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
    theta: number; // screw rotation angle (rad), 0..maxTheta
    lastTime: number;
    uiTick: number;
    autoDir: number;
  }>({
    theta: Math.PI * 5.2, // start partially raised
    lastTime: 0,
    uiTick: 0,
    autoDir: 1,
  });

  const paramsRef = useRef({
    d2,
    lead,
    motionMode,
    cutaway,
    showForces,
    showLabels,
    pureMode,
    isSelfLocking: calc.isSelfLocking,
    loadKn,
    handForceN: calc.handForceN,
  });
  paramsRef.current = {
    d2,
    lead,
    motionMode,
    cutaway,
    showForces,
    showLabels,
    pureMode,
    isSelfLocking: calc.isSelfLocking,
    loadKn,
    handForceN: calc.handForceN,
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
        camRef.current.targetZoom = clamp(camRef.current.targetZoom * (dist / d.lastPinchDist), 0.62, 2.3);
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
    camRef.current.targetPitch = clamp(camRef.current.targetPitch + dy * sens, -0.45, 1.32);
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
    camRef.current.targetZoom = clamp(camRef.current.targetZoom * factor, 0.62, 2.3);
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
        cam.targetPitch = clamp(cam.targetPitch + cam.velPitch, -0.45, 1.32);
        cam.velYaw *= 0.88;
        cam.velPitch *= 0.88;
        if (Math.abs(cam.velYaw) < 0.0002) cam.velYaw = 0;
        if (Math.abs(cam.velPitch) < 0.0002) cam.velPitch = 0;
      }
      const smooth = 1 - Math.exp(-dt * 12);
      cam.yaw += (cam.targetYaw - cam.yaw) * smooth;
      cam.pitch += (cam.targetPitch - cam.pitch) * smooth;
      cam.zoom += (cam.targetZoom - cam.zoom) * smooth;

      // Visual pitch P_vis and stroke limits (0..58 visual units)
      const pVis = clamp(6.5 + (p.lead - 4) * 0.34, 6.5, 13.5);
      const maxLiftVis = 54;
      const maxTheta = (maxLiftVis / pVis) * Math.PI * 2;

      // Advance jack elevation according to motion mode
      const crankOmega = 2.1; // rad/s
      if (p.motionMode === "lift") {
        animRef.current.theta += crankOmega * dt * animRef.current.autoDir;
        if (animRef.current.theta >= maxTheta) {
          animRef.current.theta = maxTheta;
          animRef.current.autoDir = -1;
        } else if (animRef.current.theta <= 0.4) {
          animRef.current.theta = 0.4;
          animRef.current.autoDir = 1;
        }
      } else if (p.motionMode === "lower") {
        animRef.current.theta = Math.max(0, animRef.current.theta - crankOmega * dt);
      } else if (p.motionMode === "release") {
        // Self-locking test: holds rock-solid if self-locking; back-drives down if NOT self-locking!
        if (!p.isSelfLocking && animRef.current.theta > 0) {
          animRef.current.theta = Math.max(0, animRef.current.theta - 3.6 * dt);
        }
      }

      const liftVis = clamp((animRef.current.theta / (2 * Math.PI)) * pVis, 0, maxLiftVis);
      const realLiftMm = (animRef.current.theta / (2 * Math.PI)) * p.lead;

      if (now - animRef.current.uiTick > 100) {
        animRef.current.uiTick = now;
        setLiftHeightMm(Number(realLiftMm.toFixed(1)));
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Studio workshop background
      const bg = ctx.createLinearGradient(0, 0, 0, cssH);
      bg.addColorStop(0, "#0b1220");
      bg.addColorStop(0.6, "#111b2e");
      bg.addColorStop(1, "#080d17");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // Projection setup (Vertical Y-axis up, ground floor at y = -112)
      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);
      const focal = Math.min(cssW, cssH) * 1.48 * cam.zoom;
      const camDist = 470;
      const cx = cssW * 0.5;
      const cy = cssH * 0.56;

      const project = (x: number, y: number, z: number): Projected => {
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;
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

      // Subtle floor grid at y = -112
      const floorY = -112;
      ctx.strokeStyle = "rgba(148, 178, 224, 0.11)";
      ctx.lineWidth = 1;
      for (let gx = -160; gx <= 160; gx += 32) {
        const a = project(gx, floorY, -130);
        const b = project(gx, floorY, 130);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }
      for (let gz = -128; gz <= 128; gz += 32) {
        const a = project(-160, floorY, gz);
        const b = project(160, floorY, gz);
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      }

      const items: Face3D[] = [];

      // Helper: vertical hollow frustum/cylinder along Y-axis (supports cutaway!)
      const pushHollowFrustumY = (
        y0: number,
        y1: number,
        rIn0: number,
        rIn1: number,
        rOut0: number,
        rOut1: number,
        segs: number,
        rgb: [number, number, number],
        cutRgb: [number, number, number],
        spec: number,
        angStart: number,
        angEnd: number
      ) => {
        const span = angEnd - angStart;
        const step = span / segs;
        const outB: Projected[] = [];
        const outT: Projected[] = [];
        const inB: Projected[] = [];
        const inT: Projected[] = [];

        for (let i = 0; i <= segs; i++) {
          const a = angStart + i * step;
          const sa = Math.sin(a);
          const ca = Math.cos(a);
          outB.push(project(sa * rOut0, y0, ca * rOut0));
          outT.push(project(sa * rOut1, y1, ca * rOut1));
          inB.push(project(sa * rIn0, y0, ca * rIn0));
          inT.push(project(sa * rIn1, y1, ca * rIn1));
        }

        const nTop = transformNormal(0, 1, 0);
        const nBot = transformNormal(0, -1, 0);
        const slopeOut = (rOut0 - rOut1) / Math.max(1, y1 - y0);

        for (let i = 0; i < segs; i++) {
          const am = angStart + (i + 0.5) * step;
          const sa = Math.sin(am);
          const ca = Math.cos(am);

          // Outer wall
          const tnOut = transformNormal(sa, slopeOut, ca);
          if (tnOut.z > -0.18) {
            items.push({
              kind: "face",
              pts: [
                { sx: outB[i].sx, sy: outB[i].sy },
                { sx: outB[i + 1].sx, sy: outB[i + 1].sy },
                { sx: outT[i + 1].sx, sy: outT[i + 1].sy },
                { sx: outT[i].sx, sy: outT[i].sy },
              ],
              depth: (outB[i].depth + outB[i + 1].depth + outT[i + 1].depth + outT[i].depth) * 0.25,
              fill: shadeColor(rgb, tnOut.x, tnOut.y, tnOut.z, spec),
            });
          }

          // Inner wall (visible when cutaway is open)
          if (rIn0 > 0.5 && span < Math.PI * 1.99) {
            const tnIn = transformNormal(-sa, 0, -ca);
            if (tnIn.z > -0.18) {
              items.push({
                kind: "face",
                pts: [
                  { sx: inB[i].sx, sy: inB[i].sy },
                  { sx: inT[i].sx, sy: inT[i].sy },
                  { sx: inT[i + 1].sx, sy: inT[i + 1].sy },
                  { sx: inB[i + 1].sx, sy: inB[i + 1].sy },
                ],
                depth: (inB[i].depth + inT[i].depth + inT[i + 1].depth + inB[i + 1].depth) * 0.25,
                fill: shadeColor([rgb[0] * 0.72, rgb[1] * 0.74, rgb[2] * 0.78], tnIn.x, tnIn.y, tnIn.z, spec * 0.4),
              });
            }
          }

          // Top annular rim
          if (nTop.z > -0.15) {
            items.push({
              kind: "face",
              pts: [
                { sx: inT[i].sx, sy: inT[i].sy },
                { sx: outT[i].sx, sy: outT[i].sy },
                { sx: outT[i + 1].sx, sy: outT[i + 1].sy },
                { sx: inT[i + 1].sx, sy: inT[i + 1].sy },
              ],
              depth: (inT[i].depth + outT[i].depth + outT[i + 1].depth + inT[i + 1].depth) * 0.25,
              fill: shadeColor(rgb, nTop.x, nTop.y, nTop.z, spec * 0.75),
            });
          }

          // Bottom annular rim
          if (nBot.z > -0.15) {
            items.push({
              kind: "face",
              pts: [
                { sx: inB[i].sx, sy: inB[i].sy },
                { sx: inB[i + 1].sx, sy: inB[i + 1].sy },
                { sx: outB[i + 1].sx, sy: outB[i + 1].sy },
                { sx: outB[i].sx, sy: outB[i].sy },
              ],
              depth: (inB[i].depth + inB[i + 1].depth + outB[i + 1].depth + outB[i].depth) * 0.25,
              fill: shadeColor(rgb, nBot.x, nBot.y, nBot.z, spec * 0.6),
            });
          }
        }

        // Section cut planes
        if (span < Math.PI * 1.99) {
          const nS = transformNormal(-Math.cos(angStart), 0, Math.sin(angStart));
          items.push({
            kind: "face",
            pts: [
              { sx: inB[0].sx, sy: inB[0].sy },
              { sx: outB[0].sx, sy: outB[0].sy },
              { sx: outT[0].sx, sy: outT[0].sy },
              { sx: inT[0].sx, sy: inT[0].sy },
            ],
            depth: (inB[0].depth + outB[0].depth + outT[0].depth + inT[0].depth) * 0.25,
            fill: shadeColor(cutRgb, nS.x, nS.y, nS.z, 0.35),
            stroke: "rgba(255, 220, 175, 0.55)",
            lineWidth: 0.9,
          });

          const nE = transformNormal(Math.cos(angEnd), 0, -Math.sin(angEnd));
          items.push({
            kind: "face",
            pts: [
              { sx: inB[segs].sx, sy: inB[segs].sy },
              { sx: inT[segs].sx, sy: inT[segs].sy },
              { sx: outT[segs].sx, sy: outT[segs].sy },
              { sx: outB[segs].sx, sy: outB[segs].sy },
            ],
            depth: (inB[segs].depth + inT[segs].depth + outT[segs].depth + outB[segs].depth) * 0.25,
            fill: shadeColor(cutRgb, nE.x, nE.y, nE.z, 0.35),
            stroke: "rgba(255, 220, 175, 0.55)",
            lineWidth: 0.9,
          });
        }
      };

      // Helper: solid cylinder along arbitrary horizontal direction (for rotating lever bar)
      const pushLeverBar = (
        yCenter: number,
        angle: number,
        rStart: number,
        rEnd: number,
        barR: number,
        rgb: [number, number, number]
      ) => {
        const dirX = Math.sin(angle);
        const dirZ = Math.cos(angle);
        const perpX = Math.cos(angle);
        const perpZ = -Math.sin(angle);
        const segs = 12;
        const ring0: Projected[] = [];
        const ring1: Projected[] = [];
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          const ox = perpX * ca * barR;
          const oy = sa * barR;
          const oz = perpZ * ca * barR;
          ring0.push(project(dirX * rStart + ox, yCenter + oy, dirZ * rStart + oz));
          ring1.push(project(dirX * rEnd + ox, yCenter + oy, dirZ * rEnd + oz));
        }

        for (let i = 0; i < segs; i++) {
          const am = ((i + 0.5) / segs) * Math.PI * 2;
          const nx = perpX * Math.cos(am);
          const ny = Math.sin(am);
          const nz = perpZ * Math.cos(am);
          const tn = transformNormal(nx, ny, nz);
          if (tn.z < -0.18) continue;
          items.push({
            kind: "face",
            pts: [
              { sx: ring0[i].sx, sy: ring0[i].sy },
              { sx: ring1[i].sx, sy: ring1[i].sy },
              { sx: ring1[i + 1].sx, sy: ring1[i + 1].sy },
              { sx: ring0[i + 1].sx, sy: ring0[i + 1].sy },
            ],
            depth: (ring0[i].depth + ring1[i].depth + ring1[i + 1].depth + ring0[i + 1].depth) * 0.25,
            fill: shadeColor(rgb, tn.x, tn.y, tn.z, 0.72),
          });
        }
        // End cap
        const tnEnd = transformNormal(dirX, 0, dirZ);
        if (tnEnd.z > -0.1) {
          items.push({
            kind: "face",
            pts: ring1.map((pt) => ({ sx: pt.sx, sy: pt.sy })),
            depth: ring1[0].depth,
            fill: shadeColor(rgb, tnEnd.x, tnEnd.y, tnEnd.z, 0.65),
          });
        }
      };

      // ======================================================================
      // STRICT CONCENTRIC & AXIAL LAYERED DIMENSIONS (ZERO CLIPPING!)
      // ======================================================================
      const rRoot = 12 + (p.d2 - 28) * 0.22;    // Screw root radius (12..17.3)
      const rCrest = rRoot + 4.8;               // Screw thread crest radius
      const rNutRoot = rCrest + 1.4;            // Nut thread root (clearance outside screw crest)
      const rNutOuter = rNutRoot + 13;          // Bronze nut outer barrel
      const rFlange = rNutOuter + 8;            // Nut flange collar
      const rCavity = rCrest + 4.5;             // Hollow cavity inside cast-iron base (ample clearance for screw!)

      // Cutaway window: remove front quadrant (-0.65..+0.95 rad around +Z) when cutaway is ON
      const cutStart = p.cutaway ? 0.92 : 0;
      const cutEnd = p.cutaway ? Math.PI * 2 - 0.65 : Math.PI * 2;

      // 1. Cast-Iron Base (铸铁底座: y = -112 .. -6)
      // Wide foot pad (y = -112..-96)
      pushHollowFrustumY(floorY, -96, rCavity, rCavity, 74, 68, 28, [58, 70, 88], [156, 98, 62], 0.28, cutStart, cutEnd);
      // Conical housing body (y = -96..-6)
      pushHollowFrustumY(-96, -6, rCavity, rCavity, 58, rNutOuter + 4, 28, [66, 80, 100], [164, 104, 66], 0.32, cutStart, cutEnd);

      // 2. Bronze Fixed Nut Sleeve (青铜固定螺母套: y = -6 .. +34)
      const nutY0 = -6;
      const nutY1 = 34;
      pushHollowFrustumY(nutY0, nutY1 - 8, rNutRoot, rNutRoot, rNutOuter, rNutOuter, 28, [196, 152, 74], [228, 178, 92], 0.62, cutStart, cutEnd);
      // Top nut flange collar seated on base (y = 26..34)
      pushHollowFrustumY(nutY1 - 8, nutY1, rNutRoot, rNutRoot, rFlange, rFlange, 28, [208, 164, 84], [234, 188, 102], 0.65, cutStart, cutEnd);

      // 3. Explicit 1:1 Internal Trapezoidal Thread Teeth inside the Bronze Nut (visible in cutaway!)
      // Nut internal tooth peaks sit strictly between screw thread ridges (phase-offset by half pitch = +0.5 * pVis!)
      if (p.cutaway) {
        const nutToothSegs = 16;
        const nutStep = (cutEnd - cutStart) / nutToothSegs;
        for (let yTooth = nutY0 + pVis * 0.5; yTooth <= nutY1 - pVis * 0.35; yTooth += pVis) {
          const toothHalfH = pVis * 0.20;
          for (let i = 0; i < nutToothSegs; i++) {
            const a0 = cutStart + i * nutStep;
            const a1 = cutStart + (i + 1) * nutStep;
            const am = (a0 + a1) * 0.5;
            // Helical phase matches screw's exact right-hand helix + 0.5*pVis offset => ZERO CLIPPING!
            const y0L = yTooth + (a0 / (Math.PI * 2)) * pVis - pVis * 0.5;
            const y1L = yTooth + (a1 / (Math.PI * 2)) * pVis - pVis * 0.5;
            if (y0L < nutY0 + 1 || y1L > nutY1 - 1) continue;

            const tnIn = transformNormal(-Math.sin(am), 0, -Math.cos(am));
            if (tnIn.z < -0.15) continue;

            const rToothTip = rRoot + 1.2; // Strictly outside rRoot with radial clearance
            const p0 = project(Math.sin(a0) * rToothTip, y0L - toothHalfH, Math.cos(a0) * rToothTip);
            const p1 = project(Math.sin(a1) * rToothTip, y1L - toothHalfH, Math.cos(a1) * rToothTip);
            const p2 = project(Math.sin(a1) * rToothTip, y1L + toothHalfH, Math.cos(a1) * rToothTip);
            const p3 = project(Math.sin(a0) * rToothTip, y0L + toothHalfH, Math.cos(a0) * rToothTip);

            items.push({
              kind: "face",
              pts: [
                { sx: p0.sx, sy: p0.sy },
                { sx: p1.sx, sy: p1.sy },
                { sx: p2.sx, sy: p2.sy },
                { sx: p3.sx, sy: p3.sy },
              ],
              depth: (p0.depth + p1.depth + p2.depth + p3.depth) * 0.25,
              fill: shadeColor([178, 134, 58], tnIn.x, tnIn.y, tnIn.z, 0.55),
              stroke: "rgba(92, 62, 18, 0.45)",
              lineWidth: 0.6,
            });
          }
        }
      }

      // 4. Hardened Steel Screw Core Shaft (梯形螺纹螺杆芯轴: y = -88 + liftVis .. +50 + liftVis)
      const screwY0 = -88 + liftVis;
      const screwY1 = 50 + liftVis;
      pushHollowFrustumY(screwY0, screwY1, 0, 0, rRoot, rRoot, 22, [156, 172, 194], [156, 172, 194], 0.7, 0, Math.PI * 2);

      // 5. External Trapezoidal Helical Thread Ridges (1:1 locked to nut grooves as screw turns and rises!)
      // Because a rotating right-hand helix at fixed world angle a stays at y = yBase + k*pVis + (a/2pi)*pVis,
      // the external thread ridge ALWAYS rides cleanly in the exact center of the nut's internal groove!
      const helixSegsPerTurn = 16;
      const dA = (Math.PI * 2) / helixSegsPerTurn;
      const ridgeHalfH = pVis * 0.21;
      const startTurn = Math.floor((screwY0 - nutY0) / pVis);
      const endTurn = Math.ceil((screwY1 - nutY0) / pVis);

      for (let turn = startTurn; turn <= endTurn; turn++) {
        for (let s = 0; s < helixSegsPerTurn; s++) {
          const a0 = s * dA;
          const a1 = (s + 1) * dA;
          const am = (a0 + a1) * 0.5;
          const y0 = nutY0 + (turn + s / helixSegsPerTurn) * pVis;
          const y1 = nutY0 + (turn + (s + 1) / helixSegsPerTurn) * pVis;
          if (y0 < screwY0 + 2 || y1 > screwY1 - 2) continue;

          const tn = transformNormal(Math.sin(am), 0.12, Math.cos(am));
          if (tn.z < -0.18) continue;

          const q0 = project(Math.sin(a0) * rCrest, y0 - ridgeHalfH, Math.cos(a0) * rCrest);
          const q1 = project(Math.sin(a1) * rCrest, y1 - ridgeHalfH, Math.cos(a1) * rCrest);
          const q2 = project(Math.sin(a1) * rCrest, y1 + ridgeHalfH, Math.cos(a1) * rCrest);
          const q3 = project(Math.sin(a0) * rCrest, y0 + ridgeHalfH, Math.cos(a0) * rCrest);

          items.push({
            kind: "face",
            pts: [
              { sx: q0.sx, sy: q0.sy },
              { sx: q1.sx, sy: q1.sy },
              { sx: q2.sx, sy: q2.sy },
              { sx: q3.sx, sy: q3.sy },
            ],
            depth: (q0.depth + q1.depth + q2.depth + q3.depth) * 0.25,
            fill: shadeColor([206, 218, 234], tn.x, tn.y, tn.z, 0.82),
            stroke: "rgba(30, 41, 59, 0.35)",
            lineWidth: 0.55,
          });
        }
      }

      // 6. Rotating Cylindrical Jack Head (螺杆头部: y = screwY1 .. screwY1 + 26)
      const headY0 = screwY1;
      const headY1 = screwY1 + 26;
      const rHead = rCrest + 5.5;
      pushHollowFrustumY(headY0, headY1, 0, 0, rHead, rHead, 22, [96, 128, 174], [96, 128, 174], 0.62, 0, Math.PI * 2);

      // 7. Steel Lever Handle Bar passing through Jack Head (摇臂手柄, rotates with animRef.current.theta!)
      const handleY = (headY0 + headY1) * 0.5;
      const handleAngle = animRef.current.theta;
      // Short back stub + long crank lever arm with knurled grip
      pushLeverBar(handleY, handleAngle + Math.PI, rHead - 2, rHead + 18, 5.2, [190, 204, 220]);
      pushLeverBar(handleY, handleAngle, rHead - 2, 108, 5.2, [196, 210, 228]);
      pushLeverBar(handleY, handleAngle, 108, 134, 6.8, [226, 134, 52]); // Knurled orange/amber handle grip

      // 8. Brass Thrust Washer + Non-Rotating Top Load Saddle (止推垫片 + 防转顶托盘)
      const capY0 = headY1;
      pushHollowFrustumY(capY0, capY0 + 4, 0, 0, rHead * 0.85, rHead * 0.85, 20, [212, 168, 78], [212, 168, 78], 0.65, 0, Math.PI * 2);
      pushHollowFrustumY(capY0 + 4, capY0 + 18, 0, 0, rHead + 12, rHead + 15, 24, [74, 88, 108], [74, 88, 108], 0.45, 0, Math.PI * 2);

      // Sort faces farthest-first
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

      // 9. Force Vectors (Downward Load F on top saddle + Tangential Hand Force Fh at lever tip)
      if (p.showForces && !p.pureMode) {
        // Axial Load F arrow pressing down on top saddle
        const fTop = project(0, capY0 + 58, 0);
        const fBot = project(0, capY0 + 20, 0);
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(fTop.sx, fTop.sy);
        ctx.lineTo(fBot.sx, fBot.sy);
        ctx.stroke();

        const angF = Math.atan2(fBot.sy - fTop.sy, fBot.sx - fTop.sx);
        ctx.fillStyle = "#f43f5e";
        ctx.beginPath();
        ctx.moveTo(fBot.sx, fBot.sy);
        ctx.lineTo(fBot.sx - Math.cos(angF - 0.45) * 11, fBot.sy - Math.sin(angF - 0.45) * 11);
        ctx.lineTo(fBot.sx - Math.cos(angF + 0.45) * 11, fBot.sy - Math.sin(angF + 0.45) * 11);
        ctx.closePath();
        ctx.fill();

        ctx.font = "700 12px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.fillStyle = "#fda4af";
        ctx.textBaseline = "middle";
        ctx.fillText(`载重 F = ${p.loadKn} kN`, fTop.sx + 10, fTop.sy + 8);

        // Tangential hand force arrow at grip tip
        if (p.motionMode !== "release") {
          const tipX = Math.sin(handleAngle) * 124;
          const tipZ = Math.cos(handleAngle) * 124;
          const tanDir = p.motionMode === "lower" ? -1 : 1;
          const tanX = Math.cos(handleAngle) * 32 * tanDir;
          const tanZ = -Math.sin(handleAngle) * 32 * tanDir;
          const h0 = project(tipX, handleY, tipZ);
          const h1 = project(tipX + tanX, handleY, tipZ + tanZ);

          ctx.strokeStyle = "#34d399";
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(h0.sx, h0.sy);
          ctx.lineTo(h1.sx, h1.sy);
          ctx.stroke();

          const angH = Math.atan2(h1.sy - h0.sy, h1.sx - h0.sx);
          ctx.fillStyle = "#34d399";
          ctx.beginPath();
          ctx.moveTo(h1.sx, h1.sy);
          ctx.lineTo(h1.sx - Math.cos(angH - 0.45) * 9, h1.sy - Math.sin(angH - 0.45) * 9);
          ctx.lineTo(h1.sx - Math.cos(angH + 0.45) * 9, h1.sy - Math.sin(angH + 0.45) * 9);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = "#6ee7b7";
          ctx.fillText(`手推力 Fh ≈ ${Math.round(p.handForceN)} N`, h1.sx + 6, h1.sy - 6);
        }
      }

      // 10. Optional 3D Callout Labels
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

        drawCallout(-rHead - 10, capY0 + 11, 0, -118, -22, "防转顶托盘（仅升降不随转）", "#94a3b8");
        drawCallout(-rFlange, 22, 0, -116, -6, "青铜固定螺母套（1:1 啮合）", "#facc15");
        drawCallout(rCrest + 1, 12, 0, 48, -14, "梯形螺纹螺杆 (30°牙型)", "#38bdf8");
        drawCallout(50, -76, 0, 40, 12, "铸铁底座（内置空腔容杆）", "#cbd5e1");
      }

      // Self-lock status badge in top-right when in Release Test mode
      if (p.motionMode === "release" && !p.pureMode) {
        const msg = p.isSelfLocking
          ? "松手测试：自锁成功 (λ ≤ φv)，载重稳固悬停"
          : "松手测试：自锁失效 (λ > φv)，螺杆在载重下反转下滑！";
        ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(msg).width;
        const bx = Math.max(12, cssW - tw - 32);
        ctx.fillStyle = p.isSelfLocking ? "rgba(16, 185, 129, 0.22)" : "rgba(239, 68, 68, 0.25)";
        ctx.strokeStyle = p.isSelfLocking ? "#10b981" : "#ef4444";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(bx, 14, tw + 20, 28, 8);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = p.isSelfLocking ? "#a7f3d0" : "#fecaca";
        ctx.textBaseline = "middle";
        ctx.fillText(msg, bx + 10, 28);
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

  const handleMuChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setMu(Number(e.target.value));
  }, []);

  const handleLoadChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setLoadKn(Number(e.target.value));
  }, []);

  const handleLeverChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    setLeverMm(Number(e.target.value));
  }, []);

  return (
    <Page
      title="螺旋千斤顶 · 3D 动态交互实验台"
      summary="观察梯形螺纹螺杆与青铜螺母 1:1 啮合举升过程，调节导程、当量摩擦系数与载重，一键执行「松手自锁测试」直观验证自锁判据 λ ≤ φv 与增力原理。"
      width="wide"
      lang="zh-Hans"
    >
      {/* 1. 3D Interactive Viewport */}
      <Section
        heading="3D 剖视装配与梯形螺纹自锁举升演示"
        caption={`当前举升高度 h = ${liftHeightMm} mm · 螺纹升角 λ = ${calc.lambdaDeg.toFixed(2)}° · 当量摩擦角 φv = ${calc.phiVDeg.toFixed(2)}°`}
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Button
              label="松手自锁测试"
              onClick={() => setMotionMode("release")}
              variant={motionMode === "release" ? "primary" : "quiet"}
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
              { value: "section", label: "半剖正视" },
              { value: "mesh", label: "螺纹啮合特写" },
              { value: "top", label: "俯视摇臂" },
            ]}
          />
          <Segmented<MotionMode>
            value={motionMode}
            onChange={setMotionMode}
            options={[
              { value: "lift", label: "往复举升" },
              { value: "lower", label: "手动下降" },
              { value: "pause", label: "暂停" },
              { value: "release", label: "松手测自锁" },
            ]}
          />
        </div>

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
          <Toggle label="底座/螺母半剖" value={cutaway} onChange={setCutaway} />
          <Toggle label="受力矢量" value={showForces} onChange={setShowForces} />
          <Toggle label="3D 标注" value={showLabels} onChange={setShowLabels} />
          <Toggle label="纯净模式" value={pureMode} onChange={setPureMode} />
        </div>

        <div
          style={{
            position: "relative",
            width: "100%",
            height: 470,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            background: "#080d17",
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

      {/* 2. Engineering Parameter Controls */}
      <Section heading="螺纹几何与载重工况调节">
        <Grid columns={2}>
          <Select<string>
            label="梯形螺纹中径 d₂"
            value={d2Str}
            onChange={setD2Str}
            options={D2_OPTIONS}
          />
          <Select<string>
            label="螺纹导程 Ph（可调大测试自锁失效）"
            value={leadStr}
            onChange={setLeadStr}
            options={LEAD_OPTIONS}
          />
        </Grid>

        <Grid columns={3}>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>螺纹摩擦系数 μ</span>
              <strong style={{ color: theme.text.primary }}>{mu.toFixed(2)}（φv = {calc.phiVDeg.toFixed(2)}°）</strong>
            </div>
            <input
              type="range"
              min={0.04}
              max={0.18}
              step={0.01}
              value={mu}
              onChange={handleMuChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>举升载重 F</span>
              <strong style={{ color: theme.text.primary }}>{loadKn} kN（≈ {(loadKn * 0.102).toFixed(1)} 吨）</strong>
            </div>
            <input
              type="range"
              min={5}
              max={50}
              step={5}
              value={loadKn}
              onChange={handleLoadChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: theme.text.secondary }}>
              <span>摇臂手柄力臂 L</span>
              <strong style={{ color: theme.text.primary }}>{leverMm} mm</strong>
            </div>
            <input
              type="range"
              min={250}
              max={600}
              step={25}
              value={leverMm}
              onChange={handleLeverChange}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />
          </div>
        </Grid>
      </Section>

      {/* 3. Live Self-Locking & Force Calculation */}
      <Section heading="自锁判据与省力力学计算">
        <Text>
          螺旋千斤顶利用「斜面展开 + 杠杆力臂」实现数十倍机械增力；当螺纹升角 λ 不大于当量摩擦角 φv 时，撤去手力后重物不会使螺杆反转下滑。
        </Text>
        <Metrics
          metrics={[
            {
              value: calc.isSelfLocking ? "满足自锁" : "无法自锁！",
              label: "自锁状态 (λ ≤ φv)",
              detail: `λ = ${calc.lambdaDeg.toFixed(2)}° vs φv = ${calc.phiVDeg.toFixed(2)}°`,
              tone: calc.isSelfLocking ? "success" : "danger",
            },
            {
              value: `${Math.round(calc.handForceN)} N`,
              label: "所需手推力 Fh",
              detail: `约 ${(calc.handForceN / 9.81).toFixed(1)} kgf（总力矩 ${calc.totalTorqueNm.toFixed(1)} N·m）`,
            },
            {
              value: `${calc.mechAdvantage.toFixed(0)} ×`,
              label: "机械增力比 F / Fh",
              detail: `单手轻松撬动 ${loadKn} kN 载荷`,
            },
            {
              value: `${calc.threadEff.toFixed(1)}%`,
              label: "螺纹副效率 η",
              detail: `含托盘总效率 ${calc.overallEff.toFixed(1)}%`,
              tone: calc.threadEff >= 50 ? "warning" : undefined,
            },
          ]}
        />

        <Callout
          lead={
            calc.isSelfLocking
              ? `自锁安全裕度 Δ = +${calc.safetyMarginDeg.toFixed(2)}°（满足工程自锁要求）`
              : `警告：λ 超出 φv 达 ${Math.abs(calc.safetyMarginDeg).toFixed(2)}°，已丧失自锁能力！`
          }
          tone={calc.isSelfLocking ? "info" : "danger"}
        >
          {calc.isSelfLocking
            ? "点击上方「松手测自锁」可直观看到：即使顶部承受重载，撤去摇臂手力后螺杆仍被摩擦力牢牢锁死。工程上自锁螺纹的传动效率必然低于 50%（通常 25%~40%），这是用效率换取安全的经典权衡。"
            : "当前导程过大或摩擦系数过低，导致 λ > φv。点击「松手测自锁」即可看到重物反向驱动螺杆迅速下滑！减小导程 Ph 或提高摩擦系数 μ 可恢复自锁。"}
        </Callout>
      </Section>

      <Divider />

      {/* 4. Efficiency Curve & Torque Breakdown */}
      <Section heading="螺纹副效率曲线与力矩分解校核">
        <Grid columns={2}>
          <LineChart
            points={effCurve}
            ceiling={100}
            floor={0}
            unit="%"
            labels={["梯形螺纹举升效率 η(λ)"]}
            annotations={[{ at: 50, label: "50% 自锁效率上限", value: 50 }]}
          />
          <Table
            columns={["计算项", "当前数值", "说明 / 校核"]}
            rows={[
              ["螺纹当量摩擦系数 μv", calc.muV.toFixed(3), "μv = μ / cos(15°)，30° 梯形牙型"],
              ["螺纹副举升力矩 T₁", `${calc.t1Nm.toFixed(1)} N·m`, "克服重载与螺纹面摩擦"],
              ["托盘止推摩擦力矩 T₂", `${calc.t2Nm.toFixed(1)} N·m`, "防转顶托盘与螺杆头端面摩擦"],
              ["所需总驱动力矩 T", `${calc.totalTorqueNm.toFixed(1)} N·m`, "T = T₁ + T₂"],
              [
                "自锁安全判定",
                { text: calc.isSelfLocking ? "通过 (λ ≤ φv)" : "不通过 (λ > φv)", tone: calc.isSelfLocking ? "success" : "danger" },
                "一般手动千斤顶要求至少留 1.5°~2° 裕度",
              ],
            ]}
          />
        </Grid>
      </Section>
    </Page>
  );
}
