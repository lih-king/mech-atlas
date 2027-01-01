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

  return (
    <div className="overview">
      <header className="overview-hero">
        <div className="overview-hero-main">
          <p className="eyebrow">INTERACTIVE 3D MECHANICAL ATLAS · 机械工程交互教材</p>
          <h1>3D 机械设计交互图鉴 · 23 讲</h1>
          <p className="lede">
            涵盖齿轮、连杆、凸轮、螺旋、带链、轴承、联轴器与车刀几何。每一讲均配备 360°
            三维实体实验台、实时运动学解算、剖视/爆炸视图与工程校核曲线。
          </p>
          <div className="hero-shortcuts" aria-label="快捷操作提示">
            <span>
              <kbd>/</kbd> 快速检索
            </span>
            <span>
              <kbd>←</kbd> <kbd>→</kbd> 切换课程
            </span>
            <span>
              <kbd>Space</kbd> 运转/暂停
            </span>
            <span>
              <kbd>R</kbd> 复位视角
            </span>
          </div>
        </div>

        <aside className="overview-progress-card" aria-label="探索进度">
          <div className="progress-card-top">
            <span className="progress-card-label">学习探索进度</span>
            <strong className="progress-card-count">
              {visited.size} <span>/ {MECHANISMS.length} 讲</span>
            </strong>
          </div>
          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={visited.size}
            aria-valuemin={0}
            aria-valuemax={MECHANISMS.length}
          >
            <div className="progress-fill" style={{ width: `${Math.max(progressPct, visited.size > 0 ? 5 : 0)}%` }} />
          </div>
          <div className="progress-card-actions">
            <a
              href={hrefFor({ view: "detail", num: nextUnvisited.num })}
              className="hero-start-btn"
              onMouseEnter={() => preloadPage(nextUnvisited.num)}
              onFocus={() => preloadPage(nextUnvisited.num)}
            >
              {visited.size === 0
                ? `从 #${padNum(nextUnvisited.num)} 开始实验 →`
                : visited.size === MECHANISMS.length
                  ? `重温 #01 ${MECHANISMS[0].title} →`
                  : `继续 #${padNum(nextUnvisited.num)} ${nextUnvisited.title} →`}
            </a>
          </div>
        </aside>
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
              placeholder="搜索编号、名称、原理、英文词或应用场景（按 / 聚焦），如 齿轮 自锁、geneva"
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
            只看未探索 ({MECHANISMS.length - visited.size})
          </button>
        </div>
      </div>

      <div className="overview-status">
        <p className="result-count">
          当前显示 <strong>{filtered.length}</strong> / {MECHANISMS.length} 讲
          {category !== "全部" ? ` · 分类：${category}` : ""}
          {onlyUnvisited ? " · 仅未探索" : ""}
        </p>
        {(query || category !== "全部" || onlyUnvisited) && (
          <button type="button" className="reset-inline-btn" onClick={resetFilters}>
            重置全部筛选
          </button>
        )}
      </div>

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
          <span className="cat-pill" style={{ color: tone, borderColor: tone }}>
            {item.category}
          </span>
        </div>
      </div>

      <div className="mech-card-body">
        <div className="mech-card-title-row">
          <h2>{item.title}</h2>
          {isVisited ? (
            <span className="visited-pill" title="已探索该讲">
              已学
            </span>
          ) : null}
        </div>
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
        <div className="card-cta-row">
          <span className="card-cta">进入三维实验台</span>
          <span className="card-cta-arrow" aria-hidden="true">
            →
          </span>
        </div>
      </div>
    </a>
  );
}
