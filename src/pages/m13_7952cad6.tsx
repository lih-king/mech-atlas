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

type DriveScenario = "straight" | "left_turn" | "right_turn" | "slip_left";
type ViewPreset = "iso" | "front" | "top" | "spider";

const VIEW_PRESETS: Record<ViewPreset, { yaw: number; pitch: number; zoom: number; label: string }> = {
  iso: { yaw: 0.56, pitch: 0.36, zoom: 1.0, label: "3D 立体视角" },
  front: { yaw: 0, pitch: 0.08, zoom: 1.02, label: "正视左右半轴" },
  top: { yaw: 0.05, pitch: 1.15, zoom: 1.02, label: "俯视输入传动" },
  spider: { yaw: 0.25, pitch: 0.22, zoom: 1.55, label: "行星齿轮特写" },
};

const SCENARIOS: Record<DriveScenario, { label: string; diffBias: number; desc: string }> = {
  straight: { label: "直线行驶", diffBias: 0, desc: "左右轮阻力相等，行星齿轮仅随壳体公转、不自转（n_L = n_R = n_0）。" },
  left_turn: { label: "左转弯", diffBias: 0.45, desc: "左轮为内侧轮减速、右轮为外侧轮加速，行星齿轮正向自转分配转速差。" },
  right_turn: { label: "右转弯", diffBias: -0.45, desc: "右轮为内侧轮减速、左轮为外侧轮加速，行星齿轮反向自转。" },
  slip_left: { label: "单轮打滑", diffBias: 1.0, desc: "左轮停转（或右轮空转），开放式差速器将另一侧转速拉升至 2n_0，行星齿轮高速自转。" },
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

  const [scenario, setScenario] = useState<DriveScenario>("left_turn");
  const [diffBias, setDiffBias] = useState<number>(0.45); // -1 ~ +1: n_R = n0*(1+bias), n_L = n0*(1-bias)
  const [inputRpm, setInputRpm] = useState<number>(60);
  const [finalRatio, setFinalRatio] = useState<number>(3.0);
  const [playing, setPlaying] = useState<boolean>(true);

  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [dragging, setDragging] = useState<boolean>(false);
  const [pureMode, setPureMode] = useState<boolean>(false);
  const [cutawayCage, setCutawayCage] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const theta0Ref = useRef<number>(0);
  const deltaThetaRef = useRef<number>(0);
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

  const kinematics = useMemo(() => {
    const n0 = inputRpm / finalRatio;
    const nL = n0 * (1 - diffBias);
    const nR = n0 * (1 + diffBias);
    const nPlanetSpin = (nR - nL) / 2;
    return { n0, nL, nR, nPlanetSpin, sum: nL + nR, twoN0: 2 * n0 };
  }, [inputRpm, finalRatio, diffBias]);

  const selectScenario = (s: DriveScenario) => {
    setScenario(s);
    setDiffBias(SCENARIOS[s].diffBias);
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

    const pinionRgb: [number, number, number] = isDark ? [92, 168, 226] : [58, 128, 186];
    const ringRgb: [number, number, number] = isDark ? [124, 152, 192] : [96, 122, 158];
    const sideGearRgb: [number, number, number] = isDark ? [168, 206, 238] : [118, 162, 204];
    const spiderRgb: [number, number, number] = isDark ? [238, 174, 68] : [208, 142, 38];
    const shaftRgb: [number, number, number] = isDark ? [146, 160, 182] : [120, 134, 156];
    const cageRgb: [number, number, number] = isDark ? [96, 114, 144] : [112, 128, 154];

    const palette = {
      bgTop: isDark ? "#0d1322" : "#f1f5f9",
      bgBottom: isDark ? "#060913" : "#e2e8f0",
      grid: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
      shadow: isDark ? "rgba(0,0,0,0.40)" : "rgba(15,23,42,0.14)",
      stroke: isDark ? "rgba(8,14,26,0.48)" : "rgba(15,23,42,0.24)",
      label: isDark ? "#f1f5f9" : "#0f172a",
      muted: isDark ? "#94a3b8" : "#475569",
      accentL: isDark ? "#38bdf8" : "#0284c7",
      accentR: isDark ? "#fbbf24" : "#d97706",
      accentSpin: isDark ? "#fb7185" : "#e11d48",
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
        const omega0 = (kinematics.n0 * Math.PI * 2) / 60;
        theta0Ref.current += omega0 * dt;
        deltaThetaRef.current += omega0 * diffBias * dt;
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

      drawStudioBackdrop(ctx, W, H, isDark);

      // 空间坐标：差速器中心 O = (0, 0, 0)
      // 左右半轴沿 X 轴（左 -X，右 +X）；主动小锥齿轮输入轴沿 +Z（从前侧啮合左侧盆齿）
      const span = 220;
      const baseScale = (Math.min(W - 44, H - 56) / span) * 1.15 * cam.zoom;
      const camDist = span * 3.1;

      const cosY = Math.cos(cam.yaw);
      const sinY = Math.sin(cam.yaw);
      const cosP = Math.cos(cam.pitch);
      const sinP = Math.sin(cam.pitch);

      const toView = (x: number, y: number, z: number): Vec3 => {
        const rx = x * cosY + z * sinY;
        const rz0 = -x * sinY + z * cosY;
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
      const floorY = 74;
      ctx.strokeStyle = palette.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = -110; gx <= 110; gx += 22) {
        const p1 = project(toView(gx, floorY, -90));
        const p2 = project(toView(gx, floorY, 90));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      for (let gz = -88; gz <= 88; gz += 22) {
        const p1 = project(toView(-110, floorY, gz));
        const p2 = project(toView(110, floorY, gz));
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
      }
      ctx.stroke();

      const shP = project(toView(0, floorY, 0));
      ctx.fillStyle = palette.shadow;
      ctx.beginPath();
      ctx.ellipse(shP.sx, shP.sy, 72 * baseScale * shP.k, 28 * baseScale * shP.k, 0, 0, Math.PI * 2);
      ctx.fill();

      const theta0 = theta0Ref.current; // 壳体与盆齿转角
      const dTheta = deltaThetaRef.current; // 差速角偏移
      const thetaL = theta0 - dTheta; // 左半轴齿轮转角
      const thetaR = theta0 + dTheta; // 右半轴齿轮转角
      const thetaPinion = theta0 * finalRatio; // 输入主动小锥齿轮转角

      const cos0 = Math.cos(theta0);
      const sin0 = Math.sin(theta0);

      // 将差速器壳体局部坐标 (lx, ly, lz) 绕 X 轴旋转 theta0 后转到世界视空间
      const cageToView = (lx: number, ly: number, lz: number): Vec3 => {
        const wy = ly * cos0 - lz * sin0;
        const wz = ly * sin0 + lz * cos0;
        return toView(lx, wy, wz);
      };

      const faces: Face3D[] = [];
      const pushDoubleSidedQuad = (pts: Vec3[], rgb: [number, number, number], spec = 0.34, stroke?: string) => {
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

      // ---------- 1. 内部 45° 对称差速锥齿轮组（左右半轴齿轮 + 上下双行星锥齿轮，共顶于 O=(0,0,0)，100% 零穿模） ----------
      const zDiff = 14;
      const rOuter = 30;
      const rInner = 19;
      const deltaPitch = Math.PI / 4; // 45° 等顶距标准锥齿
      const dfAng = deltaPitch - 0.095;
      const daAng = deltaPitch + 0.075;

      // 在壳体局部系内画对称 45° 锥齿轮（axis: 'x+' 右半轴, 'x-' 左半轴, 'y+' 上行星轮, 'y-' 下行星轮）
      const pushInternalBevel = (
        axis: "x+" | "x-" | "y+" | "y-",
        spinAngle: number,
        rgb: [number, number, number],
      ) => {
        const mapPt = (s: number, psi: number, phi: number): Vec3 => {
          const c = s * Math.cos(psi);
          const r = s * Math.sin(psi);
          const u = r * Math.cos(phi);
          const v = r * Math.sin(phi);
          if (axis === "x+") return cageToView(c, u, v);
          if (axis === "x-") return cageToView(-c, u, v);
          if (axis === "y+") return cageToView(u, c, v);
          return cageToView(u, -c, v);
        };

        const step = (Math.PI * 2) / zDiff;
        const backDist = rOuter * Math.cos(dfAng) + 5.5;
        const backR = rOuter * Math.sin(dfAng);

        // 根锥圆台与背盘
        const segs = zDiff;
        const inRing: Vec3[] = [];
        const outRing: Vec3[] = [];
        const backRing: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const phi = spinAngle + (i / segs) * Math.PI * 2;
          inRing.push(mapPt(rInner, dfAng, phi));
          outRing.push(mapPt(rOuter, dfAng, phi));
          const u = backR * Math.cos(phi);
          const v = backR * Math.sin(phi);
          if (axis === "x+") backRing.push(cageToView(backDist, u, v));
          else if (axis === "x-") backRing.push(cageToView(-backDist, u, v));
          else if (axis === "y+") backRing.push(cageToView(u, backDist, v));
          else backRing.push(cageToView(u, -backDist, v));
        }

        const backC =
          axis === "x+"
            ? cageToView(backDist, 0, 0)
            : axis === "x-"
              ? cageToView(-backDist, 0, 0)
              : axis === "y+"
                ? cageToView(0, backDist, 0)
                : cageToView(0, -backDist, 0);

        const inCenter = mapPt(rInner, 0, 0);
        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          pushDoubleSidedQuad([inRing[i], outRing[i], outRing[next], inRing[next]], rgb, 0.24);
          pushDoubleSidedQuad([outRing[i], backRing[i], backRing[next], outRing[next]], rgb, 0.28);
          pushDoubleSidedQuad([backC, backRing[next], backRing[i], backC], rgb, 0.2);
          pushDoubleSidedQuad([inCenter, inRing[i], inRing[next], inCenter], rgb, 0.22);
        }

        // 14 颗立体渐缩锥齿
        for (let k = 0; k < zDiff; k += 1) {
          const basePhi = spinAngle + k * step;
          const pRL = basePhi - step * 0.32;
          const pTL = basePhi - step * 0.15;
          const pTR = basePhi + step * 0.15;
          const pRR = basePhi + step * 0.32;

          const oRL = mapPt(rOuter, dfAng, pRL);
          const oTL = mapPt(rOuter, daAng, pTL);
          const oTR = mapPt(rOuter, daAng, pTR);
          const oRR = mapPt(rOuter, dfAng, pRR);

          const iRL = mapPt(rInner, dfAng, pRL);
          const iTL = mapPt(rInner, daAng, pTL);
          const iTR = mapPt(rInner, daAng, pTR);
          const iRR = mapPt(rInner, dfAng, pRR);

          pushDoubleSidedQuad([iTL, oTL, oTR, iTR], rgb, 0.44);
          pushDoubleSidedQuad([iRL, oRL, oTL, iTL], rgb, 0.34);
          pushDoubleSidedQuad([iTR, oTR, oRR, iRR], rgb, 0.34);
          pushDoubleSidedQuad([oRL, oRR, oTR, oTL], rgb, 0.3, palette.stroke);
          pushDoubleSidedQuad([iRL, iTL, iTR, iRR], rgb, 0.26, palette.stroke);
        }
      };

      // 严格同步相位（壳体局部系中）：右半轴 +dTheta、左半轴 -dTheta、上下行星轮自转角严格匹配咬合！
      pushInternalBevel("x+", dTheta, sideGearRgb);
      pushInternalBevel("x-", -dTheta, sideGearRgb);
      pushInternalBevel("y+", Math.PI / zDiff + dTheta, spiderRgb);
      pushInternalBevel("y-", Math.PI / zDiff - dTheta, spiderRgb);

      // ---------- 2. 行星齿轮轴（十字销轴，沿壳体局部 Y 轴贯穿上下两行星轮并固连差速器壳体） ----------
      const pinR = 4.2;
      const pinLen = 36;
      const pinSegs = 24;
      const pTop: Vec3[] = [];
      const pBot: Vec3[] = [];
      for (let i = 0; i < pinSegs; i += 1) {
        const a = (i / pinSegs) * Math.PI * 2;
        pTop.push(cageToView(pinR * Math.cos(a), pinLen, pinR * Math.sin(a)));
        pBot.push(cageToView(pinR * Math.cos(a), -pinLen, pinR * Math.sin(a)));
      }
      const pTopC = cageToView(0, pinLen, 0);
      const pBotC = cageToView(0, -pinLen, 0);
      for (let i = 0; i < pinSegs; i += 1) {
        const next = (i + 1) % pinSegs;
        pushDoubleSidedQuad([pBot[i], pBot[next], pTop[next], pTop[i]], shaftRgb, 0.38);
        pushDoubleSidedQuad([pTopC, pTop[i], pTop[next], pTopC], shaftRgb, 0.28);
        pushDoubleSidedQuad([pBotC, pBot[next], pBot[i], pBotC], shaftRgb, 0.28);
      }

      // ---------- 3. 左右半轴与轮端法兰盘（分别按 thetaL / thetaR 独立旋转，直观看出左右轮转速差！） ----------
      const pushHalfShaft = (isRight: boolean, rot: number, flangeColor: [number, number, number]) => {
        const sign = isRight ? 1 : -1;
        const xStart = sign * 28;
        const xEnd = sign * 86;
        const xFlange0 = sign * 82;
        const xFlange1 = sign * 90;
        const sR = 6.2;
        const fR = 16;
        const segs = 28;

        const r0: Vec3[] = [];
        const r1: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const a = rot + (i / segs) * Math.PI * 2;
          r0.push(toView(xStart, sR * Math.cos(a), sR * Math.sin(a)));
          r1.push(toView(xEnd, sR * Math.cos(a), sR * Math.sin(a)));
        }
        const r0C = toView(xStart, 0, 0);
        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          pushDoubleSidedQuad([r0[i], r1[i], r1[next], r0[next]], shaftRgb, 0.36);
          pushDoubleSidedQuad([r0C, r0[next], r0[i], r0C], shaftRgb, 0.26);
        }

        // 轮端法兰盘（全封闭实心盘：外缘 + 外端面 + 内端面 + 转速参照亮条）
        const f0: Vec3[] = [];
        const f1: Vec3[] = [];
        const f0In: Vec3[] = [];
        for (let i = 0; i < segs; i += 1) {
          const a = rot + (i / segs) * Math.PI * 2;
          f0.push(toView(xFlange0, fR * Math.cos(a), fR * Math.sin(a)));
          f1.push(toView(xFlange1, fR * Math.cos(a), fR * Math.sin(a)));
          f0In.push(toView(xFlange0, sR * Math.cos(a), sR * Math.sin(a)));
        }
        const fC = toView(xFlange1, 0, 0);
        for (let i = 0; i < segs; i += 1) {
          const next = (i + 1) % segs;
          pushDoubleSidedQuad([f0[i], f1[i], f1[next], f0[next]], flangeColor, 0.38);
          pushDoubleSidedQuad([fC, f1[i], f1[next], fC], flangeColor, 0.28);
          pushDoubleSidedQuad([f0In[i], f0[i], f0[next], f0In[next]], flangeColor, 0.24);
        }
        // 5 颗轮端螺栓凸台 + 转速参照亮条（让左右轮差速转动肉眼一目了然）
        for (let bIdx = 0; bIdx < 5; bIdx += 1) {
          const ba = rot + (bIdx / 5) * Math.PI * 2;
          const bR = fR * 0.66;
          const boltR = 1.9;
          const bOut = xFlange1 + sign * 2.8;
          const by = bR * Math.cos(ba);
          const bz = bR * Math.sin(ba);
          const bRing0: Vec3[] = [];
          const bRing1: Vec3[] = [];
          for (let j = 0; j < 6; j += 1) {
            const ha = (j / 6) * Math.PI * 2;
            bRing0.push(toView(xFlange1, by + boltR * Math.cos(ha), bz + boltR * Math.sin(ha)));
            bRing1.push(toView(bOut, by + boltR * Math.cos(ha), bz + boltR * Math.sin(ha)));
          }
          const bCap = toView(bOut, by, bz);
          for (let j = 0; j < 6; j += 1) {
            const nj = (j + 1) % 6;
            pushDoubleSidedQuad([bRing0[j], bRing1[j], bRing1[nj], bRing0[nj]], shaftRgb, 0.55);
            pushDoubleSidedQuad([bCap, bRing1[j], bRing1[nj], bCap], shaftRgb, 0.5);
          }
        }
        const m0 = toView(xFlange1 + sign * 0.3, 2 * Math.cos(rot), 2 * Math.sin(rot));
        const m1 = toView(xFlange1 + sign * 0.3, (fR - 2) * Math.cos(rot - 0.14), (fR - 2) * Math.sin(rot - 0.14));
        const m2 = toView(xFlange1 + sign * 0.3, (fR - 2) * Math.cos(rot + 0.14), (fR - 2) * Math.sin(rot + 0.14));
        faces.push({
          pts: [m0, m1, m2],
          depth: (m0.z + m1.z + m2.z) / 3 + 0.8,
          fill: isDark ? "#0f172a" : "#ffffff",
        });
      };

      pushHalfShaft(false, thetaL, isDark ? [56, 189, 248] : [14, 132, 196]);
      pushHalfShaft(true, thetaR, isDark ? [251, 191, 36] : [214, 146, 30]);

      // ---------- 4. 可半剖差速器壳体实心桥臂（带真实壁厚的 3D 立体桥筋，告别纸片薄壳） ----------
      const cageR = 37;
      const cageRIn = 33.5;
      const cageArcAngles = cutawayCage ? [0, Math.PI] : [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];
      for (const baseA of cageArcAngles) {
        const halfArc = cutawayCage ? 0.22 : 0.36;
        const a0 = baseA - halfArc;
        const a1 = baseA + halfArc;
        const oL0 = cageToView(-32, cageR * Math.cos(a0), cageR * Math.sin(a0));
        const oR0 = cageToView(32, cageR * Math.cos(a0), cageR * Math.sin(a0));
        const oR1 = cageToView(32, cageR * Math.cos(a1), cageR * Math.sin(a1));
        const oL1 = cageToView(-32, cageR * Math.cos(a1), cageR * Math.sin(a1));

        const iL0 = cageToView(-32, cageRIn * Math.cos(a0), cageRIn * Math.sin(a0));
        const iR0 = cageToView(32, cageRIn * Math.cos(a0), cageRIn * Math.sin(a0));
        const iR1 = cageToView(32, cageRIn * Math.cos(a1), cageRIn * Math.sin(a1));
        const iL1 = cageToView(-32, cageRIn * Math.cos(a1), cageRIn * Math.sin(a1));

        pushDoubleSidedQuad([oL0, oR0, oR1, oL1], cageRgb, 0.3, palette.stroke);
        pushDoubleSidedQuad([iL0, iL1, iR1, iR0], cageRgb, 0.22);
        pushDoubleSidedQuad([iL0, iR0, oR0, oL0], cageRgb, 0.34);
        pushDoubleSidedQuad([iL1, oL1, oR1, iR1], cageRgb, 0.34);
        pushDoubleSidedQuad([iL0, oL0, oL1, iL1], cageRgb, 0.28);
        pushDoubleSidedQuad([iR0, iR1, oR1, oR0], cageRgb, 0.28);
      }

      // ---------- 5. 从动大盆齿（全封闭实心环体 + 立体渐缩齿块）+ 实心输入主动小锥齿轮 ----------
      const ringX0 = -44;
      const ringX1 = -34;
      const ringRIn = 36;
      const ringROut = 54;
      const zRing = 24;
      const rStep = (Math.PI * 2) / zRing;

      for (let k = 0; k < zRing; k += 1) {
        const a0 = theta0 + k * rStep;
        const a1 = a0 + rStep * 0.55;
        const a2 = a0 + rStep;

        // 全封闭盆齿实心环体（后端面、前端面、外圆柱壁、内孔圆柱壁）
        const rIn0 = toView(ringX0, ringRIn * Math.cos(a0), ringRIn * Math.sin(a0));
        const rIn1 = toView(ringX0, ringRIn * Math.cos(a2), ringRIn * Math.sin(a2));
        const rIn0F = toView(ringX1, ringRIn * Math.cos(a0), ringRIn * Math.sin(a0));
        const rIn1F = toView(ringX1, ringRIn * Math.cos(a2), ringRIn * Math.sin(a2));
        const rOut0 = toView(ringX0, ringROut * Math.cos(a0), ringROut * Math.sin(a0));
        const rOut1 = toView(ringX0, ringROut * Math.cos(a2), ringROut * Math.sin(a2));
        const rOut0F = toView(ringX1, ringROut * Math.cos(a0), ringROut * Math.sin(a0));
        const rOut1F = toView(ringX1, ringROut * Math.cos(a2), ringROut * Math.sin(a2));
        pushDoubleSidedQuad([rIn0, rOut0, rOut1, rIn1], ringRgb, 0.24);
        pushDoubleSidedQuad([rIn0F, rIn1F, rOut1F, rOut0F], ringRgb, 0.24);
        pushDoubleSidedQuad([rOut0, rOut0F, rOut1F, rOut1], ringRgb, 0.3);
        pushDoubleSidedQuad([rIn0, rIn1, rIn1F, rIn0F], ringRgb, 0.22);

        // 实心 3D 盆齿齿块（顶面 + 两侧面 + 内外端面）
        const rToothIn = ringRIn + 3;
        const rToothOut = ringROut - 1.5;
        const bI0 = toView(ringX0, rToothIn * Math.cos(a0), rToothIn * Math.sin(a0));
        const bI1 = toView(ringX0, rToothIn * Math.cos(a1), rToothIn * Math.sin(a1));
        const bO0 = toView(ringX0, rToothOut * Math.cos(a0), rToothOut * Math.sin(a0));
        const bO1 = toView(ringX0, rToothOut * Math.cos(a1), rToothOut * Math.sin(a1));
        const tI0 = toView(ringX0 - 4.5, (rToothIn + 1) * Math.cos(a0 + 0.04), (rToothIn + 1) * Math.sin(a0 + 0.04));
        const tI1 = toView(ringX0 - 4.5, (rToothIn + 1) * Math.cos(a1 - 0.04), (rToothIn + 1) * Math.sin(a1 - 0.04));
        const tO0 = toView(ringX0 - 6.2, (rToothOut - 2) * Math.cos(a0 + 0.04), (rToothOut - 2) * Math.sin(a0 + 0.04));
        const tO1 = toView(ringX0 - 6.2, (rToothOut - 2) * Math.cos(a1 - 0.04), (rToothOut - 2) * Math.sin(a1 - 0.04));
        pushDoubleSidedQuad([tI0, tO0, tO1, tI1], sideGearRgb, 0.42, palette.stroke);
        pushDoubleSidedQuad([bI0, bO0, tO0, tI0], sideGearRgb, 0.34);
        pushDoubleSidedQuad([bI1, tI1, tO1, bO1], sideGearRgb, 0.34);
        pushDoubleSidedQuad([bO0, bO1, tO1, tO0], sideGearRgb, 0.3, palette.stroke);
        pushDoubleSidedQuad([bI0, tI0, tI1, bI1], sideGearRgb, 0.26);
      }

      // 实心输入主动小锥齿轮（全封闭圆台基体 + 10 颗实心 3D 锥齿）
      const pinX = -53;
      const pinZ0 = 46;
      const pinZ1 = 58;
      const pinShaftZ = 92;
      const zPin = 10;
      const pStep = (Math.PI * 2) / zPin;
      const pinCoreFront = 7.2;
      const pinCoreBack = 11.4;
      const pinTipFront = 10.2;
      const pinTipBack = 15.2;
      const pinFrontC = toView(pinX, 0, pinZ0);
      const pinBackC = toView(pinX, 0, pinZ1);

      for (let k = 0; k < zPin; k += 1) {
        const a0 = thetaPinion + k * pStep;
        const a2 = a0 + pStep;
        const aL = a0 + pStep * 0.14;
        const aTL = a0 + pStep * 0.26;
        const aTR = a0 + pStep * 0.56;
        const aR = a0 + pStep * 0.68;

        // 实心圆台锥体（侧面 + 前后端盖）
        const cf0 = toView(pinX + pinCoreFront * Math.cos(a0), pinCoreFront * Math.sin(a0), pinZ0);
        const cf1 = toView(pinX + pinCoreFront * Math.cos(a2), pinCoreFront * Math.sin(a2), pinZ0);
        const cb0 = toView(pinX + pinCoreBack * Math.cos(a0), pinCoreBack * Math.sin(a0), pinZ1);
        const cb1 = toView(pinX + pinCoreBack * Math.cos(a2), pinCoreBack * Math.sin(a2), pinZ1);
        pushDoubleSidedQuad([cf0, cb0, cb1, cf1], pinionRgb, 0.28);
        pushDoubleSidedQuad([pinFrontC, cf0, cf1, pinFrontC], pinionRgb, 0.26);
        pushDoubleSidedQuad([pinBackC, cb1, cb0, pinBackC], pinionRgb, 0.24);

        // 实心 3D 锥齿（顶面 + 左右齿侧 + 前后端面）
        const fRL = toView(pinX + pinCoreFront * Math.cos(aL), pinCoreFront * Math.sin(aL), pinZ0);
        const fTL = toView(pinX + pinTipFront * Math.cos(aTL), pinTipFront * Math.sin(aTL), pinZ0);
        const fTR = toView(pinX + pinTipFront * Math.cos(aTR), pinTipFront * Math.sin(aTR), pinZ0);
        const fRR = toView(pinX + pinCoreFront * Math.cos(aR), pinCoreFront * Math.sin(aR), pinZ0);

        const bRL = toView(pinX + pinCoreBack * Math.cos(aL), pinCoreBack * Math.sin(aL), pinZ1);
        const bTL = toView(pinX + pinTipBack * Math.cos(aTL), pinTipBack * Math.sin(aTL), pinZ1);
        const bTR = toView(pinX + pinTipBack * Math.cos(aTR), pinTipBack * Math.sin(aTR), pinZ1);
        const bRR = toView(pinX + pinCoreBack * Math.cos(aR), pinCoreBack * Math.sin(aR), pinZ1);

        pushDoubleSidedQuad([fTL, bTL, bTR, fTR], pinionRgb, 0.44, palette.stroke);
        pushDoubleSidedQuad([fRL, bRL, bTL, fTL], pinionRgb, 0.34);
        pushDoubleSidedQuad([fTR, bTR, bRR, fRR], pinionRgb, 0.34);
        pushDoubleSidedQuad([fRL, fTL, fTR, fRR], pinionRgb, 0.28, palette.stroke);
        pushDoubleSidedQuad([bRL, bRR, bTR, bTL], pinionRgb, 0.28, palette.stroke);
      }

      // 实心输入传动轴（含外端封闭盖）
      const inSegs = 28;
      const in0: Vec3[] = [];
      const in1: Vec3[] = [];
      for (let i = 0; i < inSegs; i += 1) {
        const a = thetaPinion + (i / inSegs) * Math.PI * 2;
        in0.push(toView(pinX + 6 * Math.cos(a), 6 * Math.sin(a), pinZ1));
        in1.push(toView(pinX + 6 * Math.cos(a), 6 * Math.sin(a), pinShaftZ));
      }
      const inEndC = toView(pinX, 0, pinShaftZ);
      for (let i = 0; i < inSegs; i += 1) {
        const next = (i + 1) % inSegs;
        pushDoubleSidedQuad([in0[i], in1[i], in1[next], in0[next]], pinionRgb, 0.36);
        pushDoubleSidedQuad([inEndC, in1[i], in1[next], inEndC], pinionRgb, 0.28);
      }

      // 画家算法由远到近绘制所有 3D 面片（带亚像素封边）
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
        fillAndSealFace(ctx, f.fill, f.stroke, f.lineWidth ?? 0.7);
      }

      // ---------- 6. 可开关 3D 标注（一键纯净视角下全部隐藏） ----------
      if (!pureMode && showLabels) {
        const pLeft = project(toView(-86, -24, 0));
        const pRight = project(toView(86, -24, 0));
        const pSpider = project(cageToView(0, 44, 0));
        const pIn = project(toView(pinX, 18, pinShaftZ));

        ctx.save();
        ctx.font = "700 12px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = palette.accentL;
        ctx.fillText(`左半轴 n_L = ${kinematics.nL.toFixed(1)} rpm`, pLeft.sx, Math.max(20, pLeft.sy));
        ctx.fillStyle = palette.accentR;
        ctx.fillText(`右半轴 n_R = ${kinematics.nR.toFixed(1)} rpm`, pRight.sx, Math.max(20, pRight.sy));
        ctx.fillStyle = palette.accentSpin;
        ctx.fillText(
          Math.abs(kinematics.nPlanetSpin) < 0.05
            ? "行星轮：仅公转（不自转）"
            : `行星轮：公转+自转 (${kinematics.nPlanetSpin.toFixed(1)} rpm)`,
          pSpider.sx,
          Math.max(36, Math.min(H - 32, pSpider.sy)),
        );
        ctx.fillStyle = palette.label;
        ctx.fillText(`输入轴 n_in = ${inputRpm} rpm`, pIn.sx, Math.min(H - 28, pIn.sy + 14));
        ctx.restore();
      }

      ctx.font = "500 11px system-ui, -apple-system, sans-serif";
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "left";
      ctx.fillText("拖动 360° 丝滑旋转 · 滚轮/双指缩放 · 双击复位", 14, H - 12);
      ctx.textAlign = "right";
      ctx.fillStyle = palette.label;
      ctx.fillText(
        `n_L (${kinematics.nL.toFixed(1)}) + n_R (${kinematics.nR.toFixed(1)}) = 2n₀ (${kinematics.twoN0.toFixed(1)} rpm)`,
        W - 14,
        H - 12,
      );

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [kinematics, diffBias, inputRpm, finalRatio, playing, pureMode, cutawayCage, showLabels, isDark]);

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
      title="汽车锥齿轮差速器 3D 动态交互页"
      summary="可半剖的 3D 汽车对称锥齿轮差速器实验台：一键切换直线行驶、左/右转弯与单轮打滑，直观观察行星锥齿轮的公转与自转，实时验证 n_L + n_R = 2n₀ 差速恒等式。"
      width="wide"
      lang="zh-Hans"
    >
      <Section
        heading="差速器 3D 立体啮合实验台"
        caption="蓝色左侧法兰为左轮、琥珀色右侧法兰为右轮、金黄色上下双轮为行星锥齿轮；观察左右法兰亮条的相对转动速度即可一眼看懂差速原理。"
        actions={
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button
              label={playing ? "暂停运转" : "继续运转"}
              variant="primary"
              icon="play"
              onClick={() => setPlaying((p) => !p)}
            />
            <Button
              label="重置为直线"
              variant="quiet"
              icon="refresh"
              onClick={() => selectScenario("straight")}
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
          <Segmented<DriveScenario>
            options={[
              { value: "straight", label: SCENARIOS.straight.label },
              { value: "left_turn", label: SCENARIOS.left_turn.label },
              { value: "right_turn", label: SCENARIOS.right_turn.label },
              { value: "slip_left", label: SCENARIOS.slip_left.label },
            ]}
            value={scenario}
            onChange={(v: DriveScenario) => selectScenario(v)}
          />
          <Segmented<ViewPreset>
            options={[
              { value: "iso", label: VIEW_PRESETS.iso.label },
              { value: "front", label: VIEW_PRESETS.front.label },
              { value: "spider", label: VIEW_PRESETS.spider.label },
              { value: "top", label: VIEW_PRESETS.top.label },
            ]}
            value={viewPreset}
            onChange={(v: ViewPreset) => applyView(v)}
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
          <Toggle label="半剖差速器壳体（透视内部）" value={cutawayCage} onChange={setCutawayCage} />
          <Toggle label="显示 3D 转速标注" value={showLabels} onChange={setShowLabels} disabled={pureMode} />
        </div>
      </Section>

      <Section heading="工况与差速参数调节">
        <Grid columns={2} plain>
          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>转弯差速比 Δ（左慢右快 ↔ 右慢左快）</span>
              <span style={valueMonoStyle}>{(diffBias * 100).toFixed(0)}%</span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={diffBias}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setDiffBias(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>输入传动轴转速 n_in</span>
              <span style={valueMonoStyle}>{inputRpm} rpm</span>
            </div>
            <input
              type="range"
              min={15}
              max={120}
              step={5}
              value={inputRpm}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setInputRpm(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>主减速比 i₀（盆齿 / 主动小锥齿）</span>
              <span style={valueMonoStyle}>{finalRatio.toFixed(1)} : 1</span>
            </div>
            <input
              type="range"
              min={2.0}
              max={4.5}
              step={0.5}
              value={finalRatio}
              style={rangeStyle}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setFinalRatio(Number(e.target.value))}
            />
          </div>

          <div style={sliderRowStyle}>
            <div style={sliderHeaderStyle}>
              <span>当前工况力学特征</span>
              <span style={valueMonoStyle}>{SCENARIOS[scenario].label}</span>
            </div>
            <Text>{SCENARIOS[scenario].desc}</Text>
          </div>
        </Grid>
      </Section>

      <Section heading="差速运动学实时校验（n_L + n_R = 2n₀）">
        <Text>
          开放式对称锥齿轮差速器本质是 2 自由度周转轮系：无论转弯还是单轮打滑，左右半轴转速之和恒等于差速器壳体转速 n₀ 的 2 倍，且不计内摩擦时左右半轴分配等大转矩（T_L = T_R = T₀ / 2）。
        </Text>

        <Metrics
          metrics={[
            {
              label: "差速器壳体转速 n₀",
              value: `${kinematics.n0.toFixed(1)} rpm`,
              detail: `n_in / i₀ = ${inputRpm} / ${finalRatio.toFixed(1)}`,
            },
            {
              label: "左轮半轴转速 n_L",
              value: `${kinematics.nL.toFixed(1)} rpm`,
              detail: kinematics.nL === 0 ? "静止（单轮抱死/打滑对比）" : `n₀ · (1 - Δ)`,
            },
            {
              label: "右轮半轴转速 n_R",
              value: `${kinematics.nR.toFixed(1)} rpm`,
              detail: `n₀ · (1 + Δ)`,
            },
            {
              label: "行星齿轮自转转速 n_p",
              value: `${kinematics.nPlanetSpin.toFixed(1)} rpm`,
              detail: Math.abs(kinematics.nPlanetSpin) < 0.05 ? "仅随壳体公转" : "公转 + 自转差速",
              tone: Math.abs(kinematics.nPlanetSpin) < 0.05 ? "success" : "warning",
            },
          ]}
        />

        <Callout
          lead={Math.abs(diffBias) >= 0.99 ? "开放式差速器单轮打滑现象" : "差速恒等式实时成立"}
          tone={Math.abs(diffBias) >= 0.99 ? "warning" : "success"}
        >
          当前 n_L ({kinematics.nL.toFixed(1)}) + n_R ({kinematics.nR.toFixed(1)}) = {kinematics.sum.toFixed(1)} rpm ≡ 2n₀ ({kinematics.twoN0.toFixed(1)} rpm)。
          {Math.abs(diffBias) >= 0.99
            ? " 当一侧车轮陷入泥地/冰面打滑时，该侧阻力极小，开放式差速器把几乎全部转速（2n₀）泄露到打滑轮上，而有附着力的另一侧车轮停转，这就是越野车需要「差速锁」锁死壳体与半轴的原因。"
            : " 行星锥齿轮通过相对行星轴的自转，自动吸收左右轮的转速差，避免车辆转弯时轮胎拖拽磨损。"}
        </Callout>

        <Table
          columns={["核心构件", "实时运动状态", "工程作用"]}
          align={["start", "start", "start"]}
          rows={[
            ["主动小锥齿轮 + 从动大盆齿", `输入 ${inputRpm} rpm → 壳体 ${kinematics.n0.toFixed(1)} rpm`, "实现 90° 转向传力与主减速增扭（i₀）"],
            ["差速器壳体 + 行星轴", `以 n₀ = ${kinematics.n0.toFixed(1)} rpm 绕 X 轴公转`, "将大盆齿转矩传递给两颗行星锥齿轮"],
            ["双行星锥齿轮（金黄）", `公转 ${kinematics.n0.toFixed(1)} rpm，自转 ${kinematics.nPlanetSpin.toFixed(1)} rpm`, "直行时像刚性楔块等速传力，转弯时自转实现差速"],
            ["左 / 右半轴齿轮（亮银）", `左 ${kinematics.nL.toFixed(1)} rpm / 右 ${kinematics.nR.toFixed(1)} rpm`, "驱动左右车轮独立差速旋转"],
          ]}
        />
      </Section>

      <Section heading="差速器运动学公式速查" collapsible defaultOpen={false}>
        <Text>
          以差速器壳体为参考系，对称锥齿轮差速器满足转化机构传动比 i = -1，从而推导出经典的差速器转速关系：
        </Text>
        <Equation>
          <Frac num="n_L - n₀" den="n_R - n₀" /> = -1
          {"   ⇒   "}
          n_L + n_R = 2 n₀
        </Equation>
      </Section>
    </Page>
  );
}
