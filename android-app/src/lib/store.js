/**
 * APP 本地状态。只保存设备偏好和离线快照，不与网页共享 localStorage key。
 * 账号、收藏等需要跨设备同步时仍应以服务端为准；当前后端没有收藏接口，
 * 因此这里的收藏明确是「本机」能力，不能冒充账号云同步。
 */
const NS = 'foodsoul.android.v1.';
const listeners = new Set();

// “浏览历史”功能已移除；清掉旧版本可能留在设备上的历史数据，避免无入口的残留。
try {
  localStorage.removeItem(NS + 'history');
} catch {
  /* 隐私模式或存储不可用时忽略 */
}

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

/** 账号状态变化必须广播到路由层，缓存页面不能继续显示登录/游客旧界面。 */
function emitAuth(payload) {
  emit('auth', payload);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('fs:auth-changed', { detail: payload }));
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
  const next = payload?.user ? payload : null;
  const previous = getAuth();
  if (JSON.stringify(next) === JSON.stringify(previous)) return next;
  write('auth', next);
  emitAuth(next);
  return next;
}

export function clearAuth() {
  if (!getAuth()) return;
  write('auth', null);
  emitAuth(null);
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

/* ---------------- AI味想：本机创作/菜谱历史 ---------------- */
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
  return Array.isArray(value) ? value.slice(0, 8) : [];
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

/* ---------------- 本地饮食日记 ---------------- */
const MEAL_KEYS = ['breakfast', 'lunch', 'dinner', 'snack'];
const DEFAULT_KCAL_TARGET = 1800;

function localDayKey(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function cleanNumber(value, max = 20000) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(max, Math.round(n * 10) / 10);
}

export function todayKey() {
  return localDayKey();
}

export function getKcalTarget() {
  const value = Number(read('kcalTarget', DEFAULT_KCAL_TARGET));
  return Number.isFinite(value) && value >= 800 && value <= 5000 ? Math.round(value) : DEFAULT_KCAL_TARGET;
}

export function setKcalTarget(value) {
  const next = Math.min(5000, Math.max(800, Math.round(Number(value) || DEFAULT_KCAL_TARGET)));
  write('kcalTarget', next);
  emit('nutrition', { target: next });
  return next;
}

export function getNutritionDay(dateKey = todayKey()) {
  const all = read('nutritionDiary', {});
  const source = all && typeof all === 'object' && all[dateKey] && typeof all[dateKey] === 'object' ? all[dateKey] : {};
  const meals = {};
  for (const key of MEAL_KEYS) meals[key] = Array.isArray(source.meals?.[key]) ? source.meals[key] : [];
  return { date: dateKey, meals };
}

export function nutritionSummary(dateKey = todayKey()) {
  const day = getNutritionDay(dateKey);
  const entries = MEAL_KEYS.flatMap((meal) => day.meals[meal].map((entry) => ({ ...entry, meal })));
  const totals = entries.reduce(
    (acc, entry) => {
      acc.kcal += cleanNumber(entry.kcal);
      acc.proteinG += cleanNumber(entry.proteinG, 2000);
      acc.fatG += cleanNumber(entry.fatG, 2000);
      acc.carbsG += cleanNumber(entry.carbsG, 3000);
      return acc;
    },
    { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }
  );
  for (const key of Object.keys(totals)) totals[key] = Math.round(totals[key] * 10) / 10;
  const ingredients = new Set();
  entries.forEach((entry) => {
    (Array.isArray(entry.ingredients) ? entry.ingredients : []).forEach((name) => {
      const value = String(name || '').trim();
      if (value) ingredients.add(value);
    });
  });
  return {
    date: dateKey,
    target: getKcalTarget(),
    entries,
    totals,
    ingredientCount: ingredients.size,
    meals: MEAL_KEYS.reduce((acc, key) => ({ ...acc, [key]: day.meals[key].length }), {})
  };
}

export function addNutritionEntry(payload) {
  const name = String(payload?.name || '').trim().slice(0, 60);
  const meal = MEAL_KEYS.includes(payload?.meal) ? payload.meal : 'snack';
  if (!name) return null;
  const dateKey = localDayKey(payload?.at || Date.now()) || todayKey();
  const all = read('nutritionDiary', {});
  const day = all?.[dateKey] && typeof all[dateKey] === 'object' ? all[dateKey] : { meals: {} };
  for (const key of MEAL_KEYS) if (!Array.isArray(day.meals?.[key])) day.meals[key] = [];
  const entry = {
    id: typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    kcal: cleanNumber(payload?.kcal),
    proteinG: cleanNumber(payload?.proteinG, 2000),
    fatG: cleanNumber(payload?.fatG, 2000),
    carbsG: cleanNumber(payload?.carbsG, 3000),
    ingredients: (Array.isArray(payload?.ingredients) ? payload.ingredients : [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 30),
    source: String(payload?.source || 'manual').slice(0, 30),
    at: Date.now()
  };
  day.meals[meal].push(entry);
  all[dateKey] = day;
  write('nutritionDiary', all);
  emit('nutrition', { entry, dateKey });
  return entry;
}

export function removeNutritionEntry(id, dateKey = todayKey()) {
  const all = read('nutritionDiary', {});
  const day = all?.[dateKey];
  if (!day?.meals) return false;
  let found = false;
  for (const key of MEAL_KEYS) {
    const list = Array.isArray(day.meals[key]) ? day.meals[key] : [];
    const next = list.filter((entry) => entry.id !== id);
    if (next.length !== list.length) found = true;
    day.meals[key] = next;
  }
  if (found) {
    write('nutritionDiary', all);
    emit('nutrition', { dateKey });
  }
  return found;
}

function localActivityDays() {
  const days = new Set();
  const diary = read('nutritionDiary', {});
  for (const [date, day] of Object.entries(diary || {})) {
    const hasEntry = MEAL_KEYS.some((key) => Array.isArray(day?.meals?.[key]) && day.meals[key].length);
    if (hasEntry && /^\d{4}-\d{2}-\d{2}$/.test(date)) days.add(date);
  }
  for (const item of listInteractions()) {
    const key = localDayKey(item?.at);
    if (key) days.add(key);
  }
  return days;
}

export function getDietPreference() {
  const value = read('dietPreference', '');
  return value === 'light' ? 'light' : 'home';
}

export function setDietPreference(value) {
  const next = value === 'light' ? 'light' : 'home';
  write('dietPreference', next);
  emit('dietPreference', next);
  return next;
}

export function getFoodJourneyStats() {
  const days = localActivityDays();
  const sorted = [...days].sort();
  if (!sorted.length) return { totalDays: 0, streak: 0, lastDay: '' };
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const todayK = localDayKey(today);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayK = localDayKey(yesterday);
  const lastDay = sorted[sorted.length - 1];
  let streak = 0;
  if (lastDay === todayK || lastDay === yesterdayK) {
    const cursor = new Date(`${lastDay}T12:00:00`);
    while (days.has(localDayKey(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
  }
  return { totalDays: sorted.length, streak, lastDay };
}

/* ---------------- 领域消息已读水位 ---------------- */
export function getMessagesSeen() {
  const value = Number(read('messagesSeen', 0));
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function setMessagesSeen(value = Date.now()) {
  const next = Number(value) || Date.now();
  write('messagesSeen', next);
  emit('messagesSeen', next);
  return next;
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