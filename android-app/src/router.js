/**
 * APP 独立路由。与网页的 src/router.js、src/book/chapters.js 无复用关系。
 *
 * - 每个一级模块（首页 / 美食工坊 / 食遇 / 我的 / AI 助手）使用独立路由栈，
 *   由 lib/module-router.js 管理；底部 Tab 切换只移动模块指针，绝不产生跨模块返回记录。
 * - URL 只反映当前模块栈顶；浏览器历史里只保留一个哨兵条目用于拦截返回。
 * - 页面按 URL 缓存 DOM，域内返回时保留表单与滚动位置。
 * - 页面模块默认导出 { title, tab, mount(root, ctx), onLeave?, onShow?, onAuth? }。
 */

import { requestMapHubView } from './lib/map-hub-view.js';
import {
  canGoBackInModule,
  getActiveEntry,
  getActiveModule,
  getModuleDefs,
  getModuleState,
  getStackDepth,
  initializeModules,
  isModuleRootPath,
  navigateCrossModule as crossModuleState,
  popView,
  pushView,
  replaceTopPath,
  replaceView,
  resetModuleStack,
  subscribeModuleRouter,
  switchModule as switchModuleState
} from './lib/module-router.js';
import { icon } from './lib/ui.js';

const ROUTES = [
  { pattern: '/', load: () => import('./pages/home.js'), tab: 'home', title: '食有灵 FOOD SOUL' },
  { pattern: '/discover', load: () => import('./pages/discover.js'), tab: 'home', title: '探索 · 食有灵' },
  { pattern: '/atlas', load: () => import('./pages/atlas.js'), tab: 'home', title: '美食图鉴 · 食有灵' },
  { pattern: '/cuisines/:id', load: () => import('./pages/category.js'), tab: 'home', title: '菜系 · 食有灵' },
  { pattern: '/tastes/:id', load: () => import('./pages/category.js'), tab: 'home', title: '口味 · 食有灵' },
  { pattern: '/dishes/:id', load: () => import('./pages/dish.js'), tab: 'home', title: '菜品 · 食有灵' },
  { pattern: '/recommend', load: () => import('./pages/workshop.js'), tab: 'workshop', title: '美食工坊 · 食有灵',
    redirect: (hit) => {
      const query = new URLSearchParams(hit.query);
      query.set('tab', 'recommend');
      return `/workshop?${query.toString()}`;
    } },
  { pattern: '/chat/:id?', load: () => import('./pages/chat.js'), tab: 'workshop', title: '与食物对话 · 食有灵' },
  { pattern: '/recipe', load: () => import('./pages/workshop.js'), tab: 'workshop', title: '美食工坊 · 食有灵',
    redirect: (hit) => {
      const query = new URLSearchParams(hit.query);
      query.set('tab', 'recipe');
      return `/workshop?${query.toString()}`;
    } },
  { pattern: '/kitchen/:tab?', load: () => import('./pages/workshop.js'), tab: 'workshop', title: '美食工坊 · 食有灵',
    redirect: (hit) => {
      const query = new URLSearchParams(hit.query);
      query.set('tab', 'kitchen');
      if (hit.params.tab) query.set('section', hit.params.tab);
      return `/workshop?${query.toString()}`;
    } },
  { pattern: '/workshop', load: () => import('./pages/workshop.js'), tab: 'workshop', title: '美食工坊 · 食有灵' },
  { pattern: '/map', load: () => import('./pages/map-hub.js'), tab: 'map', title: '食遇 · 食有灵' },
  { pattern: '/checkins/new', load: () => import('./pages/checkin.js'), tab: 'map', title: '新建打卡 · 食有灵' },
  { pattern: '/checkins/:id/edit', load: () => import('./pages/checkin.js'), tab: 'map', title: '编辑打卡 · 食有灵' },
  { pattern: '/checkins/:id', load: () => import('./pages/checkin-detail.js'), tab: 'map', title: '美食打卡 · 食有灵' },
  // 旧广场路由只做兼容：广场已经是 /map 内的第二视图，不再单独挂载页面。
  { pattern: '/community', load: () => import('./pages/map-hub.js'), tab: 'map', title: '广场 · 食有灵',
    redirect: (hit) => {
      requestMapHubView('plaza', { sort: hit.query.sort || '' });
      return '/map';
    } },
  { pattern: '/community/new', load: () => import('./pages/community-new.js'), tab: 'map', title: '发布 · 食有灵' },
  { pattern: '/community/:id', load: () => import('./pages/post.js'), tab: 'map', title: '广场帖子 · 食有灵' },
  { pattern: '/profile', load: () => import('./pages/profile.js'), tab: 'profile', title: '我的 · 食有灵' },
  { pattern: '/profile/ai', load: () => import('./pages/ai-settings.js'), tab: 'profile', title: 'AI 设置 · 食有灵' },
  { pattern: '/profile/favorites', load: () => import('./pages/profile-list.js'), tab: 'profile', title: '本机收藏 · 食有灵' },
  { pattern: '/profile/history', load: () => import('./pages/profile-list.js'), tab: 'profile', title: '浏览历史 · 食有灵' },
  { pattern: '/profile/content', load: () => import('./pages/profile-list.js'), tab: 'profile', title: '我的内容 · 食有灵' },
  { pattern: '/profile/footprints', load: () => import('./pages/footprints.js'), tab: 'profile', title: '我的美食足迹 · 食有灵' },
  { pattern: '/search', load: () => import('./pages/search.js'), tab: 'home', title: '搜索 · 食有灵' },
  { pattern: '/settings', load: () => import('./pages/settings.js'), tab: 'profile', title: '设置 · 食有灵' },
  { pattern: '/about', load: () =>
    import('./pages/about.js'), tab: 'profile', title: '关于 · 食有灵' },
  { pattern: '/admin/:section?', load: () => import('./pages/admin.js'), tab: 'profile', title: '管理 · 食有灵' }
];

const MODULE_DEFS = getModuleDefs();
const TABS = Object.fromEntries(
  Object.entries(MODULE_DEFS)
    .filter(([, def]) => !def.aux)
    .map(([id, def]) => [id, def.rootPath])
);

let outlet = null;
let currentPath = '';
let currentModule = null;
let currentRoute = null;
let sequence = 0;
let lastSystemBackAt = 0;
const cache = new Map();
const scrollPositions = new Map();
const backInterceptors = [];

export const TAB_ROOTS = TABS;

function normalize(path) {
  try {
    const url = new URL(path, location.origin);
    let pathname = url.pathname.replace(/\/+$/, '') || '/';
    if (!pathname.startsWith('/')) pathname = `/${pathname}`;
    return `${pathname}${url.search}`;
  } catch {
    return '/';
  }
}

function splitPath(pathname) {
  return pathname.split('/').filter(Boolean);
}

function pathnameOf(path) {
  try {
    return new URL(String(path || '/'), location.origin).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '/';
  }
}

export function resolveRoute(input) {
  const full = normalize(input);
  const url = new URL(full, location.origin);
  const parts = splitPath(url.pathname);
  for (const route of ROUTES) {
    const patternParts = splitPath(route.pattern);
    const optional = patternParts.length && patternParts[patternParts.length - 1].endsWith('?');
    const required = optional ? patternParts.slice(0, -1) : patternParts;
    if (parts.length < required.length) continue;
    if (!optional && parts.length !== patternParts.length) continue;
    if (optional && parts.length > patternParts.length) continue;
    const params = {};
    let matched = true;
    for (let i = 0; i < patternParts.length; i += 1) {
      const token = patternParts[i];
      const value = parts[i];
      if (token.endsWith('?')) {
        if (value) params[token.slice(1, -1)] = decodeURIComponent(value);
        continue;
      }
      if (value === undefined) {
        matched = false;
        break;
      }
      if (token.startsWith(':')) params[token.slice(1)] = decodeURIComponent(value);
      else if (token !== value) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    return {
      route,
      path: full,
      pathname: url.pathname,
      params,
      query: Object.fromEntries(url.searchParams.entries()),
      tab: route.tab,
      title: route.title
    };
  }
  return null;
}

export function tabForPath(path) {
  const hit = resolveRoute(path);
  if (hit?.tab) return hit.tab;
  if (path.startsWith('/discover') || path.startsWith('/cuisines') || path.startsWith('/tastes') || path.startsWith('/dishes') || path.startsWith('/atlas') || path.startsWith('/search')) return 'home';
  if (path.startsWith('/chat') || path.startsWith('/recommend') || path.startsWith('/kitchen') || path.startsWith('/recipe') || path.startsWith('/workshop')) return 'workshop';
  if (path.startsWith('/map') || path.startsWith('/checkins') || path.startsWith('/community')) return 'map';
  if (path.startsWith('/profile') || path.startsWith('/admin') || path.startsWith('/about') || path.startsWith('/settings')) return 'profile';
  return 'home';
}

/** 跟随旧路由的 redirect 规则，返回真正的落点；redirect 自身负责的页面副作用会在此执行。 */
function followRedirects(input, max = 3) {
  let full = normalize(input);
  for (let i = 0; i < max; i += 1) {
    const hit = resolveRoute(full);
    if (!hit?.route.redirect) break;
    const target = hit.route.redirect(hit);
    if (!target) break;
    const next = normalize(target);
    if (next === full) break;
    full = next;
  }
  return full;
}

function emit(type, detail) {
  window.dispatchEvent(new CustomEvent(`fs:${type}`, { detail }));
}

function saveScroll() {
  if (!currentPath) return;
  scrollPositions.set(currentPath, window.scrollY || window.pageYOffset || 0);
}

/**
 * 历史哨兵：URL 跟随栈顶，但浏览器/系统侧滑的返回只会消费这一条哨兵，
 * 不会真的退出当前页面。每次消费后立即补一条，保证下一次返回还能被拦截。
 */
function syncHistoryGuard(path) {
  if (!path) return;
  const state = {
    ...(history.state || {}),
    fs: true,
    fsGuard: true,
    fsModule: getActiveModule(),
    fsPath: path
  };
  if (history.state?.fsGuard) history.replaceState(state, '', path);
  else history.pushState(state, '', path);
}

function ensureBackButton(page) {
  if (!page) return;
  const top = page.querySelector('.page-header__top');
  if (!top || top.querySelector('[data-back]')) return;
  const button = document.createElement('button');
  button.className = 'icon-button';
  button.type = 'button';
  button.dataset.back = '';
  button.setAttribute('aria-label', '返回');
  button.innerHTML = String(icon('arrowLeft'));
  top.prepend(button);
}

/**
 * 返回控件由栈深自动控制：
 * - 根节点隐藏并禁用所有顶部返回按钮；
 * - 子页面显示返回按钮；页面若遗漏返回按钮则自动补一个。
 */
function syncRouteChrome() {
  const canBack = canGoBackInModule();
  const depth = getStackDepth();
  document.body.classList.toggle('is-module-root', !canBack);
  document.body.dataset.module = getActiveModule();
  document.body.dataset.stackDepth = String(depth);

  const buttons = outlet?.querySelectorAll('[data-back]') || [];
  buttons.forEach((button) => {
    button.hidden = !canBack;
    button.disabled = !canBack;
    button.setAttribute('aria-hidden', canBack ? 'false' : 'true');
  });

  if (canBack) ensureBackButton(outlet?.firstElementChild || null);
}

function paintActiveTab(path) {
  const tab = tabForPath(path);
  document.querySelectorAll('[data-tab]').forEach((node) => {
    const active = node.dataset.tab === tab;
    node.classList.toggle('is-active', active);
    node.setAttribute('aria-current', active ? 'page' : 'false');
  });
  emit('tab', { tab, path });
}

function renderError(root, error) {
  root.innerHTML = `<div class="route-error"><div class="brand-mark">食</div><h1>页面没有打开</h1><p>${
    String(error?.message || '未知错误').replace(/[<>&"]/g, '')
  }</p><button class="btn btn--primary" type="button" data-retry-page>重新加载</button></div>`;
  root.querySelector('[data-retry-page]')?.addEventListener('click', () => reloadCurrent());
}

export async function render(path = currentPath || '/', { replace = false } = {}) {
  if (!outlet) return;
  const initialFull = normalize(path);
  const full = followRedirects(initialFull);
  if (full !== initialFull) {
    navigate(full, { replace: true });
    return;
  }

  const resolved = resolveRoute(full);
  const seq = ++sequence;
  saveScroll();
  // 页面可能在数据返回后改过 document.title（菜品名/帖子标题），离开时记住它。
  const visiblePage = outlet.firstElementChild;
  if (visiblePage && currentPath) visiblePage.dataset.docTitle = document.title;
  if (currentModule?.onLeave) {
    try {
      currentModule.onLeave();
    } catch {
      /* 页面离开钩子不应阻断导航 */
    }
  }

  if (!resolved) {
    outlet.innerHTML = `<div class="route-error"><div class="brand-mark">食</div><h1>这一页不存在</h1><p>地址：${String(full).replace(/[<>&"]/g, '')}</p><button class="btn btn--primary" type="button" data-nav href="/">回到首页</button></div>`;
    document.title = '页面不存在 · 食有灵';
    currentPath = full;
    currentRoute = null;
    syncHistoryGuard(full);
    paintActiveTab(full);
    syncRouteChrome();
    return;
  }

  const key = full;
  const cached = cache.get(key);
  currentPath = full;
  currentRoute = resolved;
  syncHistoryGuard(full);
  if (cached?.node && cached.node.isConnected === false) {
    outlet.replaceChildren(cached.node);
    currentModule = cached.module;
    document.title = cached.node.dataset.docTitle || cached.module.title || resolved.title;
    paintActiveTab(full);
    syncRouteChrome();
    if (currentModule.onShow) currentModule.onShow(resolved);
    requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.get(key) || 0, behavior: 'auto' }));
    return;
  }

  outlet.innerHTML = '<div class="page page--loading"><div class="loading-brand"><span class="brand-mark brand-mark--sm">食</span><span>正在展开…</span></div><div class="skeleton skeleton--card"></div></div>';
  paintActiveTab(full);
  syncRouteChrome();
  try {
    const module = await resolved.route.load();
    if (seq !== sequence) return;
    const page = module.default || module;
    const node = document.createElement('div');
    node.className = 'page';
    node.dataset.path = full;
    // 先挂载空页面，让 mount 里的首屏结构立即出现；数据请求在页面内部各自显示骨架屏。
    outlet.replaceChildren(node);
    const ctx = {
      params: resolved.params,
      query: resolved.query,
      path: full,
      route: resolved.route,
      navigate,
      back,
      isCurrent: () => seq === sequence,
      refresh: () => render(full, { replace: true }),
      toast: (msg, type) => import('./lib/ui.js').then((m) => m.toast(msg, type))
    };
    const titleBeforeMount = document.title;
    // mount 可以返回本页专属生命周期（onAuth/onShow/onLeave）；此前只认模块级钩子，
    // 导致“我的”页登录成功后仍显示游客态，必须刷新路由才更新。
    const pageHooks = await page.mount?.(node, ctx);
    if (seq !== sequence) return;
    outlet.replaceChildren(node);
    currentModule = pageHooks && typeof pageHooks === 'object' ? Object.assign({}, page, pageHooks) : page;
    // 页面若在 mount 内按数据改了标题（菜品/帖子/味型），保留它；否则用路由默认标题。
    if (page.title) document.title = page.title;
    else if (document.title === titleBeforeMount) document.title = resolved.title;
    node.dataset.docTitle = document.title;
    cache.set(currentPath, { node, module: currentModule });
    // 控制缓存，避免长会话无上限保留详情页
    if (cache.size > 24) {
      const oldest = [...cache.keys()].find((x) => x !== currentPath);
      if (oldest) cache.delete(oldest);
    }
    paintActiveTab(full);
    syncRouteChrome();
    if (currentModule.onShow) currentModule.onShow(resolved);
    requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.get(currentPath) || 0, behavior: 'auto' }));
  } catch (error) {
    if (seq !== sequence) return;
    renderError(outlet, error);
    document.title = '加载失败 · 食有灵';
    syncRouteChrome();
  }
}

/**
 * 页面内部用 replaceState 切换工作状态时，同步路由缓存键与当前栈顶路径。
 * 美食工坊的三个标签共用同一个 DOM，不能让下一次底部栏导航
 * 按旧的 URL 去找一个已经不在缓存键上的页面。
 */
export function replaceCurrentPath(target) {
  const full = normalize(target);
  if (!full || full === currentPath) return;
  const entry = cache.get(currentPath);
  if (entry) {
    cache.delete(currentPath);
    cache.set(full, entry);
  }
  currentPath = full;
  replaceTopPath(full);
  syncHistoryGuard(full);
}

/**
 * 应用内导航：
 * - 目标在另一个一级模块 -> 跨域深链，重置目标栈为“根 + 目标页”；
 * - 目标在本模块 -> 域内前进/替换；
 * - 目标是一级根 -> 重置当前模块栈到根。
 * 不使用 history.pushState，因此不会把任何一步变成跨模块的浏览器返回节点。
 */
export function navigate(target, { replace = false, silent = false } = {}) {
  const full = followRedirects(target);
  const resolved = resolveRoute(full);
  if (!resolved) {
    if (!silent) render(full);
    return;
  }

  const targetModule = resolved.tab || tabForPath(full);
  const activeModule = getActiveModule();
  const atRoot = isModuleRootPath(targetModule, full);

  if (targetModule !== activeModule) {
    crossModuleState(targetModule, full, { path: full });
  } else if (atRoot) {
    const top = getActiveEntry();
    if (!top || top.path !== full) resetModuleStack(activeModule, full);
  } else if (replace) {
    replaceView(full, { path: full });
  } else {
    pushView(full, { path: full });
  }

  if (!silent) render(full);
}

/**
 * 显式跨域深链：调用方明确知道目标模块时使用。
 * 目标栈会被重置为“目标模块根 + 目标页”，因此返回最多回到目标根。
 */
export function navigateCrossModule(targetModule, viewName, params = {}) {
  const path = String(params?.path || (String(viewName || '').startsWith('/') ? viewName : ''));
  if (!path) return null;
  const full = followRedirects(path);
  const entry = crossModuleState(targetModule, full, { ...(params || {}), path: full });
  if (!entry) return null;
  render(full);
  return entry;
}

/** 域内返回；不会跨到其他模块。 */
export function goBackInModule() {
  if (!canGoBackInModule()) return false;
  saveScroll();
  popView();
  const entry = getActiveEntry();
  if (!entry) return false;
  render(entry.path);
  return true;
}

/** 兼容原有页面 ctx.back / app.js 的返回入口；根节点返回 false。 */
export function back() {
  return goBackInModule();
}

/**
 * 底部 Tab：只切指针，然后展示该模块保存的栈顶。
 * 重复点击当前 Tab 仅回顶，不重置该模块的栈。
 */
export function switchModule(moduleId) {
  if (!MODULE_DEFS[moduleId] || MODULE_DEFS[moduleId].aux) return;
  const wasActive = getActiveModule() === moduleId;
  const entry = switchModuleState(moduleId);
  const path = entry?.path || TABS[moduleId];
  if (!path) return;

  if (moduleId === 'map' && pathnameOf(path) === '/map' && !new URL(path, location.origin).search) {
    // 底部「食遇」默认是地图入口；广场通过页内胶囊切换。
    requestMapHubView('map');
    window.dispatchEvent(new CustomEvent('foodsoul:map-tab'));
  }

  if (wasActive && currentPath === path) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  render(path);
}

export function switchTab(tab) {
  switchModule(tab);
}

/* 兼容旧调用名：部分页面只认识 switchTab / back。 */
export { switchModule as switchPrimaryModule };

/** 注册优先消费返回事件的浮层（AI 助手、Sheet 等）。 */
export function addBackInterceptor(interceptor) {
  if (typeof interceptor !== 'function' || backInterceptors.includes(interceptor)) return;
  backInterceptors.push(interceptor);
}

/**
 * 物理返回键 / 浏览器 popstate / 侧滑手势统一入口。
 * 先让弹层消费；再域内弹栈；根节点则补哨兵并通知宿主做“再按一次退出”。
 */
export function handleSystemBack() {
  lastSystemBackAt = Date.now();
  for (const interceptor of backInterceptors) {
    try {
      if (interceptor()) {
        syncHistoryGuard(currentPath);
        return true;
      }
    } catch {
      /* 拦截器失败时继续走模块返回 */
    }
  }

  if (canGoBackInModule()) {
    goBackInModule();
    return true;
  }

  // 根节点：阻止跨模块跳转/默认退出，补回哨兵后交给 app.js 决定是否提示退出。
  syncHistoryGuard(currentPath);
  window.dispatchEvent(
    new CustomEvent('fs:back-root', {
      detail: { module: getActiveModule(), path: currentPath }
    })
  );
  return false;
}

export function reloadCurrent() {
  if (!currentPath) return;
  const key = currentPath;
  const cached = cache.get(key);
  if (cached?.node?.parentNode) cached.node.remove();
  cache.delete(key);
  render(key, { replace: true });
}

export function refreshCurrent(options = {}) {
  if (options.remount) {
    reloadCurrent();
    return;
  }
  if (currentModule?.onAuth) {
    try {
      currentModule.onAuth();
    } catch {
      /* 页面刷新失败时保留旧内容 */
    }
  }
}

export function getCurrentRoute() {
  return currentRoute;
}

export function getCurrentModule() {
  return currentModule;
}

export function getRouterSnapshot() {
  return getModuleState();
}

export function installRouter(node) {
  outlet = node;

  // 首次进入（含深链）先归一化 redirect，避免工作台旧地址被记录为跨模块历史。
  let initial = normalize(location.pathname + location.search);
  initial = followRedirects(initial);
  history.replaceState({ ...(history.state || {}), fs: true, fsGuard: false }, '', initial);
  initializeModules(tabForPath(initial), initial);

  subscribeModuleRouter(() => syncRouteChrome());

  window.addEventListener('popstate', (event) => {
    // 已经在哨兵上（例如浏览器前进到哨兵）时不再弹栈。
    if (event.state?.fsGuard) return;
    // 原生返回键刚消费过时，WebView 若又补发 popstate，不能重复弹两层栈。
    if (Date.now() - lastSystemBackAt < 350) {
      syncHistoryGuard(currentPath);
      return;
    }
    handleSystemBack();
  });
  window.addEventListener('scroll', saveScroll, { passive: true });
  window.addEventListener('fs:auth-changed', () => {
    if (currentModule?.onAuth) refreshCurrent();
  });

  return render(initial);
}

export { normalize };