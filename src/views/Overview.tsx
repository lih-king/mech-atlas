import { CATEGORIES, CATEGORY_TONE, MECHANISMS, matchesQuery, padNum, type Mechanism } from "../catalog";
import { navigate } from "../routing";

type Props = {
  query: string;
  category: string;
  onQuery: (value: string) => void;
  onCategory: (value: string) => void;
};

export function Overview({ query, category, onQuery, onCategory }: Props) {
  const filtered = MECHANISMS.filter((item) => {
    if (category !== "全部" && item.category !== category) return false;
    return matchesQuery(item, query);
  });

  return (
    <div className="overview">
      <header className="overview-hero">
        <p className="eyebrow">机械工程交互教材</p>
        <h1>3D 机械设计交互图鉴 · 23 讲</h1>
        <p className="lede">
          每一讲都是可拖动旋转的三维实验台。先从总览挑选机构，再进入单页调节参数、剖视与运动曲线。
        </p>
      </header>

      <div className="overview-toolbar">
        <label className="search-field">
          <span className="sr-only">搜索机构</span>
          <input
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="搜索编号、名称、原理或应用，如汽车、数控、自锁"
          />
        </label>
        <div className="chip-row" role="tablist" aria-label="按类别筛选">
          <CategoryChip
            label={`全部 (${MECHANISMS.length})`}
            active={category === "全部"}
            onClick={() => onCategory("全部")}
          />
          {CATEGORIES.map((name) => {
            const count = MECHANISMS.filter((item) => item.category === name).length;
            return (
              <CategoryChip
                key={name}
                label={`${name}`}
                count={count}
                active={category === name}
                tone={CATEGORY_TONE[name]}
                onClick={() => onCategory(name)}
              />
            );
          })}
        </div>
      </div>

      <p className="result-count">
        当前显示 {filtered.length} / {MECHANISMS.length} 讲
      </p>

      {filtered.length === 0 ? (
        <div className="empty-state">没有匹配的机构。试试更换类别或清空搜索。</div>
      ) : (
        <div className="card-grid">
          {filtered.map((item) => (
            <MechanismCard key={item.num} item={item} />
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
      role="tab"
      aria-selected={active}
      className={`chip${active ? " is-active" : ""}`}
      style={tone && !active ? { borderColor: tone, color: tone } : undefined}
      onClick={onClick}
    >
      {label}
      {count != null ? <span className="chip-count">{count}</span> : null}
    </button>
  );
}

function MechanismCard({ item }: { item: Mechanism }) {
  const tone = CATEGORY_TONE[item.category] ?? "#1d4e89";
  return (
    <button type="button" className="mech-card" onClick={() => navigate({ view: "detail", num: item.num })}>
      <div className="mech-card-top">
        <span className="num-badge">#{padNum(item.num)}</span>
        <span className="cat-pill" style={{ color: tone, borderColor: tone }}>
          {item.category}
        </span>
      </div>
      <h2>{item.title}</h2>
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
      <span className="card-cta">进入实验台</span>
    </button>
  );
}
