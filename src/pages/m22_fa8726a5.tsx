import {
  Button,
  Grid,
  LineChart,
  Metrics,
  Page,
  Section,
  Segmented,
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
import { fillAndSealFace } from "../render3d";

// ============================================================================
// 1. 单片摩擦离合器物理与动力学模型
// ============================================================================
const CLUTCH_SPEC = {
  outerRmm: 102,   // 摩擦片外径半径 R (mm)
  innerRmm: 68,    // 摩擦片内径半径 r (mm)
  maxClampN: 4800, // 膜片弹簧完全接合时的最大压紧力 F_max (N)
  surfaces: 2,     // 单片双摩擦面 Z = 2
};

// 等效摩擦半径 Rm = 2/3 * (R^3 - r^3) / (R^2 - r^2) (mm -> m)
const MEAN_RADIUS_MM =
  (2 / 3) *
  ((Math.pow(CLUTCH_SPEC.outerRmm, 3) - Math.pow(CLUTCH_SPEC.innerRmm, 3)) /
    (Math.pow(CLUTCH_SPEC.outerRmm, 2) - Math.pow(CLUTCH_SPEC.innerRmm, 2)));
const MEAN_RADIUS_M = MEAN_RADIUS_MM / 1000;

type ClutchRegime = "engaged" | "slipping" | "disengaged";

interface ClutchPhysics {
  pedalPct: number;      // 踏板行程 0..100%
  liftNorm: number;      // 分离位移归一化 0..1（20% 以上开始分离）
  clampN: number;        // 当前膜片弹簧压紧力 F_N (N)
  clampRatio: number;    // 压紧力比例 0..1
  capacityNm: number;    // 当前最大传递摩擦转矩 Tc = Z * μ * F_N * Rm (N·m)
  transmittedNm: number; // 实际传递扭矩 T (N·m)
  rpmIn: number;         // 主动轴（发动机飞轮）转速 n1
  rpmOut: number;        // 从动轴（变速箱输入轴）转速 n2
  slipRatio: number;     // 滑差率 (n1 - n2) / n1
  slipPowerKw: number;   // 滑磨生热功率 P_slip = T * (ω1 - ω2) (kW)
  regime: ClutchRegime;  // 当前工况
  regimeLabel: string;
}

function solveClutchPhysics(
  pedalPct: number,
  rpmIn: number,
  mu: number,
  loadNm: number
): ClutchPhysics {
  const p = Math.max(0, Math.min(100, pedalPct));
  // 0~18% 为踏板自由行程（膜片弹簧保持满压紧力），18~74% 为半联动压紧力衰减区，74~100% 彻底分离
  const freePlay = 18;
  const fullRelease = 74;
  const liftNorm = p <= freePlay ? 0 : Math.min(1, (p - freePlay) / (fullRelease - freePlay));

  // 膜片弹簧非线性特性曲线（略微鼓起后平滑衰减至 0）
  const clampRatio =
    liftNorm <= 0
      ? 1
      : liftNorm >= 1
      ? 0
      : Math.max(0, Math.pow(1 - liftNorm, 1.25));

  const clampN = CLUTCH_SPEC.maxClampN * clampRatio;
  const capacityNm = CLUTCH_SPEC.surfaces * mu * clampN * MEAN_RADIUS_M;

  let regime: ClutchRegime = "engaged";
  let regimeLabel = "完全接合（刚性同步）";
  let transmittedNm = Math.min(loadNm, capacityNm);
  let rpmOut = rpmIn;

  if (clampRatio <= 0.001) {
    regime = "disengaged";
    regimeLabel = "彻底分离（动力切断）";
    transmittedNm = 0;
    rpmOut = 0;
  } else if (capacityNm < loadNm) {
    regime = "slipping";
    regimeLabel = "半联动打滑（柔性传扭）";
    transmittedNm = capacityNm;
    // 半联动稳态等效从动转速随扭矩比平滑过渡
    const ratio = Math.max(0, Math.min(1, capacityNm / Math.max(1, loadNm)));
    rpmOut = rpmIn * Math.pow(ratio, 0.85);
  } else if (liftNorm > 0.02) {
    // 压紧力已开始下降但仍大于当前负载（临界接合）
    regime = "engaged";
    regimeLabel = "接合保持（尚有扭矩储备）";
    transmittedNm = loadNm;
    rpmOut = rpmIn;
  }

  const omegaIn = (rpmIn * Math.PI) / 30;
  const omegaOut = (rpmOut * Math.PI) / 30;
  const slipPowerKw = (transmittedNm * Math.max(0, omegaIn - omegaOut)) / 1000;
  const slipRatio = rpmIn > 0 ? Math.max(0, (rpmIn - rpmOut) / rpmIn) : 0;

  return {
    pedalPct: p,
    liftNorm,
    clampN,
    clampRatio,
    capacityNm,
    transmittedNm,
    rpmIn,
    rpmOut,
    slipRatio,
    slipPowerKw,
    regime,
    regimeLabel,
  };
}

// ============================================================================
// 2. 轻量 3D 渲染引擎（严格同心轴向 X 分层零穿模 + 360° 阻尼相机）
// ============================================================================
type Vec3 = [number, number, number];

interface CameraState {
  yaw: number;   // 水平方位角（rad）
  pitch: number; // 俯仰角（rad）
  zoom: number;
}

interface Projected {
  x: number;
  y: number;
  depth: number;
}

interface Face3D {
  pts: Vec3[];
  color: [number, number, number];
  stroke?: string;
  alpha?: number;
  metalness?: number;
  isCutFace?: boolean;
}

const LIGHT_DIR: Vec3 = (() => {
  const lx = 0.42;
  const ly = -0.58;
  const lz = 0.69;
  const len = Math.hypot(lx, ly, lz);
  return [lx / len, ly / len, lz / len];
})();

function makeProjector(cam: CameraState, w: number, h: number) {
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const scale = Math.min(w, h) * 0.00235 * cam.zoom;
  const cx = w * 0.5;
  const cyScreen = h * 0.52;
  const persp = 1400;

  // 计算相机方向在世界 X 轴上的分量，用于决定轴向层的严格绘制顺序（前→后 零穿模）
  const camDirX = -sy * cp;

  const project = (p: Vec3): Projected => {
    const x0 = p[0];
    const y0 = p[1];
    const z0 = p[2];
    const xr = x0 * cy - y0 * sy;
    const yr = x0 * sy + y0 * cy;
    const yv = yr * sp + z0 * cp;
    const zv = -yr * cp + z0 * sp;
    const k = persp / (persp - zv * 0.65);
    return {
      x: cx + xr * scale * k,
      y: cyScreen - yv * scale * k,
      depth: zv,
    };
  };

  return { project, camDirX };
}

function shadeRGB(
  base: [number, number, number],
  pts: Vec3[],
  metalness = 0.4,
  isCutFace = false
): string {
  if (pts.length < 3) return `rgb(${base[0]},${base[1]},${base[2]})`;
  const a = pts[0];
  const b = pts[1];
  const c = pts[2];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;

  const diff = Math.abs(nx * LIGHT_DIR[0] + ny * LIGHT_DIR[1] + nz * LIGHT_DIR[2]);
  const spec = Math.pow(Math.max(0, diff), 9) * metalness * 58;
  const intensity = isCutFace ? 0.9 + diff * 0.16 : 0.42 + diff * 0.58;

  const r = Math.min(255, Math.max(0, Math.round(base[0] * intensity + spec)));
  const g = Math.min(255, Math.max(0, Math.round(base[1] * intensity + spec)));
  const bl = Math.min(255, Math.max(0, Math.round(base[2] * intensity + spec)));
  return `rgb(${r},${g},${bl})`;
}

// 沿主轴 X 生成同心圆环（支持半剖角度区间 [angStart, angEnd] + 红色剖面封口！）
function pushAxialAnnulus(
  out: Face3D[],
  x0: number,
  x1: number,
  rIn: number,
  rOut: number,
  segs: number,
  rotOffset: number,
  color: [number, number, number],
  opts?: {
    cutaway?: boolean;
    cutStart?: number;
    cutEnd?: number;
    metalness?: number;
    stripeEvery?: number;
    stripeColor?: [number, number, number];
    cutColor?: [number, number, number];
  }
) {
  const cutaway = opts?.cutaway ?? false;
  const cutStart = opts?.cutStart ?? -Math.PI * 0.15;
  const cutEnd = opts?.cutEnd ?? Math.PI * 0.72;
  const metalness = opts?.metalness ?? 0.45;
  const cutCol: [number, number, number] = opts?.cutColor ?? [224, 92, 78];

  const totalSpan = cutaway ? Math.PI * 2 - (cutEnd - cutStart) : Math.PI * 2;
  const startA = cutaway ? cutEnd : rotOffset;
  const steps = Math.max(6, Math.round((segs * totalSpan) / (Math.PI * 2)));

  for (let i = 0; i < steps; i++) {
    const a1 = startA + (i / steps) * totalSpan;
    const a2 = startA + ((i + 1) / steps) * totalSpan;
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const c2 = Math.cos(a2);
    const s2 = Math.sin(a2);

    const useStripe =
      opts?.stripeEvery && opts?.stripeColor && i % opts.stripeEvery === 0;
    const col = useStripe && opts?.stripeColor ? opts.stripeColor : color;

    // 外圆柱面
    out.push({
      pts: [
        [x0, c1 * rOut, s1 * rOut],
        [x1, c1 * rOut, s1 * rOut],
        [x1, c2 * rOut, s2 * rOut],
        [x0, c2 * rOut, s2 * rOut],
      ],
      color: col,
      metalness,
    });
    // 内圆柱面
    if (rIn > 0.5) {
      out.push({
        pts: [
          [x0, c1 * rIn, s1 * rIn],
          [x0, c2 * rIn, s2 * rIn],
          [x1, c2 * rIn, s2 * rIn],
          [x1, c1 * rIn, s1 * rIn],
        ],
        color: col,
        metalness: metalness * 0.85,
      });
    }
    // 左右两端环面
    out.push({
      pts: [
        [x0, c1 * rIn, s1 * rIn],
        [x0, c1 * rOut, s1 * rOut],
        [x0, c2 * rOut, s2 * rOut],
        [x0, c2 * rIn, s2 * rIn],
      ],
      color: col,
      metalness,
    });
    out.push({
      pts: [
        [x1, c1 * rIn, s1 * rIn],
        [x1, c2 * rIn, s2 * rIn],
        [x1, c2 * rOut, s2 * rOut],
        [x1, c1 * rOut, s1 * rOut],
      ],
      color: col,
      metalness,
    });
  }

  // 半剖模式的两个红色机加工剖切封口面
  if (cutaway) {
    for (const aCut of [startA, startA + totalSpan]) {
      const cc = Math.cos(aCut);
      const ss = Math.sin(aCut);
      out.push({
        pts: [
          [x0, cc * rIn, ss * rIn],
          [x1, cc * rIn, ss * rIn],
          [x1, cc * rOut, ss * rOut],
          [x0, cc * rOut, ss * rOut],
        ],
        color: cutCol,
        isCutFace: true,
      });
    }
  }
}

// 渲染单层内的所有面
function drawLayerFaces(
  ctx: CanvasRenderingContext2D,
  faces: Face3D[],
  project: (p: Vec3) => Projected,
  isDark: boolean
) {
  const items = faces.map((f) => {
    const proj = f.pts.map(project);
    let sumD = 0;
    for (let i = 0; i < proj.length; i++) sumD += proj[i].depth;
    return { f, proj, depth: sumD / proj.length };
  });
  items.sort((a, b) => a.depth - b.depth);

  for (let i = 0; i < items.length; i++) {
    const { f, proj } = items[i];
    if (proj.length < 3) continue;
    ctx.save();
    if (f.alpha !== undefined && f.alpha < 1) ctx.globalAlpha = f.alpha;
    ctx.beginPath();
    ctx.moveTo(proj[0].x, proj[0].y);
    for (let j = 1; j < proj.length; j++) ctx.lineTo(proj[j].x, proj[j].y);
    ctx.closePath();
    const fill = shadeRGB(f.color, f.pts, f.metalness ?? 0.4, f.isCutFace);
    const stroke = f.stroke ?? (isDark ? "rgba(15,23,42,0.32)" : "rgba(15,23,42,0.16)");
    fillAndSealFace(ctx, fill, stroke, 0.7);
    ctx.restore();
  }
}

// ============================================================================
// 3. 主页面组件
// ============================================================================
type ViewPreset = "iso" | "side" | "front";

const VIEW_PRESETS: Record<ViewPreset, CameraState> = {
  iso: { yaw: -0.46, pitch: 0.34, zoom: 1.04 },
  side: { yaw: 0.0, pitch: 0.06, zoom: 1.08 },
  front: { yaw: -1.18, pitch: 0.28, zoom: 1.02 },
};

export default function SinglePlateClutchPage() {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";

  // 离合器交互参数
  const [pedalPct, setPedalPct] = useState<number>(0);
  const [rpmIn, setRpmIn] = useState<number>(1800);
  const [mu, setMu] = useState<number>(0.32);
  const [loadNm, setLoadNm] = useState<number>(140);
  const [autoDemo, setAutoDemo] = useState<boolean>(true);

  // 视角与显示开关
  const [viewPreset, setViewPreset] = useState<ViewPreset>("iso");
  const [cutaway, setCutaway] = useState<boolean>(true);
  const [exploded, setExploded] = useState<boolean>(false);
  const [showAnnotations, setShowAnnotations] = useState<boolean>(true);
  const [pureMode, setPureMode] = useState<boolean>(false);

  const phys = useMemo(
    () => solveClutchPhysics(pedalPct, rpmIn, mu, loadNm),
    [pedalPct, rpmIn, mu, loadNm]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef<CameraState>({ ...VIEW_PRESETS.iso });
  const targetCamRef = useRef<CameraState>({ ...VIEW_PRESETS.iso });
  const velRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const spinRef = useRef<{ inRad: number; outRad: number; demoT: number }>({
    inRad: 0,
    outRad: 0,
    demoT: 0,
  });

  const stateRef = useRef({
    pedalPct,
    rpmIn,
    mu,
    loadNm,
    autoDemo,
    cutaway,
    exploded,
    showAnnotations,
    pureMode,
    isDark,
  });
  stateRef.current = {
    pedalPct,
    rpmIn,
    mu,
    loadNm,
    autoDemo,
    cutaway,
    exploded,
    showAnnotations,
    pureMode,
    isDark,
  };

  const applyPreset = useCallback((p: ViewPreset) => {
    setViewPreset(p);
    targetCamRef.current = { ...VIEW_PRESETS[p] };
    velRef.current = { yaw: 0, pitch: 0 };
  }, []);

  // 滚轮缩放
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: Event) => {
      const we = e as unknown as { deltaY: number; preventDefault: () => void };
      we.preventDefault();
      const factor = we.deltaY > 0 ? 0.91 : 1.1;
      targetCamRef.current.zoom = Math.max(0.65, Math.min(2.8, targetCamRef.current.zoom * factor));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // 60fps 实时动画与 3D 渲染循环
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let lastUiSync = 0;

    const frame = (now: number) => {
      if (document.hidden) {
        lastTs = now;
        rafId = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      const st = stateRef.current;

      // 自动周期演示：完全接合 → 半联动打滑 → 彻底分离 → 重新接合
      let curPedal = st.pedalPct;
      if (st.autoDemo) {
        spinRef.current.demoT += dt * 0.42;
        const wave = 0.5 - 0.5 * Math.cos(spinRef.current.demoT * Math.PI);
        // 在两端略作停留，便于看清接合与分离状态
        curPedal = Math.max(0, Math.min(100, (wave * 1.18 - 0.09) * 100));
        if (now - lastUiSync >= 90) {
          lastUiSync = now;
          setPedalPct(curPedal);
        }
      }

      const curPhys = solveClutchPhysics(curPedal, st.rpmIn, st.mu, st.loadNm);
      // 可视化角速度缩放（便于肉眼分辨主动/从动转速差）
      const visScale = 0.0022;
      spinRef.current.inRad += curPhys.rpmIn * visScale * dt * Math.PI * 2;
      spinRef.current.outRad += curPhys.rpmOut * visScale * dt * Math.PI * 2;

      // 相机阻尼惯性更新
      if (!dragRef.current.active) {
        targetCamRef.current.yaw += velRef.current.yaw;
        targetCamRef.current.pitch = Math.max(
          -0.95,
          Math.min(1.05, targetCamRef.current.pitch + velRef.current.pitch)
        );
        velRef.current.yaw *= Math.pow(0.04, dt);
        velRef.current.pitch *= Math.pow(0.04, dt);
      }
      const lerp = 1 - Math.exp(-11 * dt);
      camRef.current.yaw += (targetCamRef.current.yaw - camRef.current.yaw) * lerp;
      camRef.current.pitch += (targetCamRef.current.pitch - camRef.current.pitch) * lerp;
      camRef.current.zoom += (targetCamRef.current.zoom - camRef.current.zoom) * lerp;

      const canvas = canvasRef.current;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const tw = Math.max(300, Math.round(rect.width * dpr));
        const th = Math.max(240, Math.round(rect.height * dpr));
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          renderClutch3D(
            ctx,
            rect.width,
            rect.height,
            camRef.current,
            curPhys,
            spinRef.current.inRad,
            spinRef.current.outRad,
            st.cutaway,
            st.exploded,
            st.showAnnotations && !st.pureMode,
            st.isDark
          );
        }
      }
      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const onPointerDown = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, x: e.clientX, y: e.clientY };
    velRef.current = { yaw: 0, pitch: 0 };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);

  const onPointerMove = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    dragRef.current.x = e.clientX;
    dragRef.current.y = e.clientY;
    const dyaw = -dx * 0.0068;
    const dpitch = dy * 0.0058;
    targetCamRef.current.yaw += dyaw;
    targetCamRef.current.pitch = Math.max(-0.95, Math.min(1.05, targetCamRef.current.pitch + dpitch));
    velRef.current = { yaw: dyaw * 0.55, pitch: dpitch * 0.55 };
  }, []);

  const onPointerUp = useCallback((e: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }, []);

  // 联动特性曲线数据（随踏板行程 0%..100%）
  const charts = useMemo(() => {
    const steps = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const capPts = steps.map((p) => {
      const k = solveClutchPhysics(p, rpmIn, mu, loadNm);
      return { label: `${p}%`, value: Number(k.capacityNm.toFixed(1)) };
    });
    const transVals = steps.map((p) => {
      const k = solveClutchPhysics(p, rpmIn, mu, loadNm);
      return Number(k.transmittedNm.toFixed(1));
    });
    const rpmOutPts = steps.map((p) => {
      const k = solveClutchPhysics(p, rpmIn, mu, loadNm);
      return { label: `${p}%`, value: Math.round(k.rpmOut) };
    });
    const slipPowerPts = steps.map((p) => {
      const k = solveClutchPhysics(p, rpmIn, mu, loadNm);
      return { label: `${p}%`, value: Number(k.slipPowerKw.toFixed(2)) };
    });
    return { capPts, transVals, rpmOutPts, slipPowerPts };
  }, [rpmIn, mu, loadNm]);

  const regimeTone =
    phys.regime === "engaged"
      ? ("success" as const)
      : phys.regime === "slipping"
      ? ("warning" as const)
      : undefined;

  return (
    <Page
      title="单片摩擦离合器 3D 动态交互实验台"
      summary="飞轮、带扭转减振弹簧的摩擦盘、压盘、18 指膜片弹簧与分离轴承严格同心轴向分层装配，拖动离合踏板实时观察接合、半联动打滑与彻底分离全过程。"
      width="wide"
      lang="zh-Hans"
    >
      {/* 主 3D 视口区 */}
      <Section
        heading={pureMode ? undefined : "3D 同心轴向分层装配与离合演示"}
        caption={
          pureMode
            ? undefined
            : "拖拽任意 360° 阻尼旋转，滚轮缩放，双击复位；开启「轴向爆炸」可逐层展开检查飞轮、减振摩擦盘、压盘与膜片弹簧翘板动作。"
        }
        actions={
          <Button
            label={pureMode ? "退出纯净模式" : "纯净动态模式"}
            variant={pureMode ? "primary" : "quiet"}
            onClick={() => setPureMode((v) => !v)}
          />
        }
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: 10,
          }}
        >
          <Segmented<ViewPreset>
            value={viewPreset}
            onChange={applyPreset}
            options={[
              { value: "iso", label: "3D 等轴" },
              { value: "side", label: "剖面侧视" },
              { value: "front", label: "轴向正视" },
            ]}
          />
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <Button
              label={autoDemo ? "暂停循环" : "自动演示"}
              variant={autoDemo ? "primary" : "quiet"}
              icon="play"
              onClick={() => setAutoDemo((v) => !v)}
            />
            <Toggle label="壳体半剖" value={cutaway} onChange={setCutaway} />
            <Toggle label="轴向爆炸" value={exploded} onChange={setExploded} />
            {!pureMode && (
              <Toggle label="3D 标注" value={showAnnotations} onChange={setShowAnnotations} />
            )}
          </div>
        </div>

        {/* 3D Retina 视口 */}
        <div
          style={{
            position: "relative",
            width: "100%",
            height: pureMode ? 580 : 470,
            borderRadius: 14,
            overflow: "hidden",
            border: `1px solid ${theme.border.default}`,
            background: isDark ? "#0c121e" : "#f4f7fb",
            touchAction: "none",
            userSelect: "none",
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={() => applyPreset(viewPreset)}
            style={{ width: "100%", height: "100%", display: "block", cursor: "grab" }}
          />
          {!pureMode && (
            <div
              style={{
                position: "absolute",
                left: 14,
                bottom: 12,
                padding: "6px 10px",
                borderRadius: 8,
                fontSize: 12,
                background: isDark ? "rgba(15,23,42,0.8)" : "rgba(255,255,255,0.9)",
                color: theme.text.primary,
                border: `1px solid ${theme.border.subtle}`,
                pointerEvents: "none",
              }}
            >
              踏板 {phys.pedalPct.toFixed(0)}% · {phys.regimeLabel} · 主动 {phys.rpmIn} RPM → 从动{" "}
              {Math.round(phys.rpmOut)} RPM
            </div>
          )}
        </div>
      </Section>

      {/* 离合踏板行程与工况参数面板 */}
      {!pureMode && (
        <Section heading="离合踏板与工况参数" caption="拖动踏板行程切换完全接合 / 半联动滑磨 / 彻底分离">
          <div
            style={{
              padding: "14px 16px",
              borderRadius: 12,
              border: `1px solid ${theme.border.default}`,
              background: theme.bg.subtle,
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: theme.text.primary }}>
                离合踏板行程（踩下分离）：{phys.pedalPct.toFixed(0)}% — {phys.regimeLabel}
              </span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <Button
                  label="完全接合 0%"
                  variant="quiet"
                  onClick={() => {
                    setAutoDemo(false);
                    setPedalPct(0);
                  }}
                />
                <Button
                  label="半联动 46%"
                  variant="quiet"
                  onClick={() => {
                    setAutoDemo(false);
                    setPedalPct(46);
                  }}
                />
                <Button
                  label="彻底分离 100%"
                  variant="quiet"
                  onClick={() => {
                    setAutoDemo(false);
                    setPedalPct(100);
                  }}
                />
              </div>
            </div>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={phys.pedalPct}
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                setAutoDemo(false);
                setPedalPct(Number(e.target.value));
              }}
              style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
            />

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: 14,
                paddingTop: 6,
                borderTop: `1px solid ${theme.border.subtle}`,
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 12, color: theme.text.secondary }}>
                  发动机飞轮转速 n₁ = {rpmIn} RPM
                </span>
                <input
                  type="range"
                  min={600}
                  max={3600}
                  step={100}
                  value={rpmIn}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setRpmIn(Number(e.target.value))}
                  style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 12, color: theme.text.secondary }}>
                  摩擦片动摩擦系数 μ = {mu.toFixed(2)}
                </span>
                <input
                  type="range"
                  min={0.2}
                  max={0.45}
                  step={0.01}
                  value={mu}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setMu(Number(e.target.value))}
                  style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <span style={{ fontSize: 12, color: theme.text.secondary }}>
                  变速箱端负载阻力矩 T_load = {loadNm} N·m
                </span>
                <input
                  type="range"
                  min={40}
                  max={260}
                  step={10}
                  value={loadNm}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setLoadNm(Number(e.target.value))}
                  style={{ width: "100%", accentColor: theme.dataviz.categorical[0] }}
                />
              </div>
            </div>
          </div>
        </Section>
      )}

      {/* 实时指标 + 联动曲线 + 工程公式 */}
      {!pureMode && (
        <>
          <Section heading="实时动力学与热负荷监测">
            <Text>
              当前等效摩擦半径 Rm = {MEAN_RADIUS_MM.toFixed(1)} mm（单片双面摩擦 Z = 2），膜片弹簧满压紧力 F_max ={" "}
              {(CLUTCH_SPEC.maxClampN / 1000).toFixed(1)} kN。踩下踏板时分离轴承左移压迫膜片弹簧内指，利用支承环杠杆将压盘向右拉离摩擦盘。
            </Text>
            <Metrics
              metrics={[
                {
                  label: "当前工况 / 压紧力",
                  value: `${(phys.clampN / 1000).toFixed(2)} kN`,
                  detail: phys.regimeLabel,
                  tone: regimeTone,
                },
                {
                  label: "主动轴 / 从动轴转速",
                  value: `${phys.rpmIn} / ${Math.round(phys.rpmOut)} RPM`,
                  detail: `滑差率 ${(phys.slipRatio * 100).toFixed(1)}%`,
                },
                {
                  label: "实际传递扭矩 / 摩擦上限",
                  value: `${phys.transmittedNm.toFixed(0)} / ${phys.capacityNm.toFixed(0)} N·m`,
                  detail: `负载需求 ${loadNm} N·m`,
                },
                {
                  label: "半联动滑磨热功率",
                  value: `${phys.slipPowerKw.toFixed(2)} kW`,
                  detail: phys.slipPowerKw > 0.1 ? "摩擦片正在滑磨发热" : "无滑磨温升",
                  tone: phys.slipPowerKw > 5 ? "danger" : phys.slipPowerKw > 0.2 ? "warning" : undefined,
                },
              ]}
            />
          </Section>

          <Section heading="踏板行程特性曲线">
            <Grid columns={2}>
              <div>
                <Text>最大摩擦容量 Tc 与实际传递扭矩 T 随踏板行程变化</Text>
                <LineChart
                  points={charts.capPts}
                  lines={[{ label: "实际传递扭矩 T", values: charts.transVals }]}
                  labels={["摩擦转矩上限 Tc"]}
                  floor={0}
                  ceiling={420}
                  unit=" N·m"
                />
              </div>
              <div>
                <Text>半联动滑磨热功率 P_slip 随踏板行程变化（仅在打滑窗口形成热峰）</Text>
                <LineChart
                  points={charts.slipPowerPts}
                  labels={["滑磨生热功率 P_slip"]}
                  floor={0}
                  ceiling={Math.max(10, Math.ceil((loadNm * rpmIn * Math.PI) / 30000 / 2) * 2)}
                  unit=" kW"
                />
              </div>
            </Grid>
          </Section>

          <Section heading="单片离合器设计公式与结构要点">
            <Table
              columns={["关键部件 / 指标", "计算公式 / 力学原理", "工程作用"]}
              rows={[
                [
                  "静摩擦传递转矩 Tc",
                  "Tc = Z · μ · F_N · Rm（Z = 2 双摩擦面）",
                  "后备系数 β = Tc / T_max 通常取 1.3~1.7，既防打滑又能在过载时打滑保护变速箱",
                ],
                [
                  "等效摩擦半径 Rm",
                  "Rm = (2/3) · (R³ − r³) / (R² − r²)",
                  "均匀比压假设下的摩擦力矩等效作用半径（本模型 Rm = 86.1 mm）",
                ],
                [
                  "膜片弹簧杠杆机构",
                  "兼作压紧弹簧与 18 指分离杠杆",
                  "踩下踏板时分离轴承左推内端指尖，外缘绕支承环翘起拉回压盘，踏板力轻且高速不松压",
                ],
                [
                  "扭转减振摩擦盘",
                  "摩擦片外圈 + 6 组圆周螺旋减振弹簧 + 花键毂",
                  "吸收发动机曲轴周期性扭矩脉动，降低变速箱齿轮敲击噪声",
                ],
              ]}
            />
          </Section>
        </>
      )}
    </Page>
  );
}

// ============================================================================
// 4. 严格同心轴向 X 分层 3D 装配渲染器（ZERO CLIPPING）
// ============================================================================
function renderClutch3D(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cam: CameraState,
  phys: ClutchPhysics,
  rotIn: number,
  rotOut: number,
  cutaway: boolean,
  exploded: boolean,
  showAnnotations: boolean,
  isDark: boolean
) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = isDark ? "#0c121e" : "#f4f7fb";
  ctx.fillRect(0, 0, w, h);

  const { project, camDirX } = makeProjector(cam, w, h);

  // 柔和工作室径向背光 + 轴线参考线（沿 X 轴贯穿中心）
  const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.48, 20, w * 0.5, h * 0.52, Math.max(w, h) * 0.65);
  bgGrad.addColorStop(0, isDark ? "#162238" : "#ffffff");
  bgGrad.addColorStop(1, isDark ? "#090e18" : "#e8eef6");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  const axL = project([-195, 0, 0]);
  const axR = project([215, 0, 0]);
  ctx.strokeStyle = isDark ? "rgba(148,163,184,0.22)" : "rgba(15,23,42,0.16)";
  ctx.lineWidth = 1.2;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(axL.x, axL.y);
  ctx.lineTo(axR.x, axR.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // 各层严格不相交的轴向区间 [xStart, xEnd]
  const lift = phys.liftNorm; // 0 (完全接合) -> 1 (彻底分离)
  const exp = exploded ? 28 : 0;

  // Layer 0: 曲轴输入端 + 铸铁飞轮（含外圈起动齿圈）
  const x0a = -126 - 2 * exp;
  const x0b = -96 - 2 * exp;
  const xFlyA = x0b;
  const xFlyB = -68 - 2 * exp;

  // Layer 1: 摩擦盘（带 6 组扭转减振弹簧 + 花键毂）
  const gap1 = lift * 10 + exp;
  const xDiscA = xFlyB + gap1;
  const xDiscB = xDiscA + 15;

  // Layer 2: 铸铁压盘（随分离过程向右拉离摩擦盘）
  const gap2 = lift * 13 + exp;
  const xPressA = xDiscB + gap2;
  const xPressB = xPressA + 20;

  // Layer 3: 18 指膜片弹簧（锥形碟簧 + 内指杠杆倾角随 lift 实时翘动）
  const xDiaphA = xPressB + 2 + exp * 0.85;
  const xDiaphB = xDiaphA + 16;

  // Layer 4: 离合器盖后法兰 + 支承环（可半剖）
  const xCoverA = xDiaphB + 3 + exp * 0.85;
  const xCoverB = xCoverA + 14;

  // Layer 5: 分离轴承 + 拨叉（踩下踏板时向左推进压迫膜片指尖）
  const bearingTravel = (1 - lift) * 18;
  const xBearA = xCoverB + 4 + bearingTravel + exp * 0.7;
  const xBearB = xBearA + 18;

  // Layer 6: 变速箱花键输出轴端
  const xOutA = xBearB + 2;
  const xOutB = xOutA + 48;

  // 配色表
  const flywheelCol: [number, number, number] = [92, 104, 122];
  const gearRimCol: [number, number, number] = [132, 146, 166];
  const shaftInCol: [number, number, number] = [170, 184, 202];
  const shaftOutCol: [number, number, number] = [56, 178, 172];
  const pressCol: [number, number, number] = [148, 162, 182];
  const coverCol: [number, number, number] = [82, 134, 208];
  const diaphCol: [number, number, number] = [218, 168, 72];
  const bearingCol: [number, number, number] = [196, 206, 220];

  // 半联动打滑时摩擦片随滑磨热功率微微泛热橙色
  const heat = Math.min(1, phys.slipPowerKw / 14);
  const frictionCol: [number, number, number] = [
    Math.round(166 + heat * 78),
    Math.round(112 - heat * 26),
    Math.round(68 - heat * 32),
  ];

  // 构建 7 个严格轴向隔离的渲染层
  const buildLayer0 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 发动机曲轴端 + 转速标记条
    pushAxialAnnulus(f, x0a, x0b, 0, 22, 18, rotIn, shaftInCol, {
      metalness: 0.65,
      stripeEvery: 6,
      stripeColor: [232, 92, 76],
    });
    // 铸铁飞轮主盘
    pushAxialAnnulus(f, xFlyA, xFlyB, 14, 106, 28, rotIn, flywheelCol, {
      metalness: 0.45,
      stripeEvery: 7,
      stripeColor: [118, 132, 152],
    });
    // 飞轮外缘起动齿圈（24 齿完整 6 面闭合 3D 实体齿块，绝不空心）
    const ringTeeth = 24;
    const tx0 = xFlyA + 4;
    const tx1 = xFlyB - 4;
    for (let i = 0; i < ringTeeth; i++) {
      const a1 = rotIn + (i / ringTeeth) * Math.PI * 2;
      const a2 = a1 + (Math.PI * 2) / (ringTeeth * 2.05);
      const r1 = 104.5;
      const r2 = 113;
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const c2 = Math.cos(a2);
      const s2 = Math.sin(a2);
      // 齿顶面
      f.push({
        pts: [
          [tx0, c1 * r2, s1 * r2],
          [tx1, c1 * r2, s1 * r2],
          [tx1, c2 * r2, s2 * r2],
          [tx0, c2 * r2, s2 * r2],
        ],
        color: gearRimCol,
        metalness: 0.62,
      });
      // 两侧齿面
      f.push({
        pts: [
          [tx0, c1 * r1, s1 * r1],
          [tx1, c1 * r1, s1 * r1],
          [tx1, c1 * r2, s1 * r2],
          [tx0, c1 * r2, s1 * r2],
        ],
        color: gearRimCol,
        metalness: 0.55,
      });
      f.push({
        pts: [
          [tx0, c2 * r1, s2 * r1],
          [tx0, c2 * r2, s2 * r2],
          [tx1, c2 * r2, s2 * r2],
          [tx1, c2 * r1, s2 * r1],
        ],
        color: gearRimCol,
        metalness: 0.55,
      });
      // 左右两端面封口
      f.push({
        pts: [
          [tx0, c1 * r1, s1 * r1],
          [tx0, c1 * r2, s1 * r2],
          [tx0, c2 * r2, s2 * r2],
          [tx0, c2 * r1, s2 * r1],
        ],
        color: gearRimCol,
        metalness: 0.5,
      });
      f.push({
        pts: [
          [tx1, c1 * r1, s1 * r1],
          [tx1, c2 * r1, s2 * r1],
          [tx1, c2 * r2, s2 * r2],
          [tx1, c1 * r2, s1 * r2],
        ],
        color: gearRimCol,
        metalness: 0.58,
      });
    }
    return f;
  };

  const buildLayer1 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 中心从动花键轴段（严格限于 Layer 1 区间）
    pushAxialAnnulus(f, xDiscA, xDiscB, 0, 15, 14, rotOut, shaftOutCol, {
      metalness: 0.62,
      stripeEvery: 5,
      stripeColor: [236, 246, 252],
    });
    // 从动盘钢质毂盘
    pushAxialAnnulus(f, xDiscA + 3, xDiscB - 3, 15, 68, 22, rotOut, [136, 148, 166], {
      metalness: 0.5,
    });
    // 外圈双面复合摩擦衬片（带径向散热槽纹）
    pushAxialAnnulus(f, xDiscA, xDiscB, 68, 102, 28, rotOut, frictionCol, {
      metalness: 0.2,
      stripeEvery: 4,
      stripeColor: [110, 74, 46],
    });
    // 6 组圆周扭转减振螺旋弹簧（完整 6 面闭合 3D 实体弹簧包，绝不空心）
    for (let k = 0; k < 6; k++) {
      const a = rotOut + (k / 6) * Math.PI * 2;
      const rMid = 44;
      const a1 = a - 0.22;
      const a2 = a + 0.22;
      const p1y = Math.cos(a1) * rMid;
      const p1z = Math.sin(a1) * rMid;
      const p2y = Math.cos(a2) * rMid;
      const p2z = Math.sin(a2) * rMid;
      const ny = -Math.sin(a) * 6.5;
      const nz = Math.cos(a) * 6.5;
      const sx0 = xDiscA + 1.0;
      const sx1 = xDiscB - 1.0;
      const springCol: [number, number, number] = [234, 186, 78];
      const springSideCol: [number, number, number] = [196, 146, 52];
      // 前后两面
      f.push({
        pts: [
          [sx1, p1y - ny, p1z - nz],
          [sx1, p2y - ny, p2z - nz],
          [sx1, p2y + ny, p2z + nz],
          [sx1, p1y + ny, p1z + nz],
        ],
        color: springCol,
        metalness: 0.62,
      });
      f.push({
        pts: [
          [sx0, p1y - ny, p1z - nz],
          [sx0, p1y + ny, p1z + nz],
          [sx0, p2y + ny, p2z + nz],
          [sx0, p2y - ny, p2z - nz],
        ],
        color: springCol,
        metalness: 0.62,
      });
      // 上下外缘与两端封口（完整闭合六面体）
      f.push({
        pts: [
          [sx0, p1y + ny, p1z + nz],
          [sx1, p1y + ny, p1z + nz],
          [sx1, p2y + ny, p2z + nz],
          [sx0, p2y + ny, p2z + nz],
        ],
        color: springSideCol,
        metalness: 0.55,
      });
      f.push({
        pts: [
          [sx0, p1y - ny, p1z - nz],
          [sx0, p2y - ny, p2z - nz],
          [sx1, p2y - ny, p2z - nz],
          [sx1, p1y - ny, p1z - nz],
        ],
        color: springSideCol,
        metalness: 0.55,
      });
      f.push({
        pts: [
          [sx0, p1y - ny, p1z - nz],
          [sx1, p1y - ny, p1z - nz],
          [sx1, p1y + ny, p1z + nz],
          [sx0, p1y + ny, p1z + nz],
        ],
        color: springSideCol,
        metalness: 0.5,
      });
      f.push({
        pts: [
          [sx0, p2y - ny, p2z - nz],
          [sx0, p2y + ny, p2z + nz],
          [sx1, p2y + ny, p2z + nz],
          [sx1, p2y - ny, p2z - nz],
        ],
        color: springSideCol,
        metalness: 0.5,
      });
    }
    // 外围可半剖壳体筒壁段（严格位于 R ∈ [106, 113]，完全包覆在摩擦盘外侧零穿模）
    pushAxialAnnulus(f, xDiscA, xDiscB, 106, 113, 40, rotIn, coverCol, {
      cutaway,
      metalness: 0.52,
    });
    return f;
  };

  const buildLayer2 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 中心从动轴段
    pushAxialAnnulus(f, xPressA, xPressB, 0, 15, 22, rotOut, shaftOutCol, {
      metalness: 0.62,
      stripeEvery: 5,
      stripeColor: [236, 246, 252],
    });
    // 厚重铸铁压盘环（可半剖以便侧视看清摩擦界面）
    pushAxialAnnulus(f, xPressA, xPressB, 62, 103, 40, rotIn, pressCol, {
      cutaway,
      metalness: 0.52,
      stripeEvery: 7,
      stripeColor: [182, 194, 212],
    });
    // 壳体筒壁段
    pushAxialAnnulus(f, xPressA, xPressB, 106, 113, 40, rotIn, coverCol, {
      cutaway,
      metalness: 0.52,
    });
    return f;
  };

  const buildLayer3 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 中心从动轴段
    pushAxialAnnulus(f, xDiaphA, xDiaphB, 0, 15, 14, rotOut, shaftOutCol, {
      metalness: 0.62,
    });
    // 膜片弹簧外圈碟簧锥面（随 lift 绕支承环 R=78 杠杆翘动！）
    const fingers = 18;
    const xFulcrum = (xDiaphA + xDiaphB) * 0.52;
    const outerOffset = (lift - 0.5) * 5.5;  // 分离时外缘向右翘起 (+X)
    const innerOffset = -(lift - 0.5) * 11;  // 分离时内指被轴承向左压下 (-X)
    const rOuter = 96;
    const rPivot = 74;
    const rInner = 34;

    for (let i = 0; i < fingers; i++) {
      const aMid = rotIn + (i / fingers) * Math.PI * 2;
      const halfOuter = (Math.PI / fingers) * 0.92;
      const halfInner = (Math.PI / fingers) * 0.56;
      // 如果开启半剖，跳过正前方 4 片指条让视野直达内部压盘与花键轴
      const normA = ((aMid % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      if (cutaway && normA > 0.25 && normA < 1.85) continue;

      const c1 = Math.cos(aMid - halfOuter);
      const s1 = Math.sin(aMid - halfOuter);
      const c2 = Math.cos(aMid + halfOuter);
      const s2 = Math.sin(aMid + halfOuter);
      const ci1 = Math.cos(aMid - halfInner);
      const si1 = Math.sin(aMid - halfInner);
      const ci2 = Math.cos(aMid + halfInner);
      const si2 = Math.sin(aMid + halfInner);

      const xOut = xFulcrum + outerOffset;
      const xIn = xFulcrum + innerOffset;
      const thk = 2.8; // 真实弹簧钢板厚度 2.8mm，双面 + 侧壁闭合实体

      // 外段碟簧环片（前后双面 + 外缘厚度面）
      f.push({
        pts: [
          [xFulcrum - thk * 0.5, c1 * rPivot, s1 * rPivot],
          [xOut - thk * 0.5, c1 * rOuter, s1 * rOuter],
          [xOut - thk * 0.5, c2 * rOuter, s2 * rOuter],
          [xFulcrum - thk * 0.5, c2 * rPivot, s2 * rPivot],
        ],
        color: diaphCol,
        metalness: 0.65,
      });
      f.push({
        pts: [
          [xFulcrum + thk * 0.5, c1 * rPivot, s1 * rPivot],
          [xFulcrum + thk * 0.5, c2 * rPivot, s2 * rPivot],
          [xOut + thk * 0.5, c2 * rOuter, s2 * rOuter],
          [xOut + thk * 0.5, c1 * rOuter, s1 * rOuter],
        ],
        color: diaphCol,
        metalness: 0.68,
      });
      f.push({
        pts: [
          [xOut - thk * 0.5, c1 * rOuter, s1 * rOuter],
          [xOut + thk * 0.5, c1 * rOuter, s1 * rOuter],
          [xOut + thk * 0.5, c2 * rOuter, s2 * rOuter],
          [xOut - thk * 0.5, c2 * rOuter, s2 * rOuter],
        ],
        color: [188, 138, 52],
        metalness: 0.6,
      });

      // 内段弹性分离指（前后双面 + 内端指尖封口 + 两侧厚度面）
      f.push({
        pts: [
          [xIn - thk * 0.5, ci1 * rInner, si1 * rInner],
          [xFulcrum - thk * 0.5, ci1 * rPivot, si1 * rPivot],
          [xFulcrum - thk * 0.5, ci2 * rPivot, si2 * rPivot],
          [xIn - thk * 0.5, ci2 * rInner, si2 * rInner],
        ],
        color: [236, 188, 92],
        metalness: 0.72,
      });
      f.push({
        pts: [
          [xIn + thk * 0.5, ci1 * rInner, si1 * rInner],
          [xIn + thk * 0.5, ci2 * rInner, si2 * rInner],
          [xFulcrum + thk * 0.5, ci2 * rPivot, si2 * rPivot],
          [xFulcrum + thk * 0.5, ci1 * rPivot, si1 * rPivot],
        ],
        color: [236, 188, 92],
        metalness: 0.74,
      });
      f.push({
        pts: [
          [xIn - thk * 0.5, ci1 * rInner, si1 * rInner],
          [xIn + thk * 0.5, ci1 * rInner, si1 * rInner],
          [xIn + thk * 0.5, ci2 * rInner, si2 * rInner],
          [xIn - thk * 0.5, ci2 * rInner, si2 * rInner],
        ],
        color: [196, 146, 56],
        metalness: 0.6,
      });
    }
    // 壳体筒壁段
    pushAxialAnnulus(f, xDiaphA, xDiaphB, 106, 113, 40, rotIn, coverCol, {
      cutaway,
      metalness: 0.52,
    });
    return f;
  };

  const buildLayer4 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 中心从动轴段
    pushAxialAnnulus(f, xCoverA, xCoverB, 0, 15, 22, rotOut, shaftOutCol, {
      metalness: 0.62,
    });
    // 离合器盖后端冲压法兰（中间留 R=48 大孔让分离轴承通过）
    pushAxialAnnulus(f, xCoverA, xCoverB, 48, 113, 40, rotIn, coverCol, {
      cutaway,
      metalness: 0.55,
      stripeEvery: 7,
      stripeColor: [110, 158, 226],
    });
    return f;
  };

  const buildLayer5 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 中心从动轴段
    pushAxialAnnulus(f, xBearA, xBearB, 0, 15, 22, rotOut, shaftOutCol, {
      metalness: 0.62,
    });
    // 分离轴承（不随飞轮高速公转，仅在导套上轴向滑动）
    pushAxialAnnulus(f, xBearA, xBearB, 22, 42, 32, 0, bearingCol, {
      metalness: 0.72,
      stripeEvery: 5,
      stripeColor: [148, 160, 178],
    });
    // 下方分离拨叉臂（完整 6 面闭合铸铁实体拨叉，前后左右上下全封口）
    const forkX = (xBearA + xBearB) * 0.5;
    const forkCol: [number, number, number] = [212, 116, 82];
    const forkSide: [number, number, number] = [178, 92, 62];
    const fx0 = forkX - 5;
    const fx1 = forkX + 5;
    const bx0 = fx0 + lift * 12;
    const bx1 = fx1 + lift * 12;
    // 左右侧面
    f.push({
      pts: [
        [fx0, -8, -40],
        [fx1, -8, -40],
        [bx1, -8, -118],
        [bx0, -8, -118],
      ],
      color: forkCol,
      metalness: 0.45,
    });
    f.push({
      pts: [
        [fx0, 8, -40],
        [bx0, 8, -118],
        [bx1, 8, -118],
        [fx1, 8, -40],
      ],
      color: forkCol,
      metalness: 0.45,
    });
    // 前后厚度面与底面封口
    f.push({
      pts: [
        [fx0, -8, -40],
        [bx0, -8, -118],
        [bx0, 8, -118],
        [fx0, 8, -40],
      ],
      color: forkSide,
      metalness: 0.42,
    });
    f.push({
      pts: [
        [fx1, -8, -40],
        [fx1, 8, -40],
        [bx1, 8, -118],
        [bx1, -8, -118],
      ],
      color: forkSide,
      metalness: 0.48,
    });
    f.push({
      pts: [
        [bx0, -8, -118],
        [bx1, -8, -118],
        [bx1, 8, -118],
        [bx0, 8, -118],
      ],
      color: forkSide,
      metalness: 0.4,
    });
    return f;
  };

  const buildLayer6 = (): Face3D[] => {
    const f: Face3D[] = [];
    // 变速箱花键输入轴输出端 + 醒目旋转指示条
    pushAxialAnnulus(f, xOutA, xOutB, 0, 15, 16, rotOut, shaftOutCol, {
      metalness: 0.68,
      stripeEvery: 4,
      stripeColor: [240, 248, 255],
    });
    // 输出端旋转指示法兰盘（一眼看出从动轴在同步转、打滑慢转还是停转）
    pushAxialAnnulus(f, xOutB - 12, xOutB - 2, 15, 34, 16, rotOut, [45, 212, 191], {
      metalness: 0.65,
      stripeEvery: 4,
      stripeColor: [15, 23, 42],
    });
    return f;
  };

  // 按相机 X 视角方向严格有序绘制 7 个轴向层 → 360° 全角度零穿模！
  const builders = [
    buildLayer0,
    buildLayer1,
    buildLayer2,
    buildLayer3,
    buildLayer4,
    buildLayer5,
    buildLayer6,
  ];
  const ordered = camDirX >= 0 ? builders : [...builders].reverse();
  for (let i = 0; i < ordered.length; i++) {
    drawLayerFaces(ctx, ordered[i](), project, isDark);
  }

  // --------------------------------------------------------------------------
  // LAYER 7: 可开关 3D 工程标注（错落分布在上下空白区，不遮挡核心模型）
  // --------------------------------------------------------------------------
  if (showAnnotations) {
    ctx.save();
    const labelBg = isDark ? "rgba(15,23,42,0.86)" : "rgba(255,255,255,0.92)";
    const labelFg = isDark ? "#f1f5f9" : "#0f172a";

    const drawCallout = (anchor: Vec3, labelPos: Vec3, text: string, accent: string) => {
      const p1 = project(anchor);
      const p2 = project(labelPos);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = "600 11px system-ui, -apple-system, sans-serif";
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = labelBg;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(p2.x - tw / 2 - 7, p2.y - 10, tw + 14, 19, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = labelFg;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, p2.x, p2.y - 0.5);
    };

    const cBlue = isDark ? "#60a5fa" : "#2563eb";
    const cAmber = isDark ? "#fbbf24" : "#d97706";
    const cTeal = isDark ? "#2dd4bf" : "#0d9488";
    const cRose = isDark ? "#fb7185" : "#e11d48";

    drawCallout(
      [(xFlyA + xFlyB) * 0.5, 0, 104],
      [(xFlyA + xFlyB) * 0.5 - 24, 0, 146],
      `飞轮 n₁=${phys.rpmIn} RPM`,
      cBlue
    );
    drawCallout(
      [(xDiscA + xDiscB) * 0.5, 0, -96],
      [(xDiscA + xDiscB) * 0.5 - 12, 0, -142],
      phys.regime === "slipping" ? "摩擦盘（半联动打滑中）" : "摩擦盘（含减振弹簧）",
      cAmber
    );
    drawCallout(
      [(xDiaphA + xDiaphB) * 0.5, 0, 88],
      [(xDiaphA + xDiaphB) * 0.5 + 14, 0, 146],
      "18指膜片弹簧",
      cRose
    );
    drawCallout(
      [(xBearA + xBearB) * 0.5, 0, -40],
      [(xBearA + xBearB) * 0.5 + 26, 0, -138],
      "分离轴承与拨叉",
      cRose
    );
    drawCallout(
      [xOutB - 8, 0, 32],
      [xOutB + 12, 0, 96],
      `输出轴 n₂=${Math.round(phys.rpmOut)} RPM`,
      cTeal
    );
    ctx.restore();
  }
}
