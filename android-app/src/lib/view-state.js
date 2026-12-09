/**
 * 页面视口状态：滚动容器 + 窗口滚动。
 *
 * 这里刻意不使用 requestAnimationFrame / setTimeout。路由把页面重新挂回
 * 文档后，在同一帧内同步写回 scrollTop，浏览器不会先画出顶部再跳回目标位置。
 *
 * 内部滚动容器用元素引用记录（Map<Element, {top,left}>），因为页面 DOM 会被
 * 路由缓存并原样插回；重新创建的页面没有这些元素时，只恢复窗口滚动。
 */

function isScrollable(element) {
  if (!(element instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(element);
  return /(auto|scroll)/.test(style.overflowY) || /(auto|scroll)/.test(style.overflowX);
}

function rememberElement(element) {
  const top = element.scrollTop || 0;
  const left = element.scrollLeft || 0;
  return top > 0 || left > 0 ? { top, left } : null;
}

/**
 * 捕获页面根节点下所有已滚动的容器，以及当前窗口滚动。
 * 只在离开页面时调用，避免滚动事件里反复扫描整棵 DOM。
 */
export function captureViewport(root) {
  const elements = new Map();
  if (root) {
    const all = root.querySelectorAll('*');
    for (const element of all) {
      if (!(element instanceof HTMLElement)) continue;
      const value = rememberElement(element);
      if (!value) continue;
      if (!isScrollable(element) && !element.matches('[data-scroll-root]')) continue;
      elements.set(element, value);
    }
  }
  return {
    windowY: Math.max(0, window.scrollY || window.pageYOffset || 0),
    windowX: Math.max(0, window.scrollX || window.pageXOffset || 0),
    elements
  };
}

function withInstantScroll(element, apply) {
  const previous = element.style.scrollBehavior;
  element.style.scrollBehavior = 'auto';
  try {
    apply();
  } finally {
    if (previous) element.style.scrollBehavior = previous;
    else element.style.removeProperty('scroll-behavior');
  }
}

export function scrollWindowTo(top, left = 0) {
  const html = document.documentElement;
  const body = document.body;
  const previousHtml = html.style.scrollBehavior;
  const previousBody = body.style.scrollBehavior;
  html.style.scrollBehavior = 'auto';
  body.style.scrollBehavior = 'auto';
  try {
    window.scrollTo({ top: Math.max(0, top || 0), left: Math.max(0, left || 0), behavior: 'auto' });
  } finally {
    if (previousHtml) html.style.scrollBehavior = previousHtml;
    else html.style.removeProperty('scroll-behavior');
    if (previousBody) body.style.scrollBehavior = previousBody;
    else body.style.removeProperty('scroll-behavior');
  }
}

/**
 * 把捕获的视口状态写回。只恢复仍属于当前页面根节点的元素，避免把缓存里
 * 已卸载的其它页面元素误操作。
 */
export function restoreViewport(root, state) {
  if (state?.elements) {
    for (const [element, value] of state.elements) {
      if (!element.isConnected) continue;
      if (root && element !== root && !root.contains(element)) continue;
      withInstantScroll(element, () => {
        if (value.top) element.scrollTop = value.top;
        if (value.left) element.scrollLeft = value.left;
      });
    }
  }
  scrollWindowTo(state?.windowY || 0, state?.windowX || 0);
}

/** 新页面开始挂载前先回到顶部，避免旧页面的滚动位置闪到新页面。 */
export function resetViewport() {
  scrollWindowTo(0, 0);
}