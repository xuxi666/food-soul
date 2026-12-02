import { dishCard } from '../components/dish-card.js';
import { CUISINES, CUISINE_BY_ID, TASTES, TASTE_BY_ID } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { clearSearchHistory, listSearchHistory, pushSearch } from '../lib/store.js';
import { debounce, errorState, html, icon, pageHeader, qs, skeletonCards } from '../lib/ui.js';
import { replaceCurrentPath } from '../router.js';

function normalize(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[\s·,，。.-]/g, '');
}

export default {
  title: '搜索 · 食有灵',
  tab: 'home',
  async mount(root, ctx) {
    const state = { all: [], query: ctx.query.q || '', loading: true, error: '' };

    root.innerHTML = html`
      ${pageHeader({ title: '搜索', sub: '在站内菜品库中检索', back: true })}
      <form class="search-form" data-search-form>
        ${icon('search')}
        <input class="search-form__input" type="search" name="q" value="${state.query}" placeholder="菜名、食材、菜系、味型" autocomplete="off" enterkeyhint="search" />
        <button class="btn btn--primary btn--sm" type="submit">搜索</button>
      </form>
      <div data-search-suggest></div>
      <div data-search-results>${skeletonCards(4)}</div>
      <p class="page-footnote">这是站内图鉴的本地检索，不是全网搜索；没有结果时可以让 AI 帮你换一种问法。</p>
    `;

    const input = qs('[data-search-form] input', root);
    const resultsHost = qs('[data-search-results]', root);
    const suggestHost = qs('[data-search-suggest]', root);

    function matches(dish) {
      const q = normalize(state.query);
      if (!q) return false;
      const hay = [
        dish.name,
        dish.nameEn,
        dish.intro,
        dish.oneLiner,
        dish.signature,
        dish.history,
        CUISINE_BY_ID[dish.cuisine]?.name,
        ...(dish.tastes || []).map((id) => TASTE_BY_ID[id]?.name || ''),
        ...(dish.aliases || []),
        ...(dish.ingredients || []).map((x) => (typeof x === 'string' ? x : x.name || x.cn || '')),
        ...(dish.tags || [])
      ]
        .join(' ')
        .toLowerCase();
      return normalize(hay).includes(q);
    }

    function paintSuggest() {
      const history = listSearchHistory();
      suggestHost.innerHTML = html`
        ${history.length
          ? html`<div class="search-history">
              <div class="search-history__head"><span>最近搜索</span><button type="button" data-clear-history>清空</button></div>
              <div class="chip-row">${history.map((item) => html`<button class="chip" type="button" data-history="${item}">${item}</button>`)}</div>
            </div>`
          : ''}
        <div class="search-hot">
          <span>试试这些</span>
          <div class="chip-row">
            ${CUISINES.slice(0, 5).map((item) => html`<button class="chip" type="button" data-hot="${item.name}">${item.name}</button>`)}
            ${TASTES.slice(0, 3).map((item) => html`<button class="chip" type="button" data-hot="${item.name}">${item.name}</button>`)}
            <button class="chip" type="button" data-hot="红烧">红烧</button>
            <button class="chip" type="button" data-hot="汤">汤</button>
          </div>
        </div>
      `.toString();
      suggestHost.querySelectorAll('[data-history]').forEach((button) => button.addEventListener('click', () => setQuery(button.dataset.history)));
      suggestHost.querySelectorAll('[data-hot]').forEach((button) => button.addEventListener('click', () => setQuery(button.dataset.hot)));
      suggestHost.querySelector('[data-clear-history]')?.addEventListener('click', () => {
        clearSearchHistory();
        paintSuggest();
      });
    }

    function paintResults() {
      if (state.loading) {
        resultsHost.innerHTML = skeletonCards(4).toString();
        return;
      }
      if (state.error) {
        resultsHost.innerHTML = errorState(state.error).toString();
        resultsHost.querySelector('[data-retry]')?.addEventListener('click', loadAll);
        return;
      }
      if (!state.query.trim()) {
        resultsHost.innerHTML = html`
          <div class="state-block">
            <div class="state-block__icon">${icon('search')}</div>
            <h3>搜一道菜，或一种味道</h3>
            <p>站内已收录 ${state.all.length} 道菜。可以搜「麻婆豆腐」「花椒」「粤菜」「酸辣」。</p>
          </div>
        `.toString();
        return;
      }
      const hits = state.all.filter(matches);
      resultsHost.innerHTML = html`
        <div class="search-summary"><span>「${state.query}」</span><b>${hits.length}</b> 道结果</div>
        ${hits.length
          ? html`<div class="dish-grid">${hits.map((dish) => dishCard(dish))}</div>`
          : html`<div class="state-block">
              <div class="state-block__icon">${icon('sparkles')}</div>
              <h3>站内没有找到「${state.query}」</h3>
              <p>可以换个关键词，或者让 AI 用自然语言帮你找。</p>
              <a class="btn btn--soft btn--sm" href="/chat?prompt=${encodeURIComponent(`帮我找找和「${state.query}」有关的中国菜`)}" data-nav>${icon('chat')} 问 AI</a>
            </div>`}
      `.toString();
    }

    function setQuery(value) {
      state.query = String(value || '');
      input.value = state.query;
      const url = new URL(location.href);
      if (state.query) url.searchParams.set('q', state.query);
      else url.searchParams.delete('q');
      history.replaceState(history.state, '', `${url.pathname}${url.search}`);
      // 搜索词属于当前子页的内部状态，只更新栈顶路径，不增加返回层级；
      // 这样切走再切回仍会带着原来的搜索词。
      replaceCurrentPath(`${url.pathname}${url.search}`);
      paintResults();
    }

    async function loadAll() {
      state.loading = true;
      state.error = '';
      paintResults();
      try {
        const res = await api.dishes({ limit: 120 });
        state.all = (res.items || []).filter((x) => x?.id);
      } catch (error) {
        state.error = error.message || '菜品库暂时无法读取';
      } finally {
        state.loading = false;
        paintResults();
      }
    }

    const live = debounce(() => {
      const value = input.value;
      state.query = value;
      paintResults();
    }, 180);

    input.addEventListener('input', live);
    qs('[data-search-form]', root).addEventListener('submit', (event) => {
      event.preventDefault();
      const value = input.value.trim();
      setQuery(value);
      if (value) pushSearch(value);
      paintSuggest();
      input.blur();
    });

    paintSuggest();
    await loadAll();
    if (state.query.trim()) pushSearch(state.query);
  }
};