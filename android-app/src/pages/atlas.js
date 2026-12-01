import { dishCard } from '../components/dish-card.js';
import { CUISINES, TASTES } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { debounce, errorState, html, icon, loadingBlock, notice, pageHeader, qs, skeletonCards } from '../lib/ui.js';

const PAGE_SIZE = 24;

export default {
  title: '美食图鉴 · 食有灵',
  tab: 'discover',
  async mount(root) {
    const state = {
      mode: '',
      id: '',
      items: [],
      total: 0,
      offset: 0,
      hasMore: true,
      loading: false,
      aiLoading: false,
      query: '',
      error: '',
      note: ''
    };
    let seq = 0;

    root.innerHTML = html`
      ${pageHeader({ title: '美食图鉴', sub: '按地域与味型慢慢翻', back: false, actions: html`<a class="icon-button" href="/search" data-nav aria-label="搜索">${icon('search')}</a>` })}
      <div class="atlas-toolbar">
        <div class="atlas-search">
          ${icon('search')}
          <input class="input" type="search" placeholder="在本分类里找菜名、食材" data-atlas-search autocomplete="off" />
        </div>
        <div class="segmented segmented--full">
          <button class="segmented__btn is-on" type="button" data-mode="">全部</button>
          <button class="segmented__btn" type="button" data-mode="cuisine">菜系</button>
          <button class="segmented__btn" type="button" data-mode="taste">味型</button>
        </div>
        <div class="chip-row" data-atlas-filters hidden></div>
      </div>
      <div data-atlas-summary class="atlas-summary"></div>
      <div data-atlas-list></div>
      <div data-atlas-more class="load-more"></div>
      <p class="page-footnote">「AI 补全」表示该菜由联网检索验证后写入站内库，不是手动虚构数据。</p>
    `;

    const filters = qs('[data-atlas-filters]', root);
    const listHost = qs('[data-atlas-list]', root);
    const summary = qs('[data-atlas-summary]', root);
    const moreHost = qs('[data-atlas-more]', root);

    function filtered() {
      const q = state.query.trim().toLowerCase();
      if (!q) return state.items;
      return state.items.filter((dish) => {
        const hay = [
          dish.name,
          dish.nameEn,
          dish.intro,
          dish.oneLiner,
          ...(dish.aliases || []),
          ...(dish.ingredients || []).map((x) => (typeof x === 'string' ? x : x.name || x.cn || ''))
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    }

    function paintFilters() {
      if (!state.mode) {
        filters.hidden = true;
        filters.innerHTML = '';
        return;
      }
      filters.hidden = false;
      const list = state.mode === 'cuisine' ? CUISINES : TASTES;
      filters.innerHTML = html`
        <button class="chip ${!state.id ? 'is-on' : ''}" type="button" data-filter="">全部${state.mode === 'cuisine' ? '菜系' : '味型'}</button>
        ${list.map((item) => html`<button class="chip ${state.id === item.id ? 'is-on' : ''}" type="button" data-filter="${item.id}">${item.name}</button>`)}
      `.toString();
    }

    function paintList() {
      const hits = filtered();
      summary.innerHTML = html`
        <span><b>${hits.length}</b> 道${state.query ? '匹配' : '已展示'}</span>
        <span>${state.total ? `站内共 ${state.total} 道` : ''}</span>
      `.toString();
      if (state.loading) {
        listHost.innerHTML = skeletonCards(4).toString();
        moreHost.innerHTML = '';
        return;
      }
      if (state.error) {
        listHost.innerHTML = errorState(state.error).toString();
        moreHost.innerHTML = '';
        listHost.querySelector('[data-retry]')?.addEventListener('click', () => load(true));
        return;
      }
      if (!hits.length) {
        listHost.innerHTML = html`
          <div class="state-block">
            <div class="state-block__icon">${icon('leaf')}</div>
            <h3>${state.query ? '这个分类里没有匹配的菜' : '这个分类还没有菜'}</h3>
            <p>${state.query ? '可以清空搜索，或让 AI 联网再找几道。' : '可以尝试让 AI 联网检索，或切换其它分类。'}</p>
          </div>
        `.toString();
      } else {
        listHost.innerHTML = html`<div class="dish-grid">${hits.map((dish) => dishCard(dish))}</div>`.toString();
      }
      moreHost.innerHTML = html`
        ${state.note ? notice(state.note, 'soft') : ''}
        ${state.hasMore
          ? html`<button class="btn btn--ghost btn--wide" type="button" data-more>${icon('plus')} 加载更多站内菜品</button>`
          : html`<p class="load-more__end">站内菜品已全部展示</p>`}
        <button class="btn btn--soft btn--wide" type="button" data-ai ${state.aiLoading ? 'disabled' : ''}>${icon('sparkles')} ${state.aiLoading ? 'AI 正在联网查证…' : '让 AI 再找 3 道新菜'}</button>
        <p class="load-more__hint">AI 检索会消耗模型额度，并且需要已登录且配置模型；找不到新菜时会如实提示。</p>
      `.toString();
      moreHost.querySelector('[data-more]')?.addEventListener('click', () => load(false));
      moreHost.querySelector('[data-ai]')?.addEventListener('click', aiMore);
    }

    async function load(reset = true) {
      const my = ++seq;
      state.loading = true;
      if (reset) {
        state.offset = 0;
        state.hasMore = true;
        state.note = '';
      }
      paintList();
      try {
        let res;
        if (!state.mode) {
          // 服务端无分类时只返回 AI 补全菜（保留旧网页语义）。
          // APP 图鉴的「全部」按八大菜系并发取全量，再按 id 去重，不新增后端接口。
          const pages = await Promise.all(
            CUISINES.map((cuisine) => api.dishes({ kind: 'cuisine', id: cuisine.id, limit: 120 }))
          );
          const seen = new Set();
          const items = [];
          for (const page of pages) {
            for (const dish of page.items || []) {
              if (!dish?.id || seen.has(dish.id)) continue;
              seen.add(dish.id);
              items.push(dish);
            }
          }
          res = { items, total: items.length, hasMore: false };
        } else {
          res = await api.dishes({
            kind: state.mode,
            id: state.id,
            offset: state.offset,
            limit: PAGE_SIZE
          });
        }
        if (my !== seq) return;
        const incoming = res.items || [];
        state.items = reset ? incoming : [...state.items, ...incoming];
        state.total = Number(res.total) || state.items.length;
        state.offset = state.items.length;
        state.hasMore = res.hasMore ?? state.items.length < state.total;
        state.error = '';
      } catch (error) {
        if (my !== seq) return;
        state.error = error.message || '图鉴加载失败';
      } finally {
        if (my === seq) {
          state.loading = false;
          paintList();
        }
      }
    }

    async function aiMore() {
      if (state.aiLoading) return;
      state.aiLoading = true;
      state.note = '';
      paintList();
      try {
        const res = await api.dishSearch({
          kind: state.mode,
          id: state.id,
          excludeIds: state.items.map((x) => x.id),
          limit: 3
        });
        const incoming = (res.items || []).filter((x) => x.id && !state.items.some((d) => d.id === x.id));
        if (incoming.length) {
          state.items = [...state.items, ...incoming];
          state.total = Math.max(state.total, state.items.length);
          state.note = res.note || `新增 ${incoming.length} 道 AI 补全菜品。`;
        } else {
          state.note = res.note || '这一轮没有找到新的可靠菜品，可以稍后再试。';
        }
      } catch (error) {
        state.note = error.message || 'AI 检索失败，请稍后再试。';
      } finally {
        state.aiLoading = false;
        paintList();
      }
    }

    root.querySelectorAll('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        state.mode = button.dataset.mode;
        state.id = '';
        state.query = '';
        root.querySelector('[data-atlas-search]').value = '';
        root.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('is-on', x === button));
        paintFilters();
        load(true);
      });
    });

    filters.addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter]');
      if (!button) return;
      state.id = button.dataset.filter;
      state.query = '';
      root.querySelector('[data-atlas-search]').value = '';
      paintFilters();
      load(true);
    });

    const onSearch = debounce(() => {
      state.query = root.querySelector('[data-atlas-search]').value;
      paintList();
    }, 180);
    root.querySelector('[data-atlas-search]').addEventListener('input', onSearch);

    paintFilters();
    await load(true);
  }
};