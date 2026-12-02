import { BUDGETS, CUISINE_BY_ID, DIETS, DIFFICULTY_LABEL, MOODS, PEOPLE, QUICK_STARTS, SCENES, TASTES, TASTE_BY_ID, TIMES } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { currentUser, listRecommendationHistory, pushRecommendationHistory } from '../lib/store.js';
import { debounce, html, icon, image, openSheet, pageHeader, qs, toast } from '../lib/ui.js';
import { recommendationRecipeContext } from '../lib/workshop-context.js';

const DIFFICULTIES = [
  { id: '', label: '不限' },
  { id: 'easy', label: '简单快手' },
  { id: 'medium', label: '中等难度' },
  { id: 'hard', label: '愿意挑战' }
];
const METHODS = ['炒', '炖', '煮', '蒸', '炸', '烤', '煎', '焖', '凉拌'];
const TUNE_ACTIONS = [
  { id: 'mood', label: '更符合我的心情' },
  { id: 'budget', label: '预算再低一点' },
  { id: 'flavor', label: '换一种口味' },
  { id: 'simple', label: '希望做法更简单' },
  { id: 'new', label: '想吃点新鲜的' }
];

function makeState() {
  return {
    mood: new Set(),
    flavors: new Set(),
    budget: '',
    people: '',
    scene: '',
    time: '',
    difficulty: '',
    methods: new Set(),
    diets: new Set(),
    excludedText: '',
    freeText: '',
    refine: ''
  };
}

function splitExcluded(text) {
  return [...new Set(String(text || '').split(/[、,，;；\n]+/).map((x) => x.trim().slice(0, 12)).filter(Boolean))].slice(0, 20);
}

function applyQuick(state, id) {
  const next = makeState();
  const preset = QUICK_STARTS.find((x) => x.id === id);
  if (preset?.id === 'spicy') {
    next.flavors = new Set(['mala', 'xiangla']);
    next.scene = 'friends';
  } else if (preset?.id === 'warm') {
    next.mood = new Set(['tired']);
    next.flavors = new Set(['qingxian', 'xianxian']);
    next.time = '60';
  } else if (preset?.id === 'quick') {
    next.time = '30';
    next.difficulty = 'easy';
    next.scene = 'solo';
  } else if (preset?.id === 'light') {
    next.mood = new Set(['heal']);
    next.flavors = new Set(['qingxian']);
    next.diets = new Set(['lowoil']);
  } else if (preset?.id === 'new') {
    next.mood = new Set(['new']);
    next.budget = '50to100';
  }
  return next;
}

function chips(list, selected, group, { labelKey = 'label', valueKey = 'id', className = '' } = {}) {
  return list.map(
    (item) => html`<button class="chip ${selected.has(item[valueKey]) ? 'is-on' : ''} ${className}" type="button" data-multi="${group}" data-value="${item[valueKey]}">
      ${item.icon ? html`<span class="chip__mark">${item.icon}</span>` : ''}${item[labelKey]}
    </button>`
  );
}

function formHtml(state) {
  return html`
    <div class="rec-form">
      <section class="rec-block">
        <div class="rec-block__head"><span class="eyebrow">01</span><div><h2>此刻的心情</h2><p>可以多选，让推荐更贴近你现在</p></div></div>
        <div class="chip-row">${chips(MOODS, state.mood, 'mood', { labelKey: 'label', className: 'chip--mood' })}</div>
      </section>

      <section class="rec-block">
        <div class="rec-block__head"><span class="eyebrow">02</span><div><h2>想吃的味道</h2><p>不选也可以，交给 AI 判断</p></div></div>
        <div class="chip-row">${chips(TASTES, state.flavors, 'flavors', { labelKey: 'name' })}</div>
      </section>

      <section class="rec-block">
        <div class="rec-block__head"><span class="eyebrow">03</span><div><h2>这顿饭的条件</h2><p>硬性条件会被认真核对</p></div></div>
        <div class="form-grid">
          <label class="field"><span class="field__label">预算</span>
            <select class="select" data-single="budget">
              <option value="">不限预算</option>
              ${BUDGETS.map((x) => html`<option value="${x.id}" ${state.budget === x.id ? 'selected' : ''}>${x.label}</option>`)}
            </select>
          </label>
          <label class="field"><span class="field__label">人数</span>
            <select class="select" data-single="people">
              ${PEOPLE.map((x) => html`<option value="${x.id}" ${state.people === x.id ? 'selected' : ''}>${x.label}</option>`)}
            </select>
          </label>
          <label class="field"><span class="field__label">场景</span>
            <select class="select" data-single="scene">
              ${SCENES.map((x) => html`<option value="${x.id}" ${state.scene === x.id ? 'selected' : ''}>${x.label}</option>`)}
            </select>
          </label>
          <label class="field"><span class="field__label">时间</span>
            <select class="select" data-single="time">
              ${TIMES.map((x) => html`<option value="${x.id}" ${state.time === x.id ? 'selected' : ''}>${x.label}</option>`)}
            </select>
          </label>
        </div>
        <label class="field"><span class="field__label">难度</span>
          <div class="segmented segmented--full">
            ${DIFFICULTIES.map((x) => html`<button class="segmented__btn ${state.difficulty === x.id ? 'is-on' : ''}" type="button" data-difficulty="${x.id}">${x.label}</button>`)}
          </div>
        </label>
      </section>

      <section class="rec-block">
        <div class="rec-block__head"><span class="eyebrow">04</span><div><h2>做法与饮食偏好</h2><p>可以多选；不选表示都行</p></div></div>
        <div class="rec-subhead">偏好做法</div>
        <div class="chip-row">${METHODS.map((method) => html`<button class="chip ${state.methods.has(method) ? 'is-on' : ''}" type="button" data-multi="methods" data-value="${method}">${method}</button>`)}</div>
        <div class="rec-subhead">饮食限制</div>
        <div class="chip-row">${DIETS.map((diet) => html`<button class="chip ${state.diets.has(diet.id) ? 'is-on' : ''}" type="button" data-multi="diets" data-value="${diet.id}">${diet.label}</button>`)}</div>
      </section>

      <section class="rec-block">
        <div class="rec-block__head"><span class="eyebrow">05</span><div><h2>还有别的要求吗</h2><p>忌口、想吃的食材、特别的心情都可以写</p></div></div>
        <label class="field"><span class="field__label">不吃的食材或忌口 <span class="field__hint">用顿号或逗号分隔</span></span>
          <input class="input" name="excluded" value="${state.excludedText}" placeholder="例如：香菜、花生、太辣的" maxlength="120" data-excluded />
        </label>
        <label class="field"><span class="field__label">补充描述 <span class="field__hint">最多 300 字</span></span>
          <textarea class="textarea" name="freeText" maxlength="300" rows="3" placeholder="例如：想用冰箱里的番茄和鸡蛋，二十分钟内搞定，不要太油。" data-free-text>${state.freeText}</textarea>
        </label>
      </section>

      <div class="rec-submit">
        <button class="btn btn--primary btn--wide" type="button" data-generate>${icon('sparkles')} 为我寻味</button>
        <p>AI 会独立构思 5 道菜，不读图鉴库；价格与时间会明确标为估算。通常需要 20–60 秒。</p>
      </div>
    </div>
  `;
}

function ingredientNames(item) {
  return (Array.isArray(item?.ingredients) ? item.ingredients : [])
    .map((x) => (typeof x === 'string' ? x : x.name || x.cn || x.ingredient || ''))
    .filter(Boolean)
    .slice(0, 8);
}

function costLabel(item) {
  if (!item?.estimatedCost) return '';
  if (typeof item.estimatedCost === 'string') return item.estimatedCost;
  return item.estimatedCost.label || (item.estimatedCost.status === 'unavailable' ? '价格待确认' : '');
}

function timeLabel(item) {
  if (Number(item?.timeMinutes) > 0 && item?.timeStatus !== 'unconfirmed') return `约 ${item.timeMinutes} 分钟`;
  const raw = String(item?.cookingTime || '').trim();
  return raw && !/待确认|不确定|无法/.test(raw) ? raw : '时长待确认';
}

function recChatHref(item) {
  // AI 推荐菜不在图鉴库，用 ai_dish 话题模式；只带对话需要的字段，
  // 不伪造 dishId，也不把推荐结果写进菜品库。
  const context = {
    name: String(item.name || '').slice(0, 32),
    description: String(item.description || '').slice(0, 300),
    flavor: Array.isArray(item.flavor) ? item.flavor.slice(0, 8) : [],
    ingredients: ingredientNames(item).slice(0, 12),
    cookingMethod: Array.isArray(item.cookingMethod) ? item.cookingMethod.join(' / ') : String(item.cookingMethod || '').slice(0, 40),
    cookingTime: timeLabel(item),
    difficulty: DIFFICULTY_LABEL[item.difficulty] || item.difficulty || '',
    matchReason: String(item.matchReason || '').slice(0, 300)
  };
  const prompt = `我想做「${item.name}」，请告诉我需要哪些食材、具体步骤和关键火候。`;
  return `/chat?aiDish=${encodeURIComponent(JSON.stringify(context))}&prompt=${encodeURIComponent(prompt)}`;
}

function recCard(item, index, { top = false } = {}) {
  const flavors = item?.flavor || item?.tasteNames || [];
  const costs = costLabel(item);
  return html`
    <article class="rec-result-card ${top ? 'rec-result-card--top' : ''}" data-rec="${item.aiDishId || item.dishId || item.name}" data-rec-name="${item.name || ''}">
      <div class="rec-result-card__media" data-rec-media>
        ${item.image || item.imageUrl
          ? image(item.image || item.imageUrl, `${item.name} 配图`, { name: item.name, className: 'rec-result-card__img', eager: top })
          : html`<div class="rec-result-card__media-empty">${icon('image')}<span>正在寻找配图…</span></div>`}
      </div>
      <header class="rec-result-card__head">
        <span class="rec-result-card__rank">${top ? '首推' : String(index).padStart(2, '0')}</span>
        <div><h3>${item.name}</h3><p>${flavors.join(' · ') || 'AI 原创构思'}</p></div>
        ${item.confidence ? html`<span class="tag tag--sage">匹配 ${item.confidence}</span>` : ''}
      </header>
      <p class="rec-result-card__desc">${item.description || ''}</p>
      <p class="rec-result-card__reason">${icon('sparkles')} ${item.matchReason || ''}</p>
      ${ingredientNames(item).length ? html`<div class="rec-result-card__ingredients">${ingredientNames(item).map((x) => html`<span>${x}</span>`)}</div>` : ''}
      <div class="rec-result-card__meta">
        <span>${icon('clock')}${timeLabel(item)}</span>
        ${item.cookingMethod ? html`<span>${icon('chef')}${Array.isArray(item.cookingMethod) ? item.cookingMethod.join(' / ') : item.cookingMethod}</span>` : ''}
        ${costs ? html`<span>${icon('utensils')}${costs}</span>` : ''}
        ${item.difficulty ? html`<span>${icon('flame')}${DIFFICULTY_LABEL[item.difficulty] || item.difficulty}</span>` : ''}
      </div>
      <footer class="rec-result-card__foot">
        <button type="button" class="rec-dislike" data-dislike>不喜欢</button>
        <button type="button" class="rec-detail" data-rec-detail>${icon('info')} 详情</button>
        <button type="button" class="btn btn--ghost btn--xs" data-rec-wishlist data-wishlist-name="${item.name}">${icon('plus')} 加入清单</button>
        <a class="btn btn--soft btn--xs" href="${recChatHref(item)}" data-nav>${icon('chat')} 问 AI</a>
        <button class="btn btn--primary btn--xs" type="button" data-rec-recipe data-recipe-name="${item.name}">${icon('book')} 制作菜谱</button>
      </footer>
    </article>
  `;
}

function resultHtml(data) {
  const top = data?.topPick;
  const list = Array.isArray(data?.recommendations) ? data.recommendations : [];
  const all = [top, ...list].filter(Boolean);
  if (!all.length) return '';
  return html`
    <section class="rec-result" data-rec-result>
      <div class="rec-result__head">
        <div>
          <span class="eyebrow">CURATED FOR YOU</span>
          <h2>这一桌，<em>先从这里看。</em></h2>
          <p>${data.summary || 'AI 按你的条件独立构思了这些菜。'}</p>
        </div>
        <button class="icon-button" type="button" data-rec-refresh aria-label="换一批">${icon('refresh')}</button>
      </div>
      ${Array.isArray(data.usedConditions) && data.usedConditions.length
        ? html`<div class="rec-conditions">${data.usedConditions.map((chip) => html`<span><small>${chip.label}</small>${chip.value}</span>`)}</div>`
        : ''}
      <div class="rec-result__list">
        ${top ? recCard(top, 1, { top: true }) : ''}
        ${list.map((item, index) => recCard(item, index + 2))}
      </div>
      <div class="rec-tune">
        <span>想调整方向？</span>
        ${TUNE_ACTIONS.map((action) => html`<button class="chip" type="button" data-tune="${action.id}">${action.label}</button>`)}
      </div>
      <p class="rec-footnote">${icon('info')} 推荐由当前模型独立构思，可能包含站内未收录的菜；价格、时间、难度均为估算，不构成营养或健康建议。</p>
    </section>
  `;
}

export default {
  title: 'AI推荐 · 食有灵',
  tab: 'recommend',
  async mount(root, ctx) {
    const state = makeState();
    let lastData = null;
    let batchIndex = 0;
    let busy = false;
    let disliked = new Set();
    let loadingTimer = 0;

    if (ctx.query.quick) Object.assign(state, applyQuick(state, ctx.query.quick));
    if (ctx.query.cuisine && CUISINE_BY_ID[ctx.query.cuisine]) {
      state.freeText = `想吃${CUISINE_BY_ID[ctx.query.cuisine].name}的菜。`;
    }
    if (ctx.query.taste && TASTE_BY_ID[ctx.query.taste]) {
      state.flavors.add(ctx.query.taste);
    }

    root.innerHTML = html`
      ${ctx.embedded
        ? html`
            <section class="rec-quick rec-quick--embedded" aria-label="推荐快捷起点">
              <div class="rec-quick__head"><span class="eyebrow">QUICK START</span><span>不知道从哪开始？先选一个起点</span></div>
              <div class="rec-quick">
                ${QUICK_STARTS.map((item) => html`<button class="quick-inline ${ctx.query.quick === item.id ? 'is-on' : ''}" type="button" data-quick="${item.id}"><strong>${item.title}</strong><span>${item.desc}</span></button>`)}
              </div>
            </section>
          `
        : html`
            ${pageHeader({ title: 'AI推荐', sub: '把这一顿想清楚', back: false, actions: html`<button class="icon-button" type="button" data-rec-history aria-label="推荐历史">${icon('clock')}</button><a class="icon-button" href="/chat" data-nav aria-label="对话">${icon('chat')}</a>` })}
            <section class="rec-hero">
              <span class="eyebrow">CULINARY INTELLIGENCE</span>
              <h1>说出你的条件，<br /><em>让味道自己靠近。</em></h1>
              <p>不是从菜单里硬挑一道，而是让 AI 根据预算、时间、人数、心情和忌口独立构思一桌菜。</p>
              <div class="rec-quick">
                ${QUICK_STARTS.map((item) => html`<button class="quick-inline ${ctx.query.quick === item.id ? 'is-on' : ''}" type="button" data-quick="${item.id}"><strong>${item.title}</strong><span>${item.desc}</span></button>`)}
              </div>
            </section>
          `}
      <div data-rec-form>${formHtml(state)}</div>
      <div data-rec-output class="rec-output"></div>
    `;

    const formHost = qs('[data-rec-form]', root);
    const output = qs('[data-rec-output]', root);

    function bindForm() {
      formHost.querySelectorAll('[data-multi]').forEach((button) => {
        button.addEventListener('click', () => {
          const group = button.dataset.multi;
          const value = button.dataset.value;
          if (!(state[group] instanceof Set)) return;
          if (state[group].has(value)) state[group].delete(value);
          else state[group].add(value);
          button.classList.toggle('is-on', state[group].has(value));
        });
      });
      formHost.querySelectorAll('[data-single]').forEach((select) => {
        select.addEventListener('change', () => {
          state[select.dataset.single] = select.value;
        });
      });
      formHost.querySelectorAll('[data-difficulty]').forEach((button) => {
        button.addEventListener('click', () => {
          state.difficulty = button.dataset.difficulty;
          formHost.querySelectorAll('[data-difficulty]').forEach((x) => x.classList.toggle('is-on', x === button));
        });
      });
      formHost.querySelector('[data-excluded]')?.addEventListener('input', (event) => {
        state.excludedText = event.target.value;
      });
      formHost.querySelector('[data-free-text]')?.addEventListener('input', (event) => {
        state.freeText = event.target.value;
      });
      formHost.querySelector('[data-generate]')?.addEventListener('click', () => generate('generate'));
    }

    function paintForm() {
      formHost.innerHTML = formHtml(state).toString();
      bindForm();
    }

    function payload({ withExclusions = false } = {}) {
      return {
        mood: [...state.mood],
        flavors: [...state.flavors],
        budget: state.budget,
        peopleCount: state.people,
        diningScenario: state.scene,
        timeLimit: state.time,
        difficulty: state.difficulty,
        cookingMethods: [...state.methods],
        dietaryRestrictions: [...state.diets],
        excludedIngredients: splitExcluded(state.excludedText),
        freeText: state.freeText.trim(),
        excludedDishIds: withExclusions ? [...disliked] : [],
        excludedDishNames: withExclusions && lastData ? [lastData.topPick, ...(lastData.recommendations || [])].filter(Boolean).map((x) => x.name) : [],
        batchIndex,
        refine: state.refine
      };
    }

    function recipeConditions() {
      const parts = [];
      if (state.mood.size) parts.push({ label: '心情', value: [...state.mood].map((id) => MOODS.find((x) => x.id === id)?.label || id).join('、') });
      if (state.flavors.size) parts.push({ label: '口味', value: [...state.flavors].map((id) => TASTE_BY_ID[id]?.name || id).join('、') });
      if (state.budget) parts.push({ label: '预算', value: BUDGETS.find((x) => x.id === state.budget)?.label || state.budget });
      if (state.people) parts.push({ label: '人数', value: PEOPLE.find((x) => x.id === state.people)?.label || state.people });
      if (state.scene) parts.push({ label: '场景', value: SCENES.find((x) => x.id === state.scene)?.label || state.scene });
      if (state.time) parts.push({ label: '时间', value: TIMES.find((x) => x.id === state.time)?.label || state.time });
      if (state.difficulty) parts.push({ label: '难度', value: DIFFICULTIES.find((x) => x.id === state.difficulty)?.label || state.difficulty });
      return parts;
    }

    function recipeContextFor(item) {
      return recommendationRecipeContext(item, {
        freeText: state.freeText.trim(),
        summary: lastData?.summary || '',
        usedConditions: recipeConditions()
      });
    }

    function openRecipeFor(item) {
      const context = recipeContextFor(item);
      if (ctx.workshop?.openRecipe) ctx.workshop.openRecipe(context);
      else window.dispatchEvent(new CustomEvent('foodsoul:workshop-recipe', { detail: context }));
    }

    function addToWishlist(item) {
      if (!item?.name) return;
      window.dispatchEvent(
        new CustomEvent('foodsoul:workshop-wishlist', {
          detail: {
            name: item.name,
            description: item.description || item.matchReason || '',
            image: item.image || item.imageUrl || '',
            source: 'recommendation'
          }
        })
      );
    }

    function restoreResult(data) {
      if (!data) return;
      lastData = data;
      disliked = new Set();
      output.innerHTML = resultHtml(data).toString();
      bindResult();
      hydrateImages(data);
      output.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function loadingHtml() {
      return html`
        <div class="rec-loading">
          <div class="rec-loading__orb"><span></span><span></span><b>✦</b></div>
          <span class="eyebrow">CURATING FOR YOU</span>
          <h2>正在为你寻味</h2>
          <p data-loading-status>正在理解你的条件…</p>
          <div class="rec-loading__bar"><i></i></div>
          <p class="rec-loading__note">AI 通常需要 20–60 秒。它会认真核对预算、时间与忌口；条件太苛刻时会少推荐，而不是硬凑。</p>
        </div>
      `;
    }

    function setBusy(value) {
      busy = value;
      formHost.querySelectorAll('button, input, textarea, select').forEach((node) => {
        if (node.matches('[data-rec-refresh], [data-tune], [data-dislike], [data-nav]')) return;
        node.disabled = value;
      });
      output.querySelectorAll('[data-rec-refresh], [data-tune], [data-dislike]').forEach((node) => {
        node.disabled = value;
      });
    }

    async function generate(action = 'generate', tuneText = '') {
      if (busy) return;
      const hasClues =
        state.mood.size ||
        state.flavors.size ||
        state.budget ||
        state.people ||
        state.scene ||
        state.time ||
        state.difficulty ||
        state.methods.size ||
        state.diets.size ||
        state.excludedText.trim() ||
        state.freeText.trim();
      if (action === 'generate' && !hasClues) {
        toast('先选一个心情、口味、条件，或写一句想吃的', 'err', 2600);
        formHost.querySelector('[data-generate]')?.focus();
        return;
      }
      state.refine = tuneText;
      if (action === 'refresh') batchIndex += 1;
      else batchIndex = 0;
      setBusy(true);
      output.innerHTML = loadingHtml().toString();
      output.scrollIntoView({ behavior: 'smooth', block: 'start' });
      let elapsed = 0;
      const status = qs('[data-loading-status]', output);
      loadingTimer = window.setInterval(() => {
        elapsed += 1000;
        if (!status) return;
        status.textContent =
          elapsed < 4000 ? '正在理解你的条件…' : elapsed < 10000 ? '正在核对预算、时间与忌口…' : elapsed < 22000 ? '正在构思具体菜品与理由…' : '还在核对最后几道候选…';
      }, 1000);
      try {
        const fn = action === 'refresh' ? api.recommendations.refresh : api.recommendations.generate;
        const data = await fn(payload({ withExclusions: action === 'refresh' }));
        lastData = data;
        disliked = new Set();
        output.innerHTML = resultHtml(data).toString();
        pushRecommendationHistory({ id: data.recommendationId || `local-${Date.now()}`, at: Date.now(), query: payload(), result: data });
        bindResult();
        hydrateImages(data);
        toast(action === 'refresh' ? '换了一批' : '这一桌已经备好', 'ok');
      } catch (error) {
        const needsAuth = error.status === 401 || error.status === 403;
        const needsClues = error.status === 400;
        output.innerHTML = html`
          <div class="state-block state-block--error">
            <div class="state-block__icon">${icon('alert')}</div>
            <h3>${needsClues ? '还需要一点线索' : '这次没有寻到合适的菜'}</h3>
            <p>${error.message || 'AI 暂时没有响应。'}</p>
            ${needsClues ? html`<p class="state-block__hint">选一个心情、口味、预算或写一句想吃的，再试一次。</p>` : ''}
            ${needsAuth ? html`<p class="state-block__hint">如果还没有登录或配置模型，请先到「我的 → AI 设置」完成配置。APP 与网页共用同一个账号和模型配置。</p>` : ''}
            <button class="btn btn--primary btn--sm" type="button" data-rec-retry>再试一次</button>
            ${needsAuth ? html`<a class="btn btn--ghost btn--sm" href="/profile/ai" data-nav>去配置 AI</a>` : ''}
          </div>
        `.toString();
        qs('[data-rec-retry]', output)?.addEventListener('click', () => generate(action, tuneText));
      } finally {
        clearInterval(loadingTimer);
        setBusy(false);
      }
    }

    async function hydrateImages(data) {
      const items = [data?.topPick, ...(Array.isArray(data?.recommendations) ? data.recommendations : [])].filter(Boolean);
      await Promise.allSettled(
        items.map(async (item) => {
          if (!item?.name) return;
          const card = [...output.querySelectorAll('[data-rec-media]')].find(
            (node) => node.closest('[data-rec]')?.dataset.recName === item.name && !node.querySelector('img')
          );
          if (!card) return;
          card.innerHTML = html`<div class="rec-result-card__media-empty">${icon('image')}<span>正在寻找配图…</span></div>`.toString();
          try {
            const res = await api.recommendations.image(item);
            if (!card.isConnected) return;
            const url = res?.imageUrl || res?.image || '';
            card.innerHTML = url
              ? image(url, `${item.name} 配图`, { name: item.name, className: 'rec-result-card__img' }).toString()
              : html`<div class="rec-result-card__media-empty">${icon('image')}<span>暂无配图</span></div>`.toString();
          } catch {
            if (card.isConnected) {
              card.innerHTML = html`<div class="rec-result-card__media-empty">${icon('image')}<span>配图暂不可用</span></div>`.toString();
            }
          }
        })
      );
    }

    function openDishDetail(item) {
      if (!item) return;
      const flavors = item.flavor || item.tasteNames || [];
      const costs = costLabel(item);
      openSheet({
        title: item.name || '推荐菜品',
        sub: 'AI 独立构思 · 不在图鉴库',
        content: html`
          <div class="rec-dish-detail">
            ${item.description ? html`<p class="rec-dish-detail__intro">${item.description}</p>` : ''}
            ${item.matchReason ? html`<p class="rec-dish-detail__reason">${icon('sparkles')} ${item.matchReason}</p>` : ''}
            <div class="rec-dish-detail__meta">
              <span>${icon('clock')}${timeLabel(item)}</span>
              ${item.cookingMethod ? html`<span>${icon('chef')}${Array.isArray(item.cookingMethod) ? item.cookingMethod.join(' / ') : item.cookingMethod}</span>` : ''}
              ${costs ? html`<span>${icon('utensils')}${costs}</span>` : ''}
              ${item.difficulty ? html`<span>${icon('flame')}${DIFFICULTY_LABEL[item.difficulty] || item.difficulty}</span>` : ''}
            </div>
            ${flavors.length ? html`<div class="rec-dish-detail__block"><h4>风味</h4><div class="chip-row">${flavors.map((flavor) => html`<span class="tag">${flavor}</span>`)}</div></div>` : ''}
            ${ingredientNames(item).length ? html`<div class="rec-dish-detail__block"><h4>主要食材</h4><div class="chip-row">${ingredientNames(item).map((name) => html`<span class="tag">${name}</span>`)}</div></div>` : ''}
            <p class="rec-footnote">${icon('info')} 价格、时间、难度为估算；菜名和做法由当前模型生成，可能不在站内图鉴中。</p>
            <div class="rec-dish-detail__actions">
              <a class="btn btn--soft btn--sm" href="${recChatHref(item)}" data-nav>${icon('chat')} 问 AI</a>
              <button class="btn btn--primary btn--sm" type="button" data-detail-recipe>${icon('book')} 制作菜谱</button>
            </div>
          </div>
        `,
        onMount(body, close) {
          body.querySelector('[data-detail-recipe]')?.addEventListener('click', () => {
            close();
            openRecipeFor(item);
          });
        }
      });
    }

    function openHistory() {
      const records = listRecommendationHistory();
      if (!records.length) {
        toast('还没有推荐历史；生成一次后会保存在本机', 'info', 2600);
        return;
      }
      const sheet = openSheet({
        title: '推荐历史',
        sub: '只保存在这台设备，最多 6 次',
        content: html`
          <div class="rec-history-list">
            ${records.map((record) => {
              const first = record.result?.topPick || record.result?.recommendations?.[0];
              const date = new Date(record.at || Date.now());
              return html`
                <button class="rec-history-row" type="button" data-history="${record.id}">
                  <span class="rec-history-row__time">${date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                  <strong>${first?.name || '一次推荐'}</strong>
                  <em>${record.result?.summary || `${(record.result?.recommendations || []).length + (record.result?.topPick ? 1 : 0)} 道菜`}</em>
                  ${icon('chevronRight')}
                </button>
              `;
            })}
          </div>
          <p class="rec-footnote">${icon('info')} 历史是本机快照，不会上传到账号，也不代表当前模型仍然可用。</p>
        `,
        onMount(body, close) {
          body.querySelectorAll('[data-history]').forEach((button) => {
            button.addEventListener('click', () => {
              const record = records.find((x) => x.id === button.dataset.history);
              if (!record?.result) return;
              lastData = record.result;
              disliked = new Set();
              output.innerHTML = resultHtml(record.result).toString();
              bindResult();
              hydrateImages(record.result);
              close();
              output.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
          });
        }
      });
      return sheet;
    }

    function bindResult() {
      output.querySelector('[data-rec-refresh]')?.addEventListener('click', () => generate('refresh'));
      output.querySelectorAll('[data-tune]').forEach((button) => {
        button.addEventListener('click', () => {
          const map = {
            mood: '希望更符合我现在的心情，换一些更贴近情绪的选择。',
            budget: '预算再低一点，尽量控制在更便宜的范围内。',
            flavor: '换一种口味方向，不要和刚才重复。',
            simple: '希望做法更简单，步骤少一点、时间短一点。',
            new: '想吃点新鲜的，避开常见的家常菜。'
          };
          state.refine = map[button.dataset.tune] || '';
          generate('refresh', state.refine);
        });
      });
      output.querySelectorAll('[data-rec-detail]').forEach((button) => {
        button.addEventListener('click', () => {
          const name = button.closest('[data-rec]')?.dataset.recName;
          const item = [lastData?.topPick, ...(lastData?.recommendations || [])].find((entry) => entry?.name === name);
          openDishDetail(item);
        });
      });
      output.querySelectorAll('[data-rec-recipe]').forEach((button) => {
        button.addEventListener('click', () => {
          const name = button.dataset.recipeName || button.closest('[data-rec]')?.dataset.recName;
          const item = [lastData?.topPick, ...(lastData?.recommendations || [])].find((entry) => entry?.name === name);
          if (item) openRecipeFor(item);
        });
      });
      output.querySelectorAll('[data-rec-wishlist]').forEach((button) => {
        button.addEventListener('click', () => {
          const name = button.dataset.wishlistName || button.closest('[data-rec]')?.dataset.recName;
          const item = [lastData?.topPick, ...(lastData?.recommendations || [])].find((entry) => entry?.name === name);
          if (!item) return;
          addToWishlist(item);
          button.disabled = true;
          button.textContent = '已加入清单';
        });
      });
      output.querySelectorAll('[data-dislike]').forEach((button) => {
        button.addEventListener('click', async () => {
          const card = button.closest('[data-rec]');
          const id = card?.dataset.rec;
          if (!id) return;
          button.disabled = true;
          try {
            await api.recommendations.feedback({
              recommendationId: lastData?.recommendationId || 'unknown',
              batchIndex: lastData?.batchIndex || 0,
              dishId: id,
              feedbackType: 'dislike'
            });
            disliked.add(id);
            button.textContent = '已记录';
            button.classList.add('is-on');
            toast('已记下，换一批时不会再出现这道菜', 'ok');
          } catch (error) {
            button.disabled = false;
            toast(error.message || '反馈没有记上', 'warn');
          }
        });
      });
    }

    root.querySelectorAll('[data-quick]').forEach((button) => {
      button.addEventListener('click', () => {
        if (busy) return;
        const next = applyQuick(state, button.dataset.quick);
        Object.assign(state, next);
        root.querySelectorAll('[data-quick]').forEach((x) => x.classList.toggle('is-on', x === button));
        paintForm();
        formHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
        toast('已填入一个起点，可以继续调整', 'info', 2200);
      });
    });

    qs('[data-rec-history]', root)?.addEventListener('click', openHistory);

    window.addEventListener('foodsoul:recommend-restore', (event) => {
      if (!root.isConnected || !event.detail) return;
      restoreResult(event.detail);
    });

    bindForm();

    if (!currentUser()) {
      output.innerHTML = html`<div class="notice notice--soft">${icon('info')}<span>没有登录也可以尝试；但如果 AI 使用用户级模型配置，需要先登录并在「我的 → AI 设置」接入模型。APP 不会内置密钥。</span></div>`.toString();
    }
  },

  onShow() {
    // 从 AI 设置返回后，不自动发起请求，避免消耗额度。
  }
};