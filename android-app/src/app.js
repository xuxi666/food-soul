import { App } from '@capacitor/app';
import { refreshAuth } from './components/auth.js';
import { mountAzaoAssistant } from './components/azao-assistant.js';
import { closeSheet, icon, installImageFallback, installNativeImageLoader, openSheet, toast } from './lib/ui.js';
import { addBackInterceptor, back, handleSystemBack, installRouter, switchTab } from './router.js';

const NAV = [
  { tab: 'home', href: '/', label: '首页', icon: 'home' },
  { tab: 'workshop', href: '/workshop', label: 'AI味想', icon: 'sparkles' },
  { tab: 'map', href: '/map', label: '食遇', icon: 'globe' },
  { tab: 'profile', href: '/profile', label: '我的', icon: 'user' }
];

function navButton(item) {
  return `
    <button class="nav-item" type="button" data-tab="${item.tab}" aria-label="${item.label}">
      ${icon(item.icon)}
      <span>${item.label}</span>
    </button>`;
}

function shellHTML() {
  return `
    <div class="app-shell">
      <main class="app-main" id="page-outlet"></main>
      <nav class="bottom-nav" aria-label="主导航">
        ${NAV.slice(0, 2).map(navButton).join('')}
        <div class="nav-azao-slot" data-azao-slot></div>
        ${NAV.slice(2).map(navButton).join('')}
      </nav>
    </div>
  `;
}

function bindGlobalClicks() {
  document.addEventListener('click', (event) => {
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      const href = nav.getAttribute('href');
      if (href && !href.startsWith('http') && nav.target !== '_blank') {
        event.preventDefault();
        import('./router.js').then((m) => m.navigate(href));
        return;
      }
    }
    const backButton = event.target.closest('[data-back]');
    if (backButton) {
      event.preventDefault();
      back();
      return;
    }
    const fav = event.target.closest('[data-fav]');
    if (fav) {
      event.preventDefault();
      event.stopPropagation();
      import('./lib/store.js').then(({ toggleFavorite, listFavorites }) => {
        const list = listFavorites();
        const current = list.find((x) => x.id === fav.dataset.fav);
        const dish = current || {
          id: fav.dataset.fav,
          name: fav.dataset.name || '这道菜',
          image: fav.dataset.image || '',
          cuisine: fav.dataset.cuisine || ''
        };
        const on = toggleFavorite(dish);
        fav.classList.toggle('is-on', on);
        fav.setAttribute('aria-pressed', String(on));
        fav.innerHTML = icon(on ? 'heartFill' : 'heart').toString();
        toast(on ? '已加入本机收藏' : '已取消收藏', 'ok', 1800);
      });
      return;
    }
    const postFav = event.target.closest('[data-post-fav]');
    if (postFav) {
      event.preventDefault();
      event.stopPropagation();
      import('./lib/store.js').then(({ recordInteraction, togglePostFavorite }) => {
        const post = {
          id: postFav.dataset.postFav,
          title: postFav.dataset.postTitle,
          content: postFav.dataset.postExcerpt,
          image: postFav.dataset.postImage,
          author: { name: postFav.dataset.postAuthor },
          createdAt: Number(postFav.dataset.postCreated) || Date.now()
        };
        const on = togglePostFavorite(post);
        if (on) {
          recordInteraction({ id: post.id, title: post.title || post.content || '一条帖子', type: 'favorite', label: '收藏了这条帖子' });
        }
        document.querySelectorAll('[data-post-fav]').forEach((node) => {
          if (node.dataset.postFav !== post.id) return;
          node.classList.toggle('is-on', on);
          node.setAttribute('aria-pressed', String(on));
          node.innerHTML = `${icon(on ? 'heartFill' : 'heart')} ${on ? '已收藏' : '收藏'}`;
        });
        toast(on ? '已收藏这条帖子' : '已取消收藏', 'ok', 1800);
      });
      return;
    }
    const openAuth = event.target.closest('[data-open-auth]');
    if (openAuth) {
      event.preventDefault();
      import('./components/auth.js').then((m) => m.openAuthSheet());
      return;
    }
    const goProfile = event.target.closest('[data-go-profile]');
    if (goProfile) {
      event.preventDefault();
      import('./router.js').then((m) => m.navigate('/profile'));
      return;
    }
  });
}

function bindNav() {
  document.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      // AI 助手是导航栏上方的主视图；点任一普通 Tab 先收起它，再切页。
      window.dispatchEvent(new CustomEvent('fs:azao-dismiss'));
      switchTab(button.dataset.tab);
    });
  });
}

/**
 * 浮层优先消费返回：AI 助手、Sheet 打开时不弹页面栈。
 * Web 端浏览器返回与原生返回键共用同一个拦截器。
 */
function bindBackInterceptors() {
  addBackInterceptor(() => {
    if (document.body.classList.contains('azao-open')) {
      window.dispatchEvent(new CustomEvent('fs:azao-close'));
      return true;
    }
    if (document.body.classList.contains('sheet-open')) {
      closeSheet();
      return true;
    }
    return false;
  });
}

let nativeBackBound = false;

function bindNativeBack() {
  // 必须在原生平台注册；不能只读 window.Capacitor.Plugins.App，
  // 7.x 的原生插件不会自动出现在该对象上。
  if (nativeBackBound || !window.Capacitor?.isNativePlatform?.()) return;
  nativeBackBound = true;

  let lastRootBackAt = 0;
  window.addEventListener('fs:back-root', () => {
    const now = Date.now();
    if (now - lastRootBackAt <= 2000) {
      lastRootBackAt = 0;
      App.exitApp();
      return;
    }
    lastRootBackAt = now;
    toast('再按一次退出应用', 'ok', 1600);
  });

  // Capacitor 7 在存在 backButton 监听器时只发事件，不会自行执行
  // WebView.goBack()；因此这里统一交给路由处理，管理后台的返回规则
  // 与左上角按钮共享同一套 back interceptor。
  App.addListener('backButton', () => {
    handleSystemBack();
  });
}

function showFirstRunNote() {
  try {
    if (localStorage.getItem('foodsoul.android.v1.introSeen') === 'true') return;
    // 深链（例如广场帖子 → ?checkin=）可能已经先打开了打卡预览；
    // 首次引导不能把它顶掉，否则用户以为链接没生效。下次启动再展示引导。
    if (document.body.classList.contains('sheet-open')) return;
    // 打卡深链需要保留地图预览，不被首次引导遮挡。
    if (new URLSearchParams(location.search).has('checkin')) return;
    localStorage.setItem('foodsoul.android.v1.introSeen', 'true');
  } catch {
    return;
  }
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  openSheet({
    title: '食有灵 · 移动版',
    sub: '一份内容，两种阅读',
    content: `
      <div class="intro-sheet">
        <div class="intro-sheet__mark">食</div>
        <p>APP 与网页共用同一套菜品、菜谱、广场和 AI 服务，但导航、画册阅读和交互是重新设计的移动端，不是网页套壳。</p>
        <ul class="intro-list">
          <li><b>底部五栏</b><span>首页、AI味想、AI 助手、食遇、我的</span></li>
          <li><b>AI 助手</b><span>底部居中的小厨灵，寻味、菜谱、营养和风味都能问</span></li>
          <li><b>AI味想</b><span>AI推荐、食材厨房、菜谱制作在同一个工作台里完成</span></li>
          <li><b>真实地图</b><span>省份、城市、菜系分布与打卡足迹，来自真实菜品数据</span></li>
          <li><b>数据同源</b><span>菜品与广场内容来自线上 API，不使用假数据</span></li>
          <li><b>本机优先</b><span>收藏与搜索记录只存在本机；后端暂无同步接口</span></li>
        </ul>
        ${isNative ? '<p class="intro-sheet__note">当前为原生容器。登录/发帖若失败，请优先检查服务端跨域与 Cookie 配置。</p>' : ''}
      </div>
      <div class="sheet-actions"><button class="btn btn--primary btn--wide" type="button" data-intro-close>开始逛</button></div>
    `,
    onMount(body, close) {
      body.querySelector('[data-intro-close]')?.addEventListener('click', close);
    }
  });
}

export async function startApp() {
  const root = document.getElementById('app');
  if (!root) throw new Error('缺少 #app 挂载节点');
  root.innerHTML = shellHTML();
  mountAzaoAssistant();
  installImageFallback();
  installNativeImageLoader();
  bindGlobalClicks();
  bindNav();
  bindBackInterceptors();
  bindNativeBack();

  // 先渲染首屏，再刷新账号；网络故障不阻塞浏览。
  const outlet = document.getElementById('page-outlet');
  await installRouter(outlet);
  requestAnimationFrame(() => {
    document.getElementById('boot')?.classList.add('is-off');
  });
  refreshAuth().catch(() => {});
  // 从后台回到前台时再确认一次会话；断网或服务端故障不会清登录态，
  // 只有 /api/auth/me 明确返回游客或 401 才会同步到所有页面。
  App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) refreshAuth().catch(() => {});
  });
  setTimeout(showFirstRunNote, 850);

  // 定位请求延迟到地图页首次需要时再发起（map.js 的 consumeAutoLocation）。
  // 启动即请求会和用户刚打开 APP 就点“使用当前位置/打卡”的请求重叠，原生插件
  // 只保留最后一个请求，旧请求会立刻报“已被替换”，表现为“定位又失败了”。

  // 启动后静默检查一次；首次使用的引导弹层还开着时跳过，避免两个弹层打架。
  setTimeout(() => {
    if (document.body.classList.contains('sheet-open')) return;
    import('./lib/updater.js')
      .then((m) => m.checkForUpdate({ silent: true }))
      .catch(() => {});
  }, 2600);

  window.addEventListener('fs:route-error', (event) => {
    toast(event.detail?.message || '页面加载失败', 'err');
  });
}

export { shellHTML };