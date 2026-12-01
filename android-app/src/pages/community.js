import { postCard } from '../components/post-card.js';
import { POST_SORTS } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { html, icon, pageHeader, qs, skeletonCards } from '../lib/ui.js';

export default {
  title: '食客社区 · 食有灵',
  tab: 'community',
  async mount(root, ctx) {
    const state = { sort: ctx.query.sort || 'recommended', items: [], page: 1, hasMore: true, loading: true, error: '', kind: '' };
    let seq = 0;
    let observer = null;

    function sortRecommended(items) {
      return [...items].sort((a, b) => {
        const score = (x) => (Number(x.likes) || 0) * 2 + (Array.isArray(x.comments) ? x.comments.length : Number(x.commentCount) || 0) * 3;
        return score(b) - score(a) || Number(b.createdAt) - Number(a.createdAt);
      });
    }

    root.innerHTML = html`
      ${pageHeader({
        title: '食客社区',
        sub: '真实账号的讨论与分享',
        back: false,
        actions: html`<a class="icon-button icon-button--brand" href="/community/new" data-nav aria-label="发布">${icon('plus')}</a>`
      })}
      <section class="community-hero">
        <span class="eyebrow">THE COMMON TABLE</span>
        <h1>一桌人，<br /><em>各说各的味道。</em></h1>
        <p>讨论、提问、菜谱分享和角色话题。这里的内容来自真实登录账号；游客只能阅读。</p>
        <a class="btn btn--primary btn--sm" href="/community/new" data-nav>${icon('edit')} 写下这一顿</a>
      </section>
      <div class="community-toolbar">
        <div class="segmented">
          ${POST_SORTS.map((sort) => html`<button class="segmented__btn ${state.sort === sort.id ? 'is-on' : ''}" type="button" data-sort="${sort.id}">${sort.label}</button>`)}
        </div>
        <span class="community-toolbar__meta" data-community-meta></span>
      </div>
      <div class="community-feed" data-community-feed>${skeletonCards(3)}</div>
      <div class="community-sentinel" data-community-sentinel aria-hidden="true"></div>
      <div class="load-more" data-community-more></div>
    `;

    const feed = qs('[data-community-feed]', root);
    const more = qs('[data-community-more]', root);

    function paint() {
      qs('[data-community-meta]', root).textContent = state.total ? `${state.total} 条内容` : '';
      if (state.loading) {
        feed.innerHTML = skeletonCards(3).toString();
        more.innerHTML = '';
        return;
      }
      if (state.error) {
        feed.innerHTML = html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>社区没有加载出来</h3><p>${state.error}</p><button class="btn btn--ghost btn--sm" type="button" data-retry>再试一次</button></div>`.toString();
        feed.querySelector('[data-retry]')?.addEventListener('click', () => load(true));
        more.innerHTML = '';
        return;
      }
      const items = state.kind ? state.items.filter((x) => x.kind === state.kind) : state.items;
      feed.innerHTML = items.length
        ? html`${items.map((post) => postCard(post))}`.toString()
        : html`<div class="state-block"><div class="state-block__icon">${icon('chat')}</div><h3>还没有内容</h3><p>成为第一个在这张桌子上说话的人。</p><a class="btn btn--primary btn--sm" href="/community/new" data-nav>去发布</a></div>`.toString();
      more.innerHTML = state.hasMore ? html`<button class="btn btn--ghost btn--wide" type="button" data-more>加载更多</button>`.toString() : html`<p class="load-more__end">已经到底了</p>`.toString();
      more.querySelector('[data-more]')?.addEventListener('click', () => load(false));
    }

    async function load(reset = true) {
      if (!reset && (state.loading || !state.hasMore)) return;
      const my = ++seq;
      if (reset) {
        state.page = 1;
        state.hasMore = true;
        state.error = '';
      }
      state.loading = true;
      paint();
      try {
        const apiSort = state.sort === 'recommended' ? 'latest' : state.sort;
        const res = await api.posts.list({ sort: apiSort, page: state.page, pageSize: 8 });
        if (my !== seq) return;
        const incoming = res.items || [];
        const merged = reset ? incoming : [...state.items, ...incoming];
        const seen = new Set();
        const deduped = merged.filter((post) => {
          if (!post?.id || seen.has(post.id)) return false;
          seen.add(post.id);
          return true;
        });
        state.items = state.sort === 'recommended' ? sortRecommended(deduped) : deduped;
        state.total = res.total || state.items.length;
        state.hasMore = Boolean(res.hasMore);
        state.page += 1;
      } catch (error) {
        if (my !== seq) return;
        state.error = error.message || '社区加载失败';
      } finally {
        if (my === seq) {
          state.loading = false;
          paint();
        }
      }
    }

    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load(false);
      },
      { rootMargin: '320px 0px' }
    );
    observer.observe(qs('[data-community-sentinel]', root));

    root.querySelectorAll('[data-sort]').forEach((button) => {
      button.addEventListener('click', () => {
        state.sort = button.dataset.sort;
        root.querySelectorAll('[data-sort]').forEach((x) => x.classList.toggle('is-on', x === button));
        load(true);
      });
    });

    await load(true);
  }
};