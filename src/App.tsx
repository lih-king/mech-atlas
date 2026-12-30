import { useEffect, useState } from "react";
import { findMechanism, padNum } from "./catalog";
import { navigate, parseRoute, type Route } from "./routing";
import { Detail } from "./views/Detail";
import { Overview } from "./views/Overview";

export default function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("全部");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const sync = () => {
      const next = parseRoute();
      setRoute(next);
      setDrawerOpen(false);
      if (next.view === "detail") {
        const item = findMechanism(next.num);
        document.title = item
          ? `#${padNum(item.num)} ${item.title} · 3D 机械设计交互图鉴`
          : "3D 机械设计交互图鉴 · 23 讲";
        const canonical = `#/m/${padNum(next.num)}`;
        if (window.location.hash !== canonical) {
          history.replaceState(null, "", `${window.location.pathname}${window.location.search}${canonical}`);
        }
      } else {
        document.title = "3D 机械设计交互图鉴 · 23 讲";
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

  useEffect(() => {
    if (!window.location.hash && parseRoute().view === "overview") {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}#/`);
    }
  }, []);

  return (
    <div className="app-shell">
      {route.view === "overview" ? (
        <>
          <header className="app-top">
            <button type="button" className="brand" onClick={() => navigate({ view: "overview" })}>
              3D 机械设计交互图鉴
            </button>
            <span className="app-top-meta">23 讲 · 可交互三维实验台</span>
          </header>
          <Overview query={query} category={category} onQuery={setQuery} onCategory={setCategory} />
        </>
      ) : (
        <Detail
          num={route.num}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen((v) => !v)}
          drawerOpen={drawerOpen}
          onDrawer={setDrawerOpen}
        />
      )}
    </div>
  );
}
