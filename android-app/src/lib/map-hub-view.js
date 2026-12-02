/**
 * 地图 / 广场属于同一个一级模块。这里只保存一次性的视图意图，
 * 用于兼容旧 /community 链接和底部「美食地图」入口，不复制页面状态。
 */
const INTENT_KEY = 'foodsoul.map.hub.intent.v1';
const INTENT_MAX_AGE = 10_000;

export function requestMapHubView(view, { sort = '' } = {}) {
  const next = view === 'plaza' ? 'plaza' : 'map';
  try {
    sessionStorage.setItem(
      INTENT_KEY,
      JSON.stringify({ view: next, sort: String(sort || ''), at: Date.now() })
    );
  } catch {
    /* 隐私模式下无法写入时，交给调用方按默认视图打开 */
  }
}

export function consumeMapHubView() {
  try {
    const raw = sessionStorage.getItem(INTENT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(INTENT_KEY);
    const value = JSON.parse(raw);
    if (!value || Date.now() - Number(value.at || 0) > INTENT_MAX_AGE) return null;
    return {
      view: value.view === 'plaza' ? 'plaza' : 'map',
      sort: String(value.sort || '')
    };
  } catch {
    try {
      sessionStorage.removeItem(INTENT_KEY);
    } catch {
      /* ignore */
    }
    return null;
  }
}