/**
 * APP 本地状态。只保存设备偏好和离线快照，不与网页共享 localStorage key。
 * 账号、收藏等需要跨设备同步时仍应以服务端为准；当前后端没有收藏/历史接口，
 * 因此这里的收藏/历史明确是「本机」能力，不能冒充账号云同步。
 */
const NS = 'foodsoul.android.v1.';
const listeners = new Set();

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(NS + key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(NS + key, JSON.stringify(value));
  } catch {
    /* 存储满/隐私模式：不阻断页面 */
  }
}

function emit(type, detail) {
  for (const fn of listeners) {
    try {
      fn(type, detail);
    } catch {
      /* 单个监听器失败不影响其它页面 */
    }
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function uid() {
  try {
    if (crypto?.randomUUID) return crypto.randomUUID();
  } catch {
    /* ignore */
  }
  return `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function guestId() {
  let id = read('guestId', '');
  if (!id) {
    id = uid();
    write('guestId', id);
  }
  return id;
}

/* ---------------- 账号 ---------------- */
export function getAuth() {
  return read('auth', null);
}

export function setAuth(payload) {
  if (payload?.user) write('auth', payload);
  else write('auth', null);
  emit('auth', payload);
  return payload;
}

export function clearAuth() {
  write('auth', null);
  emit('auth', null);
}

/**
 * 原生容器专用：Capacitor 的 WebView 源是 https://localhost，与 API 主机跨站，
 * 浏览器 Cookie（SameSite=Lax）不会随请求发送。APP 用原生 HTTP 通道承载会话，
 * 只把服务端下发的 fs_session 值保存在本机；网页端仍走 HttpOnly Cookie，互不影响。
 */
export function sessionToken() {
  return read('session', '');
}

export function setSessionToken(token) {
  write('session', token || '');
}

export function clearSessionToken() {
  write('session', '');
}

export function currentUser() {
  return getAuth()?.user || null;
}

export function isAdmin() {
  return currentUser()?.role === 'admin';
}

/* ---------------- 本机收藏 ---------------- */
export function listFavorites() {
  const value = read('favorites', []);
  return Array.isArray(value) ? value : [];
}

export function isFavorite(id) {
  return listFavorites().some((x) => x.id === id);
}

export function toggleFavorite(dish) {
  if (!dish?.id) return false;
  const list = listFavorites();
  const at = list.findIndex((x) => x.id === dish.id);
  if (at >= 0) {
    list.splice(at, 1);
    write('favorites', list);
    emit('favorites', list);
    return false;
  }
  list.unshift({
    id: dish.id,
    name: dish.name || '未命名菜品',
    image: dish.image || '',
    cuisine: dish.cuisine || '',
    signature: dish.signature || '',
    savedAt: Date.now()
  });
  write('favorites', list.slice(0, 80));
  emit('favorites', list);
  return true;
}

/* ---------------- 本机浏览历史 ---------------- */
export function listHistory() {
  const value = read('history', []);
  return Array.isArray(value) ? value : [];
}

export function recordHistory(entry) {
  if (!entry?.path || !entry?.name) return;
  const list = listHistory().filter((x) => x.path !== entry.path);
  list.unshift({ ...entry, visitedAt: Date.now() });
  write('history', list.slice(0, 60));
  emit('history', list);
}

export function clearHistory() {
  write('history', []);
  emit('history', []);
}

/* ---------------- 本机帖子收藏 ---------------- */
export function listPostFavorites() {
  const value = read('postFavorites', []);
  return Array.isArray(value) ? value : [];
}

export function isPostFavorite(id) {
  return listPostFavorites().some((x) => x.id === id);
}

export function togglePostFavorite(post) {
  if (!post?.id) return false;
  const list = listPostFavorites();
  const at = list.findIndex((x) => x.id === post.id);
  if (at >= 0) {
    list.splice(at, 1);
    write('postFavorites', list);
    emit('postFavorites', list);
    return false;
  }
  list.unshift({
    id: post.id,
    title: post.title || String(post.content || '').slice(0, 40),
    excerpt: String(post.content || '').slice(0, 120),
    image: post.image || post.images?.[0] || '',
    author: post.author?.name || '食客',
    createdAt: post.createdAt || Date.now(),
    savedAt: Date.now()
  });
  write('postFavorites', list.slice(0, 60));
  emit('postFavorites', list);
  return true;
}

/* ---------------- 本机互动记录 ---------------- */
export function listInteractions() {
  const value = read('interactions', []);
  return Array.isArray(value) ? value : [];
}

export function recordInteraction(entry) {
  if (!entry?.id || !entry?.title) return;
  const list = listInteractions().filter((x) => !(x.id === entry.id && x.type === entry.type));
  list.unshift({ ...entry, at: Date.now() });
  write('interactions', list.slice(0, 40));
  emit('interactions', list);
}

/* ---------------- 搜索历史 ---------------- */
export function listSearchHistory() {
  const value = read('searchHistory', []);
  return Array.isArray(value) ? value : [];
}

export function pushSearch(term) {
  const value = String(term || '').trim().slice(0, 40);
  if (!value) return;
  const list = listSearchHistory().filter((x) => x !== value);
  list.unshift(value);
  write('searchHistory', list.slice(0, 10));
  emit('searchHistory', list);
}

export function clearSearchHistory() {
  write('searchHistory', []);
  emit('searchHistory', []);
}

/* ---------------- 推荐历史（本机快照） ---------------- */
export function listRecommendationHistory() {
  const value = read('recommendationHistory', []);
  return Array.isArray(value) ? value : [];
}

export function pushRecommendationHistory(record) {
  if (!record?.result) return;
  const list = listRecommendationHistory().filter((x) => x.id !== record.id);
  list.unshift(record);
  write('recommendationHistory', list.slice(0, 6));
  emit('recommendationHistory', list);
}

export function removeRecommendationHistory(id) {
  const list = listRecommendationHistory().filter((x) => x.id !== id);
  write('recommendationHistory', list);
  emit('recommendationHistory', list);
}

/* ---------------- 美食工坊：本机创作/菜谱历史 ---------------- */
export function listCreationHistory() {
  const value = read('creationHistory', []);
  return Array.isArray(value) ? value : [];
}

export function pushCreationHistory(record) {
  if (!record?.created?.recipe && !record?.dish?.name) return null;
  const id = String(record.id || `creation-${Date.now().toString(36)}`);
  const next = { ...record, id, at: Number(record.at) || Date.now() };
  const list = listCreationHistory().filter((x) => x.id !== id);
  list.unshift(next);
  write('creationHistory', list.slice(0, 8));
  emit('creationHistory', list.slice(0, 8));
  return next;
}

export function deleteCreationHistory(id) {
  const list = listCreationHistory().filter((x) => x.id !== id);
  write('creationHistory', list);
  emit('creationHistory', list);
}

export function listRecipeHistory() {
  const value = read('recipeHistory', []);
  return Array.isArray(value) ? value : [];
}

export function pushRecipeHistory(record) {
  if (!record?.data?.recipe && !record?.context?.name) return null;
  const id = String(record.id || `recipe-${Date.now().toString(36)}`);
  const next = { ...record, id, at: Number(record.at) || Date.now() };
  const list = listRecipeHistory().filter((x) => x.id !== id);
  list.unshift(next);
  write('recipeHistory', list.slice(0, 10));
  emit('recipeHistory', list.slice(0, 10));
  return next;
}

export function updateRecipeHistory(id, patch = {}) {
  const list = listRecipeHistory();
  const at = list.findIndex((x) => x.id === id);
  if (at < 0) return null;
  list[at] = { ...list[at], ...patch, at: Date.now() };
  write('recipeHistory', list.slice(0, 10));
  emit('recipeHistory', list.slice(0, 10));
  return list[at];
}

export function deleteRecipeHistory(id) {
  const list = listRecipeHistory().filter((x) => x.id !== id);
  write('recipeHistory', list);
  emit('recipeHistory', list);
}

/* 创作清单：从 AI 推荐或厨房收藏的灵感，只在本机 */
export function listWorkshopWishlist() {
  const value = read('workshopWishlist', []);
  return Array.isArray(value) ? value : [];
}

export function addWorkshopWishlist(item) {
  if (!item?.name) return null;
  const list = listWorkshopWishlist().filter((x) => x.name !== item.name);
  const next = {
    name: String(item.name).slice(0, 40),
    description: String(item.description || '').slice(0, 300),
    image: String(item.image || '').slice(0, 500),
    source: String(item.source || 'recommendation').slice(0, 20),
    at: Date.now()
  };
  list.unshift(next);
  write('workshopWishlist', list.slice(0, 12));
  emit('workshopWishlist', list.slice(0, 12));
  return next;
}

export function removeWorkshopWishlist(name) {
  const list = listWorkshopWishlist().filter((x) => x.name !== name);
  write('workshopWishlist', list);
  emit('workshopWishlist', list);
}

/* ---------------- 厨房菜谱分享草稿 ---------------- */
export function setRecipeShareDraft(draft) {
  if (!draft?.recipe) return null;
  const value = { ...draft, at: Date.now() };
  write('recipeShareDraft', value);
  emit('recipeShareDraft', value);
  return value;
}

export function getRecipeShareDraft() {
  const value = read('recipeShareDraft', null);
  return value && value.recipe ? value : null;
}

export function clearRecipeShareDraft() {
  write('recipeShareDraft', null);
  emit('recipeShareDraft', null);
}

/* ---------------- 厨房选料 ---------------- */
export function getKitchenSelection() {
  const value = read('kitchenSelection', []);
  return Array.isArray(value) ? value : [];
}

export function setKitchenSelection(list) {
  const clean = (Array.isArray(list) ? list : [])
    .filter((x) => x && x.id)
    .slice(0, 8)
    .map((x) => ({
      id: String(x.id),
      cn: String(x.cn || x.name || x.id).slice(0, 30),
      epicure: String(x.epicure || '').slice(0, 80),
      category: String(x.category || '').slice(0, 30),
      categoryLabel: String(x.categoryLabel || '').slice(0, 30)
    }));
  write('kitchenSelection', clean);
  emit('kitchenSelection', clean);
  return clean;
}

export function toggleKitchenIngredient(item) {
  const list = getKitchenSelection();
  const at = list.findIndex((x) => x.id === item.id);
  if (at >= 0) {
    list.splice(at, 1);
    setKitchenSelection(list);
    return false;
  }
  if (list.length >= 8) return false;
  list.push(item);
  setKitchenSelection(list);
  return true;
}

/* ---------------- AI 引导 ---------------- */
export function getIntroSeen() {
  return Boolean(read('introSeen', false));
}

export function setIntroSeen(value = true) {
  write('introSeen', Boolean(value));
}

/* ---------------- 通用调试 ---------------- */
export const storagePrefix = NS;