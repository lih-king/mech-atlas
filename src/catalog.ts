import manifest from "./data/manifest.json";
import { engineeringFor, type EngineeringNotes } from "./data/engineering";

export type Mechanism = {
  num: number;
  id: string;
  file: string;
  title: string;
  category: string;
  summary: string;
  principle: string;
  highlights: string[];
  applications: string[];
  aliases: string;
};

type ManifestItem = {
  num: number;
  id: string;
  file: string;
  title: string;
  category: string;
  summary: string;
};

const ALIASES: Record<number, string> = {
  1: "turning tool lathe cutting rake clearance orthogonal angle 刀具 车削 前角 后角",
  2: "involute spur gear meshing pitch circle pressure angle undercut 直齿轮 渐开线 根切",
  3: "four bar four-bar linkage grashof crank rocker dead center 四杆 格拉肖夫 急回 死点",
  4: "cam follower roller harmonic displacement velocity acceleration 凸轮 简谐 推程",
  5: "planetary epicyclic gear reducer sun planet carrier ring 2k-h 行星轮 太阳轮 内齿圈",
  6: "worm gear wheel self-locking lead angle crossed axis 蜗杆 蜗轮 自锁 导程角",
  7: "slider crank crank-slider piston tdc bdc offset quick return 曲柄滑块 活塞 止点",
  8: "geneva drive maltese cross intermittent dwell indexing 槽轮 马耳他 间歇",
  9: "ball screw leadscrew recirculating linear guide cnc feed 滚珠丝杠 导轨 数控",
  10: "bevel gear miter orthogonal cone gear 锥齿轮 伞齿轮 正交",
  11: "ratchet pawl one-way intermittent check pawl 棘轮 棘爪 单向",
  12: "universal joint cardan hooke u-joint double constant velocity 万向节 虎克铰 等速",
  13: "differential bevel gear spider automotive car slip 差速器 盆齿 打滑",
  14: "shaper slotted link whitworth quick return oscillating guide 摆动导杆 牛头刨床 急回",
  15: "timing belt synchronous belt pulley tensioner toothed belt 同步带 齿形带 张紧轮",
  16: "deep groove ball bearing rolling bearing cage stribeck radial 深沟球轴承 滚动轴承 保持架",
  17: "rack and pinion steering ackermann ackerman 齿轮齿条 转向 阿克曼",
  18: "screw jack leadscrew trapezoidal thread self-locking lift 螺旋千斤顶 梯形螺纹 自锁",
  19: "roller chain sprocket polygonal chordal action 滚子链 链轮 多边形效应",
  20: "oldham coupling cross slider eccentric constant velocity 十字滑块 欧德汉姆 联轴器",
  21: "intermittent gear mutilated gear locking arc dwell 不完全齿轮 锁止弧 星盘",
  22: "single plate clutch friction clutch diaphragm spring flywheel 离合器 飞轮 膜片弹簧 半联动",
  23: "parallel gripper linkage robot jaw parallelogram 机械手 夹爪 平行连杆 虚功",
};

function withEngineering(item: ManifestItem): Mechanism {
  const notes: EngineeringNotes = engineeringFor(item.num) ?? {
    principle: item.summary,
    highlights: [],
    applications: [],
  };
  return {
    num: item.num,
    id: item.id,
    file: item.file,
    title: item.title,
    category: item.category,
    summary: item.summary,
    principle: notes.principle,
    highlights: notes.highlights,
    applications: notes.applications,
    aliases: ALIASES[item.num] ?? "",
  };
}

export const MECHANISMS = (manifest as ManifestItem[]).map(withEngineering);

const SEARCH_INDEX = new Map<number, string>(
  MECHANISMS.map((item) => [
    item.num,
    [
      padNum(item.num),
      String(item.num),
      item.title,
      item.category,
      item.summary,
      item.principle,
      item.highlights.join(" "),
      item.applications.join(" "),
      item.aliases,
    ]
      .join(" ")
      .toLowerCase(),
  ]),
);

export const CATEGORIES = [
  "齿轮传动",
  "连杆机构",
  "凸轮与间歇",
  "螺旋与直线",
  "带链与轴承",
  "联轴器与离合",
  "刀具与切削",
] as const;

export const CATEGORY_TONE: Record<string, string> = {
  齿轮传动: "#1d4e89",
  连杆机构: "#b45309",
  凸轮与间歇: "#0f766e",
  螺旋与直线: "#4338ca",
  带链与轴承: "#475569",
  联轴器与离合: "#9f1239",
  刀具与切削: "#c2410c",
};

export function padNum(num: number) {
  return String(num).padStart(2, "0");
}

export function findMechanism(num: number) {
  return MECHANISMS.find((item) => item.num === num) ?? null;
}

export function matchesQuery(item: Mechanism, query: string) {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/^#+/, ""))
    .filter(Boolean);
  if (tokens.length === 0) return true;
  const hay = SEARCH_INDEX.get(item.num) ?? "";
  return tokens.every((token) => hay.includes(token));
}

const VISITED_KEY = "mech-atlas:visited";

export function loadVisited(): Set<number> {
  try {
    const raw = window.localStorage.getItem(VISITED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 23));
  } catch {
    return new Set();
  }
}

export function saveVisited(visited: ReadonlySet<number>) {
  try {
    window.localStorage.setItem(VISITED_KEY, JSON.stringify(Array.from(visited).sort((a, b) => a - b)));
  } catch {
    // Ignore storage errors (private browsing / quota)
  }
}
