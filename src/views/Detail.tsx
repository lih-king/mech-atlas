import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  CATEGORIES,
  CATEGORY_TONE,
  MECHANISMS,
  findMechanism,
  matchesQuery,
  padNum,
} from "../catalog";
import { ErrorBoundary } from "../ErrorBoundary";
import type { ThemeKind, WorkbenchMode } from "../kit";
import { invalidateLazyPage, lazyPage, preloadPage } from "../loaders";
import { hrefFor, navigate } from "../routing";

type Props = {
  num: number;
  visited: ReadonlySet<number>;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  drawerOpen: boolean;
  onDrawer: (open: boolean) => void;
  themeMode: ThemeKind;
  onToggleTheme: () => void;
  workbenchMode: WorkbenchMode;
  onToggleWorkbench: () => void;
};

export function Detail({
  num,
  visited,
  sidebarOpen,
  onToggleSidebar,
  drawerOpen,
  onDrawer,
  themeMode,
  onToggleTheme,
  workbenchMode,
  onToggleWorkbench,
}: Props) {
  const item = findMechanism(num);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("全部");
  const [retryKey, setRetryKey] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);

  const sidebarRef = useRef<HTMLElement | null>(null);
  const drawerPanelRef = useRef<HTMLDivElement | null>(null);
  const drawerBtnRef = useRef<HTMLButtonElement | null>(null);
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const drawerSearchRef = useRef<HTMLInputElement | null>(null);
  const notesRef = useRef<HTMLElement | null>(null);
  const wasDrawerOpenRef = useRef(false);

  const Page = useMemo(() => lazyPage(num), [num, retryKey]);

  const prev = num === 1 ? 23 : num - 1;
  const next = num === 23 ? 1 : num + 1;
  const prevItem = findMechanism(prev);
  const nextItem = findMechanism(next);

  useEffect(() => {
    setNotesOpen(false);
  }, [num]);

  useEffect(() => {
    preloadPage(prev);
    preloadPage(next);
  }, [prev, next]);

  useEffect(() => {
    if (!sidebarOpen) return;
    sidebarRef.current?.querySelector(".mech-nav-item.is-current")?.scrollIntoView({ block: "nearest" });
  }, [num, sidebarOpen]);

  useEffect(() => {
    if (drawerOpen) {
      wasDrawerOpenRef.current = true;
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const raf = requestAnimationFrame(() => {
        drawerPanelRef.current?.querySelector(".mech-nav-item.is-current")?.scrollIntoView({ block: "nearest" });
      });
      return () => {
        cancelAnimationFrame(raf);
        document.body.style.overflow = prevOverflow;
      };
    }
    if (wasDrawerOpenRef.current) {
      wasDrawerOpenRef.current = false;
      drawerBtnRef.current?.focus();
    }
  }, [drawerOpen]);

  const openAndScrollToNotes = useCallback(() => {
    setNotesOpen((prevOpen) => {
      const nextOpen = !prevOpen;
      if (nextOpen) {
        requestAnimationFrame(() => {
          notesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
      return nextOpen;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (drawerOpen) {
          e.preventDefault();
          onDrawer(false);
          return;
        }
        const active = document.activeElement;
        if (active === desktopSearchRef.current || active === drawerSearchRef.current) {
          e.preventDefault();
          if (query) setQuery("");
          (active as HTMLElement).blur();
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigate({ view: "detail", num: prev });
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        navigate({ view: "detail", num: next });
        return;
      }
      if (e.code === "Space") {
        if ((tag === "BUTTON" || tag === "A") && target?.dataset.action !== "play-toggle") {
          return;
        }
        const playBtn = document.querySelector<HTMLButtonElement>('.stage [data-action="play-toggle"]');
        if (playBtn && !playBtn.disabled) {
          e.preventDefault();
          playBtn.click();
        }
        return;
      }
      if (e.key === "r" || e.key === "R") {
        const resetBtn = document.querySelector<HTMLButtonElement>('.stage [data-action="reset-view"]');
        if (resetBtn && !resetBtn.disabled) {
          e.preventDefault();
          resetBtn.click();
          return;
        }
        const cv = document.querySelector<HTMLCanvasElement>(".stage canvas");
        if (cv) {
          e.preventDefault();
          cv.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        }
        return;
      }
      if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        onToggleSidebar();
        return;
      }
      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        openAndScrollToNotes();
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        const isMobile = window.matchMedia("(max-width: 900px)").matches;
        if (isMobile) {
          onDrawer(true);
          requestAnimationFrame(() => {
            drawerSearchRef.current?.focus();
            drawerSearchRef.current?.select();
          });
        } else {
          if (!sidebarOpen) onToggleSidebar();
          requestAnimationFrame(() => {
            desktopSearchRef.current?.focus();
            desktopSearchRef.current?.select();
          });
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen, onDrawer, onToggleSidebar, openAndScrollToNotes, prev, next, query, sidebarOpen]);

  const list = useMemo(
    () =>
      MECHANISMS.filter((entry) => {
        if (category !== "全部" && entry.category !== category) return false;
        return matchesQuery(entry, query);
      }),
    [category, query],
  );

  if (!item) {
    return (
      <div className="lab-error">
        <h2>未找到这一讲</h2>
        <a href={hrefFor({ view: "overview" })} className="ghost-btn">
          返回总览
        </a>
      </div>
    );
  }

  const tone = CATEGORY_TONE[item.category] ?? "#1a56db";
  const progressPct = Math.round((visited.size / MECHANISMS.length) * 100);

  const resetSidebarFilters = () => {
    setQuery("");
    setCategory("全部");
  };

  const renderNav = (searchRef: RefObject<HTMLInputElement | null>) => (
    <nav className="mech-nav" aria-label="二十三讲目录">
      <div className="sidebar-brand-head">
        <a href={hrefFor({ view: "overview" })} className="sidebar-home-link">
          <span>⚙</span>
          <span>23 讲机械设计图鉴</span>
        </a>
        <span className="sidebar-progress-badge">
          {visited.size}/{MECHANISMS.length}
        </span>
      </div>
      <div className="sidebar-mini-track" aria-hidden="true">
        <div style={{ width: `${Math.max(progressPct, visited.size > 0 ? 5 : 0)}%` }} />
      </div>

      <label className="search-field compact">
        <span className="sr-only">在目录中搜索</span>
        <input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="检索目录（按 / 聚焦）"
        />
      </label>

      <div className="chip-row compact" role="group" aria-label="按类别筛选">
        <button
          type="button"
          aria-pressed={category === "全部"}
          className={`chip sm${category === "全部" ? " is-active" : ""}`}
          onClick={() => setCategory("全部")}
        >
          全部
        </button>
        {CATEGORIES.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={category === name}
            className={`chip sm${category === name ? " is-active" : ""}`}
            onClick={() => setCategory(name)}
          >
            {name}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <div className="sidebar-empty">
          <p>没有匹配的课程。</p>
          <button type="button" className="ghost-btn empty-reset-btn" onClick={resetSidebarFilters}>
            清空筛选
          </button>
        </div>
      ) : (
        <ol className="mech-nav-list">
          {list.map((entry) => {
            const isCurrent = entry.num === num;
            const isVisited = visited.has(entry.num);
            const entryTone = CATEGORY_TONE[entry.category] ?? "#1a56db";
            return (
              <li key={entry.num}>
                <a
                  href={hrefFor({ view: "detail", num: entry.num })}
                  className={`mech-nav-item${isCurrent ? " is-current" : ""}`}
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={() => onDrawer(false)}
                  onMouseEnter={() => preloadPage(entry.num)}
                  onFocus={() => preloadPage(entry.num)}
                >
                  <span className="num-badge sm">#{padNum(entry.num)}</span>
                  <span className="mech-nav-copy">
                    <strong>{entry.title}</strong>
                    <em>
                      <i style={{ background: entryTone }} aria-hidden="true" />
                      {entry.category}
                    </em>
                  </span>
                  {isVisited ? (
                    <span className="visited-dot sm" title="已浏览" aria-label="已浏览" />
                  ) : null}
                </a>
              </li>
            );
          })}
        </ol>
      )}
    </nav>
  );

  return (
    <div className={`detail${sidebarOpen ? "" : " sidebar-collapsed"}`}>
      <aside ref={sidebarRef} className="detail-sidebar desktop-only">
        {sidebarOpen ? renderNav(desktopSearchRef) : null}
      </aside>

      {drawerOpen ? (
        <div className="drawer-root mobile-only">
          <button
            type="button"
            className="drawer-backdrop"
            aria-label="关闭目录"
            onClick={() => onDrawer(false)}
          />
          <div
            ref={drawerPanelRef}
            className="drawer-panel"
            role="dialog"
            aria-modal="true"
            aria-label="切换机构"
          >
            <div className="drawer-head">
              <strong>选择机构课程</strong>
              <button type="button" className="icon-btn" onClick={() => onDrawer(false)}>
                关闭
              </button>
            </div>
            {renderNav(drawerSearchRef)}
          </div>
        </div>
      ) : null}

      <div className="detail-main">
        <div className="detail-topbar">
          <div className="detail-topbar-left">
            <button
              type="button"
              className="ghost-btn desktop-only"
              title="切换目录栏 (B)"
              onClick={onToggleSidebar}
            >
              {sidebarOpen ? "收起目录" : "目录"}
            </button>
            <button
              ref={drawerBtnRef}
              type="button"
              className="ghost-btn mobile-only"
              onClick={() => onDrawer(true)}
            >
              目录
            </button>
            <a href={hrefFor({ view: "overview" })} className="ghost-btn">
              总览
            </a>
            <div className="topbar-btn-group">
              <a
                href={hrefFor({ view: "detail", num: prev })}
                className="ghost-btn"
                title={`上一讲：#${padNum(prev)} ${prevItem?.title ?? ""} (←)`}
                onMouseEnter={() => preloadPage(prev)}
                onFocus={() => preloadPage(prev)}
              >
                ← 上一讲
              </a>
              <a
                href={hrefFor({ view: "detail", num: next })}
                className="ghost-btn"
                title={`下一讲：#${padNum(next)} ${nextItem?.title ?? ""} (→)`}
                onMouseEnter={() => preloadPage(next)}
                onFocus={() => preloadPage(next)}
              >
                下一讲 →
              </a>
            </div>
            <button
              type="button"
              className={`ghost-btn notes-jump-btn${notesOpen ? " is-active" : ""}`}
              title="查看原理与应用场景 (N)"
              onClick={openAndScrollToNotes}
            >
              原理与要点
            </button>
          </div>

          <div className="detail-topbar-right">
            <div className="detail-topbar-title">
              <span className="num-badge">#{padNum(item.num)}</span>
              <strong>{item.title}</strong>
              <span className="cat-pill" style={{ color: tone, borderColor: tone }}>
                {item.category}
              </span>
            </div>

            <div className="detail-topbar-tools">
              <button
                type="button"
                className="ghost-btn desktop-only"
                title={
                  workbenchMode === "split"
                    ? "当前：左三维视口 + 右参数与指标双栏工作台（点击切换为单栏宽屏）"
                    : "当前：单栏宽屏纵向布局（点击切换为双栏工作台）"
                }
                onClick={onToggleWorkbench}
              >
                {workbenchMode === "split" ? "◫ 双栏台" : "▭ 宽屏栏"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                title={themeMode === "dark" ? "切换浅色蓝图主题" : "切换深色 CAD 工作站主题"}
                onClick={onToggleTheme}
              >
                {themeMode === "dark" ? "☀ 浅色" : "☾ 深色"}
              </button>
            </div>
          </div>
        </div>

        <div className="chip-row mobile-cats mobile-only" role="group" aria-label="类别快捷筛选">
          {CATEGORIES.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={category === name}
              className={`chip${category === name ? " is-active" : ""}`}
              onClick={() => {
                setCategory(name);
                onDrawer(true);
              }}
            >
              {name}
            </button>
          ))}
        </div>

        <div className="stage">
          <ErrorBoundary
            resetKey={`${num}-${retryKey}`}
            onRetry={() => {
              invalidateLazyPage(num);
              setRetryKey((k) => k + 1);
            }}
          >
            <Suspense fallback={<div className="stage-loading">正在载入三维实验台…</div>}>
              <Page />
            </Suspense>
          </ErrorBoundary>
        </div>

        <section ref={notesRef} className={`notes-panel${notesOpen ? " is-open" : ""}`}>
          <h2 className="notes-heading">
            <button
              type="button"
              className="notes-toggle"
              aria-expanded={notesOpen}
              onClick={() => setNotesOpen((open) => !open)}
            >
              <span>📘 #{padNum(item.num)} {item.title} · 工作原理与工程应用笔记</span>
              <span className="notes-toggle-hint">{notesOpen ? "收起 ▲" : "展开 ▼"}</span>
            </button>
          </h2>
          {notesOpen ? (
            <div className="notes-body">
              <div className="notes-block">
                <h3>工作原理</h3>
                <p>{item.principle}</p>
              </div>
              <div className="notes-block">
                <h3>核心特点与设计要点</h3>
                <ul>
                  {item.highlights.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <div className="notes-block">
                <h3>典型应用场景</h3>
                <div className="app-tags">
                  {item.applications.map((tag) => (
                    <span key={tag} className="app-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </section>

        <nav className="detail-footer-nav" aria-label="上一讲与下一讲">
          <a
            href={hrefFor({ view: "detail", num: prev })}
            className="detail-footer-link"
            title={`上一讲：#${padNum(prev)} ${prevItem?.title ?? ""}`}
            onMouseEnter={() => preloadPage(prev)}
            onFocus={() => preloadPage(prev)}
          >
            <span className="detail-footer-dir">← 上一讲</span>
            <strong className="detail-footer-title">
              #{padNum(prev)} {prevItem?.title ?? ""}
            </strong>
          </a>
          <a
            href={hrefFor({ view: "detail", num: next })}
            className="detail-footer-link is-next"
            title={`下一讲：#${padNum(next)} ${nextItem?.title ?? ""}`}
            onMouseEnter={() => preloadPage(next)}
            onFocus={() => preloadPage(next)}
          >
            <span className="detail-footer-dir">下一讲 →</span>
            <strong className="detail-footer-title">
              #{padNum(next)} {nextItem?.title ?? ""}
            </strong>
          </a>
        </nav>
      </div>
    </div>
  );
}
