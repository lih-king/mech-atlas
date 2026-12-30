import manifest from "./data/manifest.json";

export type Mechanism = {
  num: number;
  id: string;
  file: string;
  title: string;
  category: string;
  summary: string;
};

export const MECHANISMS = manifest as Mechanism[];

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
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = `${padNum(item.num)} ${item.num} ${item.title} ${item.category} ${item.summary}`.toLowerCase();
  return hay.includes(q);
}
