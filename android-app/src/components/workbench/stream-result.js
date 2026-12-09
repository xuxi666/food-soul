import { nutritionHtml } from '../nutrition.js';
import { difficultyLabel, html, icon, image } from '../../lib/ui.js';

const SOURCE_META = {
  recommendation: { label: 'AI推荐', eyebrow: 'AI RECOMMENDATION', tone: 'recommend', heroTag: 'AI 为你寻味' },
  kitchen: { label: 'AI配方设计', eyebrow: 'EPICURE RECIPE DESIGN', tone: 'kitchen', heroTag: 'AI 配方设计' },
  recipe: { label: '菜谱制作', eyebrow: 'RECIPE STUDIO', tone: 'recipe', heroTag: 'AI 原创菜谱' }
};

function safeText(value, max = 400) {
  return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function amountText(item) {
  if (item?.pending) return '待展开';
  if (item?.amount === null || item?.amount === undefined || item?.amount === '') return '适量';
  const number = Number(item.amount);
  if (!Number.isFinite(number)) return `${item.amount}${item.unit || ''}`;
  return `${Math.round(number * 10) / 10}${item.unit || ''}`;
}

/**
 * 生成中的成果页：只显示已经真实到达的内容，不预填菜名、理由、食材或营养。
 * 完成后由 workshop 用原有 mountRecipeResult 接管操作区，视觉结构保持一致。
 */
export function mountStreamResult(host, { source = 'recommendation', onCancel, onRetry } = {}) {
  if (!host) return null;
  const meta = SOURCE_META[source] || SOURCE_META.recommendation;
  const kitchen = source === 'kitchen';
  const state = {
    disposed: false,
    dishName: '',
    imageStarted: false,
    briefCopy: '',
    analysisUsed: false,
    ingredients: new Set(),
    steps: new Set(),
    flavors: new Set(),
    completed: false,
    imageUrl: ''
  };

  host.innerHTML = html`
    <article class="wr-result wr-result--stream" data-stream-article>
      <div class="wr-result__origin">
        <span class="wr-source-badge wr-source-badge--${meta.tone}">${meta.label}</span>
        <span class="wr-stream-status" data-stream-status aria-live="polite">
          <span class="wr-mini-spinner" aria-hidden="true"></span>
          <b data-stream-status-label>正在连接生成服务</b>
        </span>
      </div>

      <header class="wr-hero wr-hero--stream${source === 'recipe' ? ' wr-hero--recipe' : ''}">
        <div class="wr-hero__media" data-stream-media>
          <div class="wr-stream-media-placeholder" data-stream-media-placeholder>
            ${icon('image')}
            <small>菜品图会随菜名一起准备</small>
          </div>
        </div>
        <div class="wr-hero__copy">
          <span class="eyebrow" data-stream-eyebrow>${meta.eyebrow}</span>
          <h2 class="wr-stream-name is-waiting" data-stream-name>正在想菜名…</h2>
          <p class="wr-intro" data-stream-intro hidden></p>
          <div class="wr-flavor-row" data-stream-flavor hidden></div>
          <p class="wr-reason" data-stream-reason hidden>${icon('sparkles')} <span></span></p>
        </div>
      </header>

      <div class="wr-meta" data-stream-meta hidden>
        <span><small data-stream-meta-label="prep">${kitchen ? '准备' : '预计用时'}</small><b data-stream-meta-value="prep">—</b></span>
        <span><small data-stream-meta-label="cook">${kitchen ? '烹饪' : '难度'}</small><b data-stream-meta-value="cook">—</b></span>
        <span><small data-stream-meta-label="difficulty">${kitchen ? '难度' : '预计花费'}</small><b data-stream-meta-value="difficulty">—</b></span>
        <span><small data-stream-meta-label="servings">份量</small><b data-stream-meta-value="servings">—</b></span>
      </div>

      <div class="wr-conditions" data-stream-conditions hidden></div>

      <section class="wr-rec-brief" data-stream-brief hidden>
        <div class="wr-rec-brief__head">
          <span class="eyebrow">${kitchen ? 'AI配方设计思路' : 'AI推荐给你的'}</span>
          <p data-stream-brief-copy hidden></p>
        </div>
        <div class="wr-rec-brief__grid" data-stream-brief-grid></div>
      </section>

      <div class="wr-analysis-strip" data-stream-analysis hidden>
        <span>${icon('network')} Epicure 真实搭配</span>
        <span class="wr-stream-analysis-copy" data-stream-analysis-copy></span>
      </div>

      <section class="wr-section wr-section--ingredients" data-stream-ingredients hidden>
        <div class="wr-section__head">
          <h3>食材与用量 <small data-stream-ingredient-count>0 项</small></h3>
        </div>
        <ul class="wr-ingredients" data-stream-ingredient-list></ul>
      </section>

      <section class="wr-section wr-section--steps" data-stream-steps hidden>
        <div class="wr-section__head">
          <h3>做法 <small data-stream-step-count>0 步</small></h3>
        </div>
        <ol class="wr-steps" data-stream-step-list></ol>
      </section>

      <section class="wr-section wr-nutrition-section" data-stream-nutrition hidden>
        <div class="wr-section__head"><h3>这道菜的营养 <small>数据可用后展示</small></h3></div>
        <div data-stream-nutrition-host class="wr-nutrition-host"></div>
      </section>

      <div class="wr-stream-error" data-stream-error hidden>
        ${icon('alert')}
        <div><strong data-stream-error-title>生成中断</strong><p data-stream-error-copy></p></div>
        <button class="btn btn--ghost btn--xs" type="button" data-stream-retry>重试</button>
      </div>

      <div class="wr-stream-footer" data-stream-footer>
        <span data-stream-hint>正在生成，已经出现的内容可以先阅读。</span>
        <button class="btn btn--ghost btn--xs" type="button" data-stream-cancel>取消生成</button>
      </div>
    </article>
  `.toString();

  const article = host.querySelector('[data-stream-article]');
  const media = host.querySelector('[data-stream-media]');
  const status = host.querySelector('[data-stream-status]');
  const statusLabel = host.querySelector('[data-stream-status-label]');
  const nameNode = host.querySelector('[data-stream-name]');
  const eyebrow = host.querySelector('[data-stream-eyebrow]');
  const introNode = host.querySelector('[data-stream-intro]');
  const flavorNode = host.querySelector('[data-stream-flavor]');
  const reasonNode = host.querySelector('[data-stream-reason]');
  const reasonCopy = reasonNode?.querySelector('span');
  const metaNode = host.querySelector('[data-stream-meta]');
  const conditions = host.querySelector('[data-stream-conditions]');
  const brief = host.querySelector('[data-stream-brief]');
  const briefCopy = host.querySelector('[data-stream-brief-copy]');
  const briefGrid = host.querySelector('[data-stream-brief-grid]');
  const analysis = host.querySelector('[data-stream-analysis]');
  const analysisCopy = host.querySelector('[data-stream-analysis-copy]');
  const ingredients = host.querySelector('[data-stream-ingredients]');
  const ingredientList = host.querySelector('[data-stream-ingredient-list]');
  const ingredientCount = host.querySelector('[data-stream-ingredient-count]');
  const steps = host.querySelector('[data-stream-steps]');
  const stepList = host.querySelector('[data-stream-step-list]');
  const stepCount = host.querySelector('[data-stream-step-count]');
  const nutrition = host.querySelector('[data-stream-nutrition]');
  const nutritionHost = host.querySelector('[data-stream-nutrition-host]');
  const errorBox = host.querySelector('[data-stream-error]');
  const errorTitle = host.querySelector('[data-stream-error-title]');
  const errorCopy = host.querySelector('[data-stream-error-copy]');
  const hint = host.querySelector('[data-stream-hint]');
  const cancel = host.querySelector('[data-stream-cancel]');
  const retry = host.querySelector('[data-stream-retry]');

  cancel?.addEventListener('click', () => onCancel?.());
  retry?.addEventListener('click', () => onRetry?.());

  function reveal(node) {
    if (!node) return;
    node.hidden = false;
    node.classList.remove('is-entering');
    // 下一帧再加动画，避免首次插入时被浏览器合并。
    requestAnimationFrame(() => node.classList.add('is-entering'));
  }

  function setStatus(label, { tone = 'working', detail = '' } = {}) {
    if (state.disposed || !statusLabel) return;
    statusLabel.textContent = safeText(label, 60);
    status.classList.toggle('is-done', tone === 'done');
    status.classList.toggle('is-error', tone === 'error');
    if (detail) hint.textContent = safeText(detail, 140);
  }

  function setDishName(value) {
    const name = safeText(value, 32);
    if (!name || state.dishName === name) return;
    state.dishName = name;
    nameNode.textContent = name;
    nameNode.classList.remove('is-waiting');
    nameNode.classList.add('is-entering');
    setStatus('菜名已确定，正在准备成品图和菜谱内容', { detail: `已经确定「${name}」，成品图会在找到后立即显示。` });
  }

  function setEyebrow(value) {
    const text = safeText(value, 40);
    if (text) eyebrow.textContent = text;
  }

  function setReason(value) {
    const text = safeText(value, 400);
    if (!text || !reasonCopy) return;
    reasonCopy.textContent = text;
    reveal(reasonNode);
  }

  function setIntro(value) {
    const text = safeText(value, 400);
    if (!text) return;
    introNode.textContent = text;
    reveal(introNode);
  }

  function addFlavor(value) {
    const text = safeText(value, 20);
    if (!text || state.flavors.has(text)) return;
    state.flavors.add(text);
    const chip = document.createElement('span');
    chip.textContent = text;
    chip.className = 'is-entering';
    flavorNode.append(chip);
    reveal(flavorNode);
  }

  function setMeta(next = {}) {
    const values = {
      prep: next.prep || next.cookingTime || '',
      cook: next.cook || (next.difficulty ? difficultyLabel(next.difficulty) : ''),
      difficulty: next.difficultyText || next.cost || '',
      servings: next.servings ? `${next.servings} 人份` : ''
    };
    let has = false;
    Object.entries(values).forEach(([key, value]) => {
      const node = host.querySelector(`[data-stream-meta-value="${key}"]`);
      if (!node) return;
      if (value) {
        node.textContent = value;
        has = true;
      }
    });
    if (has) reveal(metaNode);
  }

  function setConditions(list = []) {
    if (!Array.isArray(list) || !list.length) return;
    conditions.innerHTML = list
      .filter((item) => item?.value)
      .map((item) => html`<span class="wr-condition-chip"><small>${item.label || ''}</small>${item.value}</span>`)
      .join('');
    reveal(conditions);
  }

  function setBrief({ copy = '', facts = [] } = {}) {
    if (copy) {
      state.briefCopy = safeText(copy, 300);
      briefCopy.textContent = state.briefCopy;
      briefCopy.hidden = false;
    }
    if (Array.isArray(facts) && facts.length) {
      briefGrid.innerHTML = facts
        .filter((fact) => fact?.value)
        .map((fact) => html`<span><small>${fact.label}</small><b>${fact.value}</b></span>`)
        .join('');
    }
    if (copy || briefGrid.innerHTML.trim()) reveal(brief);
  }

  function setAnalysis({ used = false, pairs = [] } = {}, { pending = false } = {}) {
    if (pending) {
      analysisCopy.textContent = '正在核对食材之间的真实搭配关系…';
      reveal(analysis);
      analysis.classList.add('is-pending');
      return;
    }
    analysis.classList.remove('is-pending');
    state.analysisUsed = Boolean(used && Array.isArray(pairs) && pairs.length);
    if (!state.analysisUsed) {
      analysisCopy.textContent = '本次没有取得 Epicure 的真实搭配结果，页面不会展示推测分数。';
      reveal(analysis);
      return;
    }
    analysisCopy.innerHTML = pairs
      .slice(0, 4)
      .map((pair) => html`<b>${pair.a} × ${pair.b}<small>${Number(pair.score).toFixed(2)}</small></b>`)
      .join('');
    reveal(analysis);
  }

  function addIngredient(item) {
    if (!item?.name) return;
    const key = `${item.name}:${item.amount ?? ''}:${item.unit || ''}`;
    if (state.ingredients.has(key)) return;
    state.ingredients.add(key);
    const li = document.createElement('li');
    li.className = 'is-entering';
    li.innerHTML = html`<span>${item.name}${item.role === 'aux' ? html`<em>辅助</em>` : ''}</span><b>${amountText(item)}</b>`.toString();
    ingredientList.append(li);
    ingredientCount.textContent = `${state.ingredients.size} 项`;
    reveal(ingredients);
  }

  function addStep(step) {
    if (!step?.action) return;
    const number = Math.max(1, Number(step.step) || state.steps.size + 1);
    const key = String(number);
    if (state.steps.has(key)) return;
    state.steps.add(key);
    const li = document.createElement('li');
    li.className = 'wr-step is-entering';
    li.dataset.streamStep = key;
    li.innerHTML = html`
      <div class="wr-step__body">
        <div class="wr-step__title"><h4><span class="wr-step__num">${String(number).padStart(2, '0')}</span>第 ${number} 步</h4></div>
        <p>${safeText(step.action, 300)}</p>
        <div class="wr-step__meta">
          ${step.minutes ? html`<span>${icon('clock')} ${Number(step.minutes)} 分钟</span>` : ''}
          ${step.heat ? html`<span>${icon('flame')} ${safeText(step.heat, 20)}</span>` : ''}
        </div>
        ${step.note ? html`<p class="wr-step__tip">${icon('sparkles')} ${safeText(step.note, 160)}</p>` : ''}
      </div>
    `.toString();
    stepList.append(li);
    stepCount.textContent = `${state.steps.size} 步`;
    reveal(steps);
  }

  function showNutritionLoading() {
    nutrition.hidden = false;
    nutritionHost.innerHTML = html`
      <div class="wr-nutrition-loading" aria-live="polite">
        ${icon('leaf')}
        <div><strong>正在估算这道菜的营养</strong><p>营养数据可用后才会显示具体数字。</p></div>
        <span class="wr-mini-spinner" aria-hidden="true"></span>
      </div>
    `.toString();
  }

  function setNutrition(data) {
    if (!data) return;
    nutrition.hidden = false;
    nutritionHost.innerHTML = nutritionHtml(data, 'serving', 1).toString();
    nutritionHost.querySelectorAll('[data-nutrition-view]').forEach((button) => {
      button.addEventListener('click', () => {
        const view = button.dataset.nutritionView;
        nutritionHost.innerHTML = nutritionHtml(data, view, 1).toString();
        setNutrition(data);
      });
    });
  }

  function setNutritionError(message) {
    nutrition.hidden = false;
    nutritionHost.innerHTML = html`
      <div class="wr-nutrition-error">
        ${icon('alert')}
        <div><strong>营养估算暂时没有返回</strong><p>${message || '已经生成的菜谱仍可阅读，可以稍后重试。'}</p></div>
      </div>
    `.toString();
  }

  function setImage(url, sourceLabel = '') {
    state.imageUrl = url || '';
    state.imageStarted = true;
    const tag = html`<span class="wr-hero__tag">${meta.heroTag || 'AI 为你寻味'}</span>`;
    if (url) {
      media.innerHTML = html`${image(url, state.dishName || '菜品图', { name: state.dishName || '中国菜', eager: true })}${tag}`.toString();
      if (sourceLabel) {
        const label = document.createElement('small');
        label.className = 'wr-hero__source';
        label.textContent = sourceLabel;
        media.append(label);
      }
    } else {
      media.innerHTML = html`${image('', state.dishName || '中国菜', { name: state.dishName || '中国菜', eager: true })}${tag}`.toString();
    }
  }

  function setImagePending() {
    state.imageStarted = true;
    media.innerHTML = html`
      <div class="wr-stream-media-placeholder" data-stream-media-placeholder>
        ${icon('image')}
        <small>正在按菜名准备配图…</small>
      </div>
    `.toString();
  }

  function finish() {
    state.completed = true;
    setStatus('生成完成', { tone: 'done', detail: '所有模块都已按实际生成顺序到达。' });
    cancel.hidden = true;
    hint.textContent = '生成完成，正在整理操作入口…';
  }

  function fail(message, { stage = '' } = {}) {
    setStatus('生成中断', { tone: 'error', detail: message });
    errorTitle.textContent = stage ? `${stage}失败` : '生成中断';
    errorCopy.textContent = message || '生成没有完成；已经出现的内容会保留，可以重试。';
    errorBox.hidden = false;
    cancel.hidden = true;
    hint.textContent = '已保留生成中的内容，重试不会覆盖已经完成的部分。';
  }

  function destroy() {
    state.disposed = true;
  }

  return {
    article,
    state,
    setStatus,
    setDishName,
    setEyebrow,
    setReason,
    setIntro,
    addFlavor,
    setMeta,
    setConditions,
    setBrief,
    setAnalysis,
    addIngredient,
    addStep,
    showNutritionLoading,
    setNutrition,
    setNutritionError,
    setImage,
    setImagePending,
    complete: finish,
    fail,
    destroy,
    hasDish: () => Boolean(state.dishName)
  };
}