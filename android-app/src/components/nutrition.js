import { api } from '../lib/api.js';
import { errorState, html, icon, loadingBlock, raw } from '../lib/ui.js';

const NUTRIENTS = [
  { key: 'proteinG', label: '蛋白质', unit: '克' },
  { key: 'fatG', label: '脂肪', unit: '克' },
  { key: 'carbsG', label: '碳水', unit: '克' },
  { key: 'fiberG', label: '膳食纤维', unit: '克' },
  { key: 'sodiumMg', label: '钠', unit: '毫克' }
];

function valueOf(nutrition, view, key) {
  const source = view === 'serving' && nutrition?.servings ? nutrition.perServing : nutrition?.total;
  const value = Number(source?.[key]);
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

function nutritionHtml(nutrition, view = 'serving') {
  const energy = valueOf(nutrition, view, 'energyKcal');
  const dataLabel = nutrition?.dataLabel || nutrition?.dataType || '估算';
  return html`
    <div class="nutrition-card">
      <div class="nutrition-card__head">
        <div>
          <span class="eyebrow">营养估算</span>
          <h3>${nutrition?.dishName || '这道菜'}</h3>
        </div>
        <span class="nutrition-card__source">${dataLabel}</span>
      </div>
      <div class="nutrition-hero">
        <div>
          <span>${view === 'serving' && nutrition?.servings ? '每份热量' : '整道热量'}</span>
          <strong>${energy == null ? '暂无数据' : Math.round(energy)}<small>${energy == null ? '' : ' 千卡'}</small></strong>
        </div>
        <div class="segmented segmented--sm">
          <button class="segmented__btn ${view === 'serving' ? 'is-on' : ''}" type="button" data-nutrition-view="serving" ${nutrition?.servings ? '' : 'disabled'}>每份</button>
          <button class="segmented__btn ${view === 'total' ? 'is-on' : ''}" type="button" data-nutrition-view="total">整道</button>
        </div>
      </div>
      <div class="nutrition-grid">
        ${NUTRIENTS.map((item) => {
          const value = valueOf(nutrition, view, item.key);
          return html`<div><span>${item.label}</span><strong>${value == null ? '—' : value}<small>${value == null ? '' : item.unit}</small></strong></div>`;
        })}
      </div>
      <p class="nutrition-note">${icon('info')} 数据来自站内食物成分库估算，不是医学或营养诊断。${nutrition?.completeness?.missingNutrients?.length ? `缺少 ${nutrition.completeness.missingNutrients.length} 项数据。` : ''}</p>
      ${nutrition?.completeness?.missingIngredients?.length ? html`<p class="nutrition-note">未匹配食材：${nutrition.completeness.missingIngredients.join('、')}</p>` : ''}
    </div>
  `;
}

/**
 * 在容器里渲染营养卡；点击按钮才请求，避免每张详情页都自动消耗模型/计算资源。
 */
export function mountNutrition(root, payload, { buttonLabel = '分析这道菜的营养' } = {}) {
  if (!root) return;
  root.innerHTML = html`<button class="nutrition-trigger" type="button" data-nutrition-open>${icon('leaf')} ${buttonLabel}</button>`.toString();
  const trigger = root.querySelector('[data-nutrition-open]');
  let view = 'serving';
  let data = null;
  const paint = () => {
    root.innerHTML = nutritionHtml(data, view).toString();
    root.querySelectorAll('[data-nutrition-view]').forEach((button) => {
      button.addEventListener('click', () => {
        view = button.dataset.nutritionView;
        paint();
      });
    });
  };
  trigger?.addEventListener('click', async () => {
    root.innerHTML = loadingBlock(3).toString();
    try {
      const res = await api.nutrition.analyze(payload);
      if (!res?.ok || !res.nutrition) throw new Error(res?.error || '营养分析失败');
      data = res.nutrition;
      paint();
    } catch (error) {
      root.innerHTML = errorState(error.message || '营养分析失败').toString();
      const retry = root.querySelector('[data-retry]');
      retry?.addEventListener('click', () => trigger?.click());
    }
  });
}

export function nutritionPayload({ name, ingredients = [], servings = 2, sourceModule = 'app' } = {}) {
  return {
    dishName: String(name || '').trim(),
    ingredients: (ingredients || []).map((x) => (typeof x === 'string' ? { name: x } : x)).slice(0, 24),
    servings: Number(servings) || 2,
    allowTypicalPortions: true,
    sourceModule
  };
}

export { nutritionHtml };