import { authBadge } from '../components/auth.js';
import { dishCard } from '../components/dish-card.js';
import { postCard } from '../components/post-card.js';
import { CUISINES, QUICK_STARTS, TASTES } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { html, icon, image, notice, raw, skeletonCards } from '../lib/ui.js';

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function topBar() {
  return html`
    <header class="home-top">
      <div class="home-brand">
        <span class="brand-mark brand-mark--sm" aria-hidden="true">食</span>
        <span class="brand-word"><strong>食有灵</strong><small>FOOD SOUL</small></span>
      </div>
      <div class="home-top__actions">
        <a class="icon-button" href="/search" data-nav aria-label="搜索">${icon('search')}</a>
        <button class="icon-button" type="button" data-home-notice aria-label="通知">${icon('bell')}</button>
        ${authBadge()}
      </div>
    </header>
  `;
}

function hero(dish, stats) {
  const today = new Date();
  const greeting =
    today.getHours() < 11
      ? '早安。今天想吃点什么？'
      : today.getHours() < 18
        ? '今天，想吃点什么？'
        : '晚上好。今天想吃点什么？';
  return html`
    <section class="home-hero">
      <div class="home-hero__copy">
        <span class="eyebrow">${`${today.getMonth() + 1} 月 ${today.getDate()} 日 · ${WEEK[today.getDay()]}`}</span>
        <h1 class="home-title">${greeting.replace('想吃点什么？', '')}<em>想吃点什么？</em></h1>
        <p class="home-hero__lead">从八大菜系到一口热汤。让味道先说话，再让 AI 和你一起把这一顿想清楚。</p>
        <div class="home-hero__actions">
          <a class="btn btn--primary" href="/recommend" data-nav>${icon('sparkles')} 让 AI 帮我选</a>
          <a class="btn btn--ghost" href="/atlas" data-nav>${icon('book')} 翻看图鉴</a>
        </div>
        <div class="home-hero__meta">
          <span><b>${stats?.dishes ?? '—'}</b> 道菜</span>
          <span><b>8</b> 大菜系</span>
          <span><b>${stats?.community?.posts ?? '—'}</b> 条食客记录</span>
        </div>
      </div>
      <a class="home-hero__visual" href="${dish ? `/dishes/${encodeURIComponent(dish.id)}` : '/atlas'}" data-nav aria-label="${dish?.name || '进入图鉴'}">
        <span class="home-hero__sun"></span>
        <span class="home-hero__ring home-hero__ring--a"></span>
        <span class="home-hero__ring home-hero__ring--b"></span>
        ${dish
          ? html`<span class="home-hero__photo">${image(dish.image, dish.alt || dish.name, { name: dish.name, eager: true })}</span>`
          : html`<span class="home-hero__photo home-hero__photo--empty"><span class="brand-mark">食</span></span>`}
        <span class="home-hero__seal">${dish?.cuisine ? CUISINES.find((x) => x.id === dish.cuisine)?.name?.slice(0, 1) || '味' : '味'}</span>
        <span class="home-hero__caption">
          <small>今日一味</small>
          <strong>${dish?.name || '从一道菜开始'}</strong>
          <em>${dish?.signature || dish?.oneLiner || '翻开图鉴，慢慢看'}</em>
        </span>
      </a>
    </section>
  `;
}

function quickStarts() {
  return html`
    <section class="quick-section">
      <div class="quick-section__head">
        <span class="eyebrow">此刻</span>
        <span>先给我一个方向</span>
      </div>
      <div class="quick-strip">
        ${QUICK_STARTS.map(
          (item) => html`
            <a class="quick-card" href="/recommend?quick=${item.id}" data-nav>
              <span class="quick-card__kicker">${item.kicker}</span>
              <strong>${item.title}</strong>
              <em>${item.desc}</em>
              ${icon('arrowUp')}
            </a>
          `
        )}
      </div>
    </section>
  `;
}

function cuisineRail() {
  return html`
    <section class="section">
      <div class="section-title">
        <div><h2>八大菜系</h2><p>一方水土，一种脾气</p></div>
        <a href="/atlas" data-nav>全部图鉴 ${icon('chevronRight')}</a>
      </div>
      <div class="rail">
        ${CUISINES.map(
          (item, index) => html`
            <a class="cuisine-tile" href="/cuisines/${item.id}" data-nav style="--accent:${item.accent}">
              <span class="cuisine-tile__index">${String(index + 1).padStart(2, '0')}</span>
              <span class="cuisine-tile__seal">${item.name.slice(0, 1)}</span>
              <strong>${item.name}</strong>
              <em>${item.en}</em>
              <span class="cuisine-tile__line">${item.tagline}</span>
              <span class="cuisine-tile__go">${icon('arrowRight')}</span>
            </a>
          `
        )}
      </div>
    </section>
  `;
}

function dishSection(dishList, error) {
  if (error) {
    return html`
      <section class="section">
        <div class="section-title"><div><h2>热门菜品</h2><p>来自站内真实菜品</p></div></div>
        ${notice('菜品数据暂时没有加载出来。分类和 AI 入口仍然可用，稍后可下拉重试。', 'warn')}
      </section>
    `;
  }
  return html`
    <section class="section">
      <div class="section-title">
        <div><h2>热门菜品</h2><p>从已收录的菜里挑几道</p></div>
        <a href="/atlas" data-nav>更多 ${icon('chevronRight')}</a>
      </div>
      <div class="dish-grid">
        ${dishList.slice(0, 6).map((dish) => dishCard(dish))}
      </div>
    </section>
  `;
}

function communitySection(posts, error) {
  if (error) return html`<section class="section"><div class="section-title"><div><h2>社区精选</h2><p>社区暂时没有连上</p></div><a href="/community" data-nav>去看看</a></div>${notice('社区内容加载失败。APP 没有用假帖子填充。', 'warn')}</section>`;
  if (!posts.length) {
    return html`<section class="section"><div class="section-title"><div><h2>社区精选</h2><p>第一批记录等你写下</p></div><a href="/community/new" data-nav>写一条</a></div>${notice('社区还没有内容。登录后可以发布第一条真实记录。', 'soft')}</section>`;
  }
  return html`
    <section class="section">
      <div class="section-title">
        <div><h2>社区精选</h2><p>真实的餐桌，真实的问题</p></div>
        <a href="/community" data-nav>进入社区 ${icon('chevronRight')}</a>
      </div>
      <div class="post-stack">${posts.slice(0, 2).map((post) => postCard(post, { compact: true }))}</div>
    </section>
  `;
}

function entryGrid() {
  const entries = [
    { href: '/recipe', icon: 'book', title: '结构化菜谱', desc: '把一道菜拆成能照着做的步骤' },
    { href: '/kitchen', icon: 'pot', title: 'AI 厨房', desc: '冰箱里有什么，就做什么' },
    { href: '/chat', icon: 'chat', title: '与食物对话', desc: '关于味道、做法与来历' },
    { href: '/community', icon: 'globe', title: '食客社区', desc: '晒菜、提问、交换经验' }
  ];
  return html`
    <section class="section">
      <div class="section-title"><div><h2>从哪里开始</h2><p>四条路，通往同一张餐桌</p></div></div>
      <div class="entry-grid">
        ${entries.map(
          (item) => html`
            <a class="entry-card" href="${item.href}" data-nav>
              <span class="entry-card__icon">${icon(item.icon)}</span>
              <strong>${item.title}</strong>
              <em>${item.desc}</em>
              <span class="entry-card__arrow">${icon('arrowRight')}</span>
            </a>
          `
        )}
      </div>
    </section>
  `;
}

function tasteRail() {
  return html`
    <section class="section">
      <div class="section-title">
        <div><h2>今天想吃什么味道</h2><p>味型是打开菜系的另一把钥匙</p></div>
        <a href="/discover" data-nav>全部口味 ${icon('chevronRight')}</a>
      </div>
      <div class="taste-list">
        ${TASTES.slice(0, 4).map(
          (taste) => html`
            <a class="taste-row" href="/tastes/${taste.id}" data-nav>
              <span class="taste-row__dot" style="--c:${taste.color}"></span>
              <span class="taste-row__body"><strong>${taste.name}</strong><em>${taste.notes.join(' · ')}</em></span>
              ${icon('chevronRight')}
            </a>
          `
        )}
      </div>
    </section>
  `;
}

function kitchenCta() {
  return html`
    <section class="kitchen-cta">
      <div class="kitchen-cta__copy">
        <span class="eyebrow">Kitchen</span>
        <h2>打开冰箱，<br />让食材自己报菜名。</h2>
        <p>选几样手边食材，厨房会用 Epicure 风味数据帮你搭配，再生成一份能落地的菜谱。</p>
        <a class="btn btn--gold" href="/kitchen" data-nav>${icon('chef')} 进入 AI 厨房</a>
      </div>
      <div class="kitchen-cta__art" aria-hidden="true">
        <span class="kitchen-cta__pot">${icon('pot')}</span>
        <span class="kitchen-cta__leaf">${icon('leaf')}</span>
        <span class="kitchen-cta__ring"></span>
      </div>
    </section>
  `;
}

function footer() {
  return html`
    <footer class="app-footer">
      <span class="brand-mark brand-mark--sm">食</span>
      <p>食有灵 · 把中国菜的味道讲清楚</p>
      <div><a href="/about" data-nav>关于</a><a href="/community" data-nav>社区</a><a href="/admin" data-nav>管理</a></div>
      <small>APP 0.1 · 与网页共用内容与账号</small>
    </footer>
  `;
}

export default {
  title: '食有灵 FOOD SOUL',
  tab: 'home',
  async mount(root) {
    root.innerHTML = html`
      ${topBar()}
      <div data-home-body>
        <section class="home-hero home-hero--loading">
          <div class="home-hero__copy">
            <span class="eyebrow">正在准备今日餐桌</span>
            <h1 class="home-title">今天，<em>想吃点什么？</em></h1>
            <p class="home-hero__lead">从八大菜系到一口热汤。正在读取菜谱、食客记录与今日一味。</p>
          </div>
          <div class="home-hero__visual"><span class="home-hero__photo home-hero__photo--empty"><span class="brand-mark">食</span></span></div>
        </section>
        ${skeletonCards(4)}
      </div>
    `;

    const body = root.querySelector('[data-home-body]');
    const [dishesRes, postsRes, healthRes] = await Promise.allSettled([
      api.dishes({ limit: 8 }),
      api.posts.list({ page: 1, pageSize: 3, sort: 'latest' }),
      api.health()
    ]);

    const dishes = dishesRes.status === 'fulfilled' ? (dishesRes.value.items || []) : [];
    const posts = postsRes.status === 'fulfilled' ? (postsRes.value.items || []) : [];
    const stats = healthRes.status === 'fulfilled' ? healthRes.value : null;
    const heroDish = dishes.find((d) => d.signature) || dishes[0] || null;
    body.innerHTML = html`
      ${hero(heroDish, stats)}
      ${quickStarts()}
      ${cuisineRail()}
      ${dishSection(dishes, dishesRes.status === 'rejected')}
      ${communitySection(posts, postsRes.status === 'rejected')}
      ${entryGrid()}
      ${tasteRail()}
      ${kitchenCta()}
      ${footer()}
    `.toString();

    root.querySelector('[data-home-notice]')?.addEventListener('click', () => {
      import('../lib/ui.js').then(({ toast }) => toast('通知中心还没有账号级消息接口；这里不展示假通知。', 'info', 3200));
    });
  },
  onAuth() {
    const host = document.querySelector('.home-top__actions');
    if (!host) return;
    const old = host.querySelector('.pill');
    if (old) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = authBadge().toString();
      old.replaceWith(wrapper.firstElementChild);
    }
  },
  onShow() {
    if (!currentUser()) return;
  }
};