/**
 * APP 独立路由。与网页的 src/router.js、src/book/chapters.js 无复用关系。
 *
 * - History API + Capacitor backButton。
 * - 每个页面按 URL 缓存 DOM，切换底部 tab / 返回时保留表单与滚动位置。
 * - 页面模块默认导出 { title, tab, mount(root, ctx), onLeave?, onShow?, onAuth? }。
 */

import { requestMapHubView } from './lib/map-hub-view.js';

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
  { pattern: '/map', load: () => import('./pages/map-hub.js'), tab: 'map', title: '美食地图 · 食有灵' },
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
  { pattern: '/settings', load: () => import('./pages/settings.js'), tab: 'profile', title: '设置 · 食有灵' },
  { pattern: '/about', load: () => import('./pages/about.js'), tab: 'profile', title: '关于 · 食有灵' },
  { pattern: '/search', load: () => import('./pages/search.js'), tab: 'home', title: '搜索 · 食有灵' },
  { pattern: '/admin/:section?', load: () => import('./pages/admin.js'), tab: 'profile', title: '管理 · 食有灵' }
];

const TABS = {
  home: '/',
  workshop: '/workshop',
  map: '/map',
  profile: '/profile'
};

let outlet = null;
let currentPath = '';
let currentModule = null;
let currentRoute = null;
let sequence = 0;
const cache = new Map();
const scrollPositions = new Map();
const tabLast = { home: '/', workshop: '/workshop', map: '/map', profile: '/profile' };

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

function emit(type, detail) {
  window.dispatchEvent(new CustomEvent(`fs:${type}`, { detail }));
}

function saveScroll() {
  if (!currentPath) return;
  scrollPositions.set(currentPath, window.scrollY || window.pageYOffset || 0);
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
  const full = normalize(path);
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
    return;
  }

  // 旧的一级页面在仓库里仍有深链和首页入口：只做 302 式替换，
  // 把查询参数（菜名/图鉴 id/食材步骤）原样交给美食工坊，不新增浏览器历史。
  if (resolved.route.redirect) {
    const target = resolved.route.redirect(resolved);
    if (target && normalize(target) !== full) {
      const fromDetail = full.startsWith('/recipe') && Boolean(resolved.query.dishId || resolved.query.name);
      navigate(target, { replace: true });
      if (fromDetail) history.replaceState({ ...(history.state || {}), workshopFromDetail: true }, '');
      return;
    }
  }

  const key = full;
  const cached = cache.get(key);
  currentPath = full;
  currentRoute = resolved;
  if (cached?.node && cached.node.isConnected === false) {
    outlet.replaceChildren(cached.node);
    currentModule = cached.module;
    document.title = cached.node.dataset.docTitle || cached.module.title || resolved.title;
    paintActiveTab(full);
    if (currentModule.onShow) currentModule.onShow(resolved);
    requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.get(key) || 0, behavior: 'auto' }));
    return;
  }

  outlet.innerHTML = '<div class="page page--loading"><div class="loading-brand"><span class="brand-mark brand-mark--sm">食</span><span>正在展开…</span></div><div class="skeleton skeleton--card"></div></div>';
  paintActiveTab(full);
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
    if (currentModule.onShow) currentModule.onShow(resolved);
    requestAnimationFrame(() => window.scrollTo({ top: scrollPositions.get(currentPath) || 0, behavior: 'auto' }));
  } catch (error) {
    if (seq !== sequence) return;
    renderError(outlet, error);
    document.title = '加载失败 · 食有灵';
  }
}

/**
 * 页面内部用 replaceState 切换工作状态时，同步路由缓存键。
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
}

export function navigate(target, { replace = false, silent = false } = {}) {
  const full = normalize(target);
  // 工坊内部标签用 replaceState 切 URL，router.currentPath 不会跟着变；
  // 离开时记住真实 URL，底部栏切回来才能恢复同一标签和已填内容。
  const previousPath = `${location.pathname}${location.search}`;
  if (previousPath.startsWith('/workshop')) tabLast.workshop = previousPath;
  if (replace) {
    history.replaceState({ ...(history.state || {}), fs: true }, '', full);
  } else {
    history.pushState({ ...(history.state || {}), fs: true }, '', full);
  }
  const tab = tabForPath(full);
  // 帖子、打卡详情都不是底部「美食地图」的落点；否则从其他 tab 点地图会掉进详情。
  // 地图/广场共用 /map，内部视图切换不写 URL，因此只记录地图根地址。
  const isTabRoot = tab !== 'map' || full === '/map';
  if (tab && isTabRoot && !full.startsWith('/community/new') && !(tab === 'workshop' && full.startsWith('/chat'))) {
    tabLast[tab] = full;
  }
  if (!silent) render(full);
}

export function back(fallback = '/') {
  const tab = tabForPath(currentPath);
  const root = TABS[tab] || '/';
  if (currentPath !== root) {
    history.back();
    return;
  }
  navigate(root, { replace: true });
}

export function switchTab(tab) {
  if (!TABS[tab]) return;
  if (tab === 'map') {
    // 底部「美食地图」是地图模式入口；广场通过页内胶囊切换。
    // 意图用于离开地图页后从其他 tab 回来；事件用于当前页面的即时切换。
    requestMapHubView('map');
    window.dispatchEvent(new CustomEvent('foodsoul:map-tab'));
  }
  if (tabForPath(currentPath) === tab) {
    const root = TABS[tab];
    // 美食工坊内部标签是 replaceState 的工作状态，不另建路由历史；
    // 再次点底部入口时只回顶，不把用户切回默认的 AI推荐。
    if (tab === 'workshop' && currentPath.startsWith('/workshop')) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (currentPath !== root) {
      navigate(root);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    return;
  }
  const target = tabLast[tab] || TABS[tab];
  navigate(target);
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

export function installRouter(node) {
  outlet = node;
  if (!history.state?.fs) {
    history.replaceState({ ...(history.state || {}), fs: true }, '', normalize(location.pathname + location.search));
  }
  window.addEventListener('popstate', () => {
    const path = normalize(location.pathname + location.search);
    render(path, { replace: true });
  });
  window.addEventListener('scroll', saveScroll, { passive: true });
  window.addEventListener('fs:auth-changed', () => {
    if (currentModule?.onAuth) refreshCurrent();
  });
  return render(normalize(location.pathname + location.search));
}

export function getCurrentRoute() {
  return currentRoute;
}

export function getCurrentModule() {
  return currentModule;
}

export { normalize };