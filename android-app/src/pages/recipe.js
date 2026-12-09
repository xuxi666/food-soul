import { mountNutrition, nutritionPayload } from '../components/nutrition.js';
import { api } from '../lib/api.js';
import {
  pushRecipeHistory,
  setRecipeShareDraft,
  updateRecipeHistory
} from '../lib/store.js';
import {
  contextFromQuery,
  normalizeRecipeContext,
  recipeContextIngredients,
  recipeContextNotes,
  toCommunityRecipe
} from '../lib/workshop-context.js';
import {
  copyText,
  difficultyLabel,
  html,
  icon,
  image,
  notice,
  qs,
  toast
} from '../lib/ui.js';
import { navigate } from '../router.js';

const DIFFICULTIES = [
  { id: 'easy', label: '简单' },
  { id: 'medium', label: '中等' },
  { id: 'hard', label: '进阶' }
];

const SOURCE_META = {
  recommendation: { label: '来自 AI推荐', eyebrow: 'FROM AI RECOMMENDATION' },
  kitchen: { label: '来自食材厨房', eyebrow: 'FROM INGREDIENT KITCHEN' },
  atlas: { label: '来自美食图鉴', eyebrow: 'FROM THE ATLAS' },
  history: { label: '来自我的菜谱', eyebrow: 'FROM MY RECIPES' },
  manual: { label: '手动输入', eyebrow: 'MANUAL RECIPE' }
};

function amountText(amount, unit, factor = 1) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount || ''}${unit || ''}`;
  const value = Math.round(n * factor * 10) / 10;
  return `${value}${unit || ''}`;
}

/** 把食材厨房的创作结果转成统一的菜谱结果结构；只做字段映射，不改原数据。 */
function kitchenResult(context) {
  const recipe = context?.createdRecipe;
  if (!recipe || !Array.isArray(recipe.ingredients) || !Array.isArray(recipe.steps)) return null;
  const steps = recipe.steps
    .map((step, index) => {
      const rawHeat = String(step?.heat || '').toLowerCase();
      return {
        step: Number(step?.step) || index + 1,
        title: String(step?.action || step?.title || `第 ${index + 1} 步`).slice(0, 80),
        description: String(step?.note || step?.tips || step?.description || '').slice(0, 400),
        duration_minutes: Number(step?.minutes) || 0,
        heat_level: /大火|high/.test(rawHeat)
          ? 'high'
          : /小火|low/.test(rawHeat)
            ? 'low'
            : /中火|medium/.test(rawHeat)
              ? 'medium'
              : '',
        tips: String(step?.tips || '').slice(0, 200)
      };
    })
    .filter((step) => step.title);
  if (!steps.length) return null;
  const totalMinutes = steps.reduce((sum, step) => sum + step.duration_minutes, 0);
  return {
    recipe: {
      dish_name: String(recipe.dish_name || context.name || 'AI 原创菜').slice(0, 30),
      intro: String(recipe.intro || context.description || '').slice(0, 300),
      servings: Number(recipe.servings) || Number(context.servings) || 2,
      difficulty: ['easy', 'medium', 'hard'].includes(recipe.difficulty) ? recipe.difficulty : 'medium',
      prep_time_minutes: Number(recipe.prep_time_minutes) || 0,
      cook_time_minutes: Number(recipe.cook_time_minutes) || totalMinutes || 0,
      taste_profile: Array.isArray(recipe.flavor_profile) ? recipe.flavor_profile.slice(0, 8) : [],
      ingredients: recipe.ingredients
        .map((item) => ({
          name: String(item?.name || '').slice(0, 30),
          amount: item?.amount || '',
          unit: String(item?.unit || '').slice(0, 8),
          optional: Boolean(item?.optional)
        }))
        .filter((item) => item.name)
        .slice(0, 30),
      seasonings: Array.isArray(recipe.seasonings)
        ? recipe.seasonings.slice(0, 20).map((item) => ({
            name: String(item?.name || '').slice(0, 30),
            amount: item?.amount || '',
            unit: String(item?.unit || '').slice(0, 8)
          }))
        : [],
      steps,
      substitutions: Array.isArray(recipe.substitutions) ? recipe.substitutions.slice(0, 8) : [],
      common_mistakes: Array.isArray(recipe.common_mistakes) ? recipe.common_mistakes.slice(0, 8) : [],
      safety_notes: Array.isArray(recipe.safety_notes) ? recipe.safety_notes.slice(0, 8) : [],
      sources: []
    },
    dataSource: 'kitchen',
    source: 'kitchen',
    model: String(recipe.model || '')
  };
}

function recipeText(recipe) {
  const lines = [`${recipe.dish_name}（${recipe.servings} 人份）`];
  lines.push(`准备 ${recipe.prep_time_minutes} 分钟 · 烹饪 ${recipe.cook_time_minutes} 分钟 · 难度 ${difficultyLabel(recipe.difficulty)}`);
  lines.push('', '食材');
  (recipe.ingredients || []).forEach((i) => lines.push(`· ${i.name} ${amountText(i.amount, i.unit)}${i.optional ? '（可选）' : ''}`));
  if ((recipe.seasonings || []).length) {
    lines.push('', '调味');
    recipe.seasonings.forEach((i) => lines.push(`· ${i.name} ${amountText(i.amount, i.unit)}`));
  }
  lines.push('', '步骤');
  (recipe.steps || []).forEach((step) => lines.push(`${step.step}. ${step.title}：${step.description}${step.tips ? `（${step.tips}）` : ''}`));
  if ((recipe.common_mistakes || []).length) {
    lines.push('', '容易翻车');
    recipe.common_mistakes.forEach((line) => lines.push(`· ${line}`));
  }
  lines.push('', '来自食有灵 FOOD SOUL · AI 生成菜谱，请结合实际情况判断。');
  return lines.join('\n');
}

function contextHtml(context) {
  if (!context || !context.name) return '';
  const meta = SOURCE_META[context.source] || SOURCE_META.manual;
  const bits = [];
  if (context.description) bits.push(context.description);
  if (context.recommendation?.matchReason) bits.push(`推荐理由：${context.recommendation.matchReason}`);
  if (context.recommendation?.conditions?.length) {
    bits.push(
      context.recommendation.conditions
        .map((item) =>
          typeof item === 'string'
            ? item
            : [item?.label, item?.value].filter(Boolean).join('：')
        )
        .filter(Boolean)
        .join(' · ')
    );
  }
  if (context.analysis?.pairs?.length) {
    bits.push(`Epicure 搭配：${context.analysis.pairs.slice(0, 5).map((pair) => `${pair.a}×${pair.b} ${Number(pair.score).toFixed(2)}`).join('、')}`);
  }
  if (context.requirements) bits.push(`补充要求：${context.requirements}`);
  const uniqueBits = [...new Set(bits)];
  return html`
    <div class="recipe-context">
      <div class="recipe-context__head">
        <span class="recipe-context__badge">${meta.label}</span>
        ${context.image ? html`<span class="recipe-context__thumb">${image(context.image, context.name)}</span>` : ''}
        <strong>${context.name}</strong>
        <button class="recipe-context__clear" type="button" data-recipe-clear-context>清除来源</button>
      </div>
      ${uniqueBits.length ? html`<p>${uniqueBits.join(' · ')}</p>` : html`<p>把这道菜带到菜谱制作里，继续补人数、口味和手边食材。</p>`}
    </div>
  `;
}

export default {
  title: '菜谱制作 · AI味想',
  tab: 'workshop',
  async mount(root, ctx) {
    const initialContext = normalizeRecipeContext({
      ...contextFromQuery(ctx.query),
      source: ctx.query.source === 'atlas' ? 'atlas' : ctx.query.source
    });
    const state = {
      data: null,
      loading: false,
      error: '',
      factor: 1,
      baseServings: 2,
      currentServings: initialContext.servings || 2,
      currentStep: 0,
      done: new Set(),
      dishId: initialContext.dishId || '',
      name: initialContext.name || '',
      context: initialContext,
      historyId: '',
      saved: false,
      lastPayload: null
    };

    root.innerHTML = html`
      ${ctx.embedded
        ? ''
        : html`
            <section class="recipe-hero">
              <span class="eyebrow">RECIPE, EXPLAINED</span>
              <h1>把一道菜，<br /><em>拆成能照做的步骤。</em></h1>
              <p>站内已有的菜优先使用图鉴资料；图鉴没有收录的菜会联网检索，并在页面上标明来源与核实状态。</p>
            </section>
          `}
      <div data-recipe-context class="recipe-context-host"></div>
      <form class="recipe-form card" data-recipe-form>
        <div class="recipe-form__row">
          <label class="field field--grow"><span class="field__label">菜名</span><input class="input" name="dishName" value="${state.name}" placeholder="例如：麻婆豆腐" maxlength="30" required /></label>
          <button class="btn btn--primary" type="submit">${icon('book')} 生成菜谱</button>
        </div>
        <div class="form-grid form-grid--four">
          <label class="field"><span class="field__label">人数</span><input class="input" type="number" name="servings" min="1" max="12" value="${state.currentServings}" /></label>
          <label class="field"><span class="field__label">难度</span><select class="select" name="difficulty">${DIFFICULTIES.map((x) => html`<option value="${x.id}">${x.label}</option>`)}</select></label>
          <label class="field"><span class="field__label">最长用时（分钟）</span><input class="input" type="number" name="maxMinutes" min="0" max="300" value="0" /></label>
          <label class="field"><span class="field__label">口味偏好</span><input class="input" name="taste" value="${initialContext.taste || ''}" placeholder="少辣、清淡…" maxlength="30" /></label>
        </div>
        <div class="form-grid">
          <label class="field"><span class="field__label">手边食材 <span class="field__hint">可选</span></span><input class="input" name="ingredients" value="${recipeContextIngredients(initialContext)}" placeholder="豆腐、豆瓣酱、花椒…" maxlength="200" /></label>
          <label class="field"><span class="field__label">备注 <span class="field__hint">可选</span></span><input class="input" name="notes" value="${initialContext.notes || ''}" placeholder="家里没有烤箱，孩子不吃辣…" maxlength="600" /></label>
        </div>
      </form>
      <div data-recipe-result class="recipe-result"></div>
    `;

    const form = qs('[data-recipe-form]', root);
    const result = qs('[data-recipe-result]', root);
    const contextHost = qs('[data-recipe-context]', root);

    function paintContext() {
      contextHost.innerHTML = contextHtml(state.context).toString();
      contextHost.hidden = !state.context?.name;
      contextHost.querySelector('[data-recipe-clear-context]')?.addEventListener('click', () => {
        state.context = normalizeRecipeContext({ name: state.name, source: 'manual' });
        state.dishId = '';
        paintContext();
        toast('已清除来源，继续手动制作', 'info');
      });
    }

    function applyContext(rawContext, { fill = true, scroll = false } = {}) {
      const context = normalizeRecipeContext(rawContext || {});
      state.context = context;
      state.name = context.name || state.name;
      state.dishId = context.dishId || '';
      if (fill) {
        form.elements.dishName.value = context.name || '';
        form.elements.servings.value = String(context.servings || 2);
        form.elements.ingredients.value = recipeContextIngredients(context);
        form.elements.taste.value = context.taste || '';
        if (context.notes) form.elements.notes.value = context.notes;
        state.currentServings = context.servings || 2;
      }
      paintContext();
      if (scroll) qs('[data-recipe-form]', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function formPayload() {
      const data = new FormData(form);
      const typedName = String(data.get('dishName') || '').trim();
      const context = state.context;
      const originalName = context.name;
      if (typedName && typedName !== originalName) {
        state.context = normalizeRecipeContext({ ...context, name: typedName, source: context.source || 'manual' });
        state.name = typedName;
        // 菜名被改掉后不能再把旧图鉴 id 发给服务端，否则会拿到另一道菜的资料。
        if (state.dishId) state.dishId = '';
      }
      const contextNotes = recipeContextNotes(state.context);
      const userNotes = String(data.get('notes') || '').trim();
      const servings = Number(data.get('servings')) || 2;
      const ingredientsText = String(data.get('ingredients') || '').trim() || recipeContextIngredients(state.context);
      const taste = String(data.get('taste') || '').trim() || state.context.taste || '';
      state.context = normalizeRecipeContext({
        ...state.context,
        name: typedName || state.context.name,
        servings,
        ingredients: ingredientsText.split(/[、,，\n]/).map((x) => x.trim()).filter(Boolean),
        taste,
        notes: userNotes
      });
      return {
        dishId: state.dishId,
        dishName: typedName,
        servings,
        difficulty: String(data.get('difficulty') || 'easy'),
        ingredients: ingredientsText,
        maxMinutes: Number(data.get('maxMinutes')) || 0,
        taste,
        notes: [userNotes, contextNotes].filter(Boolean).join('\n').slice(0, 600)
      };
    }

    function loadingHtml() {
      return html`
        <div class="recipe-loading">
          <div class="skeleton skeleton--media"></div>
          <div class="skeleton skeleton--text"><div class="skeleton-line"></div><div class="skeleton-line"></div><div class="skeleton-line is-short"></div></div>
          <p>正在查图鉴、核对资料并生成可执行步骤，通常需要 20–60 秒。</p>
        </div>
      `;
    }

    function failureHtml(payload) {
      const issues = Array.isArray(payload?.issues) ? payload.issues : [];
      const message = payload?.message || payload?.error || '没有返回可用菜谱。';
      return html`
        <div class="state-block state-block--error">
          <div class="state-block__icon">${icon('alert')}</div>
          <h3>这次没有生成菜谱</h3>
          <p>${message}</p>
          ${issues.length ? html`<ul class="issue-list">${issues.map((x) => html`<li>${x}</li>`)}</ul>` : ''}
          <div class="state-block__actions">
            <button class="btn btn--primary btn--sm" type="button" data-recipe-retry>再试一次</button>
            <a class="btn btn--ghost btn--sm" href="/profile/ai" data-nav>检查 AI 设置</a>
          </div>
        </div>
      `;
    }

    function sourceLabel(data) {
      const contextLabel = SOURCE_META[state.context?.source]?.label || '';
      const dataLabel =
        data.dataSource === 'library'
          ? '站内图鉴'
          : data.dataSource === 'ai-search'
            ? '联网检索 + AI 整理'
            : data.dataSource === 'kitchen'
              ? '食材厨房创作'
              : '模型知识（未联网核实）';
      return [contextLabel, dataLabel].filter(Boolean).join(' · ');
    }

    function currentRecord() {
      return {
        id: state.historyId || `recipe-${Date.now().toString(36)}`,
        at: Date.now(),
        context: state.context,
        data: state.data,
        saved: state.saved
      };
    }

    function syncSaveButton() {
      const button = qs('[data-recipe-save]', result);
      if (!button) return;
      button.classList.toggle('is-saved', state.saved);
      button.innerHTML = `${icon(state.saved ? 'heart' : 'book')} ${state.saved ? '已保存' : '保存菜谱'}`;
    }

    function renderRecipe(data, { persist = true, saved = false } = {}) {
      const recipe = data.recipe;
      state.data = data;
      state.factor = 1;
      state.baseServings = recipe.servings || 2;
      state.currentServings = recipe.servings || 2;
      state.currentStep = 0;
      state.done = new Set();
      state.saved = Boolean(saved);
      if (persist) {
        const record = { ...currentRecord(), saved: false, at: Date.now() };
        state.historyId = pushRecipeHistory(record)?.id || record.id;
        state.saved = false;
      }
      const sourceMeta = SOURCE_META[state.context?.source] || SOURCE_META.manual;
      result.innerHTML = html`
        <article class="recipe-card" data-recipe-card>
          ${state.context?.name
            ? html`<div class="recipe-result__origin"><span>${sourceMeta.label}</span><em>统一菜谱结果</em></div>`
            : ''}
          <header class="recipe-card__head">
            <div>
              <span class="eyebrow">${sourceLabel(data)}</span>
              <h2>${recipe.dish_name}</h2>
              <p>${(recipe.taste_profile || []).join(' · ') || '口味以实际调味为准'}</p>
            </div>
            <div class="recipe-card__actions">
              <button class="icon-button" type="button" data-recipe-copy aria-label="复制菜谱">${icon('copy')}</button>
              <button class="icon-button" type="button" data-recipe-reset aria-label="重置进度">${icon('refresh')}</button>
            </div>
          </header>
          ${data.image?.url ? html`<div class="recipe-card__hero">${image(data.image.url, recipe.dish_name, { name: recipe.dish_name, eager: true })}<small>${data.image.source || '配图来自公开检索'}</small></div>` : ''}
          <div class="recipe-meta">
            <span><small>准备</small><b>${recipe.prep_time_minutes} 分钟</b></span>
            <span><small>烹饪</small><b>${recipe.cook_time_minutes} 分钟</b></span>
            <span><small>难度</small><b>${difficultyLabel(recipe.difficulty)}</b></span>
            <span class="recipe-meta__servings"><small>份量</small><span class="stepper"><button type="button" data-servings="-1">−</button><b data-servings-label>${recipe.servings}</b><button type="button" data-servings="1">+</button></span></span>
          </div>

          ${notice(
            data.dataSource === 'kitchen'
              ? '这是食材厨房刚生成的原创结果，已带到菜谱制作；份量、保存和分享都按同一份菜谱处理。'
              : data.dataSource === 'library'
                ? '这道菜在站内图鉴中有档案，菜谱以档案资料为基础生成。'
                : data.dataSource === 'ai-search'
                  ? '图鉴未收录这道菜，已联网检索公开资料并由 AI 整理；请以实际食材和火候为准。'
                  : '联网检索没有完成，这份菜谱来自模型已有知识，未经外部资料核实；请谨慎参考。',
            data.dataSource === 'ai-knowledge' ? 'warn' : data.dataSource === 'library' ? 'ok' : 'info'
          )}

          <section class="recipe-section">
            <h3>食材 <span>${recipe.servings} 人份</span></h3>
            <ul class="recipe-ingredients">
              ${(recipe.ingredients || []).map((item) => html`<li><span>${item.name}</span><b data-amount="${item.amount}" data-unit="${item.unit || ''}">${amountText(item.amount, item.unit, state.factor)}</b>${item.optional ? html`<em>可选</em>` : ''}</li>`)}
              ${(recipe.seasonings || []).length ? html`<li class="recipe-ingredients__head">调味</li>` : ''}
              ${(recipe.seasonings || []).map((item) => html`<li><span>${item.name}</span><b data-amount="${item.amount}" data-unit="${item.unit || ''}">${amountText(item.amount, item.unit, state.factor)}</b></li>`)}
            </ul>
            ${(recipe.substitutions || []).length ? html`<div class="recipe-substitutions"><strong>可以替换</strong><ul>${recipe.substitutions.map((x) => html`<li>${x}</li>`)}</ul></div>` : ''}
          </section>

          <section class="recipe-section">
            <h3>步骤 <span class="recipe-progress-label">已完成 <b data-progress-label>0 / ${(recipe.steps || []).length}</b></span></h3>
            <div class="recipe-progress"><i data-progress-bar style="width:0%"></i></div>
            ${(recipe.steps || []).length > 1
              ? html`
                  <div class="recipe-step-nav" data-step-nav>
                    <button class="btn btn--soft btn--sm" type="button" data-step-prev>${icon('chevronRight')} 上一步</button>
                    <span class="recipe-step-nav__now" data-step-now aria-live="polite">第 1 / ${recipe.steps.length} 步</span>
                    <button class="btn btn--primary btn--sm" type="button" data-step-next>下一步 ${icon('chevronRight')}</button>
                  </div>
                `
              : ''}
            <ol class="recipe-steps">
              ${(recipe.steps || []).map(
                (step) => html`
                  <li class="recipe-step" data-step="${step.step}">
                    <label class="recipe-step__check"><input type="checkbox" data-step-check value="${step.step}" /><span>${step.step}</span></label>
                    <div class="recipe-step__body">
                      <h4>${step.title}</h4>
                      <p>${step.description}</p>
                      <div class="recipe-step__meta">
                        ${step.duration_minutes ? html`<span>${icon('clock')} ${step.duration_minutes} 分钟</span>` : ''}
                        ${step.heat_level ? html`<span>${icon('flame')} ${step.heat_level === 'high' ? '大火' : step.heat_level === 'low' ? '小火' : '中火'}</span>` : ''}
                      </div>
                      ${step.tips ? html`<p class="recipe-step__tip">${icon('sparkles')} ${step.tips}</p>` : ''}
                    </div>
                  </li>
                `
              )}
            </ol>
          </section>

          ${(recipe.common_mistakes || []).length
            ? html`<section class="recipe-section recipe-section--warn"><h3>容易翻车：原因与处理</h3><ul class="recipe-tips">${recipe.common_mistakes.map((x) => html`<li>${x}</li>`)}</ul></section>`
            : ''}
          ${(recipe.safety_notes || []).length
            ? html`<section class="recipe-section"><h3>安全提醒</h3><ul class="recipe-tips">${recipe.safety_notes.map((x) => html`<li>${x}</li>`)}</ul></section>`
            : ''}

          <section class="recipe-section"><h3>营养估算</h3><div data-recipe-nutrition></div></section>
          <div data-recipe-sources></div>
          <footer class="recipe-card__foot">
            <div class="recipe-card__foot-actions">
              <button class="btn btn--primary btn--sm ${state.saved ? 'is-saved' : ''}" type="button" data-recipe-save>${icon(state.saved ? 'heart' : 'book')} ${state.saved ? '已保存' : '保存菜谱'}</button>
              <button class="btn btn--soft btn--sm" type="button" data-recipe-share>${icon('share')} 分享菜谱</button>
              <button class="btn btn--ghost btn--sm" type="button" data-recipe-share-result>${icon('camera')} 分享成果</button>
              <button class="btn btn--ghost btn--sm" type="button" data-recipe-modify>${icon('edit')} 修改条件</button>
              <button class="btn btn--ghost btn--sm" type="button" data-recipe-regenerate>${icon('refresh')} 重新生成</button>
              <button class="btn btn--ghost btn--sm" type="button" data-recipe-startover>${icon('trash')} 清空重来</button>
            </div>
            <p class="recipe-credit">${data.source === 'ai' ? '由 AI 生成并校验结构；' : ''}价格、时间与营养均为估算。菜谱不是医疗或健康建议。</p>
          </footer>
        </article>
      `;

      bindResult(recipe, data);
      syncStepNav(recipe);
      mountNutrition(
        qs('[data-recipe-nutrition]', result),
        nutritionPayload({
          name: recipe.dish_name,
          ingredients: [
            ...(recipe.ingredients || []).map((x) => ({ name: x.name, amount: x.amount, unit: x.unit })),
            ...(recipe.seasonings || []).map((x) => ({ name: x.name, amount: x.amount, unit: x.unit }))
          ],
          servings: recipe.servings,
          sourceModule: 'recipe'
        }),
        { buttonLabel: '分析这份菜谱的营养' }
      );

      if (Array.isArray(data.sources) && data.sources.length) {
        qs('[data-recipe-sources]', result).innerHTML = html`
          <section class="recipe-section"><h3>资料来源</h3>
            <ul class="source-list">
              ${data.sources.slice(0, 6).map((source) => html`<li><a href="${source.url || '#'}" target="_blank" rel="noopener noreferrer">${source.title || source.url || '公开资料'}</a><span>${source.note || source.domain || ''}</span></li>`)}
            </ul>
          </section>
        `.toString();
      }
      syncSaveButton();
    }

    function bindResult(recipe, data) {
      qs('[data-recipe-copy]', result)?.addEventListener('click', () => copyText(recipeText(recipe)));
      qs('[data-recipe-reset]', result)?.addEventListener('click', () => {
        state.done.clear();
        state.currentStep = 0;
        result.querySelectorAll('[data-step-check]').forEach((x) => (x.checked = false));
        result.querySelectorAll('.recipe-step').forEach((node) => node.classList.remove('is-done'));
        updateProgress(recipe);
        syncStepNav(recipe);
      });
      result.querySelectorAll('[data-servings]').forEach((button) => {
        button.addEventListener('click', () => {
          const next = Math.min(12, Math.max(1, Number(state.currentServings) + Number(button.dataset.servings)));
          state.currentServings = next;
          state.factor = next / state.baseServings;
          qs('[data-servings-label]', result).textContent = String(next);
          result.querySelectorAll('[data-amount]').forEach((node) => {
            node.textContent = amountText(node.dataset.amount, node.dataset.unit, state.factor);
          });
          const heading = [...result.querySelectorAll('.recipe-section h3 span')].find((node) => /人份/.test(node.textContent));
          if (heading) heading.textContent = `${next} 人份`;
        });
      });
      result.querySelectorAll('[data-step-check]').forEach((checkbox) => {
        checkbox.addEventListener('change', () => {
          if (checkbox.checked) state.done.add(checkbox.value);
          else state.done.delete(checkbox.value);
          const stepNode = checkbox.closest('.recipe-step');
          stepNode?.classList.toggle('is-done', checkbox.checked);
          const index = [...result.querySelectorAll('.recipe-step')].indexOf(stepNode);
          if (index >= 0) state.currentStep = index;
          updateProgress(recipe);
          syncStepNav(recipe);
        });
      });
      result.querySelectorAll('.recipe-step').forEach((stepNode, index) => {
        stepNode.addEventListener('click', (event) => {
          if (event.target.closest('input, label, button, a')) return;
          state.currentStep = index;
          syncStepNav(recipe);
        });
      });
      qs('[data-step-prev]', result)?.addEventListener('click', () => {
        state.currentStep = Math.max(0, state.currentStep - 1);
        syncStepNav(recipe, { scroll: true });
      });
      qs('[data-step-next]', result)?.addEventListener('click', () => {
        state.currentStep = state.currentStep + 1;
        syncStepNav(recipe, { scroll: true });
      });
      qs('[data-recipe-retry]', result)?.addEventListener('click', () => generate());
      qs('[data-recipe-save]', result)?.addEventListener('click', () => {
        if (!state.data) return;
        state.saved = !state.saved;
        const record = { ...currentRecord(), saved: state.saved, at: Date.now() };
        if (state.historyId) updateRecipeHistory(state.historyId, { saved: state.saved, at: Date.now() });
        else state.historyId = pushRecipeHistory(record)?.id || '';
        syncSaveButton();
        toast(state.saved ? '已保存到本机「我的菜谱」' : '已取消保存，菜谱历史仍在本机', state.saved ? 'ok' : 'info');
      });
      qs('[data-recipe-share]', result)?.addEventListener('click', () => shareRecipe());
      qs('[data-recipe-share-result]', result)?.addEventListener('click', () => shareRecipe());
      qs('[data-recipe-modify]', result)?.addEventListener('click', () => {
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        requestAnimationFrame(() => form.elements.dishName?.focus());
      });
      qs('[data-recipe-regenerate]', result)?.addEventListener('click', () => generate());
      qs('[data-recipe-startover]', result)?.addEventListener('click', () => {
        if (state.loading || !window.confirm('清空当前菜谱和表单，重新开始？')) return;
        state.data = null;
        state.saved = false;
        state.historyId = '';
        state.dishId = '';
        state.done.clear();
        state.currentStep = 0;
        state.context = normalizeRecipeContext({ source: 'manual' });
        state.name = '';
        form.elements.dishName.value = '';
        form.elements.servings.value = '2';
        form.elements.difficulty.value = 'easy';
        form.elements.maxMinutes.value = '0';
        form.elements.taste.value = '';
        form.elements.ingredients.value = '';
        form.elements.notes.value = '';
        result.innerHTML = '';
        paintContext();
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        requestAnimationFrame(() => form.elements.dishName?.focus());
      });
    }

    function shareRecipe() {
      const draft = toCommunityRecipe(state.data);
      if (!draft) {
        toast('这份菜谱缺少可分享的食材或步骤', 'warn', 2600);
        return;
      }
      setRecipeShareDraft({ recipe: draft, source: 'recipe' });
      navigate('/community/new?share=recipe');
    }

    function updateProgress(recipe) {
      const total = (recipe.steps || []).length || 1;
      const percent = Math.round((state.done.size / total) * 100);
      qs('[data-progress-label]', result).textContent = `${state.done.size} / ${total}`;
      const bar = qs('[data-progress-bar]', result);
      if (bar) bar.style.width = `${percent}%`;
    }

    /** 当前步骤高亮 + 上一步/下一步，不改变服务端返回的步骤顺序。 */
    function syncStepNav(recipe, { scroll = false } = {}) {
      const steps = [...result.querySelectorAll('.recipe-step')];
      const total = steps.length || (recipe.steps || []).length;
      if (!total) return;
      state.currentStep = Math.max(0, Math.min(total - 1, Number(state.currentStep) || 0));
      steps.forEach((node, index) => {
        const current = index === state.currentStep;
        node.classList.toggle('is-current', current);
        if (current) node.setAttribute('aria-current', 'step');
        else node.removeAttribute('aria-current');
      });
      const now = qs('[data-step-now]', result);
      if (now) now.textContent = `第 ${state.currentStep + 1} / ${total} 步`;
      const prev = qs('[data-step-prev]', result);
      const next = qs('[data-step-next]', result);
      if (prev) prev.disabled = state.currentStep <= 0;
      if (next) next.disabled = state.currentStep >= total - 1;
      if (scroll) steps[state.currentStep]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    async function generate() {
      if (state.loading) return;
      const payload = formPayload();
      if (!payload.dishName && !payload.dishId) {
        toast('先填一个菜名', 'err');
        qs('input[name="dishName"]', form)?.focus();
        return;
      }
      state.lastPayload = payload;
      state.loading = true;
      state.saved = false;
      state.historyId = '';
      result.innerHTML = loadingHtml().toString();
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
      try {
        const data = await api.recipe(payload);
        if (!data.recipe) {
          result.innerHTML = failureHtml(data).toString();
          return;
        }
        renderRecipe(data);
      } catch (error) {
        result.innerHTML = failureHtml({ message: error.message || '菜谱生成失败，请稍后再试。' }).toString();
      } finally {
        state.loading = false;
      }
    }

    // 统一入口：从推荐/厨房/图鉴/历史带过来的上下文，不重填用户已输入的表单。
    function onRecipeOpen(event) {
      if (!root.isConnected || !event.detail) return;
      const incoming = normalizeRecipeContext(event.detail);
      const sameDish = incoming.name && incoming.name === state.context.name;
      if (!sameDish) {
        state.data = null;
        state.historyId = '';
        state.saved = false;
        result.innerHTML = '';
      }
      applyContext(incoming, { fill: !sameDish, scroll: true });
      const created = incoming.createdRecipe ? kitchenResult(incoming) : null;
      if (created) renderRecipe(created, { persist: !sameDish });
    }

    function onRecipeHistory(event) {
      if (!root.isConnected || !event.detail?.data?.recipe) return;
      const record = event.detail;
      state.context = normalizeRecipeContext(record.context || { name: record.data.recipe.dish_name, source: 'history' });
      state.historyId = record.id || '';
      state.saved = Boolean(record.saved);
      applyContext(state.context, { fill: true, scroll: false });
      renderRecipe(record.data, { persist: false, saved: state.saved });
      result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    window.addEventListener('foodsoul:recipe-open', onRecipeOpen);
    window.addEventListener('foodsoul:recipe-history', onRecipeHistory);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      state.name = qs('input[name="dishName"]', form).value.trim();
      generate();
    });

    paintContext();
    if (state.dishId || state.name) {
      // 从菜品详情或推荐进入时，自动带出菜名，但不自动消耗一次生成。
      if (state.dishId) {
        try {
          const dish = await api.dish(state.dishId);
          if (dish?.dish?.name) {
            form.elements.dishName.value = dish.dish.name;
            state.name = dish.dish.name;
            state.context = normalizeRecipeContext({
              ...state.context,
              name: dish.dish.name,
              description: state.context.description || dish.dish.intro || dish.dish.description || '',
              image: state.context.image || dish.dish.image || dish.dish.imageUrl || ''
            });
            paintContext();
          }
        } catch {
          /* 保留用户可编辑的菜名 */
        }
      }
    }
  }
};