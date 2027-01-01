export type Route =
  | { view: "overview" }
  | { view: "detail"; num: number };

function clampNum(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1 || n > 23) return null;
  return n;
}

export function parseRoute(loc: Location = window.location): Route {
  const hash = loc.hash.replace(/^#/, "");
  if (hash === "/") return { view: "overview" };
  const hashMatch = hash.match(/^\/?m\/?0*(\d{1,2})\/?$/i);
  if (hashMatch) {
    const num = clampNum(hashMatch[1]);
    if (num) return { view: "detail", num };
  }
  const params = new URLSearchParams(loc.search);
  const fromQuery = clampNum(params.get("id"));
  if (fromQuery) return { view: "detail", num: fromQuery };
  return { view: "overview" };
}

export function hrefFor(route: Route) {
  if (route.view === "overview") return "#/";
  return `#/m/${String(route.num).padStart(2, "0")}`;
}

export function navigate(route: Route) {
  const next = hrefFor(route);
  if (window.location.hash !== next) {
    window.location.hash = next;
  } else {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
}
