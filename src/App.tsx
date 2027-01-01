import { useEffect, useState } from "react";
import { findMechanism, loadVisited, padNum, saveVisited } from "./catalog";
import { hrefFor, parseRoute, type Route } from "./routing";
import { Detail } from "./views/Detail";
import { Overview } from "./views/Overview";

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("全部");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [visited, setVisited] = useState<Set<number>>(() => loadVisited());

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
    <div className="app-shell">
      {route.view === "overview" ? (
        <>
          <header className="app-top">
            <a href={hrefFor({ view: "overview" })} className="brand">
              3D 机械设计交互图鉴
            </a>
            <span className="app-top-meta">23 讲 · 可交互三维实验台</span>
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
        />
      )}
    </div>
  );
}
