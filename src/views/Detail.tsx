import { Suspense, useEffect, useMemo, useState } from "react";
import {
  CATEGORIES,
  CATEGORY_TONE,
  MECHANISMS,
  findMechanism,
  matchesQuery,
  padNum,
} from "../catalog";
import { ErrorBoundary } from "../ErrorBoundary";
import { lazyPage } from "../loaders";
import { navigate } from "../routing";

type Props = {
  num: number;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  drawerOpen: boolean;
  onDrawer: (open: boolean) => void;
};

export function Detail({ num, sidebarOpen, onToggleSidebar, drawerOpen, onDrawer }: Props) {
  const item = findMechanism(num);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("全部");
  const Page = useMemo(() => lazyPage(num), [num]);
  const [notesOpen, setNotesOpen] = useState(false);

  useEffect(() => {
    setNotesOpen(false);
  }, [num]);

  if (!item) {
    return (
      <div className="lab-error">
        <h2>未找到这一讲</h2>
        <button type="button" onClick={() => navigate({ view: "overview" })}>
          返回总览
        </button>
      </div>
    );
  }

  const prev = num === 1 ? 23 : num - 1;
  const next = num === 23 ? 1 : num + 1;
  const tone = CATEGORY_TONE[item.category] ?? "#1d4e89";

  const list = MECHANISMS.filter((entry) => {
    if (category !== "全部" && entry.category !== category) return false;
    return matchesQuery(entry, query);
  });

  const nav = (
    <nav className="mech-nav" aria-label="二十三讲目录">
      <label className="search-field compact">
        <span className="sr-only">在目录中搜索</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索目录"
        />
      </label>
      <div className="chip-row compact">
        <button
          type="button"
          className={`chip${category === "全部" ? " is-active" : ""}`}
          onClick={() => setCategory("全部")}
        >
          全部
        </button>
        {CATEGORIES.map((name) => (
          <button
            key={name}
            type="button"
            className={`chip${category === name ? " is-active" : ""}`}
            onClick={() => setCategory(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <ol className="mech-nav-list">
        {list.map((entry) => (
          <li key={entry.num}>
            <button
              type="button"
              className={`mech-nav-item${entry.num === num ? " is-current" : ""}`}
              onClick={() => {
                navigate({ view: "detail", num: entry.num });
                onDrawer(false);
              }}
            >
              <span className="num-badge sm">#{padNum(entry.num)}</span>
              <span className="mech-nav-copy">
                <strong>{entry.title}</strong>
                <em>{entry.category}</em>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );

  return (
    <div className={`detail${sidebarOpen ? "" : " sidebar-collapsed"}`}>
      <aside className="detail-sidebar desktop-only">{sidebarOpen ? nav : null}</aside>

      {drawerOpen ? (
        <div className="drawer-root mobile-only">
          <button type="button" className="drawer-backdrop" aria-label="关闭目录" onClick={() => onDrawer(false)} />
          <div className="drawer-panel" role="dialog" aria-modal="true" aria-label="切换机构">
            <div className="drawer-head">
              <strong>选择机构</strong>
              <button type="button" className="icon-btn" onClick={() => onDrawer(false)}>
                关闭
              </button>
            </div>
            {nav}
          </div>
        </div>
      ) : null}

      <div className="detail-main">
        <div className="detail-topbar">
          <div className="detail-topbar-left">
            <button type="button" className="ghost-btn desktop-only" onClick={onToggleSidebar}>
              {sidebarOpen ? "收起目录" : "展开目录"}
            </button>
            <button type="button" className="ghost-btn mobile-only" onClick={() => onDrawer(true)}>
              目录
            </button>
            <button type="button" className="ghost-btn" onClick={() => navigate({ view: "overview" })}>
              返回总览
            </button>
            <button type="button" className="ghost-btn" onClick={() => navigate({ view: "detail", num: prev })}>
              上一个
            </button>
            <button type="button" className="ghost-btn" onClick={() => navigate({ view: "detail", num: next })}>
              下一个
            </button>
          </div>
          <div className="detail-topbar-title">
            <span className="num-badge">#{padNum(item.num)}</span>
            <strong>{item.title}</strong>
            <span className="cat-pill" style={{ color: tone, borderColor: tone }}>
              {item.category}
            </span>
          </div>
        </div>

        <div className="chip-row mobile-cats mobile-only" aria-label="类别快捷筛选">
          {CATEGORIES.map((name) => (
            <button
              key={name}
              type="button"
              className="chip"
              onClick={() => {
                setCategory(name);
                onDrawer(true);
              }}
            >
              {name}
            </button>
          ))}
        </div>

        <section className={`notes-panel${notesOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="notes-toggle"
            aria-expanded={notesOpen}
            onClick={() => setNotesOpen((open) => !open)}
          >
            <span>原理与应用场景</span>
            <span className="notes-toggle-hint">{notesOpen ? "收起" : "展开"}</span>
          </button>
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

        <div className="stage">
          <ErrorBoundary resetKey={String(num)}>
            <Suspense fallback={<div className="stage-loading">正在载入三维实验台…</div>}>
              <Page />
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
