import * as React from "react";
import type {
  CSSProperties,
  ChangeEvent,
  PointerEvent,
  ReactNode,
  SyntheticEvent,
} from "react";

export type { CSSProperties, ChangeEvent, PointerEvent, ReactNode, SyntheticEvent };
export const useState = React.useState;
export const useEffect = React.useEffect;
export const useRef = React.useRef;
export const useMemo = React.useMemo;
export const useCallback = React.useCallback;

export {
  shadeStudioMetal,
  fillAndSealFace,
  drawStudioBackdrop,
  drawStudioCallout,
  type RGBTuple,
} from "./render3d";

export type ThemeKind = "light" | "dark";
export type WorkbenchMode = "split" | "stack";

const FONT_SANS =
  '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Source Han Sans SC", system-ui, sans-serif';
const FONT_MONO = '"IBM Plex Mono", "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace';

export const LIGHT_THEME = {
  kind: "light" as ThemeKind,
  text: {
    primary: "#132030",
    secondary: "#425466",
    tertiary: "#5c7084",
    danger: "#c81e1e",
    success: "#0d7a4e",
    accent: "#1a56db",
  },
  border: {
    default: "#c5d2df",
    subtle: "#dde6ef",
    weak: "#e6edf4",
    strong: "#93a8bc",
  },
  bg: {
    base: "#ffffff",
    subtle: "#f3f7fb",
  },
  fill: {
    accent: "#1a56db",
  },
  radius: { md: 10, xl: 14 },
  font: {
    family: FONT_SANS,
    body: { fontSize: 14 },
    body2: { fontSize: 13 },
    mono: FONT_MONO,
    caption: { fontSize: 12 },
    label: { fontSize: 13 },
  },
  weight: { semibold: 600 },
  dataviz: {
    categorical: [
      "#1a56db",
      "#d9580d",
      "#0d8a7e",
      "#b8620a",
      "#6d28d9",
      "#0b7fab",
      "#c2185b",
      "#4d7c0f",
      "#475569",
      "#d9580d",
      "#4338ca",
      "#0d8a7e",
    ],
    areaAlpha: 0.14,
    negative: "#c81e1e",
  },
};

export const DARK_THEME: typeof LIGHT_THEME = {
  kind: "dark",
  text: {
    primary: "#e6eef8",
    secondary: "#9fb2c8",
    tertiary: "#7b90a8",
    danger: "#f87171",
    success: "#34d399",
    accent: "#38bdf8",
  },
  border: {
    default: "#28394f",
    subtle: "#1e2c3f",
    weak: "#192536",
    strong: "#3d5370",
  },
  bg: {
    base: "#111a28",
    subtle: "#162234",
  },
  fill: {
    accent: "#0284c7",
  },
  radius: { md: 10, xl: 14 },
  font: {
    family: FONT_SANS,
    body: { fontSize: 14 },
    body2: { fontSize: 13 },
    mono: FONT_MONO,
    caption: { fontSize: 12 },
    label: { fontSize: 13 },
  },
  weight: { semibold: 600 },
  dataviz: {
    categorical: [
      "#38bdf8",
      "#fb923c",
      "#2dd4bf",
      "#fbbf24",
      "#a78bfa",
      "#22d3ee",
      "#f472b6",
      "#a3e635",
      "#94a3b8",
      "#fb923c",
      "#818cf8",
      "#2dd4bf",
    ],
    areaAlpha: 0.18,
    negative: "#f87171",
  },
};

const ThemeContext = React.createContext<typeof LIGHT_THEME>(LIGHT_THEME);
const WorkbenchContext = React.createContext<WorkbenchMode>("split");

export function GrokThemeProvider({
  mode,
  workbench = "split",
  children,
}: {
  mode: ThemeKind;
  workbench?: WorkbenchMode;
  children: ReactNode;
}) {
  const theme = mode === "dark" ? DARK_THEME : LIGHT_THEME;
  return (
    <ThemeContext.Provider value={theme}>
      <WorkbenchContext.Provider value={workbench}>{children}</WorkbenchContext.Provider>
    </ThemeContext.Provider>
  );
}

export function useGrokTheme() {
  return React.useContext(ThemeContext);
}

export function useWorkbenchMode() {
  return React.useContext(WorkbenchContext);
}

export function useCanvasWheel(
  ref: React.RefObject<HTMLCanvasElement | null>,
  onWheel: (e: WheelEvent) => void,
) {
  const handlerRef = React.useRef(onWheel);
  handlerRef.current = onWheel;
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = (e: WheelEvent) => handlerRef.current(e);
    el.addEventListener("wheel", listener, { passive: false });
    return () => el.removeEventListener("wheel", listener);
  }, [ref]);
}

export function useCanvasResize(ref: React.RefObject<HTMLElement | null>): number {
  const [rev, setRev] = React.useState(0);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => setRev((v) => v + 1));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [ref]);
  return rev;
}

type Tone = "info" | "success" | "warning" | "danger" | "neutral" | string;

const TONE_LIGHT: Record<string, string> = {
  info: "#1a56db",
  success: "#0d7a4e",
  warning: "#b8620a",
  danger: "#c81e1e",
  neutral: "#425466",
};

const TONE_DARK: Record<string, string> = {
  info: "#38bdf8",
  success: "#34d399",
  warning: "#fbbf24",
  danger: "#f87171",
  neutral: "#9fb2c8",
};

function toneColor(tone: Tone | undefined, isDark: boolean) {
  const palette = isDark ? TONE_DARK : TONE_LIGHT;
  const fallback = isDark ? DARK_THEME.text.primary : LIGHT_THEME.text.primary;
  if (!tone) return fallback;
  return palette[tone] ?? fallback;
}

function renderCellText(cell: unknown, isDark: boolean): ReactNode {
  if (cell && typeof cell === "object" && !Array.isArray(cell) && "text" in (cell as object)) {
    const typed = cell as { text: ReactNode; tone?: Tone };
    return (
      <span style={{ color: toneColor(typed.tone, isDark), fontWeight: typed.tone ? 600 : 400 }}>
        {typed.text}
      </span>
    );
  }
  return cell as ReactNode;
}

function flattenRenderableChildren(children: ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  const walk = (nodes: ReactNode) => {
    React.Children.forEach(nodes, (child) => {
      if (child === null || child === undefined || typeof child === "boolean") return;
      if (React.isValidElement<{ children?: ReactNode }>(child) && child.type === React.Fragment) {
        walk(child.props.children);
        return;
      }
      out.push(child);
    });
  };
  walk(children);
  return out;
}

function getSectionHeading(node: ReactNode): string {
  if (!React.isValidElement<{ heading?: ReactNode }>(node)) return "";
  const h = node.props.heading;
  return typeof h === "string" ? h : "";
}

type InspectorTab = {
  id: string;
  label: string;
  nodes: ReactNode[];
};

function buildInspectorTabs(rest: ReactNode[]): InspectorTab[] {
  if (rest.length <= 2) {
    return [{ id: "main", label: "参数与数据", nodes: rest }];
  }
  const primaryNodes = rest.slice(0, 2);
  if (rest.length === 3) {
    const h2 = getSectionHeading(rest[2]);
    const tab2Label = /曲线|分布|效率|对比|结构/.test(h2) ? "曲线与参考" : "原理与公式";
    return [
      { id: "main", label: "调节与数据", nodes: primaryNodes },
      { id: "ref", label: tab2Label, nodes: [rest[2]] },
    ];
  }
  const h2 = getSectionHeading(rest[2]);
  const tab2Label = /校验|装配/.test(h2)
    ? "装配校验"
    : /曲线|简图|图/.test(h2)
      ? "曲线分析"
      : "分析与图表";
  return [
    { id: "main", label: "调节与数据", nodes: primaryNodes },
    { id: "analysis", label: tab2Label, nodes: [rest[2]] },
    { id: "ref", label: "原理与公式", nodes: rest.slice(3) },
  ];
}

export function Page({
  title,
  summary: _summary,
  children,
  width,
  lang,
}: {
  title?: ReactNode;
  summary?: ReactNode;
  children?: ReactNode;
  width?: string;
  lang?: string;
}) {
  const workbench = useWorkbenchMode();
  const items = flattenRenderableChildren(children);
  const primary = items[0] ?? null;
  const rest = items.slice(1).filter((node) => {
    if (React.isValidElement(node) && node.type === Divider) return false;
    return true;
  });

  const tabs = React.useMemo(() => buildInspectorTabs(rest), [rest]);
  const [activeTab, setActiveTab] = React.useState(0);

  React.useEffect(() => {
    setActiveTab(0);
  }, [title]);

  const safeTab = activeTab < tabs.length ? activeTab : 0;
  const canSplit = workbench === "split" && primary !== null && rest.length > 0;
  const showTabs = tabs.length > 1;

  const inspectorPanel =
    rest.length > 0 ? (
      <div className="gk-inspector-shell">
        {showTabs ? (
          <div className="gk-inspector-tabs" role="tablist" aria-label="实验台信息面板">
            {tabs.map((tab, idx) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={idx === safeTab}
                className={`gk-inspector-tab${idx === safeTab ? " is-active" : ""}`}
                onClick={() => setActiveTab(idx)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : null}
        <div className="gk-inspector-body">{tabs[safeTab]?.nodes}</div>
      </div>
    ) : null;

  return (
    <article
      className={`gk-page${width === "wide" ? " gk-page-wide" : ""}${canSplit ? " gk-page-split" : ""}`}
      lang={lang}
    >
      {title ? <h1 className="sr-only">{title}</h1> : null}
      {canSplit ? (
        <div className="gk-workbench">
          <div className="gk-workbench-stage">{primary}</div>
          <div className="gk-workbench-inspector">{inspectorPanel}</div>
        </div>
      ) : (
        <div className="gk-page-body">
          {primary ? <div className="gk-stage-single">{primary}</div> : null}
          {inspectorPanel}
        </div>
      )}
    </article>
  );
}

export function Section({
  heading,
  caption,
  children,
  actions,
  collapsible,
  defaultOpen = true,
}: {
  heading?: ReactNode;
  caption?: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  collapsible?: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const shown = collapsible ? open : true;
  const hasHead = Boolean(heading || caption || actions);
  return (
    <section className="gk-section">
      {hasHead ? (
        <div className={`gk-section-head${!shown ? " is-collapsed" : ""}`}>
          <div className="gk-section-titles">
            {heading ? (
              collapsible ? (
                <button
                  type="button"
                  className="gk-section-toggle"
                  onClick={() => setOpen((v) => !v)}
                  aria-expanded={open}
                >
                  <span className={`gk-caret${open ? " is-open" : ""}`} aria-hidden="true" />
                  <h2>{heading}</h2>
                </button>
              ) : (
                <h2>{heading}</h2>
              )
            ) : null}
            {caption && shown ? <p className="gk-section-caption">{caption}</p> : null}
          </div>
          {actions ? <div className="gk-section-actions">{actions}</div> : null}
        </div>
      ) : null}
      {shown ? <div className="gk-section-body">{children}</div> : null}
    </section>
  );
}

export function Grid({
  columns = 2,
  children,
  plain,
}: {
  columns?: number;
  children?: ReactNode;
  plain?: boolean;
}) {
  const n = Math.max(1, Number(columns) || 1);
  return (
    <div
      className={`gk-grid${plain ? " gk-grid-plain" : ""}`}
      style={{ ["--gk-cols" as string]: String(n) }}
    >
      {children}
    </div>
  );
}

export function Text({ children }: { children?: ReactNode }) {
  return <p className="gk-text">{children}</p>;
}

type SegOption<T extends string> = T | { value: T; label: ReactNode };

export function Segmented<T extends string = string>({
  options,
  value,
  onChange,
}: {
  options?: SegOption<T>[];
  value?: T;
  onChange?: (v: any) => void;
}) {
  return (
    <div className="gk-seg" role="group">
      {(options ?? []).map((opt) => {
        const v = (typeof opt === "string" ? opt : opt.value) as T;
        const label = typeof opt === "string" ? opt : opt.label;
        const active = v === value;
        return (
          <button
            key={String(v)}
            type="button"
            aria-pressed={active}
            data-seg={String(v)}
            className={`gk-seg-btn${active ? " is-active" : ""}`}
            onClick={() => onChange?.(v as T)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({
  label,
  value,
  onChange,
  disabled,
}: {
  label?: ReactNode;
  value?: boolean;
  onChange?: (v: any) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`gk-toggle${disabled ? " is-disabled" : ""}`}>
      <input
        type="checkbox"
        checked={!!value}
        disabled={disabled}
        onChange={(e) => onChange?.(e.target.checked)}
      />
      <span className="gk-toggle-ui" aria-hidden="true" />
      {label ? <span className="gk-toggle-label">{label}</span> : null}
    </label>
  );
}

function ButtonIcon({ name, isPause }: { name?: string; isPause?: boolean }) {
  if (name === "play" && isPause) {
    return (
      <svg className="gk-btn-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="3.5" y="3" width="3.2" height="10" rx="0.8" fill="currentColor" />
        <rect x="9.3" y="3" width="3.2" height="10" rx="0.8" fill="currentColor" />
      </svg>
    );
  }
  if (name === "play") {
    return (
      <svg className="gk-btn-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M5 3.2v9.6L13 8 5 3.2z" fill="currentColor" />
      </svg>
    );
  }
  if (name === "refresh") {
    return (
      <svg className="gk-btn-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M13.2 8A5.2 5.2 0 1 1 11 3.7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M11.1 1.8v3.2H8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return null;
}

export function Button({
  label,
  onClick,
  variant,
  icon,
  disabled,
  children,
}: {
  label?: ReactNode;
  onClick?: () => void;
  variant?: string;
  icon?: string;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const kind = variant === "primary" ? "primary" : variant === "quiet" ? "quiet" : "default";
  const labelText = typeof label === "string" ? label : "";
  const isPause = icon === "play" && labelText.startsWith("暂停");
  const dataAction =
    icon === "play"
      ? "play-toggle"
      : /复位视角|复位|重置/.test(labelText)
        ? "reset-view"
        : undefined;
  return (
    <button
      type="button"
      className={`gk-btn gk-btn-${kind}`}
      data-action={dataAction}
      onClick={onClick}
      disabled={disabled}
    >
      <ButtonIcon name={icon} isPause={isPause} />
      {label ?? children}
    </button>
  );
}

export function Rows({
  rows,
}: {
  rows?: Array<{ title?: ReactNode; detail?: ReactNode; meta?: ReactNode }>;
}) {
  return (
    <div className="gk-rows">
      {(rows ?? []).map((row, i) => (
        <div className="gk-row" key={i}>
          <div>
            <div className="gk-row-title">{row.title}</div>
            {row.detail ? <div className="gk-row-detail">{row.detail}</div> : null}
          </div>
          {row.meta != null ? <div className="gk-row-meta">{row.meta}</div> : null}
        </div>
      ))}
    </div>
  );
}

export function Table({
  columns,
  rows,
  align,
}: {
  columns?: ReactNode[];
  rows?: unknown[][];
  align?: Array<"start" | "center" | "end" | "left" | "right" | string>;
}) {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";
  const alignOf = (i: number) => {
    const a = align?.[i];
    if (a === "end" || a === "right") return "right" as const;
    if (a === "center") return "center" as const;
    return "left" as const;
  };
  return (
    <div className="gk-table-wrap">
      <table className="gk-table">
        <thead>
          <tr>
            {(columns ?? []).map((col, i) => (
              <th key={i} style={{ textAlign: alignOf(i) }}>
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(rows ?? []).map((row, i) => (
            <tr key={i}>
              {(row ?? []).map((cell, j) => (
                <td key={j} style={{ textAlign: alignOf(j) }}>
                  {renderCellText(cell, isDark)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Callout({
  lead,
  children,
  tone = "info",
}: {
  lead?: ReactNode;
  children?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className={`gk-callout gk-callout-${tone || "info"}`}>
      {lead ? <strong className="gk-callout-lead">{lead}</strong> : null}
      {children ? <div className="gk-callout-body">{children}</div> : null}
    </div>
  );
}

export function Equation({ children }: { children?: ReactNode }) {
  return <div className="gk-eq">{children}</div>;
}

export function Frac({
  num,
  den,
  children,
}: {
  num?: ReactNode;
  den?: ReactNode;
  children?: ReactNode;
}) {
  if (children != null && num == null && den == null) return <span>{children}</span>;
  return (
    <span className="gk-frac">
      <span className="gk-frac-num">{num}</span>
      <span className="gk-frac-den">{den}</span>
    </span>
  );
}

export function Paren({ children }: { children?: ReactNode }) {
  return <span className="gk-paren">({children})</span>;
}

export function Pow({
  base,
  exp,
  children,
}: {
  base?: ReactNode;
  exp?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <span className="gk-pow">
      {base ?? children}
      {exp != null ? <sup>{exp}</sup> : null}
    </span>
  );
}

export function Sqrt({ children }: { children?: ReactNode }) {
  return (
    <span className="gk-sqrt">
      <span className="gk-sqrt-sym">√</span>
      <span className="gk-sqrt-body">{children}</span>
    </span>
  );
}

export function Divider() {
  return <hr className="gk-divider" />;
}

export function Metrics({
  items,
  metrics,
}: {
  items?: Array<{ label?: ReactNode; value?: unknown; detail?: ReactNode; tone?: Tone }>;
  metrics?: Array<{ label?: ReactNode; value?: unknown; detail?: ReactNode; tone?: Tone }>;
}) {
  const theme = useGrokTheme();
  const isDark = theme.kind === "dark";
  const list = metrics ?? items ?? [];
  return (
    <div className="gk-metrics">
      {list.map((m, i) => (
        <div className={`gk-metric${m.tone ? ` gk-metric-${m.tone}` : ""}`} key={i}>
          <div className="gk-metric-label">{m.label}</div>
          <div
            className="gk-metric-value"
            style={{ color: m.tone ? toneColor(m.tone, isDark) : undefined }}
          >
            {renderCellText(m.value, isDark)}
          </div>
          {m.detail ? <div className="gk-metric-detail">{m.detail}</div> : null}
        </div>
      ))}
    </div>
  );
}

type SelectOption<T extends string> = T | { value: T; label: ReactNode };

export function Select<T extends string = string>({
  options,
  value,
  onChange,
  label,
}: {
  options?: SelectOption<T>[];
  value?: T;
  onChange?: (v: any) => void;
  label?: ReactNode;
}) {
  return (
    <label className="gk-select">
      {label ? <span className="gk-select-label">{label}</span> : null}
      <select value={value} onChange={(e) => onChange?.(e.target.value as T)}>
        {(options ?? []).map((opt) => {
          const v = (typeof opt === "string" ? opt : opt.value) as T;
          const text = typeof opt === "string" ? opt : opt.label;
          return (
            <option key={String(v)} value={v}>
              {text as string}
            </option>
          );
        })}
      </select>
    </label>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  display,
}: {
  label?: ReactNode;
  value?: number;
  min?: number;
  max?: number;
  step?: number;
  onChange?: (v: number) => void;
  display?: ReactNode;
}) {
  return (
    <label className="gk-slider">
      <span className="gk-slider-head">
        <span>{label}</span>
        <span className="gk-slider-value">{display ?? value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange?.(Number(e.target.value))}
      />
    </label>
  );
}

type ChartPoint = { label?: string; value?: number; x?: number; y?: number };
type ChartLine = { label?: string; values?: number[] };
type ChartAnnotation = { at?: number | "zero" | string; value?: number; label?: string };

function asPoints(points: unknown): { label: string; value: number }[] {
  if (!Array.isArray(points)) return [];
  return points.map((p, i) => {
    if (typeof p === "number") return { label: String(i), value: p };
    if (Array.isArray(p)) return { label: String(p[0] ?? i), value: Number(p[1] ?? 0) };
    const obj = p as ChartPoint;
    return {
      label: String(obj.label ?? obj.x ?? i),
      value: Number(obj.value ?? obj.y ?? 0),
    };
  });
}

export function LineChart({
  points,
  lines,
  labels,
  floor,
  ceiling,
  unit,
  format,
  annotations,
  secondary,
  series,
}: {
  points?: unknown;
  lines?: ChartLine[];
  labels?: string[];
  floor?: number;
  ceiling?: number;
  unit?: string;
  format?: (v: number) => string;
  annotations?: ChartAnnotation[];
  secondary?: { label?: string; values?: number[] };
  series?: Array<{ data?: unknown; points?: unknown; name?: string }>;
}) {
  const theme = useGrokTheme();
  const gradId = React.useId();
  const primary = asPoints(points ?? series?.[0]?.data ?? series?.[0]?.points);
  const extra: { name: string; values: number[] }[] = [];
  for (const line of lines ?? []) {
    extra.push({ name: line.label ?? "系列", values: (line.values ?? []).map(Number) });
  }
  if (secondary?.values) {
    extra.push({ name: secondary.label ?? "对照", values: secondary.values.map(Number) });
  }
  if (series && series.length > 1) {
    for (const s of series.slice(1)) {
      extra.push({
        name: s.name ?? "系列",
        values: asPoints(s.data ?? s.points).map((p) => p.value),
      });
    }
  }

  const allValues = [...primary.map((p) => p.value), ...extra.flatMap((s) => s.values)].filter(
    (n) => Number.isFinite(n),
  );
  const yMin = Number.isFinite(floor as number) ? (floor as number) : Math.min(0, ...allValues, 0);
  const yMaxRaw = Number.isFinite(ceiling as number)
    ? (ceiling as number)
    : Math.max(1, ...allValues, 1);
  const yMax = yMaxRaw === yMin ? yMin + 1 : yMaxRaw;
  const n = Math.max(primary.length, ...extra.map((s) => s.values.length), 1);

  const W = 640;
  const H = 240;
  const fmt = (v: number) => (format ? format(v) : `${Number(v.toFixed(2))}${unit ?? ""}`);
  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => yMin + ((yMax - yMin) * i) / ticks);
  const maxChars = Math.max(...yTicks.map((tv) => fmt(tv).length), 1);
  const padL = Math.max(54, Math.ceil(maxChars * 7.2) + 16);
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xAt = (i: number) => padL + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const yAt = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;
  const colors = theme.dataviz.categorical;
  const primaryName = labels?.[0] ?? "数值";

  const pathOf = (values: number[]) => {
    let d = "";
    let open = false;
    for (let i = 0; i < values.length; i += 1) {
      const v = values[i];
      if (!Number.isFinite(v)) {
        open = false;
        continue;
      }
      d += `${open ? "L" : "M"}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)} `;
      open = true;
    }
    return d.trim();
  };

  const primaryVals = primary.map((p) => p.value);
  const primaryPath = pathOf(primaryVals);
  const baseY = yAt(Math.max(yMin, Math.min(yMax, 0)));
  const areaPath =
    primary.length >= 2 && primaryPath
      ? `${primaryPath} L${xAt(primary.length - 1).toFixed(1)},${baseY.toFixed(1)} L${xAt(0).toFixed(1)},${baseY.toFixed(1)} Z`
      : "";

  const xLabelIdx =
    n <= 8 ? primary.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];

  return (
    <div className="gk-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={primaryName}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={colors[0]} stopOpacity="0.22" />
            <stop offset="100%" stopColor={colors[0]} stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {yTicks.map((tv, i) => {
          const y = yAt(tv);
          return (
            <g key={i}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} className="gk-chart-grid" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="gk-chart-tick">
                {fmt(tv)}
              </text>
            </g>
          );
        })}
        {(annotations ?? []).map((ann, i) => {
          const yVal =
            ann.at === "zero"
              ? 0
              : typeof ann.value === "number"
                ? ann.value
                : typeof ann.at === "number"
                  ? ann.at
                  : null;
          if (yVal == null || !Number.isFinite(yVal) || yVal < yMin || yVal > yMax) return null;
          const y = yAt(yVal);
          return (
            <g key={`a${i}`}>
              <line x1={padL} x2={W - padR} y1={y} y2={y} className="gk-chart-ann" />
              {ann.label ? (
                <text x={W - padR} y={y - 6} textAnchor="end" className="gk-chart-ann-label">
                  {ann.label}
                </text>
              ) : null}
            </g>
          );
        })}
        {areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}
        {primary.length > 0 ? (
          <path
            d={primaryPath}
            fill="none"
            stroke={colors[0]}
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : null}
        {extra.map((s, si) => (
          <path
            key={s.name + si}
            d={pathOf(s.values)}
            fill="none"
            stroke={colors[(si + 1) % colors.length]}
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {primary.length <= 16
          ? primary.map((p, idx) =>
              Number.isFinite(p.value) ? (
                <circle
                  key={`pt-${idx}`}
                  cx={xAt(idx)}
                  cy={yAt(p.value)}
                  r="3"
                  fill={theme.bg.base}
                  stroke={colors[0]}
                  strokeWidth="2"
                />
              ) : null,
            )
          : null}
        {xLabelIdx.map((i) => (
          <text key={i} x={xAt(i)} y={H - 10} textAnchor="middle" className="gk-chart-tick">
            {primary[i]?.label ?? String(i)}
          </text>
        ))}
      </svg>
      <div className="gk-chart-legend">
        <span>
          <i style={{ background: colors[0] }} />
          {primaryName}
        </span>
        {extra.map((s, si) => (
          <span key={s.name + si}>
            <i style={{ background: colors[(si + 1) % colors.length] }} />
            {s.name}
          </span>
        ))}
      </div>
    </div>
  );
}
