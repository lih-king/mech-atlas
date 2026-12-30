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
};

type ManifestItem = {
  num: number;
  id: string;
  file: string;
  title: string;
  category: string;
  summary: string;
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
  };
}

export const MECHANISMS = (manifest as ManifestItem[]).map(withEngineering);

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
  const hay = [
    padNum(item.num),
    String(item.num),
    item.title,
    item.category,
    item.summary,
    item.principle,
    item.highlights.join(" "),
    item.applications.join(" "),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}
