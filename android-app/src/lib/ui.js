/**
 * APP 自有 UI 基础件。没有复用网页 DOM/CSS/组件。
 * 所有服务端/用户文本默认转义，避免把广场内容当 HTML 执行。
 */
import { CapacitorHttp } from '@capacitor/core';
import { IS_NATIVE, mediaUrl } from '../config.js';

class Html {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

export function raw(value) {
  return new Html(String(value ?? ''));
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderValue(value) {
  if (value instanceof Html) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  if (value == null || value === false) return '';
  return esc(value);
}

/** 自动转义的模板：只有 raw() 的内容允许作为 HTML。 */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((part, i) => {
    out += part;
    if (i < values.length) out += renderValue(values[i]);
  });
  return new Html(out);
}

export function setHTML(node, content) {
  node.innerHTML = content instanceof Html ? content.value : String(content ?? '');
  return node;
}

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

/* ------------------------------------------------------------------ *
 * 图标
 * ------------------------------------------------------------------ */
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>',
  sparkles: '<path d="M12 3l1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5L12 3Z"/><path d="M19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/><path d="M5 3l.6 1.8L7.5 5.5l-1.9.6L5 8l-.6-1.9L2.5 5.5l1.9-.7L5 3Z"/>',
  chef: '<path d="M6 15.5a4.5 4.5 0 1 1 1.2-8.8 4.2 4.2 0 0 1 7.6 0A4.5 4.5 0 1 1 18 15.5"/><path d="M7 15.5V21h10v-5.5"/><path d="M7 18h10"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c.8-4 4-6 8-6s7.2 2 8 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z"/>',
  heartFill: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" fill="currentColor"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.7 8.7 0 0 1-3.8-.9L3 21l1.9-5.7A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 10h8M8 14h5"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7Z"/><path d="M22 2 11 13"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  flame: '<path d="M12 22c4 0 7-2.9 7-6.7 0-3.2-2-5.8-4.5-8.3C13.2 5.7 12 3.8 12 2c-.4 3.4-3 5.2-4.8 7.6A7.3 7.3 0 0 0 5 15.3C5 19.1 8 22 12 22Z"/><path d="M12 18c1.7 0 3-1.2 3-2.8 0-1.9-1.8-2.7-3-4.7-1.2 2-3 2.8-3 4.7 0 1.6 1.3 2.8 3 2.8Z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v12H4V8Z"/><circle cx="12" cy="14" r="4"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15M10 11v6M14 11v6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4v-.2a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H2v-4h1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6V2h4v1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/>',
  shield: '<path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/>',
  external: '<path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v7H3V3h7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  alert: '<path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5M12 17h.01"/>',
  leaf: '<path d="M20 4c-8 0-14 4-14 11a5 5 0 0 0 5 5c7 0 9-8 9-16Z"/><path d="M4 21c2-6 6-9 11-11"/>',
  shirt: '<path d="M8 3 3 6l2 5 3-1v11h8V10l3 1 2-5-5-3a4 4 0 0 1-8 0Z"/>',
  utensils: '<path d="M4 3v7a3 3 0 0 0 6 0V3M7 10v11M17 3c-2 2-3 4-3 7h3v11M17 3v7"/>',
  pot: '<path d="M4 9h16v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V9Z"/><path d="M2 9h20M8 5c0-1 1-2 2-2M14 5c0-1 1-2 2-2"/>',
  arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6 8.5-6"/>',
  compare: '<path d="M5 20V10M12 20V4M19 20v-7"/><path d="M3 20h18"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  bowl: '<path d="M4 11h16a8 8 0 0 1-16 0Z"/><path d="M9 7c0-2 1-3 3-3s3 1 3 3"/><path d="M3 21h18"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/>',
  mapPin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  quote: '<path d="M9 7H5v6h4v4H5M19 7h-4v6h4v4h-4"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4"/>',
  flameFill: '<path d="M12 22c4 0 7-2.9 7-6.7 0-3.2-2-5.8-4.5-8.3C13.2 5.7 12 3.8 12 2c-.4 3.4-3 5.2-4.8 7.6A7.3 7.3 0 0 0 5 15.3C5 19.1 8 22 12 22Z" fill="currentColor" stroke="none"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  network: '<circle cx="12" cy="5" r="2.4"/><circle cx="5" cy="19" r="2.4"/><circle cx="19" cy="19" r="2.4"/><path d="m10.8 7.2-4.6 9.7M13.2 7.2l4.6 9.7M7.4 19h9.2"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.4 3.2-5 6-5s5.4 1.6 6 5"/><path d="M16 5.5a3 3 0 0 1 0 5.8M18 14c2 .5 3.3 2 3.6 4.5"/>',
  arrowUpRight: '<path d="M7 17 17 7"/><path d="M8 7h9v9"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'
};

export function icon(name, className = '') {
  const body = ICONS[name] || ICONS.info;
  return raw(
    `<svg class="icon ${esc(className)}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  );
}

/* ------------------------------------------------------------------ *
 * 图片与占位
 * ------------------------------------------------------------------ */
const placeholderCache = new Map();

export function dishPlaceholder(name = '中国菜', note = '图片暂不可用') {
  const key = `${name}|${note}`;
  if (placeholderCache.has(key)) return placeholderCache.get(key);
  const title = String(name || '中国菜').slice(0, 14);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 540" width="720" height="540">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fbf6ea"/><stop offset=".55" stop-color="#f0e3cf"/><stop offset="1" stop-color="#e4cfb2"/></linearGradient>` +
    `<radialGradient id="r" cx=".5" cy=".38" r=".55"><stop stop-color="#fffdf7" stop-opacity=".95"/><stop offset="1" stop-color="#fffdf7" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="720" height="540" fill="url(#g)"/><rect width="720" height="540" fill="url(#r)"/>` +
    `<circle cx="360" cy="232" r="112" fill="none" stroke="#b98a55" stroke-opacity=".3" stroke-width="1.6"/>` +
    `<circle cx="360" cy="232" r="83" fill="none" stroke="#b98a55" stroke-opacity=".18"/>` +
    `<path d="M246 240q114-54 228 0-13 76-114 76t-114-76Z" fill="#b96147"/>` +
    `<ellipse cx="360" cy="240" rx="114" ry="34" fill="#f2d3a3"/>` +
    `<ellipse cx="360" cy="240" rx="94" ry="24" fill="#e7b371" fill-opacity=".7"/>` +
    `<g fill="#7f9660"><ellipse cx="322" cy="234" rx="18" ry="9" transform="rotate(-18 322 234)"/><ellipse cx="392" cy="246" rx="16" ry="8" transform="rotate(18 392 246)"/></g>` +
    `<text x="360" y="402" text-anchor="middle" fill="#563d2b" font-family="'Songti SC','Noto Serif SC',serif" font-size="35" letter-spacing="3">${esc(title)}</text>` +
    `<text x="360" y="438" text-anchor="middle" fill="#9a7c5c" font-family="system-ui,sans-serif" font-size="13" letter-spacing="4">${esc(note)}</text>` +
    `<text x="360" y="496" text-anchor="middle" fill="#b08a60" fill-opacity=".7" font-family="system-ui,sans-serif" font-size="10" letter-spacing="6">FOOD SOUL</text>` +
    `</svg>`;
  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  placeholderCache.set(key, uri);
  return uri;
}

export function installImageFallback() {
  if (window.__fsImageFallback) return;
  window.__fsImageFallback = true;
  document.addEventListener(
    'error',
    (event) => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG') return;
      if (img.dataset.fsFallback === '1') return;
      img.dataset.fsFallback = '1';
      // 头像加载失败时退回昵称首字，不显示菜品占位图。
      if (img.closest('.avatar')) {
        img.remove();
        return;
      }
      img.src = dishPlaceholder(img.dataset.fsName || '中国菜');
      img.classList.add('is-placeholder');
    },
    true
  );
}

/**
 * 原生 WebView 以 https://localhost 运行，直接加载 http:// 图片会被
 * Mixed Content 拦截。这里让原生端改用 CapacitorHttp 取图，再以 data URL
 * 显示；浏览器开发/网页端完全不受影响。
 */
const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const nativeImageCache = new Map();
const nativeImageInflight = new Map();
const NATIVE_IMAGE_CACHE_LIMIT = 48;
let nativeImageObserver = null;

function nativeImageNeeded(url) {
  return IS_NATIVE && /^http:\/\//i.test(String(url || ''));
}

function rememberNativeImage(url, dataUrl) {
  if (nativeImageCache.size >= NATIVE_IMAGE_CACHE_LIMIT) {
    const oldest = nativeImageCache.keys().next().value;
    if (oldest) nativeImageCache.delete(oldest);
  }
  nativeImageCache.set(url, dataUrl);
}

function loadNativeImage(url) {
  if (nativeImageCache.has(url)) {
    const cached = nativeImageCache.get(url);
    nativeImageCache.delete(url);
    nativeImageCache.set(url, cached);
    return Promise.resolve(cached);
  }
  if (nativeImageInflight.has(url)) return nativeImageInflight.get(url);

  const task = (async () => {
    const res = await CapacitorHttp.get({
      url,
      responseType: 'blob',
      headers: { Accept: 'image/*' }
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`图片请求失败：${res.status}`);
    }
    if (typeof res.data !== 'string' || !res.data) {
      throw new Error('图片内容为空');
    }
    const headers = new Map(
      Object.entries(res.headers || {}).map(([key, value]) => [String(key).toLowerCase(), String(value)])
    );
    const type = headers.get('content-type') || 'image/jpeg';
    return `data:${type};base64,${res.data}`;
  })();

  nativeImageInflight.set(url, task);
  task.then(
    (dataUrl) => {
      nativeImageInflight.delete(url);
      rememberNativeImage(url, dataUrl);
    },
    () => nativeImageInflight.delete(url)
  );
  return task;
}

function failNativeImage(img) {
  if (img.dataset.fsFallback === '1') return;
  img.dataset.fsFallback = '1';
  img.src = dishPlaceholder(img.dataset.fsName || '中国菜');
  img.classList.add('is-placeholder');
}

function hydrateNativeImage(img) {
  if (!nativeImageNeeded(img.dataset.fsSrc)) return;
  if (img.dataset.fsNativeState) return;
  const url = img.dataset.fsSrc;
  img.dataset.fsNativeState = 'loading';
  loadNativeImage(url).then(
    (dataUrl) => {
      if (!img.isConnected || img.dataset.fsSrc !== url) return;
      img.dataset.fsNativeState = 'ready';
      img.src = dataUrl;
    },
    () => {
      img.dataset.fsNativeState = 'failed';
      failNativeImage(img);
    }
  );
}

function observeNativeImage(img) {
  if (img.dataset.fsNative !== '1' || img.dataset.fsNativeSeen === '1') return;
  img.dataset.fsNativeSeen = '1';
  if (nativeImageObserver) nativeImageObserver.observe(img);
  else hydrateNativeImage(img);
}

function observeNativeImagesWithin(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches?.('img[data-fs-native="1"]')) observeNativeImage(root);
  root.querySelectorAll?.('img[data-fs-native="1"]').forEach(observeNativeImage);
}

/** 只安装在原生容器；浏览器直接加载原图，不额外搬运二进制。 */
export function installNativeImageLoader() {
  if (!IS_NATIVE || window.__fsNativeImageLoader) return;
  window.__fsNativeImageLoader = true;
  if ('IntersectionObserver' in window) {
    nativeImageObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          nativeImageObserver.unobserve(entry.target);
          hydrateNativeImage(entry.target);
        });
      },
      { rootMargin: '400px 0px' }
    );
  }
  observeNativeImagesWithin(document.body);
  new MutationObserver((records) => {
    records.forEach((record) => {
      record.addedNodes.forEach(observeNativeImagesWithin);
    });
  }).observe(document.body, { childList: true, subtree: true });
}

export function image(src, alt, opts = {}) {
  const { className = '', name = alt, eager = false, sizes = '' } = opts;
  const resolved = src ? mediaUrl(src) : '';
  const bridgeNative = nativeImageNeeded(resolved);
  const initial = bridgeNative ? TRANSPARENT_PIXEL : resolved || dishPlaceholder(name);
  return raw(
    `<img class="${esc(className)}" src="${esc(initial)}" alt="${esc(alt || name || '')}"` +
      ` loading="${eager ? 'eager' : 'lazy'}" decoding="async" data-fs-name="${esc(name || alt || '中国菜')}"` +
      (bridgeNative ? ' data-fs-native="1"' : '') +
      (sizes ? ` sizes="${esc(sizes)}"` : '') +
      ` data-fs-src="${esc(resolved)}">`
  );
}

/* ------------------------------------------------------------------ *
 * 基础组件
 * ------------------------------------------------------------------ */
/**
 * 页面控制行：只保留返回与页面级操作，不显示统一标题/Logo。
 * 没有返回也没有操作时不占用纵向空间。
 */
export function pageHeader({ back = true, actions = '', className = '' } = {}) {
  const actionContent = actions instanceof Html ? actions : raw(String(actions || ''));
  if (!back && !actionContent.value.trim()) return html``;
  return html`
    <header class="page-header ${className}">
      <div class="page-header__top">
        ${back
          ? html`<button class="icon-button" type="button" data-back aria-label="返回">${icon('arrowLeft')}</button>`
          : ''}
        <div class="page-header__actions">${actionContent}</div>
      </div>
    </header>
  `;
}

export function sectionTitle(title, action = '', sub = '') {
  return html`
    <div class="section-title">
      <div>
        <h2>${title}</h2>
        ${sub ? html`<p>${sub}</p>` : ''}
      </div>
      ${action instanceof Html ? action : raw(String(action || ''))}
    </div>
  `;
}

export function emptyState({ iconName = 'leaf', title = '这里还没有内容', text = '', action = '' } = {}) {
  return html`
    <div class="state-block">
      <div class="state-block__icon">${icon(iconName)}</div>
      <h3>${title}</h3>
      ${text ? html`<p>${text}</p>` : ''}
      ${action instanceof Html ? action : raw(String(action || ''))}
    </div>
  `;
}

export function notice(message, tone = '') {
  return html`<div class="notice ${tone ? `notice--${tone}` : ''}">${icon(tone === 'error' || tone === 'warn' ? 'alert' : 'info')}<span>${message}</span></div>`;
}

export function errorState(message = '加载失败，请稍后重试', action = {}) {
  const { label = '再试一次', id = 'retry', extra = '' } = action || {};
  return html`
    <div class="state-block state-block--error">
      <div class="state-block__icon">${icon('alert')}</div>
      <h3>没能完成这一步</h3>
      <p>${message}</p>
      <button class="btn btn--sm btn--ghost" type="button" data-${esc(id)}>${icon('refresh')} ${label}</button>
      ${extra ? raw(extra) : ''}
    </div>
  `;
}

export function loadingBlock(lines = 3, variant = 'card') {
  const list = Array.from({ length: lines }, (_, i) => html`<div class="skeleton-line ${i === lines - 1 ? 'is-short' : ''}"></div>`);
  return html`<div class="skeleton ${variant === 'text' ? 'skeleton--text' : 'skeleton--card'}">${list}</div>`;
}

export function skeletonCards(count = 4) {
  return html`
    <div class="dish-grid" aria-hidden="true">
      ${Array.from({ length: count }, () => html`
        <div class="skeleton-card">
          <div class="skeleton skeleton--media"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line is-short"></div>
        </div>
      `)}
    </div>
  `;
}

export function avatar(name = '食客', size = 'md', src = '') {
  const label = String(name || '食客').slice(0, 1);
  const cls = `avatar avatar--${esc(size)}`;
  if (!src) return html`<span class="${cls}" aria-label="${name}"><span>${label}</span></span>`;
  const resolved = mediaUrl(src);
  // 原生端 http 图会被 Mixed Content 拦截，头像也走同一套 CapacitorHttp 桥接。
  const bridgeNative = IS_NATIVE && /^http:\/\//i.test(resolved);
  return raw(
    `<span class="${cls}" aria-label="${esc(name)}">` +
      `<span class="avatar__initial" aria-hidden="true">${esc(label)}</span>` +
      `<img src="${esc(bridgeNative ? TRANSPARENT_PIXEL : resolved)}" alt="${esc(name)}"` +
      (bridgeNative ? ' data-fs-native="1"' : '') +
      ` data-fs-name="${esc(name)}" data-fs-src="${esc(resolved)}">` +
      `</span>`
  );
}

export function button(label, { variant = 'primary', size = '', id = '', attrs = '', iconName = '' } = {}) {
  return html`<button class="btn ${size ? `btn--${size}` : ''} btn--${variant}" type="button" ${id ? raw(`id="${esc(id)}"`) : ''} ${raw(attrs)}>
    ${iconName ? icon(iconName) : ''}${label}
  </button>`;
}

export function tag(text, tone = '') {
  return html`<span class="tag ${tone ? `tag--${tone}` : ''}">${text}</span>`;
}

/* ------------------------------------------------------------------ *
 * Toast / Sheet / Confirm
 * ------------------------------------------------------------------ */
let toastRoot = null;
let toastNode = null;
let toastTimer = 0;
let toastCleanupTimer = 0;

/**
 * 单例提示：新提示直接替换旧提示，不排队、不堆叠。
 * 页面内的筛选/视角切换不应调用它；只用于需要用户感知的成功或异常反馈。
 */
export function toast(message, type = 'info', ms = 2600) {
  if (!toastRoot) {
    toastRoot = document.createElement('div');
    toastRoot.className = 'toast-root';
    toastRoot.setAttribute('aria-live', 'polite');
    document.body.append(toastRoot);
  }
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = 0;
  }
  if (toastCleanupTimer) {
    clearTimeout(toastCleanupTimer);
    toastCleanupTimer = 0;
  }
  if (toastNode) {
    toastNode.remove();
    toastNode = null;
  }
  const node = document.createElement('div');
  node.className = `toast toast--${type}`;
  node.innerHTML = `<span class="toast__dot"></span><span>${esc(message)}</span>`;
  toastNode = node;
  toastRoot.append(node);
  requestAnimationFrame(() => node.classList.add('is-in'));
  toastTimer = setTimeout(() => {
    toastTimer = 0;
    node.classList.remove('is-in');
    toastCleanupTimer = setTimeout(() => {
      toastCleanupTimer = 0;
      if (toastNode === node) toastNode = null;
      node.remove();
    }, 260);
  }, ms);
}

let activeSheet = null;

export function closeSheet() {
  if (!activeSheet) return;
  const node = activeSheet;
  activeSheet = null;
  node.classList.remove('is-open');
  document.body.classList.remove('sheet-open');
  setTimeout(() => node.remove(), 260);
}

export function openSheet({ title = '', sub = '', content = '', wide = false, onMount = null, dismissible = true } = {}) {
  closeSheet();
  const layer = document.createElement('div');
  layer.className = 'sheet-layer';
  layer.innerHTML = html`<div class="sheet-backdrop" data-sheet-close></div>
    <section class="sheet ${wide ? 'sheet--wide' : ''}" role="dialog" aria-modal="true" aria-label="${title || '面板'}">
      <div class="sheet__grab" aria-hidden="true"></div>
      <header class="sheet__head">
        <div><h2>${title}</h2>${sub ? html`<p>${sub}</p>` : ''}</div>
        <button class="icon-button" type="button" data-sheet-close aria-label="关闭">${icon('close')}</button>
      </header>
      <div class="sheet__body"></div>
    </section>`.toString();
  const body = layer.querySelector('.sheet__body');
  if (content instanceof Node) body.append(content);
  else body.innerHTML = content instanceof Html ? content.value : String(content ?? '');
  document.body.append(layer);
  document.body.classList.add('sheet-open');
  activeSheet = layer;
  layer.querySelectorAll('[data-sheet-close]').forEach((button) => {
    button.addEventListener('click', () => {
      if (dismissible) closeSheet();
    });
  });
  requestAnimationFrame(() => layer.classList.add('is-open'));
  const onKey = (event) => {
    if (event.key === 'Escape' && dismissible) {
      closeSheet();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
  layer.addEventListener('click', (event) => {
    if (event.target === layer && dismissible) closeSheet();
  });
  if (typeof onMount === 'function') onMount(body, closeSheet);
  return { close: closeSheet, body, root: layer };
}

export function openConfirm({ title = '确认操作', message = '', confirmText = '确认', danger = false } = {}) {
  return new Promise((resolve) => {
    const sheet = openSheet({
      title,
      content: html`<p class="sheet-copy">${message}</p>
        <div class="sheet-actions">
          <button class="btn btn--ghost" type="button" data-no>取消</button>
          <button class="btn ${danger ? 'btn--danger' : 'btn--primary'}" type="button" data-yes>${confirmText}</button>
        </div>`,
      onMount(body, close) {
        body.querySelector('[data-no]').addEventListener('click', () => {
          close();
          resolve(false);
        });
        body.querySelector('[data-yes]').addEventListener('click', () => {
          close();
          resolve(true);
        });
      }
    });
    sheet.root.addEventListener('click', (event) => {
      if (event.target.closest('[data-sheet-close]')) resolve(false);
    });
  });
}

/* ------------------------------------------------------------------ *
 * 工具
 * ------------------------------------------------------------------ */
export function formatTime(value) {
  if (!value) return '';
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return `${sameYear ? '' : `${date.getFullYear()}.`}${date.getMonth() + 1}.${date.getDate()}`;
}

export function formatDate(value, withTime = false) {
  if (!value) return '';
  const date = typeof value === 'number' ? new Date(value) : new Date(String(value));
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}${
    withTime ? ` ${pad(date.getHours())}:${pad(date.getMinutes())}` : ''
  }`;
}

export function minutes(dish) {
  return (Number(dish?.prep) || 0) + (Number(dish?.cook) || 0);
}

export function difficultyLabel(value) {
  return { easy: '简单', medium: '中等', hard: '进阶' }[value] || '';
}

export function money(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? `¥${n}` : '';
}

export function debounce(fn, wait = 260) {
  let timer = 0;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function truncate(text, length = 90) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    toast('已复制', 'ok');
    return true;
  } catch {
    toast('复制失败，请长按选择文本', 'err');
    return false;
  }
}

export async function shareText({ title = '食有灵 FOOD SOUL', text = '', url = location.href } = {}) {
  try {
    if (navigator.share) {
      await navigator.share({ title, text, url });
      return true;
    }
    await copyText(`${text}\n${url}`.trim());
    return true;
  } catch {
    return false;
  }
}

export function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

/**
 * 压缩到适合上传的 dataURL；服务端上限 4MB，这里留余量。
 * 打卡照片额外要求 stripMetadata=true。
 * 重新走 canvas 编码会丢掉 EXIF（包括 GPS），避免原图小于 900KB 时把
 * 拍摄地元数据原样传到公开地图。stripMetadata 解码失败时宁可报错，也不
 * 退回带 EXIF 的原图。
 */
export async function compressImage(file, maxSize = 1400, quality = 0.82, stripMetadata = false) {
  const dataUrl = await readFileAsDataURL(file);
  if (!/^image\//.test(file.type)) return dataUrl;
  if (!stripMetadata && file.size <= 900_000) return dataUrl;
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('图片解码失败'));
      image.src = dataUrl;
    });
    const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } catch (error) {
    if (stripMetadata) throw new Error('照片处理失败，请换一张图片');
    return dataUrl;
  }
}

export function getInitial(name) {
  return String(name || '食').trim().slice(0, 1) || '食';
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlight(text, keyword) {
  const source = esc(text);
  const key = String(keyword || '').trim();
  if (!key) return raw(source);
  return raw(source.replace(new RegExp(escapeRegExp(esc(key)), 'gi'), (match) => `<mark>${match}</mark>`));
}