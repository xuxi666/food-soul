import { CUISINES, KITCHEN_STYLES, TASTES } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { getKitchenSelection, pushCreationHistory, setKitchenSelection, setRecipeShareDraft, toggleKitchenIngredient } from '../lib/store.js';
import { debounce, html, icon, notice, openSheet, qs, skeletonCards, toast } from '../lib/ui.js';
import { mountNutrition, nutritionPayload } from '../components/nutrition.js';
import { navigate } from '../router.js';
import { kitchenRecipeContext } from '../lib/workshop-context.js';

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
const INGREDIENT_CATEGORIES = [
  { id: '', label: '全部' },
  { id: 'Veg', label: '蔬菜' },
  { id: 'Meat', label: '肉类' },
  { id: 'Seafood', label: '水产' },
  { id: 'Fish', label: '鱼类' },
  { id: 'Legumes', label: '豆类' },
  { id: 'Grain', label: '谷物' },
  { id: 'Condiment', label: '调味' }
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

/**
 * Epicure 只给搭配对和分数，不给坐标；这里把真实结果排成可读的环形图。
 * 位置只影响呈现，不改变任何分数或关系。
 */
function flavorGraphHtml(pairs, names = []) {
  const cleanPairs = (Array.isArray(pairs) ? pairs : [])
    .map((pair) => ({
      a: String(pair?.a || '').trim(),
      b: String(pair?.b || '').trim(),
      score: Math.max(0, Math.min(1, Number(pair?.score) || 0)),
      label: String(pair?.label || '')
    }))
    .filter((pair) => pair.a && pair.b && pair.a !== pair.b);
  const nodeNames = [
    ...new Set(
      [...(Array.isArray(names) ? names : []), ...cleanPairs.flatMap((pair) => [pair.a, pair.b])]
        .map((name) => String(name || '').trim())
        .filter(Boolean)
    )
  ].slice(0, 10);
  if (nodeNames.length < 2 || !cleanPairs.length) return null;

  const W = 340;
  const H = 252;
  const cx = W / 2;
  const cy = 112;
  const positions = new Map();
  if (nodeNames.length === 2) {
    positions.set(nodeNames[0], { x: cx - 64, y: cy });
    positions.set(nodeNames[1], { x: cx + 64, y: cy });
  } else {
    const radius = nodeNames.length === 3 ? 76 : nodeNames.length === 4 ? 82 : 92;
    nodeNames.forEach((name, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / nodeNames.length;
      positions.set(name, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
    });
  }

  const degree = new Map(nodeNames.map((name) => [name, 0]));
  cleanPairs.forEach((pair) => {
    if (degree.has(pair.a)) degree.set(pair.a, degree.get(pair.a) + 1);
    if (degree.has(pair.b)) degree.set(pair.b, degree.get(pair.b) + 1);
  });
  const radiusOf = (name) => 16 + Math.min(6, (degree.get(name) || 0) * 2);
  const edges = cleanPairs
    .filter((pair) => positions.has(pair.a) && positions.has(pair.b))
    .map((pair) => {
      const a = positions.get(pair.a);
      const b = positions.get(pair.b);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / length;
      const uy = dy / length;
      const ra = radiusOf(pair.a);
      const rb = radiusOf(pair.b);
      return {
        ...pair,
        x1: a.x + ux * (ra + 2),
        y1: a.y + uy * (ra + 2),
        x2: b.x - ux * (rb + 2),
        y2: b.y - uy * (rb + 2)
      };
    });

  return html`
    <div class="flavor-graph" data-flavor-graph-wrap>
      <div class="flavor-graph__head">
        <div><strong>${nodeNames.length} 种食材</strong><span>${edges.length} 条真实关联</span></div>
        <div class="flavor-graph__tools" aria-label="图谱缩放">
          <button type="button" data-graph-zoom="out" aria-label="缩小">−</button>
          <span data-graph-zoom-label>1.0×</span>
          <button type="button" data-graph-zoom="in" aria-label="放大">+</button>
          <button type="button" data-graph-reset aria-label="复位">复位</button>
        </div>
      </div>
      <svg class="flavor-graph__canvas" data-flavor-graph viewBox="0 0 ${W} ${H}" role="img"
        aria-label="Epicure 食材风味关联图谱，共 ${nodeNames.length} 种食材、${edges.length} 条关联">
        <g data-graph-view>
          ${edges.map(
            (edge) => html`
              <line
                x1="${edge.x1.toFixed(1)}" y1="${edge.y1.toFixed(1)}"
                x2="${edge.x2.toFixed(1)}" y2="${edge.y2.toFixed(1)}"
                stroke="${edge.score >= 0.5 ? '#b94132' : '#b89a63'}"
                stroke-width="${(1.1 + edge.score * 2.2).toFixed(2)}"
                stroke-opacity="${(0.24 + edge.score * 0.56).toFixed(2)}"
                stroke-linecap="round">
                <title>${edge.a} × ${edge.b}：${edge.score.toFixed(2)}</title>
              </line>
            `
          )}
          ${nodeNames.map((name) => {
            const point = positions.get(name);
            const radius = radiusOf(name);
            const count = degree.get(name) || 0;
            return html`
              <g class="flavor-node" data-node="${name}">
                <title>${name}：${count} 条关联</title>
                <circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="${radius}"
                  fill="${count ? '#fffefa' : '#f3eee4'}"
                  stroke="${count ? '#b94132' : '#b89a63'}"
                  stroke-width="${count > 2 ? 2 : 1.4}" />
                <text x="${point.x.toFixed(1)}" y="${(point.y + radius + 13).toFixed(1)}"
                  text-anchor="middle" class="flavor-node__label">${String(name).slice(0, 6)}</text>
              </g>
            `;
          })}
        </g>
      </svg>
      <p class="flavor-graph__hint">拖动图谱查看局部，使用 + / − 缩放。线越粗、颜色越深，Epicure 搭配分越高。</p>
    </div>
  `;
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
      createdRecordId: '',
      error: '',
      allowAdd: true,
      style: 'home',
      difficulty: 'medium',
      innovation: 'mid',
      servings: 2,
      dishName: '',
      extra: '',
      cuisine: '',
      taste: '',
      category: ''
    };
    let seq = 0;

    root.innerHTML = html`
      ${ctx.embedded
        ? html`
            <div class="kitchen-embedded-status">
              <div class="kitchen-status" data-kitchen-status>${icon('refresh')} 正在检查风味服务…</div>
            </div>
          `
        : html`
            <section class="kitchen-hero">
              <span class="eyebrow">IMPROVISED KITCHEN</span>
              <h1>冰箱里有什么，<br /><em>就先从什么开始。</em></h1>
              <p>选择最多 8 种食材，用 Epicure 的真实风味数据看搭配，再让 AI 写出一道能做的中国菜。</p>
              <div class="kitchen-status" data-kitchen-status>${icon('refresh')} 正在检查风味服务…</div>
            </section>
          `}
      <nav class="kitchen-feature-nav" aria-label="食材厨房功能">
        <button type="button" data-kitchen-jump="flavor">${icon('network')} 风味图谱</button>
        <button type="button" data-kitchen-jump="ingredients">${icon('leaf')} 食材库</button>
        <button type="button" data-kitchen-jump="create">${icon('chef')} 配方设计</button>
        <button type="button" data-kitchen-jump="recipe">${icon('book')} AI菜谱</button>
        <button type="button" data-kitchen-jump="nutrition">${icon('flame')} 营养分析</button>
      </nav>

      <section class="section kitchen-section" id="kitchen-ingredients" data-kitchen-ingredients>
        <div class="section-title"><div><h2>第一步 · 选择食材</h2><p>搜索、按分类筛选，点一下加入；最多 8 种</p></div><span class="kitchen-selected-count" data-selected-count>0 / 8</span></div>
        <div class="kitchen-selected" data-selected></div>
        <div class="atlas-search kitchen-search">
          ${icon('search')}
          <input class="input" type="search" placeholder="搜食材，例如：番茄、牛肉、豆腐" data-ingredient-search autocomplete="off" />
        </div>
        <div class="chip-row kitchen-categories" data-ingredient-categories>
          ${INGREDIENT_CATEGORIES.map(
            (category) => html`<button class="chip ${state.category === category.id ? 'is-on' : ''}" type="button" data-ingredient-category="${category.id}">${category.label}</button>`
          )}
        </div>
        <div class="chip-row kitchen-starters" data-starters></div>
        <div data-ingredient-results></div>
      </section>

      <section class="section kitchen-section" id="kitchen-flavor" data-kitchen-analysis>
        <div class="section-title"><div><h2>第二步 · 分析风味</h2><p>来自 Epicure 的真实计算结果，不是模型编的分数</p></div></div>
        <button class="btn btn--soft btn--wide" type="button" data-analyze>${icon('network')} 分析这些食材的搭配</button>
        <div data-analysis class="kitchen-analysis"></div>
      </section>

      <section class="section kitchen-section" id="kitchen-create" data-kitchen-create>
        <div class="section-title"><div><h2>第三步 · AI创作</h2><p>结合食材、Epicure 分析和你的要求，设计一道菜</p></div></div>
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

      <section class="section kitchen-section" id="kitchen-result" data-kitchen-result-section>
        <div class="section-title"><div><h2>04 · AI菜谱与营养</h2><p>先看成品，再决定要不要分析营养</p></div></div>
        <div data-kitchen-result class="kitchen-result"><p class="kitchen-hint">选好食材并生成后，菜谱会出现在这里。</p></div>
      </section>
    `;

    const selectedHost = qs('[data-selected]', root);
    const startersHost = qs('[data-starters]', root);
    const ingredientHost = qs('[data-ingredient-results]', root);
    const analysisHost = qs('[data-analysis]', root);
    const resultHost = qs('[data-kitchen-result]', root);
    const selected = () => getKitchenSelection();
    const selectedNames = () => selected().map((x) => x.cn).filter(Boolean);

    function invalidateAnalysis() {
      if (!state.analysis) return;
      state.analysis = null;
      analysisHost.innerHTML = html`<p class="kitchen-hint">食材已变化，请重新分析风味。</p>`.toString();
    }

    function paintSelected() {
      const list = selected();
      qs('[data-selected-count]', root).textContent = `${list.length} / 8`;
      selectedHost.innerHTML = list.length
        ? html`${list.map((item) => html`<div class="selected-ingredient">
            <button class="selected-ingredient__name" type="button" data-info="${item.id}">${item.cn}</button>
            <button class="selected-ingredient__remove" type="button" data-remove="${item.id}" aria-label="移除 ${item.cn}">${icon('x')}</button>
          </div>`)}`.toString()
        : html`<p class="kitchen-empty-selection">还没有食材。可以从下面的常用食材开始，或者直接搜索。</p>`.toString();
      selectedHost.querySelectorAll('[data-info]').forEach((button) => {
        button.addEventListener('click', () => openIngredientInfo(button.dataset.info));
      });
      selectedHost.querySelectorAll('[data-remove]').forEach((button) => {
        button.addEventListener('click', () => {
          toggleKitchenIngredient({ id: button.dataset.remove });
          invalidateAnalysis();
          paintSelected();
          paintCatalog();
        });
      });
      qs('[data-analyze]', root).disabled = list.length < 2;
      qs('[data-create]', root).disabled = !list.length && !state.allowAdd;
    }

    function openIngredientInfo(id) {
      const raw = [...state.starters, ...state.results].find((item) => itemOf(item).id === id);
      const saved = selected().find((item) => item.id === id);
      if (!saved) return;
      const name = saved.cn;
      const category = raw?.categoryCn || saved.category || '食材';
      const aliases = Array.isArray(raw?.aliases) ? raw.aliases.filter(Boolean).slice(0, 6) : [];
      openSheet({
        title: name,
        sub: `食材库 · ${category}`,
        content: html`
          <div class="ingredient-detail">
            <div class="ingredient-detail__head">
              <span class="ingredient-detail__mark">${icon('leaf')}</span>
              <div><strong>${name}</strong><span>${raw?.display || raw?.name || saved.epicure || name}</span></div>
            </div>
            <dl class="ingredient-detail__facts">
              <div><dt>分类</dt><dd>${category}</dd></div>
              <div><dt>Epicure 名称</dt><dd>${saved.epicure || raw?.name || '—'}</dd></div>
              <div><dt>可分析</dt><dd>${raw?.analyzable === false ? '暂不可分析' : '可用于搭配'}</dd></div>
              <div><dt>饮食标记</dt><dd>${raw?.isVegan ? '纯素' : raw?.isVegetarian ? '素食' : '未标注'}</dd></div>
              ${aliases.length ? html`<div><dt>别名</dt><dd>${aliases.join('、')}</dd></div>` : ''}
            </dl>
            <p class="ingredient-detail__note">${icon('info')} 这里展示 Epicure 的食材元数据。营养分析针对做好的菜，生成菜谱后可查看估算。</p>
            <button class="btn btn--ghost btn--wide" type="button" data-detail-remove="${saved.id}">${icon('x')} 从本次选料中移除</button>
          </div>
        `,
        onMount(body, close) {
          body.querySelector('[data-detail-remove]')?.addEventListener('click', () => {
            toggleKitchenIngredient({ id: saved.id });
            invalidateAnalysis();
            paintSelected();
            paintCatalog();
            close();
          });
        }
      });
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
          invalidateAnalysis();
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
        const res = await api.epicure.ingredients({ q: query, category: state.category, pageSize: 30, page: 1 });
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
        bindFlavorGraph();
      } catch (error) {
        analysisHost.innerHTML = html`<div class="notice notice--warn">${icon('alert')}<span>${error.message || '风味分析失败'}</span></div>`.toString();
      } finally {
        state.analyzing = false;
      }
    }

    function bindFlavorGraph() {
      const wrap = qs('[data-flavor-graph-wrap]', analysisHost);
      const svg = qs('[data-flavor-graph]', wrap || analysisHost);
      const view = qs('[data-graph-view]', svg || analysisHost);
      if (!wrap || !svg || !view) return;
      let zoom = 1;
      let offsetX = 0;
      let offsetY = 0;
      let drag = null;
      const centerX = 170;
      const centerY = 112;
      const apply = () => {
        view.setAttribute(
          'transform',
          `translate(${offsetX.toFixed(1)} ${offsetY.toFixed(1)}) translate(${centerX} ${centerY}) scale(${zoom.toFixed(2)}) translate(${-centerX} ${-centerY})`
        );
        const label = qs('[data-graph-zoom-label]', wrap);
        if (label) label.textContent = `${zoom.toFixed(1)}×`;
      };
      const setZoom = (next) => {
        zoom = Math.max(0.8, Math.min(2.2, next));
        if (zoom === 1) {
          offsetX = 0;
          offsetY = 0;
        }
        apply();
      };
      wrap.querySelectorAll('[data-graph-zoom]').forEach((button) => {
        button.addEventListener('click', () => setZoom(zoom + (button.dataset.graphZoom === 'in' ? 0.2 : -0.2)));
      });
      qs('[data-graph-reset]', wrap)?.addEventListener('click', () => {
        zoom = 1;
        offsetX = 0;
        offsetY = 0;
        apply();
      });
      svg.addEventListener('pointerdown', (event) => {
        if (event.target.closest('.flavor-node') || event.button !== 0) return;
        drag = { x: event.clientX, y: event.clientY, offsetX, offsetY };
        svg.setPointerCapture?.(event.pointerId);
        svg.classList.add('is-dragging');
      });
      svg.addEventListener('pointermove', (event) => {
        if (!drag) return;
        const width = svg.getBoundingClientRect().width || 340;
        const unit = 340 / width;
        offsetX = drag.offsetX + (event.clientX - drag.x) * unit;
        offsetY = drag.offsetY + (event.clientY - drag.y) * unit;
        apply();
      });
      const endDrag = (event) => {
        if (!drag) return;
        drag = null;
        svg.classList.remove('is-dragging');
        if (event?.pointerId != null) {
          try {
            svg.releasePointerCapture?.(event.pointerId);
          } catch {
            /* 指针已经释放 */
          }
        }
      };
      svg.addEventListener('pointerup', endDrag);
      svg.addEventListener('pointercancel', endDrag);
      apply();
    }

    function renderAnalysis(data) {
      const pairs = data?.results?.pairs || data?.pairs || [];
      const notes = data?.notes || [];
      const nodeNames = selectedNames();
      const graph = flavorGraphHtml(pairs, nodeNames);
      return html`
        ${!data?.ok ? html`<div class="notice notice--warn">${icon('alert')}<span>${data?.error || 'Epicure 没有返回有效结果'}。这次不做风味结论。</span></div>` : ''}
        ${graph}
        ${pairs.length
          ? html`
              <div class="flavor-pair-list" aria-label="Epicure 搭配明细">
                ${pairs.map(
                  (pair) => html`
                    <div class="flavor-pair-row">
                      <span>${pair.a} × ${pair.b}</span>
                      <b>${Number(pair.score).toFixed(2)}</b>
                      <em>${pairLabel(pair.label)}</em>
                    </div>
                  `
                )}
              </div>
            `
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
        state.createdRecordId = '';
        resultHost.innerHTML = renderCreated(data).toString();
        bindCreatedActions(data);
        mountCreatedNutrition(data);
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

    function toShareRecipe(data) {
      const recipe = data?.recipe;
      if (!recipe) return null;
      const ingredients = (Array.isArray(recipe.ingredients) ? recipe.ingredients : [])
        .map((item) => ({
          name: String(item?.name || '').slice(0, 30),
          amount: Number(item?.amount) || 0,
          unit: String(item?.unit || '').slice(0, 6)
        }))
        .filter((item) => item.name)
        .slice(0, 24);
      const steps = (Array.isArray(recipe.steps) ? recipe.steps : [])
        .map((step, index) => ({
          step: Number(step?.step) || index + 1,
          action: String(step?.action || step?.title || step?.description || step?.note || '').slice(0, 300),
          heat: String(step?.heat || '').slice(0, 12),
          minutes: Number(step?.minutes) || 0
        }))
        .filter((step) => step.action)
        .slice(0, 20);
      if (!ingredients.length || !steps.length) return null;
      const minutes = Number(recipe.minutes) || steps.reduce((sum, step) => sum + (Number(step.minutes) || 0), 0);
      const difficulty = ['easy', 'medium', 'hard'].includes(recipe.difficulty) ? recipe.difficulty : state.difficulty;
      return {
        title: String(recipe.dish_name || state.dishName || 'AI 原创菜').slice(0, 24),
        intro: String(recipe.intro || '').slice(0, 160),
        cuisine: String(recipe.cuisine_style || state.cuisine || '').slice(0, 16),
        tastes: (Array.isArray(recipe.flavor_profile) ? recipe.flavor_profile : []).slice(0, 5),
        difficulty,
        minutes,
        ingredients,
        steps,
        flavor: (Array.isArray(recipe.flavor_profile) ? recipe.flavor_profile.join('、') : '').slice(0, 300),
        origin: recipe.dish_type === 'traditional' ? 'traditional' : 'ai-original',
        model: String(data?.model || '').slice(0, 40)
      };
    }

    function mountCreatedNutrition(data) {
      const host = qs('[data-kitchen-nutrition]', resultHost);
      if (!host || !data?.recipe) return;
      mountNutrition(
        host,
        nutritionPayload({
          name: data.recipe.dish_name || state.dishName || 'AI 原创菜',
          ingredients: (data.recipe.ingredients || []).map((item) => ({
            name: item.name,
            amount: item.amount,
            unit: item.unit
          })),
          servings: Number(data.recipe.servings) || Number(state.servings) || 2,
          sourceModule: 'app-kitchen'
        })
      );
    }

    function bindCreatedActions(data) {
      const record = {
        id: state.createdRecordId || `creation-${Date.now().toString(36)}`,
        at: Date.now(),
        analysis: state.analysis || data?.analysis || null,
        ingredients: selected().map((item) => ({ id: item.id, cn: item.cn, epicure: item.epicure, category: item.category })),
        options: {
          servings: state.servings,
          extra: state.extra,
          style: state.style,
          difficulty: state.difficulty,
          innovation: state.innovation,
          dishName: state.dishName,
          cuisine: state.cuisine,
          taste: state.taste
        },
        created: data
      };
      state.createdRecordId = record.id;
      pushCreationHistory(record);

      resultHost.querySelector('[data-create-full-recipe]')?.addEventListener('click', () => {
        const context = kitchenRecipeContext(data, state);
        if (ctx.workshop?.openRecipe) ctx.workshop.openRecipe(context);
        else window.dispatchEvent(new CustomEvent('foodsoul:workshop-recipe', { detail: context }));
      });
      resultHost.querySelector('[data-modify-created]')?.addEventListener('click', () => {
        const field = qs('[data-option="extra"]', root);
        qs('[data-kitchen-create]', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        window.setTimeout(() => field?.focus(), 350);
        toast('在第三步修改要求后重新生成', 'info', 2600);
      });
      resultHost.querySelector('[data-regenerate-created]')?.addEventListener('click', () => create());
      resultHost.querySelector('[data-favorite-created]')?.addEventListener('click', (event) => {
        pushCreationHistory({ ...record, saved: true, at: Date.now() });
        event.currentTarget.disabled = true;
        event.currentTarget.textContent = '已收藏';
        toast('创作结果已收藏到本机历史', 'ok');
      });
      resultHost.querySelector('[data-create-again]')?.addEventListener('click', () => {
        state.created = null;
        state.createdRecordId = '';
        resultHost.innerHTML = html`<p class="kitchen-hint">选好食材并生成后，菜谱会出现在这里。</p>`.toString();
        resultHost.scrollIntoView({ behavior: 'smooth' });
      });
      resultHost.querySelector('[data-share-recipe]')?.addEventListener('click', () => {
        const recipe = toShareRecipe(data);
        if (!recipe) {
          toast('这份结果缺少可分享的食材或步骤', 'warn');
          return;
        }
        setRecipeShareDraft({ recipe, source: 'kitchen' });
        navigate('/community/new?share=kitchen');
      });
    }

    function renderCreated(data) {
      const recipe = data?.recipe;
      if (!recipe) {
        return html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>没有返回可用菜品</h3><p>${data?.error || data?.message || '请稍后再试。'}</p></div>`;
      }
      const pairs = data.analysis?.pairs || state.analysis?.pairs || state.analysis?.results?.pairs || [];
      const analysisNotes = data.analysis?.notes || state.analysis?.notes || [];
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
              ${(recipe.flavor_profile || recipe.flavor_design?.key_flavors || []).length ? html`<span>${icon('leaf')} ${(recipe.flavor_profile || recipe.flavor_design?.key_flavors || []).join(' · ')}</span>` : ''}
            </div>
          </header>
          <div class="kitchen-recipe__body">
            <section><h3>食材</h3><ul class="recipe-ingredients">${(recipe.ingredients || []).map((i) => html`<li><span>${i.name}</span><b>${i.amount || ''}${i.unit || ''}</b></li>`)}</ul></section>
            ${recipe.creation_notes ? html`<section><h3>推荐理由</h3><p>${recipe.creation_notes}</p></section>` : ''}
            <section><h3>做法</h3><ol class="kitchen-steps">${steps.map((step) => html`<li><span>${step.step}</span><div><strong>${step.action || step.title || ''}</strong>${step.note || step.tips ? html`<p>${step.note || step.tips}</p>` : ''}<em>${[step.heat, step.minutes ? `${step.minutes} 分钟` : ''].filter(Boolean).join(' · ')}</em></div></li>`)}</ol></section>
            ${recipe.flavor_design ? html`<section><h3>风味设计</h3><p>${recipe.flavor_design.pairing_notes || recipe.flavor_design.summary || ''}</p>${recipe.flavor_design.risk ? html`<p class="kitchen-hint">失败点与补救：${recipe.flavor_design.risk}</p>` : ''}</section>` : ''}
            ${pairs.length ? html`<section><h3>真实搭配依据</h3><div class="chip-row">${pairs.map((p) => html`<span class="tag">${p.a} × ${p.b} · ${Number(p.score).toFixed(2)}</span>`)}</div>${analysisNotes.length ? html`<p class="kitchen-hint">${analysisNotes.join(' · ')}</p>` : ''}</section>` : ''}
          </div>
          <footer class="kitchen-recipe__foot">
            <span>${data.model ? `模型：${data.model}` : ''}${data.ms ? ` · ${Math.round(data.ms / 1000)} 秒` : ''}</span>
            <div class="kitchen-recipe__actions">
              <button class="btn btn--primary btn--sm" type="button" data-create-full-recipe>${icon('book')} 制作完整菜谱</button>
              <button class="btn btn--ghost btn--sm" type="button" data-modify-created>${icon('edit')} 修改要求</button>
              <button class="btn btn--ghost btn--sm" type="button" data-regenerate-created>${icon('refresh')} 重新生成</button>
              <button class="btn btn--ghost btn--sm" type="button" data-favorite-created>${icon('heart')} 收藏创作</button>
              <button class="btn btn--ghost btn--sm" type="button" data-share-recipe>${icon('edit')} 分享到广场</button>
              <button class="btn btn--ghost btn--sm" type="button" data-create-again>${icon('refresh')} 再想一道</button>
            </div>
          </footer>
        </article>
        <div class="kitchen-nutrition">
          <h3 class="kitchen-nutrition__title">营养建议</h3>
          <div data-kitchen-nutrition></div>
        </div>
      `;
    }

    root.querySelectorAll('[data-kitchen-jump]').forEach((button) => {
      button.addEventListener('click', () => {
        const feature = button.dataset.kitchenJump;
        const target =
          feature === 'flavor'
            ? qs('[data-kitchen-analysis]', root)
            : feature === 'ingredients'
              ? qs('[data-kitchen-ingredients]', root)
              : feature === 'create'
                ? qs('[data-kitchen-create]', root)
                : feature === 'recipe'
                  ? qs('[data-kitchen-result-section]', root)
                  : qs('[data-kitchen-nutrition]', root);
        if (feature === 'nutrition' && !state.created) {
          toast('先生成一道菜，再分析营养', 'info', 2200);
          qs('[data-kitchen-create]', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        if (feature === 'recipe' && !state.created) {
          toast('先完成配方设计，AI 菜谱会出现在这里', 'info', 2400);
          qs('[data-kitchen-create]', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    qs('[data-ingredient-search]', root).addEventListener(
      'input',
      debounce((event) => searchIngredients(event.target.value.trim()), 260)
    );
    root.querySelectorAll('[data-ingredient-category]').forEach((button) => {
      button.addEventListener('click', () => {
        state.category = button.dataset.ingredientCategory || '';
        root.querySelectorAll('[data-ingredient-category]').forEach((node) => node.classList.toggle('is-on', node === button));
        searchIngredients(state.query);
      });
    });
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

    window.addEventListener('foodsoul:kitchen-restore', (event) => {
      if (!root.isConnected || !event.detail) return;
      const record = event.detail;
      setKitchenSelection(record.ingredients || []);
      state.analysis = record.analysis || null;
      state.created = record.created || null;
      state.createdRecordId = record.id || '';
      if (record.options) {
        Object.entries(record.options).forEach(([key, value]) => {
          if (key === 'servings') state.servings = Number(value) || 2;
          else if (key in state) state[key] = value;
        });
      }
      paintSelected();
      if (state.analysis) {
        analysisHost.innerHTML = renderAnalysis(state.analysis).toString();
        bindFlavorGraph();
      }
      if (state.created) {
        resultHost.innerHTML = renderCreated(state.created).toString();
        bindCreatedActions(state.created);
        mountCreatedNutrition(state.created);
      }
      requestAnimationFrame(() => qs('[data-kitchen-result-section]', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    });

    paintSelected();
    paintCatalog();
    await Promise.all([loadStatus(), loadStarters()]);
    const targetSection =
      ctx.params.tab === 'analysis' || ctx.params.tab === 'flavor'
        ? analysisHost
        : ctx.params.tab === 'create'
          ? qs('[data-kitchen-create]', root)
          : ctx.params.tab === 'recipe' || ctx.params.tab === 'result'
            ? qs('[data-kitchen-result-section]', root)
            : ctx.params.tab === 'ingredients'
              ? qs('[data-kitchen-ingredients]', root)
              : null;
    targetSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};