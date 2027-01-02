import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  CATEGORIES,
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
          <span>机械设计图鉴</span>
        </a>
        <span className="sidebar-progress-badge">
          {visited.size}/{MECHANISMS.length}
        </span>
      </div>
      <div className="sidebar-mini-track" aria-hidden="true">
        <div style={{ width: `${Math.max(progressPct, visited.size > 0 ? 5 : 0)}%` }} />
      </div>

      <div className="sidebar-filter-row">
        <label className="search-field compact">
          <span className="sr-only">在目录中搜索</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 (/)"
          />
        </label>
        <select
          className="sidebar-cat-select"
          aria-label="按类别筛选"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="全部">全部类别</option>
          {CATEGORIES.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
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
            return (
              <li key={entry.num}>
                <a
                  href={hrefFor({ view: "detail", num: entry.num })}
                  className={`mech-nav-item${isCurrent ? " is-current" : ""}`}
                  aria-current={isCurrent ? "page" : undefined}
                  title={`#${padNum(entry.num)} ${entry.title} · ${entry.category}`}
                  onClick={() => onDrawer(false)}
                  onMouseEnter={() => preloadPage(entry.num)}
                  onFocus={() => preloadPage(entry.num)}
                >
                  <span className="nav-num">{padNum(entry.num)}</span>
                  <span className="mech-nav-title">{entry.title}</span>
                  {isVisited ? (
                    <span className="visited-dot sm" title="已学" aria-label="已学" />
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
              className="ghost-btn icon-only desktop-only"
              title={sidebarOpen ? "收起目录 (B)" : "展开目录 (B)"}
              aria-label={sidebarOpen ? "收起目录" : "展开目录"}
              onClick={onToggleSidebar}
            >
              ☰
            </button>
            <button
              ref={drawerBtnRef}
              type="button"
              className="ghost-btn mobile-only"
              onClick={() => onDrawer(true)}
            >
              ☰ 目录
            </button>
            <a href={hrefFor({ view: "overview" })} className="ghost-btn">
              总览
            </a>
            <div className="topbar-btn-group">
              <a
                href={hrefFor({ view: "detail", num: prev })}
                className="ghost-btn icon-only"
                aria-label={`上一讲：${prevItem?.title ?? ""}`}
                title={`上一讲：#${padNum(prev)} ${prevItem?.title ?? ""} (←)`}
                onMouseEnter={() => preloadPage(prev)}
                onFocus={() => preloadPage(prev)}
              >
                ‹
              </a>
              <a
                href={hrefFor({ view: "detail", num: next })}
                className="ghost-btn icon-only"
                aria-label={`下一讲：${nextItem?.title ?? ""}`}
                title={`下一讲：#${padNum(next)} ${nextItem?.title ?? ""} (→)`}
                onMouseEnter={() => preloadPage(next)}
                onFocus={() => preloadPage(next)}
              >
                ›
              </a>
            </div>
            <div className="detail-topbar-title">
              <span className="topbar-num">#{padNum(item.num)}</span>
              <strong>{item.title}</strong>
            </div>
          </div>

          <div className="detail-topbar-tools">
            <button
              type="button"
              className={`ghost-btn${notesOpen ? " is-active-tool" : ""}`}
              title="原理与应用笔记 (N)"
              onClick={openAndScrollToNotes}
            >
              笔记
            </button>
            <button
              type="button"
              className="ghost-btn desktop-only"
              title={workbenchMode === "split" ? "切换为单栏宽屏" : "切换为双栏工作台"}
              onClick={onToggleWorkbench}
            >
              {workbenchMode === "split" ? "◫ 双栏" : "▭ 单栏"}
            </button>
            <button
              type="button"
              className="ghost-btn"
              title={themeMode === "dark" ? "切换浅色主题" : "切换深色主题"}
              onClick={onToggleTheme}
            >
              {themeMode === "dark" ? "☀ 浅色" : "☾ 深色"}
            </button>
          </div>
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

        {notesOpen ? (
          <section ref={notesRef} className="notes-panel is-open">
            <div className="notes-head">
              <strong>
                #{padNum(item.num)} {item.title} · 原理与应用笔记
              </strong>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => setNotesOpen(false)}
              >
                收起
              </button>
            </div>
            <div className="notes-body">
              <div className="notes-block">
                <h3>工作原理</h3>
                <p>{item.principle}</p>
              </div>
              <div className="notes-block">
                <h3>核心要点</h3>
                <ul>
                  {item.highlights.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
              <div className="notes-block">
                <h3>典型应用</h3>
                <div className="app-tags">
                  {item.applications.map((tag) => (
                    <span key={tag} className="app-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>
        ) : null}

        <nav className="detail-footer-nav" aria-label="上一讲与下一讲">
          <a
            href={hrefFor({ view: "detail", num: prev })}
            className="detail-footer-link"
            onMouseEnter={() => preloadPage(prev)}
            onFocus={() => preloadPage(prev)}
          >
            <span>← #{padNum(prev)} {prevItem?.title ?? ""}</span>
          </a>
          <a
            href={hrefFor({ view: "detail", num: next })}
            className="detail-footer-link is-next"
            onMouseEnter={() => preloadPage(next)}
            onFocus={() => preloadPage(next)}
          >
            <span>#{padNum(next)} {nextItem?.title ?? ""} →</span>
          </a>
        </nav>
      </div>
    </div>
  );
}
