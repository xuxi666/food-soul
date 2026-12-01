import { CUISINES, KITCHEN_STYLES, TASTES } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { getKitchenSelection, setKitchenSelection, toggleKitchenIngredient } from '../lib/store.js';
import { debounce, html, icon, notice, pageHeader, qs, skeletonCards, toast } from '../lib/ui.js';

const DIFFICULTIES = [
  { id: 'easy', label: '简单' },
  { id: 'medium', label: '中等' },
  { id: 'hard', label: '进阶' }
];
const INNOVATIONS = [
  { id: 'low', label: '稳一点' },
  { id: 'mid', label: '有变化' },
  { id: 'high', label: '大胆创新' }
];

function pairLabel(value) {
  const raw = String(value || '').toLowerCase();
  if (raw.includes('very high')) return '很高';
  if (raw.includes('high')) return '高';
  if (raw.includes('moderate')) return '中等';
  if (raw.includes('low')) return '低';
  return '搭配度';
}

function itemOf(item) {
  return {
    id: item.name || item.cn || item.display,
    cn: item.cn || item.display || item.name,
    epicure: item.epicure || item.name || '',
    category: item.categoryCn || item.category || ''
  };
}

export default {
  title: '厨房 · 食有灵',
  tab: 'kitchen',
  async mount(root, ctx) {
    const state = {
      status: null,
      starters: [],
      results: [],
      query: '',
      loading: false,
      analyzing: false,
      creating: false,
      analysis: null,
      created: null,
      error: '',
      allowAdd: true,
      style: 'home',
      difficulty: 'medium',
      innovation: 'mid',
      servings: 2,
      dishName: '',
      extra: '',
      cuisine: '',
      taste: ''
    };
    let seq = 0;

    root.innerHTML = html`
      ${pageHeader({ title: '厨房', sub: '从手边食材，反推一道菜', back: false, actions: html`<a class="icon-button" href="/recipe" data-nav aria-label="菜谱">${icon('book')}</a>` })}
      <section class="kitchen-hero">
        <span class="eyebrow">IMPROVISED KITCHEN</span>
        <h1>冰箱里有什么，<br /><em>就先从什么开始。</em></h1>
        <p>选择最多 8 种食材，用 Epicure 的真实风味数据看搭配，再让 AI 写出一道能做的中国菜。</p>
        <div class="kitchen-status" data-kitchen-status>${icon('refresh')} 正在检查风味服务…</div>
      </section>

      <section class="section kitchen-section">
        <div class="section-title"><div><h2>01 · 选食材</h2><p>点一下加入，再点一下移除</p></div><span class="kitchen-selected-count" data-selected-count>0 / 8</span></div>
        <div class="kitchen-selected" data-selected></div>
        <div class="atlas-search kitchen-search">
          ${icon('search')}
          <input class="input" type="search" placeholder="搜食材，例如：番茄、牛肉、豆腐" data-ingredient-search autocomplete="off" />
        </div>
        <div class="chip-row kitchen-starters" data-starters></div>
        <div data-ingredient-results></div>
      </section>

      <section class="section kitchen-section">
        <div class="section-title"><div><h2>02 · 看一眼搭配</h2><p>来自 Epicure 的真实计算结果，不是模型编的分数</p></div></div>
        <button class="btn btn--soft btn--wide" type="button" data-analyze>${icon('network')} 分析这些食材的搭配</button>
        <div data-analysis class="kitchen-analysis"></div>
      </section>

      <section class="section kitchen-section">
        <div class="section-title"><div><h2>03 · 开始创作</h2><p>告诉 AI 你今天想要的方向</p></div></div>
        <div class="kitchen-options">
          <label class="field"><span class="field__label">风格</span><select class="select" data-option="style">${KITCHEN_STYLES.map((x) => html`<option value="${x.id}">${x.label}</option>`)}</select></label>
          <label class="field"><span class="field__label">难度</span><select class="select" data-option="difficulty">${DIFFICULTIES.map((x) => html`<option value="${x.id}" ${x.id === 'medium' ? 'selected' : ''}>${x.label}</option>`)}</select></label>
          <label class="field"><span class="field__label">创新程度</span><select class="select" data-option="innovation">${INNOVATIONS.map((x) => html`<option value="${x.id}" ${x.id === 'mid' ? 'selected' : ''}>${x.label}</option>`)}</select></label>
          <label class="field"><span class="field__label">人数</span><input class="input" type="number" data-option="servings" min="1" max="12" value="2" /></label>
          <label class="field"><span class="field__label">想吃的菜名 <span class="field__hint">可选</span></span><input class="input" data-option="dishName" maxlength="24" placeholder="让 AI 起名" /></label>
          <label class="field"><span class="field__label">菜系方向 <span class="field__hint">可选</span></span><select class="select" data-option="cuisine"><option value="">不限</option>${CUISINES.map((x) => html`<option value="${x.name}">${x.name}</option>`)}</select></label>
          <label class="field"><span class="field__label">味型 <span class="field__hint">可选</span></span><select class="select" data-option="taste"><option value="">不限</option>${TASTES.map((x) => html`<option value="${x.name}">${x.name}</option>`)}</select></label>
          <label class="field field--grow"><span class="field__label">特别要求 <span class="field__hint">可选</span></span><input class="input" data-option="extra" maxlength="200" placeholder="例如：少油、孩子吃、不要香菜" /></label>
        </div>
        <label class="switch-row"><span><strong>允许 AI 自行补充食材</strong><em>关掉后只用你选的食材，可能做不成一道完整的菜。</em></span><input type="checkbox" data-allow-add checked /></label>
        <button class="btn btn--primary btn--wide" type="button" data-create>${icon('chef')} 用这些食材设计一道菜</button>
        <p class="kitchen-hint">创作会调用模型并消耗额度；需要登录且配置模型。Epicure 不可用时，页面会如实说明，不会伪造分析结果。</p>
      </section>

      <div data-kitchen-result class="kitchen-result"></div>
    `;

    const selectedHost = qs('[data-selected]', root);
    const startersHost = qs('[data-starters]', root);
    const ingredientHost = qs('[data-ingredient-results]', root);
    const analysisHost = qs('[data-analysis]', root);
    const resultHost = qs('[data-kitchen-result]', root);
    const selected = () => getKitchenSelection();
    const selectedNames = () => selected().map((x) => x.cn).filter(Boolean);

    function paintSelected() {
      const list = selected();
      qs('[data-selected-count]', root).textContent = `${list.length} / 8`;
      selectedHost.innerHTML = list.length
        ? html`${list.map((item) => html`<button class="selected-ingredient" type="button" data-remove="${item.id}"><span>${item.cn}</span>${icon('x')}</button>`)}`.toString()
        : html`<p class="kitchen-empty-selection">还没有食材。可以从下面的常用食材开始，或者直接搜索。</p>`.toString();
      selectedHost.querySelectorAll('[data-remove]').forEach((button) => {
        button.addEventListener('click', () => {
          toggleKitchenIngredient({ id: button.dataset.remove });
          paintSelected();
          paintCatalog();
        });
      });
      qs('[data-analyze]', root).disabled = list.length < 2;
      qs('[data-create]', root).disabled = !list.length && !state.allowAdd;
    }

    function ingredientButton(item) {
      const mapped = itemOf(item);
      const on = selected().some((x) => x.id === mapped.id);
      return html`<button class="ingredient-chip ${on ? 'is-on' : ''}" type="button" data-ingredient="${mapped.id}">
        <span>${mapped.cn}</span><small>${mapped.category || '食材'}</small>${on ? icon('check') : icon('plus')}
      </button>`;
    }

    function paintCatalog() {
      startersHost.innerHTML = state.starters.length
        ? html`<div class="kitchen-starters__label">常用起点</div><div class="chip-row">${state.starters.map((item) => ingredientButton(item))}</div>`.toString()
        : '';
      bindIngredientButtons(startersHost);
      if (state.loading) {
        ingredientHost.innerHTML = skeletonCards(2).toString();
        return;
      }
      ingredientHost.innerHTML = state.results.length
        ? html`<div class="ingredient-grid">${state.results.map((item) => ingredientButton(item))}</div>
            <p class="ingredient-hint">共 ${state.total || state.results.length} 种匹配；只展示有中文名、可分析的食材。</p>`
        : html`<p class="ingredient-hint">${state.query ? '没有找到这个食材，换一个写法试试。' : '输入关键词搜索食材库。'}</p>`;
      bindIngredientButtons(ingredientHost);
    }

    function bindIngredientButtons(host) {
      host.querySelectorAll('[data-ingredient]').forEach((button) => {
        button.addEventListener('click', () => {
          const all = [...state.starters, ...state.results];
          const found = all.find((item) => itemOf(item).id === button.dataset.ingredient);
          if (!found) return;
          const list = selected();
          if (!list.some((x) => x.id === itemOf(found).id) && list.length >= 8) {
            toast('最多选 8 种食材', 'warn');
            return;
          }
          toggleKitchenIngredient(itemOf(found));
          paintSelected();
          paintCatalog();
        });
      });
    }

    async function loadStatus() {
      const host = qs('[data-kitchen-status]', root);
      try {
        const status = await api.epicure.status();
        state.status = status;
        host.className = `kitchen-status ${status.ok ? 'is-ok' : 'is-warn'}`;
        host.innerHTML = status.ok
          ? `${icon('check')} Epicure 已连接 · ${status.toolCount || 0} 个工具可用 · ${status.ms ? `${status.ms} ms` : '实时'}`
          : `${icon('alert')} ${status.label || status.error || 'Epicure 当前不可用'}${status.category ? ` · ${status.category}` : ''}`;
      } catch (error) {
        host.className = 'kitchen-status is-warn';
        host.innerHTML = `${icon('alert')} 风味服务状态读取失败：${error.message || '网络异常'}`;
      }
    }

    async function loadStarters() {
      try {
        const res = await api.epicure.starters({ count: 10 });
        state.starters = res.items || [];
        paintCatalog();
      } catch {
        state.starters = [];
        paintCatalog();
      }
    }

    async function searchIngredients(query) {
      const my = ++seq;
      state.loading = true;
      state.query = query;
      paintCatalog();
      try {
        const res = await api.epicure.ingredients({ q: query, pageSize: 30, page: 1 });
        if (my !== seq) return;
        state.results = res.items || [];
        state.total = res.resultTotal || res.total || state.results.length;
      } catch (error) {
        if (my !== seq) return;
        state.results = [];
        state.error = error.message || '食材搜索失败';
      } finally {
        if (my === seq) {
          state.loading = false;
          paintCatalog();
        }
      }
    }

    async function analyze() {
      const names = selectedNames();
      if (names.length < 2) {
        toast('至少选两种食材才能看搭配', 'warn');
        return;
      }
      if (state.analyzing) return;
      state.analyzing = true;
      state.analysis = null;
      analysisHost.innerHTML = html`<div class="kitchen-analyzing">${icon('refresh')} 正在查询真实搭配数据…</div>`.toString();
      try {
        const data = await api.epicure.analyze({ mode: 'multi', ingredients: names });
        state.analysis = data;
        analysisHost.innerHTML = renderAnalysis(data).toString();
      } catch (error) {
        analysisHost.innerHTML = html`<div class="notice notice--warn">${icon('alert')}<span>${error.message || '风味分析失败'}</span></div>`.toString();
      } finally {
        state.analyzing = false;
      }
    }

    function renderAnalysis(data) {
      const pairs = data?.results?.pairs || [];
      const notes = data?.notes || [];
      return html`
        ${!data?.ok ? html`<div class="notice notice--warn">${icon('alert')}<span>${data?.error || 'Epicure 没有返回有效结果'}。这次不做风味结论。</span></div>` : ''}
        ${pairs.length
          ? html`<div class="pair-grid">${pairs.map((pair) => html`<div class="pair-card"><span>${pair.a} × ${pair.b}</span><strong>${Number(pair.score).toFixed(2)}</strong><em>${pairLabel(pair.label)}</em></div>`)}</div>`
          : ''}
        ${notes.map((note) => notice(note, 'soft'))}
        ${data?.unresolved?.length ? html`<p class="page-footnote">未收录、未参与计算：${data.unresolved.join('、')}</p>` : ''}
        <p class="page-footnote">分数为 Epicure 余弦相似度（0–1），是风味搭配参考，不代表这道菜一定好吃。</p>
      `;
    }

    function optionPayload() {
      return {
        ingredients: selected().map((item) => ({ id: item.id, cn: item.cn, epicure: item.epicure, category: item.category })),
        allowAdd: state.allowAdd,
        style: state.style,
        difficulty: state.difficulty,
        innovation: state.innovation,
        servings: state.servings,
        dishName: state.dishName,
        cuisine: state.cuisine,
        taste: state.taste,
        extra: state.extra,
        mode: 'standard'
      };
    }

    async function create() {
      if (state.creating) return;
      if (!selected().length && !state.allowAdd) {
        toast('先选食材，或允许 AI 补充食材', 'warn');
        return;
      }
      state.creating = true;
      resultHost.innerHTML = html`<div class="kitchen-analyzing">${icon('sparkles')} 正在把食材变成一道菜，通常需要 20–60 秒…</div>`.toString();
      resultHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try {
        const data = await api.epicure.create(optionPayload());
        state.created = data;
        resultHost.innerHTML = renderCreated(data).toString();
        resultHost.querySelector('[data-create-again]')?.addEventListener('click', () => {
          resultHost.innerHTML = '';
          resultHost.scrollIntoView({ behavior: 'smooth' });
        });
      } catch (error) {
        const timedOut = error.code === 'timeout' || /timeout|超时/i.test(String(error.message || ''));
        const message = timedOut
          ? 'AI 这次想得太久（超过 120 秒）。可以稍后重试，或把菜名、风格、特别要求写得更具体一点。'
          : error.message || 'AI 暂时没有返回可用菜品。';
        resultHost.innerHTML = html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>这次没有做出来</h3><p>${message}</p><a class="btn btn--ghost btn--sm" href="/profile/ai" data-nav>检查 AI 设置</a></div>`.toString();
      } finally {
        state.creating = false;
      }
    }

    function renderCreated(data) {
      const recipe = data?.recipe;
      if (!recipe) {
        return html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>没有返回可用菜品</h3><p>${data?.error || data?.message || '请稍后再试。'}</p></div>`;
      }
      const steps = recipe.steps || [];
      return html`
        <article class="kitchen-recipe">
          <header class="kitchen-recipe__head">
            <span class="eyebrow">${recipe.cuisine_style || '中国菜'} · ${recipe.dish_type === 'traditional' ? '传统做法' : '原创'}</span>
            <h2>${recipe.dish_name}</h2>
            <p>${recipe.intro || ''}</p>
            <div class="kitchen-recipe__meta">
              <span>${icon('flame')} ${recipe.difficulty || data.difficulty || '中等'}</span>
              <span>${icon('users')} ${recipe.servings || optionPayload().servings} 人份</span>
              ${(recipe.flavor_profile || []).length ? html`<span>${icon('leaf')} ${recipe.flavor_profile.join(' · ')}</span>` : ''}
            </div>
          </header>
          <div class="kitchen-recipe__body">
            <section><h3>食材</h3><ul class="recipe-ingredients">${(recipe.ingredients || []).map((i) => html`<li><span>${i.name}</span><b>${i.amount || ''}${i.unit || ''}</b></li>`)}</ul></section>
            <section><h3>做法</h3><ol class="kitchen-steps">${steps.map((step) => html`<li><span>${step.step}</span><div><strong>${step.action || step.title || ''}</strong>${step.note || step.tips ? html`<p>${step.note || step.tips}</p>` : ''}<em>${[step.heat, step.minutes ? `${step.minutes} 分钟` : ''].filter(Boolean).join(' · ')}</em></div></li>`)}</ol></section>
            ${recipe.flavor_design ? html`<section><h3>风味设计</h3><p>${recipe.flavor_design.pairing_notes || recipe.flavor_design.summary || ''}</p></section>` : ''}
            ${data.analysis?.pairs?.length ? html`<section><h3>真实搭配依据</h3><div class="chip-row">${data.analysis.pairs.map((p) => html`<span class="tag">${p.a} × ${p.b} · ${Number(p.score).toFixed(2)}</span>`)}</div></section>` : ''}
          </div>
          <footer class="kitchen-recipe__foot">
            <span>${data.model ? `模型：${data.model}` : ''}${data.ms ? ` · ${Math.round(data.ms / 1000)} 秒` : ''}</span>
            <button class="btn btn--ghost btn--sm" type="button" data-create-again>${icon('refresh')} 再想一道</button>
          </footer>
        </article>
      `;
    }

    qs('[data-ingredient-search]', root).addEventListener(
      'input',
      debounce((event) => searchIngredients(event.target.value.trim()), 260)
    );
    qs('[data-analyze]', root).addEventListener('click', analyze);
    qs('[data-create]', root).addEventListener('click', create);
    qs('[data-allow-add]', root).addEventListener('change', (event) => {
      state.allowAdd = event.target.checked;
      paintSelected();
    });
    root.querySelectorAll('[data-option]').forEach((field) => {
      field.addEventListener('change', () => {
        const key = field.dataset.option;
        state[key] = key === 'servings' ? Number(field.value) || 2 : field.value;
      });
      field.addEventListener('input', () => {
        const key = field.dataset.option;
        state[key] = key === 'servings' ? Number(field.value) || 1 : field.value;
      });
    });

    paintSelected();
    paintCatalog();
    await Promise.all([loadStatus(), loadStarters()]);
    if (ctx.params.tab === 'analysis') analysisHost.scrollIntoView({ behavior: 'smooth' });
  }
};