import { useEffect, useMemo, useRef } from "react";
import { CATEGORIES, CATEGORY_TONE, MECHANISMS, matchesQuery, padNum, type Mechanism } from "../catalog";
import { preloadPage } from "../loaders";
import { hrefFor } from "../routing";

type Props = {
  query: string;
  category: string;
  visited: ReadonlySet<number>;
  onQuery: (value: string) => void;
  onCategory: (value: string) => void;
};

export function Overview({ query, category, visited, onQuery, onCategory }: Props) {
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of MECHANISMS) {
      counts[item.category] = (counts[item.category] ?? 0) + 1;
    }
    return counts;
  }, []);

  const filtered = useMemo(
    () =>
      MECHANISMS.filter((item) => {
        if (category !== "全部" && item.category !== category) return false;
        return matchesQuery(item, query);
      }),
    [category, query],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const inEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!target?.isContentEditable;

      if (e.key === "/" && !inEditable) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape" && document.activeElement === searchInputRef.current) {
        e.preventDefault();
        if (query) {
          onQuery("");
        }
        searchInputRef.current?.blur();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [query, onQuery]);

  const resetFilters = () => {
    onQuery("");
    onCategory("全部");
  };

  return (
    <div className="overview">
      <header className="overview-hero">
        <p className="eyebrow">机械工程交互教材</p>
        <h1>3D 机械设计交互图鉴 · 23 讲</h1>
        <p className="lede">
          每一讲都是可拖动旋转的三维实验台。先从总览挑选机构，再进入单页调节参数、剖视与运动曲线。
        </p>
      </header>

      <div className="overview-toolbar">
        <label className="search-field">
          <span className="sr-only">搜索机构</span>
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="搜索编号、名称、原理、英文词或应用（按 / 聚焦），如 齿轮 自锁、geneva"
          />
        </label>
        <div className="chip-row" role="group" aria-label="按类别筛选">
          <CategoryChip
            label="全部"
            count={MECHANISMS.length}
            active={category === "全部"}
            onClick={() => onCategory("全部")}
          />
          {CATEGORIES.map((name) => (
            <CategoryChip
              key={name}
              label={name}
              count={categoryCounts[name] ?? 0}
              active={category === name}
              tone={CATEGORY_TONE[name]}
              onClick={() => onCategory(name)}
            />
          ))}
        </div>
      </div>

      <div className="overview-status">
        <p className="result-count">
          当前显示 {filtered.length} / {MECHANISMS.length} 讲
        </p>
        <span className="progress-pill">
          已探索 {visited.size} / {MECHANISMS.length} 讲
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p>没有匹配的机构。试试更换类别或清空搜索。</p>
          <button type="button" className="ghost-btn empty-reset-btn" onClick={resetFilters}>
            清空筛选
          </button>
        </div>
      ) : (
        <div className="card-grid">
          {filtered.map((item) => (
            <MechanismCard key={item.num} item={item} isVisited={visited.has(item.num)} />
          ))}
        </div>
      )}
    </div>
  );
}

function CategoryChip({
  label,
  count,
  active,
  tone,
  onClick,
}: {
  label: string;
  count?: number;
  active: boolean;
  tone?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`chip${active ? " is-active" : ""}`}
      style={tone && !active ? { borderColor: tone, color: tone } : undefined}
      onClick={onClick}
    >
      {label}
      {count != null ? <span className="chip-count">{count}</span> : null}
    </button>
  );
}

function MechanismCard({ item, isVisited }: { item: Mechanism; isVisited: boolean }) {
  const tone = CATEGORY_TONE[item.category] ?? "#1d4e89";
  return (
    <a
      href={hrefFor({ view: "detail", num: item.num })}
      className={`mech-card${isVisited ? " is-visited" : ""}`}
      onMouseEnter={() => preloadPage(item.num)}
      onFocus={() => preloadPage(item.num)}
    >
      <div className="mech-card-top">
        <span className="mech-card-badges">
          <span className="num-badge">#{padNum(item.num)}</span>
          {isVisited ? <span className="visited-dot" title="已浏览" aria-label="已浏览" /> : null}
        </span>
        <span className="cat-pill" style={{ color: tone, borderColor: tone }}>
          {item.category}
        </span>
      </div>
      <h2>{item.title}</h2>
      <p>{item.summary}</p>
      {item.applications.length > 0 ? (
        <div className="app-tags" aria-label="典型应用">
          {item.applications.slice(0, 3).map((tag) => (
            <span key={tag} className="app-tag">
              {tag}
            </span>
          ))}
        </div>
      ) : null}
      <span className="card-cta">进入实验台</span>
    </a>
  );
}
