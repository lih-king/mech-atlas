import { useEffect, useMemo, useRef, useState } from "react";
import {
  CATEGORIES,
  CATEGORY_TONE,
  MECHANISMS,
  matchesQuery,
  padNum,
  type Mechanism,
} from "../catalog";
import { MechanismThumb } from "../components/MechanismThumb";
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
  const [onlyUnvisited, setOnlyUnvisited] = useState(false);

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
        if (onlyUnvisited && visited.has(item.num)) return false;
        if (category !== "全部" && item.category !== category) return false;
        return matchesQuery(item, query);
      }),
    [category, onlyUnvisited, query, visited],
  );

  const nextUnvisited = useMemo(
    () => MECHANISMS.find((item) => !visited.has(item.num)) ?? MECHANISMS[0],
    [visited],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const inEditable =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!target?.isContentEditable;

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
    setOnlyUnvisited(false);
  };

  const progressPct = Math.round((visited.size / MECHANISMS.length) * 100);
  const isFiltered = Boolean(query || category !== "全部" || onlyUnvisited);

  return (
    <div className="overview">
      <header className="overview-hero">
        <div className="overview-hero-main">
          <h1>3D 机械设计交互图鉴</h1>
          <p className="lede">23 讲交互式三维机械实体实验台 · 实时运动学解算与工程曲线</p>
        </div>

        <div className="overview-hero-side">
          <div className="hero-progress-inline" aria-label="探索进度">
            <span className="hero-progress-text">
              已学 <strong>{visited.size}</strong>/{MECHANISMS.length}
            </span>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={visited.size}
              aria-valuemin={0}
              aria-valuemax={MECHANISMS.length}
            >
              <div className="progress-fill" style={{ width: `${Math.max(progressPct, visited.size > 0 ? 5 : 0)}%` }} />
            </div>
          </div>
          <a
            href={hrefFor({ view: "detail", num: nextUnvisited.num })}
            className="hero-start-btn"
            onMouseEnter={() => preloadPage(nextUnvisited.num)}
            onFocus={() => preloadPage(nextUnvisited.num)}
          >
            {visited.size === 0
              ? `开始 #${padNum(nextUnvisited.num)} →`
              : visited.size === MECHANISMS.length
                ? `重温 #01 →`
                : `继续 #${padNum(nextUnvisited.num)} →`}
          </a>
        </div>
      </header>

      <div className="overview-toolbar">
        <div className="search-row">
          <label className="search-field">
            <span className="sr-only">搜索机构</span>
            <svg className="search-icon" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <path d="M12.8 12.8L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onChange={(e) => onQuery(e.target.value)}
              placeholder="搜索编号、名称或原理（如 齿轮、自锁、geneva）"
            />
            {query ? (
              <button
                type="button"
                className="search-clear"
                aria-label="清空搜索"
                onClick={() => {
                  onQuery("");
                  searchInputRef.current?.focus();
                }}
              >
                清空
              </button>
            ) : (
              <kbd className="search-kbd" aria-hidden="true">
                /
              </kbd>
            )}
          </label>
        </div>

        <div className="filter-bar">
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

          <button
            type="button"
            aria-pressed={onlyUnvisited}
            className={`chip unvisited-chip${onlyUnvisited ? " is-active" : ""}`}
            onClick={() => setOnlyUnvisited((v) => !v)}
          >
            未学 ({MECHANISMS.length - visited.size})
          </button>
        </div>
      </div>

      {isFiltered ? (
        <div className="overview-status">
          <p className="result-count">
            找到 <strong>{filtered.length}</strong> / {MECHANISMS.length} 讲
            {category !== "全部" ? ` · ${category}` : ""}
            {onlyUnvisited ? " · 仅未学" : ""}
          </p>
          <button type="button" className="reset-inline-btn" onClick={resetFilters}>
            重置筛选
          </button>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p>没有匹配的机构课程。试试切换分类或清空检索关键词。</p>
          <button type="button" className="ghost-btn empty-reset-btn" onClick={resetFilters}>
            清空筛选条件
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
      style={
        tone && active
          ? { background: tone, borderColor: tone, color: "#ffffff" }
          : undefined
      }
      onClick={onClick}
    >
      {tone ? (
        <span
          className="chip-dot"
          style={{ background: active ? "#ffffff" : tone }}
          aria-hidden="true"
        />
      ) : null}
      {label}
      {count != null ? <span className="chip-count">{count}</span> : null}
    </button>
  );
}

function MechanismCard({ item, isVisited }: { item: Mechanism; isVisited: boolean }) {
  const tone = CATEGORY_TONE[item.category] ?? "#1a56db";
  return (
    <a
      href={hrefFor({ view: "detail", num: item.num })}
      className={`mech-card${isVisited ? " is-visited" : ""}`}
      style={{ ["--card-tone" as string]: tone }}
      onMouseEnter={() => preloadPage(item.num)}
      onFocus={() => preloadPage(item.num)}
    >
      <div className="mech-card-visual">
        <MechanismThumb num={item.num} tone={tone} />
        <div className="mech-card-overlay">
          <span className="num-badge">#{padNum(item.num)}</span>
          {isVisited ? (
            <span className="visited-pill" title="已学">
              已学
            </span>
          ) : null}
        </div>
      </div>

      <div className="mech-card-body">
        <div className="mech-card-title-row">
          <h2>{item.title}</h2>
          <span className="card-cat-text" style={{ color: tone }}>
            {item.category}
          </span>
        </div>
        <p>{item.summary}</p>
      </div>
    </a>
  );
}
