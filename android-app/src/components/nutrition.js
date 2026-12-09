import { api } from '../lib/api.js';
import { html, icon, loadingBlock } from '../lib/ui.js';

const NUTRIENTS = [
  { key: 'proteinG', label: '蛋白质', unit: '克' },
  { key: 'fatG', label: '脂肪', unit: '克' },
  { key: 'carbsG', label: '碳水', unit: '克' },
  { key: 'fiberG', label: '膳食纤维', unit: '克' },
  { key: 'sodiumMg', label: '钠', unit: '毫克' }
];

function rounded(value) {
  return Math.round(value * 10) / 10;
}

function numeric(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function scaleTotal(value, scale) {
  const n = numeric(value);
  if (n === null) return null;
  return rounded(n * (Number(scale) || 1));
}

function valueOf(nutrition, view, key, scale = 1) {
  if (view === 'total') return scaleTotal(nutrition?.total?.[key], scale);
  if (view === 'serving' && nutrition?.servings) {
    const n = numeric(nutrition.perServing?.[key]);
    return n === null ? null : rounded(n);
  }
  return scaleTotal(nutrition?.total?.[key], scale);
}

/**
 * 营养卡。total 视图允许跟随成果页份量缩放；每份数值保持服务端结果。
 * 只渲染服务端已有字段，不补齐不存在的营养项。
 */
function nutritionHtml(nutrition, view = 'serving', scale = 1) {
  const energy = valueOf(nutrition, view, 'energyKcal', scale);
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
          const value = valueOf(nutrition, view, item.key, scale);
          return html`<div><span>${item.label}</span><strong>${value == null ? '—' : value}<small>${value == null ? '' : item.unit}</small></strong></div>`;
        })}
      </div>
      <p class="nutrition-note">${icon('info')} 数据来自站内食物成分库估算，不是医学或营养诊断。${nutrition?.completeness?.missingNutrients?.length ? `缺少 ${nutrition.completeness.missingNutrients.length} 项数据。` : ''}</p>
      ${nutrition?.completeness?.missingIngredients?.length ? html`<p class="nutrition-note">未匹配食材：${nutrition.completeness.missingIngredients.join('、')}</p>` : ''}
    </div>
  `;
}

export async function fetchNutrition(payload) {
  const res = await api.nutrition.analyze(payload);
  if (!res?.ok || !res.nutrition) throw new Error(res?.error || '营养分析失败');
  return res.nutrition;
}

/**
 * 在容器里渲染营养卡。
 * auto=true 时成果出现即请求，符合「生成后自动展示营养」；旧页面不传 auto，仍保持按需点击。
 */
export function mountNutrition(root, payload, { buttonLabel = '分析这道菜的营养', auto = false, onData = null } = {}) {
  if (!root) return null;
  let view = 'serving';
  let data = null;
  let scale = 1;
  let loading = false;
  let disposed = false;

  const paint = () => {
    if (!root.isConnected) return;
    root.innerHTML = nutritionHtml(data, view, scale).toString();
    root.querySelectorAll('[data-nutrition-view]').forEach((button) => {
      button.addEventListener('click', () => {
        view = button.dataset.nutritionView;
        paint();
      });
    });
  };

  const fail = (error) => {
    if (!root.isConnected) return;
    root.innerHTML = html`
      <div class="nutrition-inline-error">
        ${icon('alert')}
        <div><strong>营养估算暂时没有返回</strong><p>${error.message || '菜谱仍可正常查看和保存，可以稍后重试。'}</p></div>
        <button class="btn btn--ghost btn--xs" type="button" data-nutrition-retry>重试</button>
      </div>
    `.toString();
    root.querySelector('[data-nutrition-retry]')?.addEventListener('click', request);
  };

  async function request() {
    if (loading) return;
    if (!payload?.dishName && !(payload?.ingredients || []).length) {
      fail(new Error('这份结果缺少菜名和食材，无法估算营养。'));
      return;
    }
    loading = true;
    root.innerHTML = loadingBlock(3).toString();
    try {
      const nutrition = await fetchNutrition(payload);
      if (disposed) return;
      data = nutrition;
      onData?.(nutrition);
      paint();
    } catch (error) {
      if (!disposed) fail(error);
    } finally {
      loading = false;
    }
  }

  if (auto) {
    request();
  } else {
    root.innerHTML = html`<button class="nutrition-trigger" type="button" data-nutrition-open>${icon('leaf')} ${buttonLabel}</button>`.toString();
    root.querySelector('[data-nutrition-open]')?.addEventListener('click', request);
  }

  return {
    reload: request,
    getData: () => data,
    setScale(next) {
      scale = Math.max(0.1, Number(next) || 1);
      if (data) paint();
    },
    destroy() {
      disposed = true;
    }
  };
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

export { nutritionHtml, NUTRIENTS };