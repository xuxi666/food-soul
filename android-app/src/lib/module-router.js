/**
 * 每个一级模块（底部 Tab / AI 助手）各自维护一套独立路由栈。
 *
 * 约束：
 * - 切 Tab 只移动 activeModule 指针，不往任何模块栈里写“跨模块返回节点”；
 * - 域内前进只写当前 activeModule 的栈；
 * - 域内返回只弹出当前 activeModule 的栈；
 * - 跨域深链会重置目标模块为“根 + 目标页”，保证返回最多回到目标模块根；
 * - AI 助手是浮层模块，进入/退出只切换 activeModule，不改变页面 URL。
 *
 * 这个文件只管理状态，不操作 DOM / History；渲染和浏览器哨兵由 router.js 负责。
 */

const MODULE_DEFS = Object.freeze({
  home: { label: '首页', rootView: 'home-root', rootPath: '/', aux: false },
  workshop: { label: '美食工坊', rootView: 'workshop-root', rootPath: '/workshop', aux: false },
  map: { label: '食遇', rootView: 'map-root', rootPath: '/map', aux: false },
  profile: { label: '我的', rootView: 'profile-root', rootPath: '/profile', aux: false },
  ai: { label: 'AI 助手', rootView: 'ai-root', rootPath: '', aux: true }
});

function pathnameOf(path) {
  try {
    return new URL(String(path || '/'), 'http://foodsoul.local').pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '/';
  }
}

function makeRoot(moduleId, path) {
  const def = MODULE_DEFS[moduleId];
  return {
    view: def.rootView,
    path: path || def.rootPath,
    params: { module: moduleId, root: true }
  };
}

function initialStacks() {
  return Object.fromEntries(Object.keys(MODULE_DEFS).map((moduleId) => [moduleId, [makeRoot(moduleId)]]));
}

const routerState = {
  activeModule: 'home',
  auxReturn: '',
  stacks: initialStacks()
};

const listeners = new Set();

function notify() {
  const snapshot = getModuleState();
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch {
      /* 监听器失败不应阻断路由状态 */
    }
  });
}

function requireModule(moduleId) {
  return MODULE_DEFS[moduleId] ? moduleId : '';
}

export function subscribeModuleRouter(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getModuleDefs() {
  return MODULE_DEFS;
}

export function getActiveModule() {
  return routerState.activeModule;
}

export function getModuleStack(moduleId = routerState.activeModule) {
  const id = requireModule(moduleId) || routerState.activeModule;
  return routerState.stacks[id] || [];
}

export function getActiveEntry() {
  const stack = getModuleStack();
  return stack[stack.length - 1] || null;
}

export function getStackDepth(moduleId = routerState.activeModule) {
  return getModuleStack(moduleId).length;
}

export function canGoBackInModule() {
  return getStackDepth() > 1;
}

export function isModuleRootPath(moduleId, path) {
  const def = MODULE_DEFS[moduleId];
  if (!def) return false;
  return pathnameOf(path) === pathnameOf(def.rootPath || '/');
}

/** 只给测试/调试读取的快照，不暴露可变栈。 */
export function getModuleState() {
  return {
    activeModule: routerState.activeModule,
    auxReturn: routerState.auxReturn,
    stacks: Object.fromEntries(
      Object.entries(routerState.stacks).map(([id, stack]) => [id, stack.map((entry) => ({ ...entry, params: { ...entry.params } }))])
    )
  };
}

export function initializeModules(activeModule, path) {
  routerState.stacks = initialStacks();
  routerState.auxReturn = '';
  const target = requireModule(activeModule) || 'home';
  routerState.activeModule = target;
  resetModuleStack(target, path);
  notify();
}

export function resetModuleStack(moduleId, path = '') {
  const id = requireModule(moduleId);
  if (!id) return null;
  const root = makeRoot(id);
  const stack = [root];
  if (path && !isModuleRootPath(id, path)) {
    stack.push({ view: String(path), path: String(path), params: { module: id } });
  } else if (path) {
    root.path = String(path);
  }
  routerState.stacks[id] = stack;
  return stack[stack.length - 1];
}

/**
 * 底部栏切换：只移动指针，保留目标模块原来的栈和滚动位置。
 */
export function switchModule(moduleId) {
  const id = requireModule(moduleId);
  if (!id) return null;
  if (id !== routerState.activeModule) {
    routerState.activeModule = id;
    routerState.auxReturn = '';
    notify();
  }
  return getActiveEntry();
}

/**
 * AI 浮层模块：进入时不改 URL，退出时回到进入前的一级模块。
 */
export function enterAuxModule(moduleId = 'ai') {
  const id = requireModule(moduleId);
  if (!id || !MODULE_DEFS[id].aux) return false;
  if (routerState.activeModule === id) return false;
  routerState.auxReturn = routerState.activeModule;
  routerState.activeModule = id;
  notify();
  return true;
}

export function leaveAuxModule() {
  if (routerState.activeModule !== 'ai') return false;
  const back = requireModule(routerState.auxReturn);
  routerState.activeModule = back || 'home';
  routerState.auxReturn = '';
  notify();
  return true;
}

/**
 * 域内前进：只追加当前激活模块的栈。
 */
export function pushView(viewName, params = {}) {
  const moduleId = routerState.activeModule;
  const path = String(params.path || (String(viewName).startsWith('/') ? viewName : ''));
  if (!path) return null;
  const stack = getModuleStack(moduleId);
  const top = stack[stack.length - 1];
  if (top && top.path === path) return top;
  const entry = {
    view: String(viewName || path),
    path,
    params: { ...(params || {}), module: moduleId }
  };
  stack.push(entry);
  notify();
  return entry;
}

/**
 * 域内替换：通常用于表单“新建→编辑”后替换当前页，不增加栈深度。
 * 如果当前只有根节点，则保留根，目标页作为二级页压入。
 */
export function replaceView(viewName, params = {}) {
  const moduleId = routerState.activeModule;
  const path = String(params.path || (String(viewName).startsWith('/') ? viewName : ''));
  if (!path) return null;
  const stack = getModuleStack(moduleId);
  const top = stack[stack.length - 1];

  if (stack.length <= 1) {
    if (isModuleRootPath(moduleId, path)) {
      if (top) top.path = path;
      notify();
      return top;
    }
    return pushView(viewName, params);
  }

  const entry = {
    view: String(viewName || path),
    path,
    params: { ...(params || {}), module: moduleId }
  };
  stack[stack.length - 1] = entry;
  notify();
  return entry;
}

/** 域内返回：只弹出当前模块，栈深度为 1 时返回 false。 */
export function popView() {
  const stack = getModuleStack();
  if (stack.length <= 1) return null;
  stack.pop();
  notify();
  return stack[stack.length - 1] || null;
}

/** 纯状态层的域内返回别名；渲染由 router.js 的 goBackInModule 负责。 */
export function goBackInModule() {
  return popView();
}

/**
 * 跨域深链：切换目标模块 -> 目标栈重置为根 -> 压入目标页。
 * 这样从目标页返回时只会回到目标模块根，不会掉进来源模块。
 */
export function navigateCrossModule(targetModule, viewName, params = {}) {
  const id = requireModule(targetModule);
  if (!id || MODULE_DEFS[id].aux) return null;
  routerState.activeModule = id;
  routerState.auxReturn = '';
  const path = String(params.path || (String(viewName).startsWith('/') ? viewName : ''));
  resetModuleStack(id, path);
  const entry = getActiveEntry();
  notify();
  return entry;
}

/** 工坊内部标签改 URL 时只改当前栈顶路径，不产生新的返回层级。 */
export function replaceTopPath(path) {
  const top = getActiveEntry();
  if (!top || !path) return false;
  top.path = String(path);
  notify();
  return true;
}