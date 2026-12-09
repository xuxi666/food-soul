import { nutritionHtml, nutritionPayload } from './nutrition.js';
import { fetchNutrition } from './nutrition.js';
import { copyText, difficultyLabel, html, icon, image, loadingBlock, openSheet, qs, toast } from '../lib/ui.js';
import { navigate } from '../router.js';
import { setRecipeShareDraft } from '../lib/store.js';
import { loadRecipeImage, sameDishName } from '../lib/recipe-image.js';

const SOURCE_META = {
  recommendation: { label: '来自 AI推荐', eyebrow: 'FROM AI RECOMMENDATION', action: '换一道' },
  kitchen: { label: '来自食材厨房', eyebrow: 'FROM INGREDIENT KITCHEN', action: '再设计' },
  recipe: { label: '来自菜谱制作', eyebrow: 'FROM RECIPE STUDIO', action: '重新做' },
  history: { label: '来自本机历史', eyebrow: 'FROM LOCAL HISTORY', action: '重新做' },
  manual: { label: '手动创作', eyebrow: 'MANUAL RECIPE', action: '重新做' }
};

function normalizeDifficulty(value) {
  const text = String(value || '').toLowerCase();
  if (/easy|简单|快手|容易/.test(text)) return 'easy';
  if (/hard|进阶|复杂|困难|挑战/.test(text)) return 'hard';
  return 'medium';
}

function normalizeHeat(value) {
  const text = String(value || '').toLowerCase();
  if (/大火|high/.test(text)) return 'high';
  if (/小火|low/.test(text)) return 'low';
  if (/中火|medium/.test(text)) return 'medium';
  return '';
}

function heatLabel(value) {
  return value === 'high' ? '大火' : value === 'low' ? '小火' : value === 'medium' ? '中火' : '';
}

/** 把菜谱接口和 Epicure 创作接口的字段收敛成同一份可展示结构。 */
export function toUnifiedRecipe(data = {}) {
  const raw = data?.recipe || data;
  if (!raw || typeof raw !== 'object') return null;
  const kitchen = Array.isArray(raw.steps) && raw.steps.some((step) => step && (step.action || step.note));
  const steps = (Array.isArray(raw.steps) ? raw.steps : [])
    .map((step, index) => {
      const title = String(step?.title || step?.action || `第 ${index + 1} 步`).trim();
      const description = String(step?.description || step?.note || '').trim();
      return {
        step: Number(step?.step) || index + 1,
        title: title.slice(0, 100),
        description: description.slice(0, 600),
        duration_minutes: Number(step?.duration_minutes ?? step?.minutes) || 0,
        heat_level: normalizeHeat(step?.heat_level || step?.heat),
        tips: String(step?.tips || '').slice(0, 240)
      };
    })
    .filter((step) => step.title && (step.description || step.title))
    .sort((a, b) => a.step - b.step);
  const ingredients = (Array.isArray(raw.ingredients) ? raw.ingredients : [])
    .map((item) => ({
      name: String(item?.name || '').trim().slice(0, 40),
      amount: item?.amount ?? '',
      unit: String(item?.unit || '').slice(0, 10),
      optional: Boolean(item?.optional)
    }))
    .filter((item) => item.name);
  const seasonings = (Array.isArray(raw.seasonings) ? raw.seasonings : [])
    .map((item) => ({
      name: String(item?.name || '').trim().slice(0, 40),
      amount: item?.amount ?? '',
      unit: String(item?.unit || '').slice(0, 10)
    }))
    .filter((item) => item.name);
  const taste = [
    ...(Array.isArray(raw.taste_profile) ? raw.taste_profile : []),
    ...(Array.isArray(raw.flavor_profile) ? raw.flavor_profile : []),
    ...(Array.isArray(raw.flavor_design?.key_flavors) ? raw.flavor_design.key_flavors : [])
  ]
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .filter((x, index, list) => list.indexOf(x) === index)
    .slice(0, 8);
  const cookMinutes =
    Number(raw.cook_time_minutes ?? raw.cook_minutes ?? raw.minutes) ||
    steps.reduce((sum, step) => sum + step.duration_minutes, 0);
  const prepMinutes = Number(raw.prep_time_minutes ?? raw.prep_minutes) || 0;
  const servings = Math.min(12, Math.max(1, Number(raw.servings) || 2));

  return {
    dish_name: String(raw.dish_name || raw.name || 'AI 原创菜').trim().slice(0, 40),
    intro: String(raw.intro || raw.description || '').trim().slice(0, 500),
    servings,
    difficulty: normalizeDifficulty(raw.difficulty),
    prep_time_minutes: prepMinutes,
    cook_time_minutes: cookMinutes,
    taste_profile: taste,
    cuisine_style: String(raw.cuisine_style || raw.cuisine || '').slice(0, 20),
    ingredients,
    seasonings,
    steps,
    substitutions: (Array.isArray(raw.substitutions) ? raw.substitutions : []).map((x) => String(x).slice(0, 220)).slice(0, 8),
    common_mistakes: (Array.isArray(raw.common_mistakes) ? raw.common_mistakes : []).map((x) => String(x).slice(0, 240)).slice(0, 8),
    safety_notes: (Array.isArray(raw.safety_notes) ? raw.safety_notes : []).map((x) => String(x).slice(0, 240)).slice(0, 8),
    pairing_notes: String(raw.flavor_design?.pairing_notes || raw.pairing_notes || '').slice(0, 500),
    risk: String(raw.flavor_design?.risk || '').slice(0, 400),
    creation_notes: String(raw.creation_notes || '').slice(0, 600),
    kitchen
  };
}

function amountText(amount, unit, factor = 1) {
  if (amount === null || amount === undefined || amount === '') return `适量${unit || ''}`;
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount}${unit || ''}`;
  const value = Math.round(n * factor * 10) / 10;
  return `${value}${unit || ''}`;
}

function toneForSource(source) {
  return source === 'kitchen' ? 'kitchen' : source === 'recommendation' ? 'recommend' : 'recipe';
}



function recommendationBriefHtml(model) {
  if (model.source !== 'recommendation') return '';
  const item = model.recommendationItem || {};
  const sceneCondition = (model.conditions || []).find((chip) => chip.label === '场景')?.value || '';
  const scene = String(item.scene || sceneCondition || '').trim();
  const cost = typeof item.estimatedCost === 'string'
    ? item.estimatedCost
    : String(item.estimatedCost?.label || '').trim();
  const mainIngredients = (Array.isArray(item.ingredients) ? item.ingredients : [])
    .map((x) => (typeof x === 'string' ? x : x?.name))
    .filter(Boolean)
    .slice(0, 6);
  const flavors = (Array.isArray(item.flavor) ? item.flavor : [])
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .slice(0, 5);
  const facts = [
    { label: '口味特点', value: flavors.length ? flavors.join('、') : model.recipe.taste_profile.join('、') },
    { label: '适合场景', value: scene },
    { label: '制作难度', value: item.difficultyLabel || difficultyLabel(model.recipe.difficulty) },
    { label: '预计花费', value: cost },
    { label: '主要食材', value: mainIngredients.length ? mainIngredients.join('、') : model.recipe.ingredients.slice(0, 5).map((x) => x.name).join('、') }
  ].filter((fact) => fact.value);
  return html`
    <section class="wr-rec-brief" aria-label="AI推荐给你的">
      <div class="wr-rec-brief__head">
        <span class="eyebrow">AI推荐给你的</span>
        ${model.reason ? html`<p>${icon('sparkles')} ${model.reason}</p>` : ''}
      </div>
      <div class="wr-rec-brief__grid">
        ${facts.map((fact) => html`<span><small>${fact.label}</small><b>${fact.value}</b></span>`)}
      </div>
    </section>
  `;
}

function shareRecipeOf(model) {
  const recipe = model.recipe;
  if (!recipe) return null;
  const steps = recipe.steps.map((step, index) => ({
    step: Number(step.step) || index + 1,
    action: [step.title, step.description && step.description !== step.title ? `：${step.description}` : '']
      .filter(Boolean)
      .join('')
      .slice(0, 300),
    heat: heatLabel(step.heat_level),
    minutes: step.duration_minutes || 0
  }));
  return {
    title: recipe.dish_name.slice(0, 24),
    intro: recipe.intro.slice(0, 160),
    cuisine: recipe.cuisine_style.slice(0, 16),
    tastes: recipe.taste_profile.slice(0, 5),
    difficulty: recipe.difficulty,
    minutes: (recipe.prep_time_minutes || 0) + (recipe.cook_time_minutes || 0),
    ingredients: recipe.ingredients.map((item) => ({
      name: item.name.slice(0, 30),
      amount: Number(item.amount) || 0,
      unit: String(item.unit || '').slice(0, 6)
    })),
    steps,
    flavor: recipe.taste_profile.join('、').slice(0, 300),
    origin: 'ai-original',
    model: String(model.data?.model || '').slice(0, 40)
  };
}

function nutritionLine(nutrition) {
  if (!nutrition) return '';
  const source = nutrition.servings ? nutrition.perServing : nutrition.total;
  const label = nutrition.servings ? '每份' : '整道';
  const numberOrNull = (value) => (value === null || value === undefined || value === '' ? null : Number(value));
  const energy = numberOrNull(source?.energyKcal);
  const protein = numberOrNull(source?.proteinG);
  const fat = numberOrNull(source?.fatG);
  const carbs = numberOrNull(source?.carbsG);
  const parts = [];
  if (Number.isFinite(energy)) parts.push(`热量约 ${Math.round(energy)} 千卡`);
  if (Number.isFinite(protein)) parts.push(`蛋白质 ${Math.round(protein * 10) / 10} 克`);
  if (Number.isFinite(fat)) parts.push(`脂肪 ${Math.round(fat * 10) / 10} 克`);
  if (Number.isFinite(carbs)) parts.push(`碳水 ${Math.round(carbs * 10) / 10} 克`);
  return parts.length ? `${label}营养估算：${parts.join(' · ')}（${nutrition.dataLabel || '估算'}）` : '';
}

function shareTextOf(model, nutrition) {
  const recipe = model.recipe;
  const lines = [`${recipe.dish_name}｜${recipe.servings} 人份`];
  if (recipe.intro) lines.push(recipe.intro.slice(0, 90));
  lines.push(
    `准备 ${recipe.prep_time_minutes || 0} 分钟 · 烹饪 ${recipe.cook_time_minutes || 0} 分钟 · 难度 ${difficultyLabel(recipe.difficulty)}`
  );
  if (recipe.taste_profile.length) lines.push(`风味：${recipe.taste_profile.slice(0, 4).join('、')}`);
  if (model.reason) lines.push(`推荐理由：${model.reason.slice(0, 80)}`);
  const ingredientText = recipe.ingredients
    .map((item) => `${item.name} ${amountText(item.amount, item.unit)}${item.optional ? '（可选）' : ''}`)
    .join('、');
  if (ingredientText) lines.push(`食材：${ingredientText.slice(0, 230)}`);
  if (recipe.seasonings.length) {
    lines.push(`调味：${recipe.seasonings.map((item) => `${item.name} ${amountText(item.amount, item.unit)}`).join('、').slice(0, 110)}`);
  }
  // 营养必须排在步骤前：社区正文最多 800 字，不能因为步骤过长把营养截掉。
  const nutritionText = nutritionLine(nutrition);
  lines.push(nutritionText || '营养估算：本次接口未返回，不编造数值。');
  if (recipe.steps.length) {
    lines.push('步骤：');
    recipe.steps.forEach((step) => {
      const title = String(step.title || '').slice(0, 16);
      const desc = String(step.description || '').slice(0, 42);
      lines.push(`${step.step}. ${title}${desc ? `：${desc}` : ''}`);
    });
  }
  if (model.analysis?.pairs?.length) {
    lines.push(`Epicure 搭配：${model.analysis.pairs.slice(0, 3).map((pair) => `${pair.a}×${pair.b} ${Number(pair.score).toFixed(2)}`).join('、')}`);
  }
  const body = lines.join('\n');
  return `${body.slice(0, 760)}\n\n来自食有灵 FOOD SOUL · AI 生成，请结合实际情况判断。`.slice(0, 800);
}

function recipeTextOf(model, nutrition) {
  return shareTextOf(model, nutrition);
}

function shareCardHtml(model, nutrition, imageUrl = '') {
  const recipe = model.recipe;
  const source = imageUrl || model.image?.url || '';
  const imageHtml = source
    ? image(source, recipe.dish_name, { name: recipe.dish_name, eager: true })
    : image('', recipe.dish_name, { name: recipe.dish_name, eager: true });
  return html`
    <div class="share-card-preview">
      <div class="share-card-preview__media">${imageHtml}</div>
      <div class="share-card-preview__body">
        <span class="eyebrow">食有灵 · AI 味想</span>
        <h3>${recipe.dish_name}</h3>
        ${recipe.intro ? html`<p>${recipe.intro}</p>` : ''}
        <div class="share-card-preview__meta">
          <span>${icon('users')} ${recipe.servings} 人份</span>
          ${(recipe.prep_time_minutes || recipe.cook_time_minutes)
            ? html`<span>${icon('clock')} ${(recipe.prep_time_minutes || 0) + (recipe.cook_time_minutes || 0)} 分钟</span>`
            : ''}
          <span>${icon('flame')} ${difficultyLabel(recipe.difficulty)}</span>
        </div>
        ${recipe.taste_profile.length ? html`<div class="share-card-preview__flavor">${recipe.taste_profile.slice(0, 4).map((x) => html`<span>${x}</span>`)}</div>` : ''}
        ${recipe.ingredients.length
          ? html`<p class="share-card-preview__line"><b>食材</b>${recipe.ingredients.slice(0, 8).map((x) => x.name).join('、')}</p>`
          : ''}
        ${recipe.seasonings.length
          ? html`<p class="share-card-preview__line"><b>调味</b>${recipe.seasonings.slice(0, 6).map((x) => x.name).join('、')}</p>`
          : ''}
        ${nutrition
          ? html`<p class="share-card-preview__line"><b>营养</b>${nutritionLine(nutrition) || '数据暂缺，未估算'}</p>`
          : html`<p class="share-card-preview__line is-muted"><b>营养</b>暂未返回，将如实标注为未估算</p>`}
        <p class="share-card-preview__brand">食有灵 FOOD SOUL · 把一顿饭认真做出来</p>
      </div>
    </div>
  `;
}

function stepViewHtml(recipe, index) {
  const step = recipe.steps[index];
  return html`
    <div class="step-view" data-step-view>
      <div class="step-view__progress">
        <span>第 ${index + 1} / ${recipe.steps.length} 步</span>
        <i><b style="width:${((index + 1) / recipe.steps.length) * 100}%"></b></i>
      </div>
      <div class="step-view__body">
        <span class="step-view__num">${String(step.step).padStart(2, '0')}</span>
        <h2>${step.title}</h2>
        ${step.description ? html`<p>${step.description}</p>` : ''}
        <div class="step-view__meta">
          ${step.duration_minutes ? html`<span>${icon('clock')} ${step.duration_minutes} 分钟</span>` : ''}
          ${step.heat_level ? html`<span>${icon('flame')} ${heatLabel(step.heat_level)}</span>` : ''}
        </div>
        ${step.tips ? html`<p class="step-view__tip">${icon('sparkles')} ${step.tips}</p>` : ''}
      </div>
      <div class="step-view__nav">
        <button class="btn btn--soft" type="button" data-step-prev ${index === 0 ? 'disabled' : ''}>上一步</button>
        <button class="btn btn--primary" type="button" data-step-next ${index === recipe.steps.length - 1 ? 'disabled' : ''}>下一步</button>
      </div>
    </div>
  `;
}

function fallbackImageOf(model) {
  return model.image?.url || '';
}

/**
 * 统一成果页。三种创作方式复用同一套结构、营养、步骤与分享。
 */
export function mountRecipeResult(host, model, handlers = {}) {
  const recipe = model.recipe;
  if (!host || !recipe) return null;
  const meta = SOURCE_META[model.source] || SOURCE_META.recipe;
  const baseServings = recipe.servings || 2;
  const state = {
    factor: 1,
    servings: baseServings,
    currentStep: 0,
    done: new Set(),
    saved: Boolean(model.saved),
    nutrition: null,
    nutritionView: 'serving',
    nutritionError: '',
    imageUrl: fallbackImageOf(model),
    imageSource: model.image?.source || '',
    imagePromise: model.imagePromise || null,
    imageStatus: model.image?.url ? 'success' : 'idle',
    imageError: '',
    imageLoading: false,
    imageObserver: null,
    stepSheetCleanup: null
  };
  host.innerHTML = html`
    <article class="wr-result" data-result-article>
      <div class="wr-result__origin">
        <span class="wr-source-badge wr-source-badge--${toneForSource(model.source)}">${meta.label}</span>
        <span class="wr-result__origin-note">${meta.eyebrow}</span>
      </div>

      <header class="wr-hero ${model.source === 'recipe' ? 'wr-hero--recipe' : ''}">
        <div class="wr-hero__media" data-result-media></div>
        <div class="wr-hero__copy">
          <span class="eyebrow">${recipe.taste_profile.slice(0, 3).join(' · ') || '今天这一道'}</span>
          <h2>${recipe.dish_name}</h2>
          ${recipe.intro ? html`<p class="wr-intro">${recipe.intro}</p>` : ''}
          <div class="wr-flavor-row">
            ${recipe.taste_profile.slice(0, 5).map((taste) => html`<span>${taste}</span>`)}
          </div>
          ${model.reason && model.source !== 'recommendation' ? html`<p class="wr-reason">${icon('sparkles')} ${model.reason}</p>` : ''}
        </div>
      </header>

      <div class="wr-meta">
        <span><small>准备</small><b>${recipe.prep_time_minutes || 0} 分钟</b></span>
        <span><small>烹饪</small><b>${recipe.cook_time_minutes || 0} 分钟</b></span>
        <span><small>难度</small><b>${difficultyLabel(recipe.difficulty)}</b></span>
        <span class="wr-meta__servings"><small>份量</small><span class="stepper"><button type="button" data-servings="-1" aria-label="减少份量">−</button><b data-servings-label>${baseServings}</b><button type="button" data-servings="1" aria-label="增加份量">+</button></span></span>
      </div>

      ${recommendationBriefHtml(model)}

      <div class="wr-actions">
        <button class="btn btn--soft btn--sm" type="button" data-save>${icon(state.saved ? 'heartFill' : 'heart')} <span>${state.saved ? '已收藏' : '收藏'}</span></button>
        <button class="btn btn--primary btn--sm" type="button" data-share>${icon('share')} 分享</button>
        <button class="btn btn--ghost btn--sm" type="button" data-regenerate>${icon('refresh')} ${meta.action}</button>
        <button class="btn btn--ghost btn--sm" type="button" data-modify>${icon('edit')} 改条件</button>
      </div>

      ${model.analysis?.pairs?.length
        ? html`
            <div class="wr-analysis-strip">
              <span>${icon('network')} Epicure 真实搭配</span>
              ${model.analysis.pairs.slice(0, 3).map((pair) => html`<b>${pair.a} × ${pair.b}<small>${Number(pair.score).toFixed(2)}</small></b>`)}
            </div>
          `
        : ''}

      <section class="wr-section wr-section--ingredients">
        <div class="wr-section__head">
          <h3>食材与调味 <small data-serving-heading>${state.servings} 人份</small></h3>
          <button class="wr-text-btn" type="button" data-copy>${icon('copy')} 复制菜谱</button>
        </div>
        <ul class="wr-ingredients">
          ${recipe.ingredients.map((item, index) => html`
            <li>
              <span>${item.name}</span>
              <b data-amount="${item.amount}" data-unit="${item.unit || ''}" data-ingredient-index="${index}">${amountText(item.amount, item.unit, state.factor)}</b>
              ${item.optional ? html`<em>可选</em>` : ''}
            </li>
          `)}
          ${recipe.seasonings.length ? html`<li class="wr-ingredients__head">调味</li>` : ''}
          ${recipe.seasonings.map((item) => html`
            <li>
              <span>${item.name}</span>
              <b data-amount="${item.amount}" data-unit="${item.unit || ''}">${amountText(item.amount, item.unit, state.factor)}</b>
            </li>
          `)}
        </ul>
        ${recipe.substitutions.length
          ? html`<div class="wr-substitutions"><strong>可以替换</strong><ul>${recipe.substitutions.map((x) => html`<li>${x}</li>`)}</ul></div>`
          : ''}
      </section>

      <section class="wr-section wr-nutrition-section">
        <div class="wr-section__head"><h3>这道菜的营养 <small>生成后自动估算</small></h3></div>
        <div data-result-nutrition class="wr-nutrition-host">${loadingBlock(2).toString()}</div>
      </section>

      <section class="wr-section wr-section--steps">
        <div class="wr-section__head">
          <h3>做法 <small data-step-heading>共 ${recipe.steps.length} 步</small></h3>
          <span class="wr-progress-label">已完成 <b data-progress-label>0 / ${recipe.steps.length}</b></span>
        </div>
        <div class="wr-progress"><i data-progress-bar style="width:0%"></i></div>
        <div class="wr-step-nav" data-step-nav>
          <button class="btn btn--soft btn--sm" type="button" data-step-prev ${recipe.steps.length > 1 ? '' : 'disabled'}>上一步</button>
          <span data-step-now aria-live="polite">第 1 / ${recipe.steps.length} 步</span>
          <button class="btn btn--primary btn--sm" type="button" data-step-next ${recipe.steps.length > 1 ? '' : 'disabled'}>下一步</button>
        </div>
        <ol class="wr-steps">
          ${recipe.steps.map((step) => html`
            <li class="wr-step" data-step="${step.step}">
              <label class="wr-step__check"><input type="checkbox" data-step-check value="${step.step}" /><span>${step.step}</span></label>
              <div class="wr-step__body">
                <div class="wr-step__title"><h4>${step.title}</h4>${step.description.length > 80 ? html`<button class="wr-text-btn" type="button" data-step-open="${step.step}">展开</button>` : ''}</div>
                ${step.description ? html`<p>${step.description}</p>` : ''}
                <div class="wr-step__meta">
                  ${step.duration_minutes ? html`<span>${icon('clock')} ${step.duration_minutes} 分钟</span>` : ''}
                  ${step.heat_level ? html`<span>${icon('flame')} ${heatLabel(step.heat_level)}</span>` : ''}
                  <button class="wr-text-btn" type="button" data-step-focus="${step.step}">看这一步</button>
                </div>
                ${step.tips ? html`<p class="wr-step__tip">${icon('sparkles')} ${step.tips}</p>` : ''}
              </div>
            </li>
          `)}
        </ol>
      </section>

      ${recipe.common_mistakes.length
        ? html`<section class="wr-section wr-section--warn"><h3>容易翻车：原因与处理</h3><ul class="wr-tips">${recipe.common_mistakes.map((x) => html`<li>${x}</li>`)}</ul></section>`
        : ''}
      ${recipe.safety_notes.length
        ? html`<section class="wr-section"><h3>安全提醒</h3><ul class="wr-tips">${recipe.safety_notes.map((x) => html`<li>${x}</li>`)}</ul></section>`
        : ''}
      ${recipe.risk ? html`<section class="wr-section"><h3>失败点与补救</h3><p class="wr-note">${recipe.risk}</p></section>` : ''}

      <footer class="wr-footer">
        <div class="wr-footer__actions">
          <button class="btn btn--ghost btn--sm" type="button" data-copy>${icon('copy')} 复制</button>
          <button class="btn btn--ghost btn--sm" type="button" data-start>${icon('utensils')} 开始烹饪</button>
          <button class="btn btn--ghost btn--sm" type="button" data-recipe-back>${icon('arrowLeft')} 返回条件</button>
        </div>
        <p class="wr-credit">${model.source === 'recommendation' ? '推荐条件来自你刚才的选择；完整菜谱由现有菜谱生成接口展开。' : model.source === 'kitchen' ? '风味搭配来自 Epicure 实时计算；菜谱由 AI 根据真实搭配设计。' : '菜谱结构由服务端校验；时间、价格与营养均为估算。'}菜谱不是医疗或健康建议。</p>
      </footer>
    </article>
  `.toString();

  const article = qs('[data-result-article]', host);
  const nutritionHost = qs('[data-result-nutrition]', host);
  const mediaHost = qs('[data-result-media]', host);

  function heroTagText() {
    return recipe.cuisine_style
      || (model.source === 'recommendation' ? 'AI 为你寻味' : model.source === 'kitchen' ? 'AI 配方设计' : 'AI 原创菜谱');
  }

  function imageSourceLabel(source) {
    if (source === 'local' || source === 'library' || source === 'existing') return '成品图来自站内图库';
    if (source === 'search') return '成品图来自公开图片检索';
    return '';
  }

  function heroTagHtml() {
    return html`<span class="wr-hero__tag">${heroTagText()}</span>`;
  }

  function disconnectImageObserver() {
    try {
      state.imageObserver?.disconnect();
    } catch {
      /* 已断开 */
    }
    state.imageObserver = null;
  }

  function paintImagePending(message = '正在按菜名准备成品图…') {
    disconnectImageObserver();
    state.imageStatus = 'loading';
    mediaHost.innerHTML = html`
      <div class="wr-hero__empty is-loading" data-image-pending>
        ${icon('image')}
        <small>${message}</small>
      </div>
      ${heroTagHtml()}
    `.toString();
  }

  function paintImageFailure(message = '暂未找到匹配的成品图') {
    disconnectImageObserver();
    state.imageStatus = 'missing';
    state.imageError = message;
    mediaHost.innerHTML = html`
      <div class="wr-hero__empty" data-image-missing>
        ${icon('image')}
        <small>${message}</small>
        <button class="wr-hero__retry" type="button" data-image-retry>${icon('refresh')} 重新获取</button>
      </div>
      ${heroTagHtml()}
    `.toString();
    qs('[data-image-retry]', mediaHost)?.addEventListener('click', () => requestImage({ force: true }));
  }

  function watchImageFailure(url) {
    disconnectImageObserver();
    const img = qs('img', mediaHost);
    if (!img) return;
    const fail = () => {
      if (state.imageUrl !== url) return;
      paintImageFailure('成品图加载失败，可以重新获取');
    };
    img.addEventListener('error', fail);
    if (img.dataset.fsNative === '1') {
      state.imageObserver = new MutationObserver(() => {
        if (img.dataset.fsNativeState === 'failed' || img.classList.contains('is-placeholder')) fail();
      });
      state.imageObserver.observe(img, { attributes: true, attributeFilter: ['src', 'class', 'data-fs-native-state'] });
    }
  }

  function paintImage(url, { source = '', status = 'success' } = {}) {
    const value = String(url || '');
    disconnectImageObserver();
    state.imageUrl = value;
    state.imageSource = source || '';
    state.imageStatus = status;
    if (!value) {
      paintImageFailure();
      return;
    }
    mediaHost.innerHTML = html`
      ${image(value, recipe.dish_name, { name: recipe.dish_name, eager: true })}
      ${heroTagHtml()}
      ${source ? html`<small class="wr-hero__source">${imageSourceLabel(source)}</small>` : ''}
    `.toString();
    watchImageFailure(value);
  }

  function applyImageResult(result, { persist = true } = {}) {
    if (!result?.url) {
      paintImageFailure(result?.status === 'error' ? '成品图获取失败，可以重试' : '暂未找到匹配的成品图');
      return;
    }
    state.imageError = '';
    paintImage(result.url, { source: result.source || '', status: 'success' });
    if (persist) handlers.onImage?.(model, result);
  }

  async function requestImage({ force = false } = {}) {
    if (state.imageLoading || !host.isConnected) return;
    state.imageLoading = true;
    paintImagePending(force ? '正在重新获取成品图…' : '正在按菜名准备成品图…');
    try {
      const result = await loadRecipeImage({
        name: recipe.dish_name,
        data: force ? null : model.data,
        fallbackUrl: force ? '' : state.imageUrl || model.image?.url || '',
        fallbackName: model.recommendationItem?.name || '',
        ingredients: recipe.ingredients.map((item) => item.name),
        flavor: recipe.taste_profile.slice(0, 4),
        description: recipe.intro,
        force
      });
      if (!host.isConnected) return;
      applyImageResult(result);
    } catch (error) {
      if (!host.isConnected) return;
      paintImageFailure(error?.name === 'AbortError' ? '图片请求已中断' : '成品图获取失败，可以重试');
    } finally {
      state.imageLoading = false;
    }
  }

  function updateNutritionScale() {
    if (!state.nutrition) return;
    nutritionHost.innerHTML = nutritionHtml(state.nutrition, state.nutritionView, state.factor).toString();
    bindNutritionButtons();
  }

  function bindNutritionButtons() {
    nutritionHost.querySelectorAll('[data-nutrition-view]').forEach((button) => {
      button.addEventListener('click', () => {
        state.nutritionView = button.dataset.nutritionView;
        updateNutritionScale();
      });
    });
  }

  function paintNutritionLoading() {
    nutritionHost.innerHTML = html`
      <div class="wr-nutrition-loading" aria-live="polite">
        ${icon('leaf')}
        <div><strong>正在估算这道菜的营养</strong><p>生成后自动计算，不会挡住菜谱。</p></div>
        <span class="wr-mini-spinner" aria-hidden="true"></span>
      </div>
    `.toString();
  }

  function paintNutritionError(message) {
    nutritionHost.innerHTML = html`
      <div class="wr-nutrition-error">
        ${icon('alert')}
        <div><strong>营养估算暂时没有返回</strong><p>${message || '菜谱仍可正常查看、收藏和分享，可以稍后重试。'}</p></div>
        <button class="btn btn--ghost btn--xs" type="button" data-nutrition-retry>重试</button>
      </div>
    `.toString();
    qs('[data-nutrition-retry]', nutritionHost)?.addEventListener('click', startNutrition);
  }

  let nutritionPromise = null;
  async function loadNutritionNow() {
    try {
      const data = await fetchNutrition(
        nutritionPayload({
          name: recipe.dish_name,
          ingredients: [
            ...recipe.ingredients.map((x) => ({ name: x.name, amount: x.amount, unit: x.unit })),
            ...recipe.seasonings.map((x) => ({ name: x.name, amount: x.amount, unit: x.unit }))
          ],
          servings: recipe.servings,
          sourceModule: `workshop-${model.source}`
        })
      );
      if (!host.isConnected) return null;
      state.nutrition = data;
      state.nutritionError = '';
      updateNutritionScale();
      return data;
    } catch (error) {
      if (!host.isConnected) return null;
      state.nutritionError = error.message || '营养分析失败';
      paintNutritionError(state.nutritionError);
      return null;
    }
  }

  function startNutrition() {
    paintNutritionLoading();
    nutritionPromise = loadNutritionNow();
    return nutritionPromise;
  }

  function updateAmounts() {
    qs('[data-servings-label]', article).textContent = String(state.servings);
    qs('[data-serving-heading]', article).textContent = `${state.servings} 人份`;
    article.querySelectorAll('[data-amount]').forEach((node) => {
      node.textContent = amountText(node.dataset.amount, node.dataset.unit, state.factor);
    });
    if (state.nutrition && state.nutritionView === 'total') updateNutritionScale();
  }

  function syncSteps() {
    const total = recipe.steps.length;
    const doneCount = state.done.size;
    const progress = total ? Math.round((doneCount / total) * 100) : 0;
    qs('[data-progress-label]', article).textContent = `${doneCount} / ${total}`;
    qs('[data-progress-bar]', article).style.width = `${progress}%`;
    const now = qs('[data-step-now]', article);
    if (now) now.textContent = `第 ${state.currentStep + 1} / ${total} 步`;
    const prev = qs('[data-step-prev]', article);
    const next = qs('[data-step-next]', article);
    if (prev) prev.disabled = state.currentStep <= 0;
    if (next) next.disabled = state.currentStep >= total - 1;
    article.querySelectorAll('.wr-step').forEach((node, index) => {
      node.classList.toggle('is-current', index === state.currentStep);
      const stepId = node.dataset.step;
      node.classList.toggle('is-done', state.done.has(stepId));
      const checkbox = qs('[data-step-check]', node);
      if (checkbox) checkbox.checked = state.done.has(stepId);
    });
  }

  function focusStep(index, { scroll = true } = {}) {
    state.currentStep = Math.max(0, Math.min(recipe.steps.length - 1, index));
    syncSteps();
    if (scroll) {
      const node = article.querySelector(`.wr-step[data-step="${recipe.steps[state.currentStep]?.step}"]`);
      node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function toggleDone(stepId, checked) {
    if (checked) state.done.add(String(stepId));
    else state.done.delete(String(stepId));
    syncSteps();
  }

  function openStepView(index = state.currentStep) {
    const at = Math.max(0, Math.min(recipe.steps.length - 1, index));
    let current = at;
    const sheet = openSheet({
      title: '一步一步做',
      sub: recipe.dish_name,
      wide: true,
      content: html`<div data-step-view-host>${stepViewHtml(recipe, current)}</div>`,
      onMount(body, close) {
        const paint = () => {
          qs('[data-step-view-host]', body).innerHTML = stepViewHtml(recipe, current).toString();
          bind();
        };
        const bind = () => {
          qs('[data-step-prev]', body)?.addEventListener('click', () => {
            if (current > 0) {
              current -= 1;
              paint();
            }
          });
          qs('[data-step-next]', body)?.addEventListener('click', () => {
            if (current < recipe.steps.length - 1) {
              current += 1;
              paint();
            }
          });
          qs('[data-step-close]', body)?.addEventListener('click', close);
        };
        bind();
      }
    });
    sheet.root.querySelector('.sheet')?.classList.add('sheet--step-view');
    state.stepSheetCleanup = () => sheet.close();
  }

  function openShare() {
    const shareRecipe = shareRecipeOf(model);
    if (!shareRecipe) {
      toast('这份结果缺少可分享的食材或步骤', 'warn');
      return;
    }
    const nutritionWait = Promise.race([
      nutritionPromise || Promise.resolve(state.nutrition),
      new Promise((resolve) => window.setTimeout(() => resolve(state.nutrition), 6500))
    ]);
    const imageWait = state.imageUrl
      ? Promise.resolve(null)
      : state.imagePromise
        ? Promise.race([
            state.imagePromise.catch(() => null),
            new Promise((resolve) => window.setTimeout(() => resolve(null), 2200))
          ])
        : Promise.resolve(null);
    Promise.all([nutritionWait, imageWait]).then(([nutrition, image]) => {
      if (!host.isConnected) return;
      if (!state.imageUrl && image?.url) applyImageResult(image);
      const text = shareTextOf(model, nutrition || state.nutrition);
      const sheet = openSheet({
        title: '分享这道菜',
        sub: '菜名、食材、营养和步骤都已整理好',
        wide: true,
        content: html`
          ${shareCardHtml(model, nutrition || state.nutrition, state.imageUrl)}
          <div class="share-card-actions">
            <button class="btn btn--primary" type="button" data-share-publish>${icon('share')} 发布到社区</button>
            <button class="btn btn--ghost" type="button" data-share-copy>${icon('copy')} 复制分享文案</button>
          </div>
          <p class="share-card-hint">${icon('info')} ${state.imageUrl ? '发布时会带上完整菜谱、这份文案和当前成品图，也可以替换成实拍。' : '发布时会带上完整菜谱和这份文案；这次没有可用成品图，可在发布页补一张实拍。'}</p>
        `,
        onMount(body) {
          qs('[data-share-copy]', body)?.addEventListener('click', () => copyText(text));
          qs('[data-share-publish]', body)?.addEventListener('click', () => {
            setRecipeShareDraft({
              recipe: shareRecipe,
              source: ['kitchen', 'recommendation'].includes(model.source) ? model.source : 'recipe',
              shareText: text,
              imageUrl: state.imageUrl,
              nutrition: nutrition || state.nutrition || null
            });
            sheet.close();
            navigate('/community/new?share=recipe');
          });
        }
      });
      sheet.root.querySelector('.sheet')?.classList.add('sheet--share');
    });
  }

  async function hydrateImage() {
    if (!host.isConnected) return;
    if (state.imageUrl) {
      paintImage(state.imageUrl, { source: state.imageSource, status: 'success' });
      if (!model.record?.imageUrl) {
        handlers.onImage?.(model, { url: state.imageUrl, source: state.imageSource || '', status: 'success' });
      }
      return;
    }
    if (state.imagePromise) {
      paintImagePending();
      state.imageLoading = true;
      try {
        const result = await state.imagePromise;
        if (!host.isConnected) return;
        applyImageResult(result);
      } catch (error) {
        if (host.isConnected) {
          paintImageFailure(error?.name === 'AbortError' ? '图片请求已中断' : '成品图获取失败，可以重试');
        }
      } finally {
        state.imageLoading = false;
      }
      return;
    }
    await requestImage();
  }

  // 事件绑定
  article.querySelectorAll('[data-servings]').forEach((button) => {
    button.addEventListener('click', () => {
      state.servings = Math.min(12, Math.max(1, state.servings + Number(button.dataset.servings)));
      state.factor = state.servings / baseServings;
      updateAmounts();
    });
  });
  article.querySelectorAll('[data-step-check]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => toggleDone(checkbox.value, checkbox.checked));
  });
  qs('[data-step-prev]', article)?.addEventListener('click', () => focusStep(state.currentStep - 1));
  qs('[data-step-next]', article)?.addEventListener('click', () => focusStep(state.currentStep + 1));
  article.querySelectorAll('[data-step-open], [data-step-focus]').forEach((button) => {
    button.addEventListener('click', () => {
      const step = Number(button.dataset.stepOpen || button.dataset.stepFocus);
      const index = recipe.steps.findIndex((x) => x.step === step);
      openStepView(index >= 0 ? index : state.currentStep);
    });
  });
  qs('[data-start]', article)?.addEventListener('click', () => openStepView(0));
  qs('[data-copy]', article)?.addEventListener('click', () => copyText(recipeTextOf(model, state.nutrition)));
  article.querySelectorAll('[data-copy]').forEach((button) => {
    if (button === qs('[data-copy]', article)) return;
    button.addEventListener('click', () => copyText(recipeTextOf(model, state.nutrition)));
  });
  qs('[data-share]', article)?.addEventListener('click', openShare);
  qs('[data-save]', article)?.addEventListener('click', async () => {
    if (state.saved || typeof handlers.onSave !== 'function') return;
    const saved = await handlers.onSave(model, recipe, state.nutrition);
    if (saved) {
      state.saved = true;
      const button = qs('[data-save]', article);
      button.innerHTML = `${icon('heartFill')} <span>已收藏</span>`;
      button.classList.add('is-saved');
      toast('已收藏到本机', 'ok');
    }
  });
  qs('[data-regenerate]', article)?.addEventListener('click', () => handlers.onRegenerate?.(model));
  qs('[data-modify]', article)?.addEventListener('click', () => handlers.onModify?.(model));
  qs('[data-recipe-back]', article)?.addEventListener('click', () => handlers.onBack?.(model));
  syncSteps();
  startNutrition();
  hydrateImage();

  return {
    updateScale: updateAmounts,
    getNutrition: () => state.nutrition,
    destroy: () => {
      state.stepSheetCleanup?.();
      disconnectImageObserver();
    }
  };
}