import { mountNutrition, nutritionPayload } from '../components/nutrition.js';
import { api } from '../lib/api.js';
import {
  copyText,
  difficultyLabel,
  html,
  icon,
  image,
  notice,
  pageHeader,
  qs,
  toast
} from '../lib/ui.js';

const DIFFICULTIES = [
  { id: 'easy', label: '简单' },
  { id: 'medium', label: '中等' },
  { id: 'hard', label: '进阶' }
];

function amountText(amount, unit, factor = 1) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return `${amount || ''}${unit || ''}`;
  const value = Math.round(n * factor * 10) / 10;
  return `${value}${unit || ''}`;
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

export default {
  title: '菜谱 · 食有灵',
  tab: 'kitchen',
  async mount(root, ctx) {
    const state = {
      data: null,
      loading: false,
      error: '',
      factor: 1,
      baseServings: 2,
      done: new Set(),
      dishId: ctx.query.dishId || '',
      name: ctx.query.name || ''
    };

    root.innerHTML = html`
      ${pageHeader({ title: '菜谱', sub: '从食材到步骤，讲清楚', back: true })}
      <section class="recipe-hero">
        <span class="eyebrow">RECIPE, EXPLAINED</span>
        <h1>把一道菜，<br /><em>拆成能照做的步骤。</em></h1>
        <p>站内已有的菜优先使用图鉴资料；图鉴没有收录的菜会联网检索，并在页面上标明来源与核实状态。</p>
      </section>
      <form class="recipe-form card" data-recipe-form>
        <div class="recipe-form__row">
          <label class="field field--grow"><span class="field__label">菜名</span><input class="input" name="dishName" value="${state.name}" placeholder="例如：麻婆豆腐" maxlength="30" required /></label>
          <button class="btn btn--primary" type="submit">${icon('book')} 生成菜谱</button>
        </div>
        <div class="form-grid form-grid--four">
          <label class="field"><span class="field__label">人数</span><input class="input" type="number" name="servings" min="1" max="12" value="${ctx.query.servings || 2}" /></label>
          <label class="field"><span class="field__label">难度</span><select class="select" name="difficulty">${DIFFICULTIES.map((x) => html`<option value="${x.id}">${x.label}</option>`)}</select></label>
          <label class="field"><span class="field__label">最长用时（分钟）</span><input class="input" type="number" name="maxMinutes" min="0" max="300" value="0" /></label>
          <label class="field"><span class="field__label">口味偏好</span><input class="input" name="taste" placeholder="少辣、清淡…" maxlength="30" /></label>
        </div>
        <div class="form-grid">
          <label class="field"><span class="field__label">手边食材 <span class="field__hint">可选</span></span><input class="input" name="ingredients" placeholder="豆腐、豆瓣酱、花椒…" maxlength="200" /></label>
          <label class="field"><span class="field__label">备注 <span class="field__hint">可选</span></span><input class="input" name="notes" placeholder="家里没有烤箱，孩子不吃辣…" maxlength="600" /></label>
        </div>
      </form>
      <div data-recipe-result class="recipe-result"></div>
    `;

    const form = qs('[data-recipe-form]', root);
    const result = qs('[data-recipe-result]', root);

    function formPayload() {
      const data = new FormData(form);
      return {
        dishId: state.dishId,
        dishName: String(data.get('dishName') || '').trim(),
        servings: Number(data.get('servings')) || 2,
        difficulty: String(data.get('difficulty') || 'easy'),
        ingredients: String(data.get('ingredients') || ''),
        maxMinutes: Number(data.get('maxMinutes')) || 0,
        taste: String(data.get('taste') || ''),
        notes: String(data.get('notes') || '')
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

    function renderRecipe(data) {
      const recipe = data.recipe;
      state.data = data;
      state.factor = 1;
      state.baseServings = recipe.servings || 2;
      state.currentServings = recipe.servings || 2;
      state.done = new Set();
      const sourceLabel =
        data.dataSource === 'library' ? '站内图鉴' : data.dataSource === 'ai-search' ? '联网检索 + AI 整理' : '模型知识（未联网核实）';
      const sourceTone = data.dataSource === 'ai-knowledge' ? 'warn' : data.dataSource === 'library' ? 'ok' : 'info';
      result.innerHTML = html`
        <article class="recipe-card" data-recipe-card>
          <header class="recipe-card__head">
            <div>
              <span class="eyebrow">${sourceLabel}</span>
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
            data.dataSource === 'library'
              ? '这道菜在站内图鉴中有档案，菜谱以档案资料为基础生成。'
              : data.dataSource === 'ai-search'
                ? '图鉴未收录这道菜，已联网检索公开资料并由 AI 整理；请以实际食材和火候为准。'
                : '联网检索没有完成，这份菜谱来自模型已有知识，未经外部资料核实；请谨慎参考。',
            sourceTone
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
            <h3>步骤 <span data-progress-label>0 / ${(recipe.steps || []).length}</span></h3>
            <div class="recipe-progress"><i data-progress-bar style="width:0%"></i></div>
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
            ? html`<section class="recipe-section recipe-section--warn"><h3>容易翻车</h3><ul class="recipe-tips">${recipe.common_mistakes.map((x) => html`<li>${x}</li>`)}</ul></section>`
            : ''}
          ${(recipe.safety_notes || []).length
            ? html`<section class="recipe-section"><h3>安全提醒</h3><ul class="recipe-tips">${recipe.safety_notes.map((x) => html`<li>${x}</li>`)}</ul></section>`
            : ''}

          <section class="recipe-section"><h3>营养估算</h3><div data-recipe-nutrition></div></section>
          <div data-recipe-sources></div>
          <p class="recipe-credit">${data.source === 'ai' ? '由 AI 生成并校验结构；' : ''}价格、时间与营养均为估算。菜谱不是医疗或健康建议。</p>
        </article>
      `;

      bindResult(recipe, data);
      mountNutrition(qs('[data-recipe-nutrition]', result), nutritionPayload({
        name: recipe.dish_name,
        ingredients: [
          ...(recipe.ingredients || []).map((x) => ({ name: x.name, amount: x.amount, unit: x.unit })),
          ...(recipe.seasonings || []).map((x) => ({ name: x.name, amount: x.amount, unit: x.unit }))
        ],
        servings: recipe.servings,
        sourceModule: 'recipe'
      }), { buttonLabel: '分析这份菜谱的营养' });

      if (Array.isArray(data.sources) && data.sources.length) {
        qs('[data-recipe-sources]', result).innerHTML = html`
          <section class="recipe-section"><h3>资料来源</h3>
            <ul class="source-list">
              ${data.sources.slice(0, 6).map((source) => html`<li><a href="${source.url || '#'}" target="_blank" rel="noopener noreferrer">${source.title || source.url || '公开资料'}</a><span>${source.note || source.domain || ''}</span></li>`)}
            </ul>
          </section>
        `.toString();
      }
    }

    function bindResult(recipe, data) {
      qs('[data-recipe-copy]', result)?.addEventListener('click', () => copyText(recipeText(recipe)));
      qs('[data-recipe-reset]', result)?.addEventListener('click', () => {
        state.done.clear();
        result.querySelectorAll('[data-step-check]').forEach((x) => (x.checked = false));
        updateProgress(recipe);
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
          checkbox.closest('.recipe-step')?.classList.toggle('is-done', checkbox.checked);
          updateProgress(recipe);
        });
      });
      qs('[data-recipe-retry]', result)?.addEventListener('click', () => result.scrollIntoView({ behavior: 'smooth' }));
      void data;
    }

    function updateProgress(recipe) {
      const total = (recipe.steps || []).length || 1;
      const percent = Math.round((state.done.size / total) * 100);
      qs('[data-progress-label]', result).textContent = `${state.done.size} / ${total}`;
      const bar = qs('[data-progress-bar]', result);
      if (bar) bar.style.width = `${percent}%`;
    }

    async function generate() {
      if (state.loading) return;
      const payload = formPayload();
      if (!payload.dishName && !payload.dishId) {
        toast('先填一个菜名', 'err');
        qs('input[name="dishName"]', form)?.focus();
        return;
      }
      state.loading = true;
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

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      state.name = qs('input[name="dishName"]', form).value.trim();
      state.dishId = '';
      generate();
    });

    if (state.dishId || state.name) {
      // 从菜品详情或推荐进入时，自动带出菜名，但不自动消耗一次生成。
      if (state.dishId) {
        try {
          const dish = await api.dish(state.dishId);
          if (dish?.dish?.name) qs('input[name="dishName"]', form).value = dish.dish.name;
        } catch {
          /* 保留用户可编辑的菜名 */
        }
      }
    }
  }
};