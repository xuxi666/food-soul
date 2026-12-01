/**
 * APP 独立 API 客户端。
 * 复用现有 Node /api/ 与账号体系；不引入第二套用户库；不在前端保存模型密钥。
 */
import { AI_TIMEOUT, API_TIMEOUT, apiUrl, IS_NATIVE } from '../config.js';
import { clearSessionToken, guestId, sessionToken, setSessionToken } from './store.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

function guestHeaders() {
  return {
    'x-guest-id': guestId(),
    'x-guest-name': encodeURIComponent('食有灵 APP 食客')
  };
}

function timeoutSignal(ms, external) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), ms);
  if (external) {
    if (external.aborted) controller.abort(external.reason);
    else external.addEventListener('abort', () => controller.abort(external.reason), { once: true });
  }
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/**
 * 原生容器通道：不经过 WebView 的跨站 CORS/SameSite 限制，显式携带会话。
 * 服务端仍按原有会话表校验，不新增第二套账号。
 */
async function nativeFetch(path, { method = 'GET', body, headers = {}, timeout = API_TIMEOUT, rawBody = false } = {}) {
  const { CapacitorHttp } = await import('@capacitor/core');
  const token = sessionToken();
  const res = await CapacitorHttp.request({
    url: apiUrl(path),
    method,
    headers: {
      ...(body !== undefined && !rawBody ? JSON_HEADERS : {}),
      ...guestHeaders(),
      ...(token ? { Cookie: `fs_session=${token}` } : {}),
      ...headers
    },
    data: body === undefined ? undefined : rawBody ? body : body,
    connectTimeout: Math.min(15_000, timeout),
    readTimeout: timeout,
    responseType: 'text'
  });
  const map = new Map(
    Object.entries(res.headers || {}).map(([key, value]) => [String(key).toLowerCase(), String(value)])
  );
  const setCookie = map.get('set-cookie') || '';
  const session = /(?:^|[,\s])fs_session=([^;,\s]*)/.exec(setCookie);
  if (session) {
    if (session[1]) setSessionToken(decodeURIComponent(session[1]));
    else clearSessionToken();
  }
  const status = Number(res.status) || 0;
  const text = () => (typeof res.data === 'string' ? res.data : JSON.stringify(res.data ?? ''));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => map.get(String(name).toLowerCase()) || '' },
    json: async () => (res.data && typeof res.data === 'object' ? res.data : JSON.parse(text() || 'null')),
    text: async () => text()
  };
}

async function request(path, options = {}) {
  const { method = 'GET', body, headers = {}, signal: external, timeout = API_TIMEOUT, rawBody = false } = options;
  const { signal, clear } = timeoutSignal(timeout, external);
  try {
    const res = IS_NATIVE
      ? await nativeFetch(path, { method, body, headers, timeout, rawBody })
      : await fetch(apiUrl(path), {
          method,
          credentials: 'include',
          mode: 'cors',
          cache: 'no-store',
          headers: {
            ...(body !== undefined && !rawBody ? JSON_HEADERS : {}),
            ...guestHeaders(),
            ...headers
          },
          body: body === undefined ? undefined : rawBody ? body : JSON.stringify(body),
          signal
        });
    const type = res.headers.get('content-type') || '';
    let data = null;
    if (type.includes('application/json') || IS_NATIVE) {
      data = await res.json().catch(() => null);
    } else {
      const text = await res.text().catch(() => '');
      data = text ? { note: text.slice(0, 300) } : null;
    }
    if (!res.ok) {
      const message =
        data?.error ||
        data?.note ||
        (res.status === 401
          ? '登录已失效，请重新登录'
          : res.status === 403
            ? '没有权限或请求来源被拒绝'
            : res.status === 413
              ? '内容太大，请压缩后再试'
              : res.status === 429
                ? '操作太频繁，请稍后再试'
                : res.status >= 500
                  ? '服务暂时不可用，请稍后重试'
                  : `请求失败 (${res.status})`);
      throw new ApiError(message, { status: res.status, code: data?.code || '', data });
    }
    return data ?? {};
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error?.name === 'AbortError') throw new ApiError('请求超时，请检查网络后重试', { code: 'timeout' });
    throw new ApiError(
      error?.message === 'Failed to fetch'
        ? '无法连接食有灵服务，请检查网络或 API 地址'
        : String(error?.message || '网络请求失败'),
      { code: 'network' }
    );
  } finally {
    clear();
  }
}

function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    if (Array.isArray(value)) {
      if (!value.length) continue;
      search.set(key, value.map(String).filter(Boolean).join(','));
    } else {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

async function findPost(id) {
  for (let page = 1; page <= 8; page += 1) {
    const data = await api.posts.list({ page, pageSize: 12 });
    const hit = (data.items || []).find((x) => x.id === id);
    if (hit) return hit;
    if (!data.hasMore) break;
  }
  return null;
}

export const api = {
  request,

  health: () => request('/api/health'),

  appVersion: () => request('/api/app/version'),

  auth: {
    me: () => request('/api/auth/me'),
    login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
    register: (payload) => request('/api/auth/register', { method: 'POST', body: payload }),
    updateProfile: (payload) => request('/api/auth/profile', { method: 'PATCH', body: payload }),
    logout: () => request('/api/auth/logout', { method: 'POST', body: {} })
  },

  dishes: ({ kind = '', id = '', offset = 0, limit = 20, excludeIds = [] } = {}) =>
    request(`/api/dishes${query({ kind, id, offset, limit, excludeIds })}`),

  dish: (id) => request(`/api/dishes/${encodeURIComponent(id)}`),

  dishSearch: (payload) =>
    request('/api/dishes/search', { method: 'POST', body: payload, timeout: 115_000 }),

  greeting: (target) => {
    if (typeof target === 'string') return request(`/api/greeting${query({ dishId: target })}`);
    return request(`/api/greeting${query(target || {})}`);
  },

  suggest: (payload, signal) => request('/api/suggest', { method: 'POST', body: payload, signal, timeout: 30_000 }),

  recommendations: {
    generate: (payload) => request('/api/recommendations/generate', { method: 'POST', body: payload, timeout: AI_TIMEOUT }),
    refresh: (payload) => request('/api/recommendations/refresh', { method: 'POST', body: payload, timeout: AI_TIMEOUT }),
    feedback: (payload) => request('/api/recommendations/feedback', { method: 'POST', body: payload, timeout: 25_000 }),
    image: (dish, { signal } = {}) =>
      request('/api/recommendations/image', {
        method: 'POST',
        body: { dish },
        signal,
        timeout: 28_000
      })
  },

  recipeLookup: (payload) => request('/api/recipe/lookup', { method: 'POST', body: payload, timeout: 45_000 }),
  recipe: (payload) => request('/api/recipe', { method: 'POST', body: payload, timeout: AI_TIMEOUT }),

  nutrition: {
    status: () => request('/api/nutrition/status'),
    analyze: (payload, { signal } = {}) =>
      request('/api/nutrition/analyze', { method: 'POST', body: payload, signal, timeout: 45_000 })
  },

  epicure: {
    status: () => request('/api/epicure/status'),
    tools: () => request('/api/epicure/tools'),
    starters: (count = 10) => request(`/api/epicure/starters${query({ count })}`),
    ingredients: (params = {}) => request(`/api/epicure/ingredients${query(params)}`),
    network: (payload) => request('/api/epicure/network', { method: 'POST', body: payload, timeout: 60_000 }),
    autoadd: (payload) => request('/api/epicure/autoadd', { method: 'POST', body: payload, timeout: 40_000 }),
    analyze: (payload) => request('/api/epicure/analyze', { method: 'POST', body: payload, timeout: 45_000 }),
    create: (payload) => request('/api/epicure/create', { method: 'POST', body: payload, timeout: 130_000 }),
    pair: (payload) => request('/api/epicure/pair', { method: 'POST', body: payload, timeout: 30_000 })
  },

  upload: (dataUrl) => request('/api/upload', { method: 'POST', body: { image: dataUrl }, timeout: 60_000 }),

  map: {
    catalog: () => request('/api/map/catalog'),
    reverse: (latitude, longitude) =>
      request(`/api/map/reverse${query({ lat: latitude, lng: longitude })}`, { timeout: 12_000 }),
    districts: (adcode) =>
      request(`/api/map/districts${query({ adcode })}`, { timeout: 12_000 }),
    city: (id) => request(`/api/map/cities/${encodeURIComponent(id)}`),
    checkins: ({ cityId = '', userId = '', bbox = '', limit = 200 } = {}) =>
      request(`/api/map/checkins${query({ cityId, userId, bbox, limit })}`),
    checkin: (id) => request(`/api/map/checkins/${encodeURIComponent(id)}`),
    createCheckin: (payload) => request('/api/map/checkins', { method: 'POST', body: payload, timeout: 60_000 }),
    updateCheckin: (id, payload) =>
      request(`/api/map/checkins/${encodeURIComponent(id)}`, { method: 'PATCH', body: payload, timeout: 60_000 }),
    deleteCheckin: (id, post = 'keep') =>
      request(`/api/map/checkins/${encodeURIComponent(id)}${query({ post })}`, { method: 'DELETE', body: {} }),
    syncCheckin: (id) =>
      request(`/api/map/checkins/${encodeURIComponent(id)}/sync`, { method: 'POST', body: {}, timeout: 40_000 }),
    footprints: (params = {}) => request(`/api/map/footprints${query(params)}`)
  },

  posts: {
    list: ({ sort = 'latest', page = 1, pageSize = 8, dishId = '', authorId = '' } = {}) =>
      request(`/api/posts${query({ sort, page, pageSize, dishId, authorId })}`),
    find: findPost,
    add: (payload) => request('/api/posts', { method: 'POST', body: payload, timeout: 70_000 }),
    like: (id) => request(`/api/posts/${encodeURIComponent(id)}/like`, { method: 'POST', body: {} }),
    comment: (id, payload) =>
      request(`/api/posts/${encodeURIComponent(id)}/comments`, { method: 'POST', body: payload }),
    report: (id, payload = {}) =>
      request(`/api/posts/${encodeURIComponent(id)}/report`, { method: 'POST', body: payload }),
    remove: (id) => request(`/api/posts/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} }),
    aiReply: (id, payload) =>
      request(`/api/posts/${encodeURIComponent(id)}/ai-reply`, { method: 'POST', body: payload, timeout: 50_000 })
  },

  comments: {
    list: (dishId, page = 1, pageSize = 6) => request(`/api/comments${query({ dishId, page, pageSize })}`),
    add: (payload) => request('/api/comments', { method: 'POST', body: payload }),
    like: (id) => request(`/api/comments/${encodeURIComponent(id)}/like`, { method: 'POST', body: {} }),
    report: (id) => request(`/api/comments/${encodeURIComponent(id)}/report`, { method: 'POST', body: {} }),
    remove: (id) => request(`/api/comments/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} }),
    aiReply: (id, payload) =>
      request(`/api/comments/${encodeURIComponent(id)}/ai-reply`, { method: 'POST', body: payload, timeout: 50_000 })
  },

  ai: {
    config: () => request('/api/ai/config'),
    test: (payload) => request('/api/ai/test', { method: 'POST', body: payload, timeout: 40_000 }),
    save: (payload) => request('/api/ai/config', { method: 'POST', body: payload }),
    remove: () => request('/api/ai/config', { method: 'DELETE' }),
    models: (payload = {}) => request('/api/ai/models', { method: 'POST', body: payload, timeout: 35_000 })
  },

  assets: {
    overrides: () => request('/api/assets/overrides')
  },

  admin: {
    overview: () => request('/api/admin/overview'),
    serviceHealth: ({ probe = false } = {}) => request(`/api/admin/service-health${probe ? '?probe=1' : ''}`),
    posts: (params = {}) => request(`/api/admin/posts${query(params)}`),
    post: (id) => request(`/api/admin/posts/${encodeURIComponent(id)}`),
    savePost: (id, payload) =>
      request(`/api/admin/posts/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),
    restorePost: (id) =>
      request(`/api/admin/posts/${encodeURIComponent(id)}/restore`, { method: 'POST', body: {} }),
    deletePost: (id, reason = '') =>
      request(`/api/admin/posts/${encodeURIComponent(id)}`, { method: 'DELETE', body: { reason } }),
    dishes: (params = {}) => request(`/api/admin/dishes${query(params)}`),
    saveDish: (payload) => request('/api/admin/dishes', { method: 'POST', body: payload }),
    resetDish: (id) => request(`/api/admin/dishes/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} }),
    reports: (params = {}) => request(`/api/admin/reports${query(params)}`),
    handleReport: (id, payload) =>
      request(`/api/admin/reports/${encodeURIComponent(id)}/handle`, { method: 'POST', body: payload }),
    siteAi: () => request('/api/admin/site-ai'),
    setSiteAiMaster: (enabled) =>
      request('/api/admin/site-ai/master', { method: 'POST', body: { enabled } }),
    createSiteAiProfile: (payload) => request('/api/admin/site-ai/profiles', { method: 'POST', body: payload }),
    updateSiteAiProfile: (id, payload) =>
      request(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}`, { method: 'POST', body: payload }),
    testSiteAiProfile: (id, payload = {}) =>
      request(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}/test`, { method: 'POST', body: payload, timeout: 45_000 }),
    enableSiteAiProfile: (id) =>
      request(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}/enable`, { method: 'POST', body: {} }),
    deleteSiteAiProfile: (id) =>
      request(`/api/admin/site-ai/profiles/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} }),
    audit: () => request('/api/admin/audit'),
    upload: (dataUrl) => request('/api/admin/upload', { method: 'POST', body: { image: dataUrl }, timeout: 60_000 })
  }
};

/**
 * 流式对话。
 * 服务端 SSE 事件：meta / delta / done / error。
 * 兼容文本块跨 reader 边界的情况，不把半截 JSON 当事件。
 */
export async function chatStream(payload, handlers = {}) {
  const { onMeta, onDelta, onDone, onError, signal } = handlers;
  const { signal: timeout, clear } = timeoutSignal(AI_TIMEOUT, signal);
  let finished = false;

  const handleBlock = (block) => {
    const lines = block.split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const raw = trimmed.slice(5).trim();
      if (!raw) continue;
      let event;
      try {
        event = JSON.parse(raw);
      } catch {
        continue;
      }
      if (event.type === 'meta') onMeta?.(event);
      else if (event.type === 'delta') onDelta?.(String(event.delta ?? event.text ?? event.content ?? ''));
      else if (event.type === 'done') {
        finished = true;
        onDone?.(event);
      } else if (event.type === 'error') {
        finished = true;
        onError?.(new ApiError(event.message || '模型暂时不可用', { code: event.code || 'ai_failed' }));
      }
    }
  };

  try {
    if (IS_NATIVE) {
      // 原生 HTTP 不支持 ReadableStream：完整的 SSE 文本返回后一次解析。
      // 交互上先显示“思考中”，不会伪造逐字输出。
      const res = await nativeFetch('/api/chat', { method: 'POST', body: payload, timeout: AI_TIMEOUT });
      if (!res.ok) {
        let data = null;
        try {
          data = await res.json();
        } catch {
          /* ignore */
        }
        throw new ApiError(data?.error || `对话请求失败 (${res.status})`, {
          status: res.status,
          code: data?.code || '',
          data
        });
      }
      const text = await res.text();
      for (const block of text.split(/\r?\n\r?\n/)) if (block.trim()) handleBlock(block);
      if (!finished) onDone?.({});
      return true;
    }

    const res = await fetch(apiUrl('/api/chat'), {
      method: 'POST',
      credentials: 'include',
      mode: 'cors',
      cache: 'no-store',
      headers: { ...JSON_HEADERS, ...guestHeaders() },
      body: JSON.stringify(payload),
      signal: timeout
    });
    if (!res.ok) {
      let data = null;
      try {
        data = await res.json();
      } catch {
        /* ignore */
      }
      throw new ApiError(data?.error || `对话请求失败 (${res.status})`, {
        status: res.status,
        code: data?.code || '',
        data
      });
    }
    if (!res.body) throw new ApiError('当前环境不支持流式响应', { code: 'stream_unsupported' });

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';
      for (const part of parts) handleBlock(part);
    }
    if (buffer.trim()) handleBlock(buffer);
    if (!finished) onDone?.({});
    return true;
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.name === 'AbortError') throw new ApiError('对话已取消', { code: 'aborted' });
      throw error;
    }
    if (error?.name === 'AbortError') throw new ApiError('对话超时或已取消', { code: 'aborted' });
    throw new ApiError(String(error?.message || '对话失败'), { code: 'network' });
  } finally {
    clear();
  }
}