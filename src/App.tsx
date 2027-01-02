import { useCallback, useEffect, useState } from "react";
import { findMechanism, loadVisited, padNum, saveVisited } from "./catalog";
import { GrokThemeProvider, type ThemeKind, type WorkbenchMode } from "./kit";
import { hrefFor, parseRoute, type Route } from "./routing";
import { Detail } from "./views/Detail";
import { Overview } from "./views/Overview";

const THEME_STORAGE_KEY = "mech-atlas:theme";
const WORKBENCH_STORAGE_KEY = "mech-atlas:workbench";

function loadInitialTheme(): ThemeKind {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
    if (window.matchMedia?.("(prefers-color-scheme: dark)").matches) return "dark";
  } catch {
    // ignore
  }
  return "light";
}

function loadInitialWorkbench(): WorkbenchMode {
  try {
    const saved = window.localStorage.getItem(WORKBENCH_STORAGE_KEY);
    if (saved === "split" || saved === "stack") return saved;
  } catch {
    // ignore
  }
  return "split";
}

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("全部");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [visited, setVisited] = useState<Set<number>>(() => loadVisited());
  const [themeMode, setThemeMode] = useState<ThemeKind>(() => loadInitialTheme());
  const [workbenchMode, setWorkbenchMode] = useState<WorkbenchMode>(() => loadInitialWorkbench());

  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", themeMode === "dark" ? "#0b111d" : "#13293d");
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore
    }
  }, [themeMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(WORKBENCH_STORAGE_KEY, workbenchMode);
    } catch {
      // ignore
    }
  }, [workbenchMode]);

  const toggleTheme = useCallback(() => {
    setThemeMode((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const toggleWorkbench = useCallback(() => {
    setWorkbenchMode((prev) => (prev === "split" ? "stack" : "split"));
  }, []);

  useEffect(() => {
    let lastKey = "";

    const sync = () => {
      const next = parseRoute();
      const key = next.view === "detail" ? `detail:${next.num}` : "overview";
      if (key === lastKey) return;
      lastKey = key;

      setRoute(next);
      setDrawerOpen(false);

      const params = new URLSearchParams(window.location.search);
      const hadId = params.has("id");
      if (hadId) params.delete("id");
      const search = params.toString() ? `?${params.toString()}` : "";

      if (next.view === "detail") {
        const item = findMechanism(next.num);
        document.title = item
          ? `#${padNum(item.num)} ${item.title} · 3D 机械设计交互图鉴`
          : "3D 机械设计交互图鉴 · 23 讲";
        const canonical = `#/m/${padNum(next.num)}`;
        if (hadId || window.location.hash !== canonical) {
          history.replaceState(null, "", `${window.location.pathname}${search}${canonical}`);
        }
        if (item) {
          setVisited((prev) => {
            if (prev.has(item.num)) return prev;
            const updated = new Set(prev);
            updated.add(item.num);
            saveVisited(updated);
            return updated;
          });
        }
      } else {
        document.title = "3D 机械设计交互图鉴 · 23 讲";
        if (hadId || !window.location.hash) {
          history.replaceState(null, "", `${window.location.pathname}${search}#/`);
        }
      }
      window.scrollTo(0, 0);
    };

    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  return (
    <GrokThemeProvider mode={themeMode} workbench={workbenchMode}>
      <div className="app-shell">
        {route.view === "overview" ? (
          <>
            <header className="app-top">
              <div className="app-top-brand">
                <a href={hrefFor({ view: "overview" })} className="brand">
                  <span className="brand-mark" aria-hidden="true">
                    ⚙
                  </span>
                  <span>机械设计交互图鉴</span>
                </a>
              </div>
              <div className="app-top-actions">
                <button
                  type="button"
                  className="top-theme-btn"
                  onClick={toggleTheme}
                  title={themeMode === "dark" ? "切换浅色主题" : "切换深色主题"}
                >
                  <span aria-hidden="true">{themeMode === "dark" ? "☀" : "☾"}</span>
                  <span>{themeMode === "dark" ? "浅色" : "深色"}</span>
                </button>
              </div>
            </header>
            <Overview
              query={query}
              category={category}
              visited={visited}
              onQuery={setQuery}
              onCategory={setCategory}
            />
          </>
        ) : (
          <Detail
            num={route.num}
            visited={visited}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            drawerOpen={drawerOpen}
            onDrawer={setDrawerOpen}
            themeMode={themeMode}
            onToggleTheme={toggleTheme}
            workbenchMode={workbenchMode}
            onToggleWorkbench={toggleWorkbench}
          />
        )}
      </div>
    </GrokThemeProvider>
  );
}
