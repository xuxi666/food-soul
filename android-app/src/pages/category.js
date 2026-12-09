import { dishCard } from '../components/dish-card.js';
import { CUISINES, CUISINE_BY_ID, TASTES, TASTE_BY_ID } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { debounce, errorState, html, icon, notice, pageHeader, qs, skeletonCards } from '../lib/ui.js';

export default {
  title: '',
  tab: 'home',
  async mount(root, ctx) {
    const isTaste = ctx.path.startsWith('/tastes/');
    const kind = isTaste ? 'taste' : 'cuisine';
    const meta = isTaste ? TASTE_BY_ID[ctx.params.id] : CUISINE_BY_ID[ctx.params.id];
    if (!meta) {
      root.innerHTML = html`
        ${pageHeader({ title: '分类', back: true })}
        <div class="state-block"><div class="state-block__icon">${icon('compass')}</div><h3>这个分类不存在</h3><p>可能是旧链接，或者分类已经调整。</p><a class="btn btn--primary" href="/atlas" data-nav>回到图鉴</a></div>
      `;
      return;
    }
    document.title = `${meta.name} · 食有灵`;

    const state = { items: [], total: 0, offset: 0, hasMore: true, loading: false, aiLoading: false, query: '', error: '', note: '' };
    let seq = 0;

    root.innerHTML = html`
      ${pageHeader({ title: meta.name, sub: isTaste ? '味型图鉴' : meta.en, back: true, actions: html`<a class="icon-button" href="/?focus=search" data-nav aria-label="回到首页搜索">${icon('search')}</a>` })}
      <section class="category-hero" style="--accent:${meta.accent || meta.color || '#b94132'}">
        <div class="category-hero__seal">${meta.name.slice(0, 1)}</div>
        <span class="eyebrow">${isTaste ? 'Taste Profile' : 'Regional Cuisine'}</span>
        <h1>${meta.name}</h1>
        <p class="category-hero__en">${isTaste ? meta.notes?.join(' · ') : `${meta.en} · ${meta.region}`}</p>
        <p class="category-hero__desc">${meta.desc}</p>
        ${isTaste ? '' : html`<p class="category-hero__tagline">${meta.tagline}</p>`}
        <div class="category-hero__actions">
          <a class="btn btn--primary btn--sm" href="/recommend?${isTaste ? 'taste' : 'cuisine'}=${meta.id}" data-nav>${icon('sparkles')} 按这个${isTaste ? '味道' : '菜系'}推荐</a>
          <span class="category-hero__count" data-category-count>正在读菜品…</span>
        </div>
      </section>

      <div class="category-rail">
        ${(isTaste ? TASTES : CUISINES).map(
          (item) => html`<a class="chip ${item.id === meta.id ? 'is-on' : ''}" href="/${isTaste ? 'tastes' : 'cuisines'}/${item.id}" data-nav>${item.name}</a>`
        )}
      </div>

      <div class="category-toolbar">
        <div class="atlas-search">
          ${icon('search')}
          <input class="input" type="search" placeholder="在 ${meta.name} 里找菜" data-category-search autocomplete="off" />
        </div>
      </div>

      <div data-category-list>${skeletonCards(4)}</div>
      <div data-category-more class="load-more"></div>
      <p class="page-footnote">分类归属与味型来自站内菜品数据；AI 补全菜品会单独标注。</p>
    `;

    const listHost = qs('[data-category-list]', root);
    const moreHost = qs('[data-category-more]', root);
    const countHost = qs('[data-category-count]', root);

    function filtered() {
      const q = state.query.trim().toLowerCase();
      if (!q) return state.items;
      return state.items.filter((dish) =>
        [dish.name, dish.intro, dish.oneLiner, ...(dish.aliases || []), ...(dish.ingredients || []).map((x) => x.name || x.cn || x)]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }

    function paint() {
      const hits = filtered();
      countHost.textContent = `${state.items.length}${state.total ? ` / ${state.total}` : ''} 道`;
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
        listHost.innerHTML = html`<div class="state-block"><div class="state-block__icon">${icon('leaf')}</div><h3>${state.query ? '这里没有匹配的菜' : '这个分类暂时没有菜品'}</h3><p>${state.query ? '换个关键词，或点下面的按钮让 AI 再找。' : '站内数据可能尚未收录，试试让 AI 联网补充。'}</p></div>`.toString();
      } else {
        listHost.innerHTML = html`<div class="dish-grid">${hits.map((dish) => dishCard(dish))}</div>`.toString();
      }
      moreHost.innerHTML = html`
        ${state.note ? notice(state.note, 'soft') : ''}
        ${state.hasMore ? html`<button class="btn btn--ghost btn--wide" type="button" data-more>${icon('plus')} 加载更多</button>` : html`<p class="load-more__end">站内 ${meta.name} 已全部展示</p>`}
        <button class="btn btn--soft btn--wide" type="button" data-ai ${state.aiLoading ? 'disabled' : ''}>${icon('sparkles')} ${state.aiLoading ? 'AI 正在联网查证…' : '让 AI 再找 3 道'}</button>
      `.toString();
      moreHost.querySelector('[data-more]')?.addEventListener('click', () => load(false));
      moreHost.querySelector('[data-ai]')?.addEventListener('click', aiMore);
    }

    async function load(reset = true) {
      const my = ++seq;
      if (reset) {
        state.offset = 0;
        state.hasMore = true;
        state.error = '';
        state.note = '';
      }
      state.loading = true;
      paint();
      try {
        const res = await api.dishes({ kind, id: meta.id, offset: state.offset, limit: 24 });
        if (my !== seq) return;
        const incoming = res.items || [];
        state.items = reset ? incoming : [...state.items, ...incoming];
        state.total = Number(res.total) || state.items.length;
        state.offset = state.items.length;
        state.hasMore = res.hasMore ?? state.items.length < state.total;
      } catch (error) {
        if (my !== seq) return;
        state.error = error.message || '菜品加载失败';
      } finally {
        if (my === seq) {
          state.loading = false;
          paint();
        }
      }
    }

    async function aiMore() {
      if (state.aiLoading) return;
      state.aiLoading = true;
      state.note = '';
      paint();
      try {
        const res = await api.dishSearch({ kind, id: meta.id, excludeIds: state.items.map((x) => x.id), limit: 3 });
        const incoming = (res.items || []).filter((x) => !state.items.some((d) => d.id === x.id));
        if (incoming.length) {
          state.items.push(...incoming);
          state.note = res.note || `新增 ${incoming.length} 道菜品。`;
        } else {
          state.note = res.note || '这一轮没有新的可靠候选。';
        }
      } catch (error) {
        state.note = error.message || 'AI 检索失败。';
      } finally {
        state.aiLoading = false;
        paint();
      }
    }

    const onInput = debounce(() => {
      state.query = qs('[data-category-search]', root).value;
      paint();
    }, 180);
    qs('[data-category-search]', root).addEventListener('input', onInput);

    await load(true);
  }
};