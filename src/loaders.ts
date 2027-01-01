import { lazy, type ComponentType, type LazyExoticComponent } from "react";

type PageModule = { default: ComponentType };

const importers: Record<number, () => Promise<PageModule>> = {
  1: () => import("./pages/m01_dce717ee"),
  2: () => import("./pages/m02_712f35ca"),
  3: () => import("./pages/m03_abe62594"),
  4: () => import("./pages/m04_f57f56c6"),
  5: () => import("./pages/m05_4094bf02"),
  6: () => import("./pages/m06_824e330b"),
  7: () => import("./pages/m07_02088ddc"),
  8: () => import("./pages/m08_86ce7e70"),
  9: () => import("./pages/m09_9d4973d4"),
  10: () => import("./pages/m10_f74e1719"),
  11: () => import("./pages/m11_6027369b"),
  12: () => import("./pages/m12_89d6da60"),
  13: () => import("./pages/m13_7952cad6"),
  14: () => import("./pages/m14_4c32e136"),
  15: () => import("./pages/m15_fc9a284d"),
  16: () => import("./pages/m16_bc002f94"),
  17: () => import("./pages/m17_f3ed2ad2"),
  18: () => import("./pages/m18_7ade0292"),
  19: () => import("./pages/m19_fe3078e8"),
  20: () => import("./pages/m20_d2fce053"),
  21: () => import("./pages/m21_9b502317"),
  22: () => import("./pages/m22_fa8726a5"),
  23: () => import("./pages/m23_18f8688c"),
};

const cache = new Map<number, LazyExoticComponent<ComponentType>>();
const preloaded = new Set<number>();

export function lazyPage(num: number) {
  const hit = cache.get(num);
  if (hit) return hit;
  const load = importers[num];
  const page = lazy(load ?? (() => Promise.reject(new Error(`未找到第 ${num} 讲`))));
  cache.set(num, page);
  return page;
}

export function invalidateLazyPage(num: number) {
  cache.delete(num);
  preloaded.delete(num);
}

export function preloadPage(num: number) {
  const load = importers[num];
  if (!load || preloaded.has(num)) return;
  preloaded.add(num);
  load().catch(() => {
    preloaded.delete(num);
  });
}
