import { uuid } from './clipboard.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/* ---------------- 访客身份（演示用，非真实账号体系） ---------------- */
const GUEST_KEY = 'foodsoul.guest.v1';
const NICK_KEY = 'foodsoul.nickname.v1';

export function getNickname() {
  try {
    return String(localStorage.getItem(NICK_KEY) || '').trim();
  } catch {
    return '';
  }
}

/** 自定义昵称：仅存本机浏览器，最长 16 字；清空则回退自动昵称。 */
export function setNickname(name) {
  const v = String(name || '').trim().slice(0, 16);
  try {
    if (v) localStorage.setItem(NICK_KEY, v);
    else localStorage.removeItem(NICK_KEY);
  } catch {
    /* noop */
  }
  return v;
}

export function guest() {
  const nickname = getNickname();
  try {
    const saved = JSON.parse(localStorage.getItem(GUEST_KEY) || 'null');
    if (saved?.id) {
      const name = nickname || saved.name || `食客${Math.floor(1000 + Math.random() * 9000)}`;
      return { id: saved.id, name };
    }
  } catch {
    /* noop */
  }
  const name = nickname || `食客${Math.floor(1000 + Math.random() * 9000)}`;
  const g = { id: uuid(), name };
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(g));
  } catch {
    /* noop */
  }
  return g;
}

function guestHeaders() {
  const g = guest();
  return {
    'x-guest-id': g.id,
    'x-guest-name': encodeURIComponent(g.name),
  };
}

async function jsonFetch(url, options = {}) {
  const res = await fetch(url, options);
  const type = res.headers.get('content-type') || '';
  let data = {};
  if (type.includes('application/json')) {
    data = await res.json().catch(() => ({}));
  } else {
    // 网关错误页（502/504）不是 JSON，先读掉响应体避免泄漏到控制台
    await res.text().catch(() => '');
  }
  if (!res.ok) {
    // 服务端有些失败态只给 note（例如「联网检索超时」），同样要展示给用户
    const message =
      data.error ||
      data.note ||
      (res.status === 413
        ? '内容太大（图片过多或过大），请压缩后再试'
        : res.status === 502 || res.status === 504
          ? '服务暂时不可用，请稍后重试'
          : res.status === 401
            ? '登录已失效，请重新登录'
            : `请求失败 (${res.status})`);
    const error = new Error(message);
    error.code = data.code || '';
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

export const api = {
  health: () => jsonFetch('/api/health'),

  /**
   * 欢迎语：传 dishId 字符串＝菜品人格；传对象＝分类 AI
   * { kind: 'cuisine'|'taste', categoryId, contextDishId }
   */
  greeting: (target) => {
    if (typeof target === 'string') {
      return jsonFetch(`/api/greeting?dishId=${encodeURIComponent(target)}`);
    }
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(target || {})) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
    return jsonFetch(`/api/greeting?${params.toString()}`);
  },

  upload: (dataUrl) =>
    jsonFetch('/api/upload', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ image: dataUrl }) }),

  recipeLookup: (payload) =>
    jsonFetch('/api/recipe/lookup', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),

  recipe: (payload) =>
    jsonFetch('/api/recipe', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),

  /** 统一营养分析：厨房 / AI 推荐 / 菜谱 / 菜品详情共用 */
  nutrition: {
    analyze: (payload, { signal } = {}) =>
      jsonFetch('/api/nutrition/analyze', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
        signal,
      }),
  },

  recommendations: {
    generate: (payload) =>
      jsonFetch('/api/recommendations/generate', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    refresh: (payload) =>
      jsonFetch('/api/recommendations/refresh', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    feedback: (payload) =>
      jsonFetch('/api/recommendations/feedback', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    image: (dish, opts = {}) => {
      if (typeof dish === 'string') {
        return jsonFetch(`/api/recommendations/image?name=${encodeURIComponent(dish)}`, {
          signal: opts.signal,
        });
      }
      return jsonFetch('/api/recommendations/image', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ dish }),
        signal:
          opts.signal ||
          (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(20_000)
            : undefined),
      });
    },
  },

  /** 对话延伸建议：AI 回答完成后单独调用，不阻塞主回答 */
  suggest: (payload, signal) =>
    jsonFetch('/api/suggest', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload), signal }),

  /* ---------------- 账号与用户级 AI 配置 ---------------- */
  auth: {
    me: () => jsonFetch('/api/auth/me'),
    register: (payload) =>
      jsonFetch('/api/auth/register', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    login: (payload) =>
      jsonFetch('/api/auth/login', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    logout: () => jsonFetch('/api/auth/logout', { method: 'POST', headers: JSON_HEADERS }),
  },

  ai: {
    config: () => jsonFetch('/api/ai/config'),
    test: (payload) =>
      jsonFetch('/api/ai/test', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    save: (payload) =>
      jsonFetch('/api/ai/config', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    remove: () => jsonFetch('/api/ai/config', { method: 'DELETE' }),
    models: (payload = {}) =>
      jsonFetch('/api/ai/models', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
  },

  /** 菜品详情：站内静态库 + AI 检索补全的菜品 */
  dish: (id) => jsonFetch(`/api/dishes/${encodeURIComponent(id)}`),

  /** 已持久化的 AI 补全菜品（可按分类分页/排除），用于分类页先加载本地、避免重复检索 */
  dishes: ({ kind = '', id = '', offset = 0, limit = 20, excludeIds = [] } = {}) => {
    const qs = new URLSearchParams();
    if (kind) qs.set('kind', kind);
    if (id) qs.set('id', id);
    if (offset) qs.set('offset', String(offset));
    if (limit) qs.set('limit', String(limit));
    if (Array.isArray(excludeIds) && excludeIds.length) {
      qs.set('excludeIds', excludeIds.map(String).filter(Boolean).slice(0, 300).join(','));
    }
    const tail = qs.toString();
    return jsonFetch(`/api/dishes${tail ? `?${tail}` : ''}`);
  },

  /** 图鉴「加载更多」：AI 联网检索同分类新菜（服务端去重、真实图片落盘） */
  dishSearch: (payload) =>
    jsonFetch('/api/dishes/search', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
      // 服务端单轮有硬预算（模型 + 检索 + 取图 ≤95s），前端再加一层兜底，避免永久等待
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(110_000) : undefined,
    }),

  admin: {
    overview: () => jsonFetch('/api/admin/overview'),
    posts: ({ q = '', page = 1, pageSize = 10, status = '', kind = '', reported = false, from = 0, to = 0 } = {}) =>
      jsonFetch(
        `/api/admin/posts?q=${encodeURIComponent(q)}&page=${page}&pageSize=${pageSize}` +
          `${status ? `&status=${encodeURIComponent(status)}` : ''}` +
          `${kind ? `&kind=${encodeURIComponent(kind)}` : ''}` +
          `${reported ? '&reported=1' : ''}` +
          `${from ? `&from=${from}` : ''}` +
          `${to ? `&to=${to}` : ''}`
      ),
    restorePost: (id) =>
      jsonFetch(`/api/admin/posts/${id}/restore`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({}) }),
    savePost: (id, payload) =>
      jsonFetch(`/api/admin/posts/${id}`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    serviceHealth: ({ probe = false } = {}) =>
      jsonFetch(`/api/admin/service-health${probe ? '?probe=1' : ''}`),
    post: (id) => jsonFetch(`/api/admin/posts/${id}`),
    deletePost: (id, reason = '') =>
      jsonFetch(`/api/admin/posts/${id}`, {
        method: 'DELETE',
        headers: JSON_HEADERS,
        body: JSON.stringify({ reason }),
      }),
    dishes: ({ q = '', page = 1, pageSize = 12, cuisine = '' } = {}) =>
      jsonFetch(
        `/api/admin/dishes?q=${encodeURIComponent(q)}&page=${page}&pageSize=${pageSize}` +
          (cuisine ? `&cuisine=${encodeURIComponent(cuisine)}` : '')
      ),
    saveDish: (payload) =>
      jsonFetch('/api/admin/dishes', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    resetDish: (id) => jsonFetch(`/api/admin/dishes/${id}`, { method: 'DELETE' }),
    reports: ({ status = '', group = '', page = 1, pageSize = 10 } = {}) =>
      jsonFetch(`/api/admin/reports?status=${encodeURIComponent(status)}&group=${encodeURIComponent(group)}&page=${page}&pageSize=${pageSize}`),
    report: (id) => jsonFetch(`/api/admin/reports/${encodeURIComponent(id)}`),
    handleReport: (id, payload) =>
      jsonFetch(`/api/admin/reports/${id}/handle`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
      }),
    upload: (dataUrl) =>
      jsonFetch('/api/admin/upload', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ image: dataUrl }) }),
    audit: () => jsonFetch('/api/admin/audit'),
    siteAi: () => jsonFetch('/api/admin/site-ai'),
    setSiteAiMaster: (enabled) =>
      jsonFetch('/api/admin/site-ai/master', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled }) }),
    createSiteAiProfile: (payload) =>
      jsonFetch('/api/admin/site-ai/profiles', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    updateSiteAiProfile: (id, payload) =>
      jsonFetch(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
      }),
    testSiteAiProfile: (id, payload = {}) =>
      jsonFetch(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}/test`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
      }),
    enableSiteAiProfile: (id) =>
      jsonFetch(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}/enable`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({}),
      }),
    deleteSiteAiProfile: (id) =>
      jsonFetch(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    testSiteAi: (payload) =>
      jsonFetch('/api/admin/site-ai/test', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    saveSiteAi: (payload) =>
      jsonFetch('/api/admin/site-ai/config', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }),
    toggleSiteAi: (enabled) =>
      jsonFetch('/api/admin/site-ai/toggle', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ enabled }) }),
  },

  posts: {
    list: ({ sort = 'latest', page = 1, dishId = '', pageSize = 0 } = {}) =>
      jsonFetch(
        `/api/posts?sort=${sort}&page=${page}${pageSize ? `&pageSize=${pageSize}` : ''}${dishId ? `&dishId=${encodeURIComponent(dishId)}` : ''}`
      ),
    add: (payload) =>
      jsonFetch('/api/posts', {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...guestHeaders() },
        body: JSON.stringify(payload),
      }),
    like: (id) => jsonFetch(`/api/posts/${id}/like`, { method: 'POST', headers: guestHeaders() }),
    comment: (id, payload) =>
      jsonFetch(`/api/posts/${id}/comments`, {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...guestHeaders() },
        body: JSON.stringify(payload),
      }),
    report: (id, payload) =>
      jsonFetch(`/api/posts/${id}/report`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload || {}),
      }),
    remove: (id) => jsonFetch(`/api/posts/${id}`, { method: 'DELETE', headers: guestHeaders() }),
    aiReply: (id, payload) =>
      jsonFetch(`/api/posts/${id}/ai-reply`, {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...guestHeaders() },
        body: JSON.stringify(payload),
      }),
  },

  comments: {
    list: (dishId, page = 1) =>
      jsonFetch(`/api/comments?dishId=${encodeURIComponent(dishId)}&page=${page}`),
    add: (payload) =>
      jsonFetch('/api/comments', {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...guestHeaders() },
        body: JSON.stringify(payload),
      }),
    like: (id) =>
      jsonFetch(`/api/comments/${id}/like`, { method: 'POST', headers: guestHeaders() }),
    report: (id) => jsonFetch(`/api/comments/${id}/report`, { method: 'POST' }),
    remove: (id) =>
      jsonFetch(`/api/comments/${id}`, { method: 'DELETE', headers: guestHeaders() }),
    aiReply: (id, payload) =>
      jsonFetch(`/api/comments/${id}/ai-reply`, {
        method: 'POST',
        headers: { ...JSON_HEADERS, ...guestHeaders() },
        body: JSON.stringify(payload),
      }),
  },

  /** 站内做菜视频搜索（真实检索，服务端清洗与校验） */
  videos: (q, limit = 8) =>
    jsonFetch(`/api/videos/search?q=${encodeURIComponent(q)}&limit=${limit}`),

  /** 菜品详情：只检索与当前菜品直接相关的视频（服务端强制菜品相关性） */
  dishVideos: ({
    dishId = '',
    dishName = '',
    englishName = '',
    aliases = [],
    cuisineType = '',
    flavorType = '',
    mainIngredients = [],
    cookingMethods = [],
    limit = 9,
    page = 1,
    exclude = [],
  } = {}) => {
    const q = new URLSearchParams();
    const put = (key, value, max = 8) => {
      const text = Array.isArray(value) ? value.filter(Boolean).slice(0, max).join(',') : String(value || '');
      if (text) q.set(key, text.slice(0, key === 'exclude' ? 3000 : 300));
    };
    put('dishId', dishId);
    put('dishName', dishName);
    put('englishName', englishName);
    put('aliases', aliases);
    put('cuisineType', cuisineType);
    put('flavorType', flavorType);
    put('mainIngredients', mainIngredients);
    put('cookingMethods', cookingMethods);
    put('exclude', exclude, 60);
    q.set('limit', String(limit));
    q.set('page', String(page));
    return jsonFetch(`/api/videos/dish?${q.toString()}`);
  },
};

/**
 * 把用户照片压到长边 1600px 的 JPEG dataURL，减少上传体积。
 * 失败时抛出可读的中文错误。
 */
export async function compressImage(file, maxSize = 1600, quality = 0.82, maxChars = 900_000) {
  if (!file?.type?.startsWith('image/')) throw new Error('请选择图片文件');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('这张图读不出来（HEIC 等格式请先转成 JPG）');
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持图片处理');

  // 逐步降质/降分辨率，保证输出不会撑爆请求体
  let side = maxSize;
  let q = quality;
  let out = '';
  for (let i = 0; i < 5; i += 1) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    out = canvas.toDataURL('image/jpeg', q);
    if (out.length <= maxChars) break;
    q = Math.max(0.5, q - 0.12);
    side = Math.round(side * 0.8);
  }
  bitmap.close?.();
  return out;
}

/**
 * 流式聊天。返回 { abort, done }。
 * 菜品人格：{ dishId, messages }
 * AI 原创推荐菜：{ mode: 'ai_dish', aiDish, userNeeds, messages }
 * 菜系 / 口味 AI：{ mode: 'cuisine'|'taste', categoryId, contextDishId?, messages }
 * 小精灵：{ mode: 'mascot', messages }
 * onMeta / onDelta / onDone / onError 都是可选回调。
 */
export function chatStream(
  { dishId, mode = 'dish', kind, categoryId, categoryName, contextDishId, aiDish, userNeeds, messages },
  handlers = {}
) {
  const controller = new AbortController();
  const categoryMode = kind || (mode === 'cuisine' || mode === 'taste' ? mode : '');
  const payload = {
    dishId: dishId || undefined,
    mode: categoryMode || mode,
    messages,
  };
  if (categoryMode) payload.categoryId = categoryId;
  if (categoryMode && categoryName) payload.categoryName = categoryName;
  if (categoryMode && contextDishId) payload.contextDishId = contextDishId;
  if (mode === 'ai_dish' && aiDish) {
    payload.aiDish = aiDish;
    if (userNeeds) payload.userNeeds = userNeeds;
  }

  const done = (async () => {
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({}));
        const err = new Error(data.error || `连接失败 (${res.status})`);
        err.code = data.code || '';
        err.status = res.status;
        throw err;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload) continue;
          let event;
          try {
            event = JSON.parse(payload);
          } catch {
            continue;
          }
          if (event.type === 'meta') handlers.onMeta?.(event);
          else if (event.type === 'delta') handlers.onDelta?.(event.text || '');
          else if (event.type === 'done') handlers.onDone?.();
          else if (event.type === 'error') {
            const err = new Error(event.message || '生成失败');
            err.code = event.code || '';
            handlers.onError?.(err);
          }
        }
      }
      handlers.onDone?.();
    } catch (err) {
      if (err.name === 'AbortError') handlers.onAbort?.();
      else handlers.onError?.(err);
    }
  })();

  return { abort: () => controller.abort(), done };
}
