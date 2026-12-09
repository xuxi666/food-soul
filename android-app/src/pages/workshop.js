import { api } from '../lib/api.js';
import {
  deleteCreationHistory,
  deleteRecipeHistory,
  listCreationHistory,
  listRecipeHistory,
  listRecommendationHistory,
  pushCreationHistory,
  pushRecipeHistory,
  pushRecommendationHistory,
  removeRecommendationHistory,
  setKitchenSelection,
  addWorkshopWishlist,
  updateRecipeHistory
} from '../lib/store.js';
import {
  contextFromQuery,
  kitchenRecipeContext,
  normalizeRecipeContext,
  recommendationRecipeContext
} from '../lib/workshop-context.js';
import { createRecommendComposer, recommendConditions } from '../components/workbench/recommend-composer.js';
import { createKitchenComposer } from '../components/workbench/kitchen-composer.js';
import { createRecipeComposer } from '../components/workbench/recipe-composer.js';
import { mountRecipeResult, toUnifiedRecipe } from '../components/recipe-result.js';
import { mountStreamResult } from '../components/workbench/stream-result.js';
import { imageFromRecipeData, loadRecipeImage, sameDishName } from '../lib/recipe-image.js';
import { difficultyLabel, formatDate, html, icon, openSheet, qs, toast } from '../lib/ui.js';
import { addBackInterceptor, navigate, removeBackInterceptor, replaceCurrentPath } from '../router.js';
import { KITCHEN_STYLES } from '../data/taxonomy.js';

const MODES = [
  { id: 'recommend', label: 'AI推荐' },
  { id: 'kitchen', label: '食材厨房' },
  { id: 'recipe', label: '菜谱制作' }
];
const MODE_IDS = new Set(MODES.map((x) => x.id));
const SOURCE_TO_MODE = {
  recommendation: 'recommend',
  kitchen: 'kitchen',
  recipe: 'recipe',
  history: 'recipe',
  manual: 'recipe'
};
const PEOPLE_COUNT = { '1': 1, '2': 2, '3-4': 3, '5+': 5 };

function imageOf(data, fallback = '') {
  const value =
    data?.image?.url ||
    data?.imageUrl ||
    (typeof data?.image === 'string' ? data.image : '') ||
    fallback ||
    '';
  return { url: String(value || ''), source: String(data?.image?.source || data?.imageSource || '') };
}

function recommendationInputOf(record) {
  if (record?.input) return record.input;
  const q = record?.query || {};
  return {
    mood: Array.isArray(q.mood) ? q.mood : [],
    flavors: Array.isArray(q.flavors) ? q.flavors : [],
    budget: q.budget || '',
    people: q.peopleCount == null ? '' : String(q.peopleCount),
    scene: q.diningScenario || '',
    time: q.timeLimit == null ? '' : String(q.timeLimit),
    difficulty: q.difficulty || '',
    methods: Array.isArray(q.cookingMethods) ? q.cookingMethods : [],
    atmosphere: Array.isArray(q.diningAtmosphere) ? q.diningAtmosphere : [],
    tasteNotes: Array.isArray(q.tasteNotes) ? q.tasteNotes : [],
    diets: Array.isArray(q.dietaryRestrictions) ? q.dietaryRestrictions : [],
    excludedText: Array.isArray(q.excludedIngredients) ? q.excludedIngredients.join('、') : '',
    specialText: q.specialRequirements || '',
    freeText: q.freeText || ''
  };
}

function recommendationItem(record, name = '') {
  const top = record?.result?.topPick;
  const list = Array.isArray(record?.result?.recommendations) ? record.result.recommendations : [];
  const all = [top, ...list].filter(Boolean);
  return all.find((item) => item.name === name) || all.find((item) => item.name === record?.selectedName) || top || all[0] || null;
}

function recommendationAll(record) {
  const top = record?.result?.topPick;
  const list = Array.isArray(record?.result?.recommendations) ? record.result.recommendations : [];
  return [top, ...list].filter(Boolean);
}

function recipePayloadOfRecommendation(item, input) {
  const names = (Array.isArray(item?.ingredients) ? item.ingredients : [])
    .map((x) => (typeof x === 'string' ? x : x?.name))
    .filter(Boolean);
  const conditions = recommendConditions(input);
  return {
    dishId: item?.dishId || '',
    dishName: String(item?.name || '').slice(0, 30),
    servings: PEOPLE_COUNT[input.people] || Number(item?.servings) || 2,
    difficulty: item?.difficulty || input.difficulty || 'medium',
    ingredients: names.join('、'),
    maxMinutes: Number(item?.timeMinutes) || Number(input.time) || 0,
    taste: [
      ...(Array.isArray(item?.flavor) ? item.flavor : []),
      ...(Array.isArray(item?.tasteNames) ? item.tasteNames : [])
    ].join('、'),
    notes: [
      item?.description ? String(item.description).slice(0, 180) : '',
      item?.matchReason ? `推荐理由：${String(item.matchReason).slice(0, 160)}` : '',
      conditions.length ? `推荐条件：${conditions.map((x) => `${x.label}${x.value}`).join('；')}` : ''
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 600)
  };
}

function reasonOfKitchen(data, recipe) {
  const pairs = data?.analysis?.pairs || data?.analysis?.results?.pairs || [];
  if (pairs.length) {
    const notes = data?.analysis?.notes;
    if (Array.isArray(notes) && notes.length) return String(notes[0]).slice(0, 240);
    return `Epicure 为这组食材找到 ${pairs.length} 条真实搭配，菜谱按这些关系设计。`;
  }
  return 'Epicure 本次没有返回有效搭配分；菜谱按食材本身和你的要求设计。';
}

function styleLabel(id) {
  return KITCHEN_STYLES.find((x) => x.id === id)?.label || '家常';
}

export default {
  title: 'AI味想 · 食有灵',
  tab: 'workshop',
  mount(root, ctx) {
    const initialTab = MODE_IDS.has(ctx.query.tab) ? ctx.query.tab : 'recommend';
    const initialContext = contextFromQuery(ctx.query || {});
    const state = {
      active: initialTab,
      view: 'compose',
      busy: false,
      result: null,
      resultController: null,
      streamController: null,
      streamPreview: null,
      streamToken: 0,
      streamMode: '',
      recommend: null,
      kitchen: null,
      recipe: null,
      recData: null,
      recInput: null,
      recItem: null,
      currentRecord: null,
      currentKind: '',
      loadingTimer: 0,
      loadingStarted: 0
    };
    const composers = { recommend: null, kitchen: null, recipe: null };

    root.classList.add('workshop-page', 'is-compose');
    document.title = 'AI味想 · 食有灵';
    root.innerHTML = html`
      <section class="wx-shell" data-wx-shell>
        <header class="wx-header">
          <div class="wx-header__compose" data-header-compose>
            <h1 class="wx-brand">AI味想</h1>
            <nav class="wx-tabs" aria-label="创作方式">
              ${MODES.map((mode) => html`
                <button class="wx-tab ${mode.id === initialTab ? 'is-on' : ''}" type="button" data-wx-tab="${mode.id}" aria-selected="${mode.id === initialTab}">${mode.label}</button>
              `)}
            </nav>
            <button class="wx-history-btn" type="button" data-wx-history aria-label="本机历史">${icon('clock')}</button>
          </div>
          <div class="wx-header__result" data-header-result hidden>
            <button class="wx-back-btn" type="button" data-wx-back aria-label="返回条件">${icon('arrowLeft')}</button>
            <div class="wx-header__title"><small>成果</small><b>AI味想</b></div>
            <button class="wx-history-btn" type="button" data-wx-history aria-label="本机历史">${icon('clock')}</button>
          </div>
        </header>

        <div class="wx-stage" data-wx-stage>
          <div class="wx-create" data-wx-create>
            ${MODES.map((mode) => html`<section class="wx-pane ${mode.id === initialTab ? 'is-active' : ''}" data-wx-pane="${mode.id}"></section>`)}
          </div>
          <div class="wx-result-host" data-wx-result hidden></div>
          <div class="wx-loading" data-wx-loading hidden aria-live="polite">
            <div class="wx-loading__card">
              <span class="wx-loading__mark" aria-hidden="true">${icon('sparkles')}</span>
              <div class="wx-loading__copy"><b data-wx-loading-title>正在创作</b><p data-wx-loading-sub>正在连接真实创作接口…</p></div>
              <span class="wx-loading__timer" data-wx-loading-timer>0s</span>
              <div class="wx-loading__bar"><i></i></div>
            </div>
          </div>
        </div>
      </section>
    `.toString();

    const page = qs('.wx-shell', root);
    const create = qs('[data-wx-create]', root);
    const resultHost = qs('[data-wx-result]', root);
    const loading = qs('[data-wx-loading]', root);
    const composeHeader = qs('[data-header-compose]', root);
    const resultHeader = qs('[data-header-result]', root);

    const recommendHost = qs('[data-wx-pane="recommend"]', root);
    const kitchenHost = qs('[data-wx-pane="kitchen"]', root);
    const recipeHost = qs('[data-wx-pane="recipe"]', root);

    if (initialTab === 'kitchen' && initialContext.ingredients.length) {
      setKitchenSelection(
        initialContext.ingredients.slice(0, 8).map((name) => ({ id: name, cn: name, epicure: name, category: '' }))
      );
    }

    function ensureComposer(mode) {
      if (composers[mode]) return composers[mode];
      if (mode === 'recommend') {
        composers.recommend = createRecommendComposer(recommendHost, {
          onGenerate: (input) => runRecommendation(input)
        });
      } else if (mode === 'kitchen') {
        composers.kitchen = createKitchenComposer(kitchenHost, {
          onGenerate: (input) => runKitchen(input)
        });
      } else {
        composers.recipe = createRecipeComposer(recipeHost, {
          onGenerate: (input) => runRecipe(input),
          initialContext: initialContext.name || initialContext.ingredients.length ? initialContext : null
        });
      }
      return composers[mode];
    }

    function activate(mode, { updateUrl = true } = {}) {
      if (!MODE_IDS.has(mode)) mode = 'recommend';
      state.active = mode;
      ensureComposer(mode);
      root.querySelectorAll('[data-wx-pane]').forEach((pane) => {
        pane.classList.toggle('is-active', pane.dataset.wxPane === mode);
      });
      root.querySelectorAll('[data-wx-tab]').forEach((tab) => {
        const on = tab.dataset.wxTab === mode;
        tab.classList.toggle('is-on', on);
        tab.setAttribute('aria-selected', String(on));
      });
      if (updateUrl) replaceCurrentPath(`/workshop?tab=${mode}`);
    }

    function setView(view) {
      state.view = view;
      root.classList.toggle('is-compose', view === 'compose');
      root.classList.toggle('is-result', view === 'result');
      root.closest('.app-main')?.classList.toggle('is-workshop-fixed', view === 'compose');
      create.hidden = view !== 'compose';
      resultHost.hidden = view !== 'result';
      composeHeader.hidden = view !== 'compose';
      resultHeader.hidden = view !== 'result';
    }

    function abortStream(invalidate = true) {
      const controller = state.streamController;
      state.streamController = null;
      if (invalidate) state.streamToken += 1;
      state.streamPreview?.destroy();
      state.streamPreview = null;
      try {
        controller?.abort();
      } catch {
        /* 已经结束 */
      }
    }

    function showCompose(mode = state.active, { updateUrl = true } = {}) {
      abortStream();
      state.busy = false;
      Object.values(composers).forEach((composer) => composer?.setBusy?.(false));
      state.resultController?.destroy();
      state.resultController = null;
      state.result = null;
      state.currentRecord = null;
      state.currentKind = '';
      resultHost.innerHTML = '';
      setView('compose');
      activate(mode, { updateUrl });
      document.title = 'AI味想 · 食有灵';
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
    }

    function restoreConditions(model) {
      const mode = SOURCE_TO_MODE[model.source] || state.active;
      const composer = ensureComposer(mode);
      if (!model.record) return;
      if (mode === 'recommend') {
        composer.restore(recommendationInputOf(model.record));
      } else if (mode === 'kitchen') {
        composer.restore(model.record);
      } else {
        const context = model.record.context || {};
        composer.restore({
          ...(model.record.input || {}),
          name: context.name || model.record.input?.name,
          servings: context.servings || model.record.input?.servings,
          ingredients: model.record.input?.ingredients?.length ? model.record.input.ingredients : context.ingredients,
          taste: context.taste || model.record.input?.taste,
          notes: model.record.input?.notes || context.notes || context.requirements,
          context
        });
      }
    }

    function backToConditions(model) {
      restoreConditions(model);
      showCompose(SOURCE_TO_MODE[model.source] || 'recommend');
    }

    function rememberResultImage(model, image) {
      if (!model || !image?.url) return;
      model.image = { url: image.url, source: image.source || '' };
      const record = model.record || state.currentRecord;
      if (!record?.id) return;
      record.imageUrl = image.url;
      record.imageSource = image.source || '';
      if (model.source === 'recipe') {
        updateRecipeHistory(record.id, { imageUrl: image.url, imageSource: image.source || '' });
      } else if (model.source === 'kitchen') {
        pushCreationHistory({ ...record, imageUrl: image.url, imageSource: image.source || '' });
      } else if (model.source === 'recommendation' && record.result) {
        pushRecommendationHistory({ ...record, imageUrl: image.url, imageSource: image.source || '' });
      }
    }

    function showResult(model, { preserveScroll = false } = {}) {
      const previousTop = preserveScroll ? window.scrollY : 0;
      // 流式成果页在完成时交接给正式结果页；先关闭旧连接并销毁预览，避免残留事件继续改 DOM。
      // 这里不递增 token：完成回调还要用当前 token 收尾 busy 状态。
      abortStream(false);
      state.resultController?.destroy();
      state.result = model;
      state.currentRecord = model.record || null;
      state.currentKind = model.kind || '';
      setView('result');
      resultHost.innerHTML = '';
      state.resultController = mountRecipeResult(resultHost, model, {
        onBack: () => backToConditions(model),
        onModify: () => backToConditions(model),
        onRegenerate: () => regenerate(model),
        onSave: () => saveResult(model),
        onImage: (nextModel, image) => rememberResultImage(nextModel, image)
      });
      if (model.source === 'recommendation') mountRecommendationExtras(resultHost, model);
      document.title = `${model.recipe.dish_name} · AI味想`;
      requestAnimationFrame(() => {
        if (preserveScroll) window.scrollTo({ top: previousTop, behavior: 'auto' });
        else window.scrollTo({ top: 0, behavior: 'auto' });
      });
    }

    function mountRecommendationExtras(host, model) {
      const item = model.recommendationItem || state.recItem;
      const actions = host.querySelector('.wr-actions');
      if (!item || !actions) return;
      const bar = document.createElement('div');
      bar.className = 'wr-rec-actions';
      bar.innerHTML = html`
        <button class="btn btn--primary btn--sm" type="button" data-rec-recipe>${icon('book')} 制作菜谱</button>
        <button class="btn btn--ghost btn--sm" type="button" data-rec-wishlist>${icon('plus')} 加入创作清单</button>
        <button class="btn btn--ghost btn--sm" type="button" data-rec-batch>${icon('refresh')} 换一批</button>
      `.toString();
      actions.after(bar);
      // 「换一批」会排除当前这一批菜名；成果页不再保留语义重复的「换一道」。
      host.querySelector('.wr-actions [data-regenerate]')?.remove();
      bar.querySelector('[data-rec-recipe]')?.addEventListener('click', () => makeRecipeFromResult(model));
      bar.querySelector('[data-rec-wishlist]')?.addEventListener('click', (event) => {
        const saved = addWorkshopWishlist({
          name: item.name,
          description: item.description || item.matchReason || model.recipe.intro,
          image: model.image?.url || '',
          source: 'recommendation'
        });
        if (!saved) return;
        const button = event.currentTarget;
        button.disabled = true;
        button.innerHTML = `${icon('check')} 已加入清单`;
        toast('已加入创作清单', 'ok');
      });
      bar.querySelector('[data-rec-batch]')?.addEventListener('click', () => nextRecommendationBatch(model));
    }

    function makeRecipeFromResult(model) {
      const item = model.recommendationItem || state.recItem;
      if (!item) return;
      const context = recommendationRecipeContext(item, model.record?.input || state.recInput);
      const composer = ensureComposer('recipe');
      composer.restore({
        name: item.name,
        servings: model.recipe.servings || 2,
        difficulty: model.recipe.difficulty,
        taste: (model.recipe.taste_profile || []).join('、'),
        ingredients: (model.recipe.ingredients || []).map((row) => ({ name: row.name, amount: row.amount, unit: row.unit })),
        notes: model.recipe.intro || item.matchReason || '',
        context
      });
      showCompose('recipe');
      runRecipe(composer.getInput(), { fromResult: true });
    }

    function nextRecommendationBatch(model) {
      const item = model.recommendationItem || state.recItem;
      const input = state.recInput || (model.record ? recommendationInputOf(model.record) : null);
      if (!input) return;
      const names = new Set(
        [item?.name, ...(model.alternatives || []).map((entry) => entry.name)]
          .map((name) => String(name || '').trim())
          .filter(Boolean)
      );
      runRecommendation(input, { fromResult: true, excludeNames: [...names].slice(0, 12) });
    }

    function showLoading(title, sub) {
      clearInterval(state.loadingTimer);
      state.loadingStarted = Date.now();
      loading.hidden = false;
      qs('[data-wx-loading-title]', loading).textContent = title;
      qs('[data-wx-loading-sub]', loading).textContent = sub;
      qs('[data-wx-loading-timer]', loading).textContent = '0s';
      state.loadingTimer = window.setInterval(() => {
        const seconds = Math.max(0, Math.round((Date.now() - state.loadingStarted) / 1000));
        const timer = qs('[data-wx-loading-timer]', loading);
        if (timer) timer.textContent = `${seconds}s`;
      }, 1000);
    }

    function setLoadingStage(title, sub) {
      const titleNode = qs('[data-wx-loading-title]', loading);
      const subNode = qs('[data-wx-loading-sub]', loading);
      if (titleNode) titleNode.textContent = title;
      if (subNode) subNode.textContent = sub;
    }

    function hideLoading() {
      clearInterval(state.loadingTimer);
      state.loadingTimer = 0;
      loading.hidden = true;
    }

    function errorMessage(error) {
      if (error?.status === 401 || error?.status === 403) return '登录状态已失效，请重新登录后再试。';
      if (error?.status === 400) return error.message || '条件还不够明确，再补充一点。';
      return error?.message || '这次生成没有返回结果，请稍后再试。';
    }

    async function runTask({ mode, title, sub, fromResult = false }, task) {
      if (state.busy) return;
      state.busy = true;
      const composer = ensureComposer(mode);
      composer.setBusy?.(true);
      composer.setError?.('');
      showLoading(title, sub);
      try {
        await task();
      } catch (error) {
        hideLoading();
        const message = errorMessage(error);
        composer.setError?.(message);
        toast(message, 'err');
        if (!fromResult) showCompose(mode, { updateUrl: false });
      } finally {
        state.busy = false;
        composer.setBusy?.(false);
        hideLoading();
      }
    }

    async function buildRecommendationResult({ data, item, input, fromResult = false, onStage = null, preserveScroll = false, recipePromise = null, streamedImage = '', signal = null }) {
      const all = [data?.topPick, ...(Array.isArray(data?.recommendations) ? data.recommendations : [])].filter(Boolean);
      if (!item) throw new Error('推荐接口没有返回菜品');
      if (onStage) onStage(`已找到「${item.name}」`, '推荐内容已经完成，正在用现有菜谱接口展开完整做法、用量和步骤…');
      else setLoadingStage(`已找到「${item.name}」`, '正在用现有菜谱接口展开完整做法、用量和步骤…');
      // 菜名一出现就并行预取做法；推荐流结束时通常已经拿到，避免用户再干等一次。
      const prefetched = recipePromise ? await recipePromise : null;
      // 预取可能只带着第一项食材，服务端返回空做法；此时用完整推荐结果再请求一次，
      // 而不是把用户已经看到的菜名和推荐理由直接丢进失败页。
      const recipeData = prefetched || await api.recipe(recipePayloadOfRecommendation(item, input), signal ? { signal } : undefined);
      if (!recipeData) throw new Error('菜谱接口没有返回完整做法，请稍后重试。');
      const recipe = toUnifiedRecipe(recipeData);
      if (!recipe || !recipe.ingredients.length || !recipe.steps.length) {
        throw new Error('菜谱接口没有返回完整做法，请稍后重试。');
      }
      const conditions = Array.isArray(data?.usedConditions) && data.usedConditions.length
        ? data.usedConditions.map((chip) => ({ label: chip.label || '', value: chip.value || '' }))
        : recommendConditions(input);
      const finalImage = streamedImage
        ? { url: streamedImage, source: 'recommendation' }
        : imageOf(recipeData, item.image || item.imageUrl);
      const record = {
        id: String(data?.recommendationId || `local-${Date.now()}`),
        at: Date.now(),
        query: recommendPayloadOf(input),
        input,
        result: data,
        selectedName: item.name,
        recipeData,
        imageUrl: finalImage.url
      };
      pushRecommendationHistory(record);
      state.recData = data;
      state.recInput = input;
      state.recItem = item;
      showResult({
        source: 'recommendation',
        kind: 'recommend',
        recipe,
        data: recipeData,
        image: finalImage,
        reason: String(item.matchReason || '').slice(0, 300),
        recommendationItem: item,
        conditions,
        alternatives: all.filter((x) => x.name && x.name !== item.name).slice(0, 4),
        analysis: null,
        saved: false,
        record
      }, { preserveScroll });
    }

    function recommendPayloadOf(input, { excludeNames = [], batchIndex = 0 } = {}) {
      return {
        mood: input.mood,
        flavors: input.flavors,
        budget: input.budget,
        peopleCount: input.people,
        diningScenario: input.scene,
        timeLimit: input.time,
        difficulty: input.difficulty,
        cookingMethods: input.methods,
        diningAtmosphere: input.atmosphere || [],
        tasteNotes: input.tasteNotes || [],
        dietaryRestrictions: input.diets,
        excludedIngredients: input.excludedText ? input.excludedText.split(/[、,，]/) : [],
        specialRequirements: input.specialText || '',
        freeText: input.freeText || '',
        excludedDishIds: [],
        excludedDishNames: excludeNames,
        batchIndex,
        refine: ''
      };
    }

    /**
 * 把同一批到达的 SSE 事件分散到逐帧渲染。
 * 网络层可能一次交付多个 data 块，如果同步改 DOM，浏览器只会绘制最后一帧，
 * 用户就看不到"一项一项出现"。这里仅按屏幕刷新节奏消费已真实到达的事件，
 * 不生成内容、不补进度，也不改变事件顺序。
 */
function createStreamPump(handle) {
      const queue = [];
      let active = false;
      let stopped = false;
      let completeSeen = false;
      let resolveDone = null;
      const done = new Promise((resolve) => {
        resolveDone = resolve;
      });
      function tick() {
        if (stopped) return;
        const event = queue.shift();
        if (!event) {
          active = false;
          if (completeSeen) resolveDone();
          return;
        }
        if (event.type === 'complete') completeSeen = true;
        handle(event);
        requestAnimationFrame(tick);
      }
      return {
        push(event) {
          if (stopped) return;
          queue.push(event);
          if (!active) {
            active = true;
            requestAnimationFrame(tick);
          }
        },
        done,
        stop(flush = false) {
          stopped = true;
          // 网络中断/生成失败时，把已经真实到达但还没绘制的事件补画出来；
          // 用户主动取消时不再追加内容，避免取消后页面继续变化。
          if (flush) {
            while (queue.length) {
              const event = queue.shift();
              if (event?.type !== 'error') handle(event);
            }
          } else {
            queue.length = 0;
          }
          resolveDone();
        }
      };
    }

    function beginStream(mode, { title, detail, onRetry }) {
      if (state.busy) return null;
      state.busy = true;
      state.streamMode = mode;
      hideLoading();
      const composer = ensureComposer(mode);
      composer.setBusy?.(true);
      composer.setError?.('');
      state.result = null;
      state.currentRecord = null;
      state.currentKind = '';
      setView('result');
      resultHost.innerHTML = '';
      const token = state.streamToken + 1;
      state.streamToken = token;
      const controller = new AbortController();
      state.streamController = controller;
      const preview = mountStreamResult(resultHost, {
        source: mode === 'recipe' ? 'recipe' : mode === 'kitchen' ? 'kitchen' : 'recommendation',
        onCancel: () => {
          if (token !== state.streamToken) return;
          preview.setStatus('正在取消…', { detail: '会保留已经生成的内容，并释放当前连接。' });
          controller.abort();
        },
        onRetry: () => {
          if (state.busy) return;
          onRetry?.();
        }
      });
      state.streamPreview = preview;
      preview.setStatus(title, { detail });
      requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
      return { token, controller, preview, composer };
    }

    function finishStream(run, { token }) {
      if (token !== state.streamToken) return;
      state.busy = false;
      run?.composer?.setBusy?.(false);
      if (state.streamController === run?.controller) state.streamController = null;
    }

    function failStream(run, error) {
      const { token, preview } = run;
      if (token !== state.streamToken || !preview) return;
      const cancelled = error?.code === 'aborted' || error?.name === 'AbortError';
      const message = cancelled ? '已取消生成，已经出现的内容仍保留在页面上。' : errorMessage(error);
      preview.fail(message, { stage: state.streamMode === 'kitchen' ? '配方生成' : state.streamMode === 'recipe' ? '菜谱生成' : '推荐生成' });
      toast(cancelled ? '已取消生成' : message, cancelled ? 'warn' : 'err');
      state.busy = false;
      run.composer?.setBusy?.(false);
      if (state.streamController === run.controller) state.streamController = null;
    }

    function streamImage(preview, token, dish, onImage = null) {
      if (!dish?.name || !preview) return;
      preview.setImagePending();
      api.recommendations
        .image({
          name: String(dish.name || '').slice(0, 40),
          ingredients: (Array.isArray(dish.ingredients) ? dish.ingredients : []).map((x) => (typeof x === 'string' ? x : x?.name)).filter(Boolean),
          flavor: Array.isArray(dish.flavor) ? dish.flavor : [],
          description: String(dish.description || dish.intro || '').slice(0, 240)
        })
        .then((result) => {
          if (token !== state.streamToken || !state.streamPreview) return;
          const url = result?.imageUrl || result?.image || '';
          if (url) onImage?.(url);
          preview.setImage(url, result?.imageSource || '');
        })
        .catch(() => {
          if (token !== state.streamToken || !state.streamPreview) return;
          preview.setImage('', '');
        });
    }

    function applyRecommendationEvent(preview, token, event, input, dishRef, onImage = null) {
      switch (event?.type) {
        case 'status':
          preview.setStatus(event.label || '正在生成', { detail: event.detail || '' });
          break;
        case 'dish_name':
          preview.setDishName(event.value);
          dishRef.name = event.value;
          streamImage(preview, token, dishRef, onImage);
          break;
        case 'recommendation_reason':
          preview.setReason(event.value);
          preview.state.reasonShown = true;
          // 摘要可能在菜名之前到达；等推荐理由出现后再作为菜品信息展示。
          if (preview.state.pendingSummary) {
            preview.setBrief({ copy: preview.state.pendingSummary });
            preview.state.pendingSummary = '';
          }
          break;
        case 'description':
          preview.setIntro(event.value);
          dishRef.description = event.value;
          break;
        case 'flavor':
          preview.addFlavor(event.value);
          if (!dishRef.flavor.includes(event.value)) dishRef.flavor.push(event.value);
          break;
        case 'ingredient_name':
          preview.addIngredient({ name: event.value, amount: null, unit: '', pending: true });
          if (!dishRef.ingredients.includes(event.value)) dishRef.ingredients.push(event.value);
          break;
        case 'cooking_time':
          preview.setMeta({ prep: event.value });
          break;
        case 'difficulty':
          preview.setMeta({ cook: difficultyLabel(event.value) });
          break;
        case 'estimated_cost':
          preview.setMeta({ cost: event.value });
          break;
        case 'scene':
          preview.setBrief({ facts: [{ label: '适合场景', value: event.value }] });
          break;
        case 'summary':
          if (preview.state.reasonShown) preview.setBrief({ copy: event.value });
          else preview.state.pendingSummary = event.value;
          break;
        default:
          break;
      }
    }

    function applyKitchenAnalysis(preview, event) {
      preview.setAnalysis(event);
      if (event.used && Array.isArray(event.pairs) && event.pairs.length) {
        preview.setBrief({
          copy: `Epicure 返回了 ${event.pairs.length} 条真实搭配，配方会围绕这些关系展开。`,
          facts: event.pairs.slice(0, 3).map((pair) => ({ label: `${pair.a} × ${pair.b}`, value: Number(pair.score).toFixed(2) }))
        });
      }
    }

    function applyKitchenEvent(preview, event, input) {
      switch (event?.type) {
        case 'status':
          preview.setStatus(event.label || '正在生成', { detail: event.detail || '' });
          break;
        case 'analysis':
          // Epicure 通常在菜名之前返回；先缓存，等真实菜名出现后再展示设计依据，
          // 保证用户看到的顺序始终是「菜名 → 设计理由 → 食材 → 步骤」。
          if (!preview.hasDish()) {
            preview.state.pendingAnalysis = event;
            break;
          }
          applyKitchenAnalysis(preview, event);
          break;
        case 'dish_name':
          preview.setDishName(event.value);
          if (preview.state.pendingAnalysis) {
            const pending = preview.state.pendingAnalysis;
            preview.state.pendingAnalysis = null;
            applyKitchenAnalysis(preview, pending);
          }
          break;
        case 'description':
          preview.setIntro(event.value);
          break;
        case 'flavor':
          preview.addFlavor(event.value);
          break;
        case 'difficulty':
          preview.setMeta({ difficultyText: difficultyLabel(event.value) });
          break;
        case 'servings':
          preview.setMeta({ servings: event.value });
          break;
        case 'prep_minutes':
          preview.setMeta({ prep: `${event.value} 分钟` });
          break;
        case 'cook_minutes':
          preview.setMeta({ cook: `${event.value} 分钟` });
          break;
        case 'ingredient':
          preview.addIngredient(event.value);
          break;
        case 'step':
          preview.addStep(event.value);
          break;
        case 'flavor_design':
          // 只有在 Epicure 真实搭配已经到达时，才展示模型对搭配的归纳；
          // 否则页面保持“没有真实结果”的说明，不把模型措辞伪装成真实分析。
          if (preview.state?.analysisUsed) {
            preview.setBrief({
              copy: event.value?.pairing_notes || '',
              facts: (event.value?.key_flavors || []).map((flavor) => ({ label: '关键风味', value: flavor }))
            });
          }
          break;
        case 'creation_notes':
          if (preview.state?.analysisUsed && !preview.state?.briefCopy) preview.setBrief({ copy: event.value });
          break;
        default:
          break;
      }
    }

    async function runRecommendation(input, { fromResult = false, excludeNames = [] } = {}) {
      const run = beginStream('recommend', {
        title: '正在为你寻味',
        detail: '先确定菜名，再按实际生成顺序展开推荐理由、菜品信息和配图。',
        onRetry: () => runRecommendation(input, { fromResult: true })
      });
      if (!run) return;
      const { token, controller, preview } = run;
      const dishRef = { name: '', description: '', ingredients: [], flavor: [] };
      const conditions = recommendConditions(input);
      preview.setConditions(conditions);
      const payload = {
        ...recommendPayloadOf(input, { excludeNames, batchIndex: excludeNames.length ? 1 : 0 }),
        requestId: `rec-${token}-${Date.now().toString(36)}`
      };
      let completeData = null;
      let recipePromise = null;
      let streamedImage = '';
      let pump = null;
      try {
        pump = createStreamPump((event) => {
          if (token !== state.streamToken) return;
          if (event.type === 'complete') {
            completeData = event.data || null;
            // 推荐模块已经到齐，但完整做法还要走现有 /api/recipe；不要在这段时间
            // 把状态写成“生成完成”，否则用户会以为页面卡在整理入口。
            preview.setStatus('推荐内容已生成', {
              tone: 'done',
              detail: '菜名、推荐理由和食材已经就绪，正在用现有菜谱接口展开完整做法和步骤。'
            });
            if (!recipePromise && completeData) {
              // 用完整的推荐结果再预取做法：只带菜名或第一项食材时，服务端更容易
              // 生成缺用量/缺步骤的菜谱，最终交接反而会失败。推荐内容已经到齐，
              // 此时并行展开做法不会再拖慢用户的“逐块看到”体验。
              const completeItem = completeData.topPick || completeData.recommendations?.[0];
              if (completeItem) {
                recipePromise = api
                  .recipe(recipePayloadOfRecommendation(completeItem, input), { signal: controller.signal })
                  .catch(() => null);
              }
            }
            return;
          }
          applyRecommendationEvent(preview, token, event, input, dishRef, (url) => {
            streamedImage = url;
          });
        });
        await api.recommendations.stream(payload, {
          signal: controller.signal,
          onMode: (mode) => {
            if (mode === 'buffered' && token === state.streamToken) {
              preview.setStatus('当前为兼容模式', { detail: '这个安装包还不能逐块接收，内容会在生成完成后按顺序显示。' });
            }
          },
          onEvent: (event) => pump.push(event)
        });
        await pump.done;
        const data = completeData;
        if (!data) throw new Error('推荐没有返回完整结果');
        const item = data?.topPick || data?.recommendations?.[0];
        await buildRecommendationResult({
          data,
          item,
          input,
          fromResult,
          preserveScroll: true,
          onStage: (label, sub) => {
            if (token !== state.streamToken) return;
            preview.setStatus(label, { detail: sub });
          },
          recipePromise,
          streamedImage,
          signal: controller.signal
        });
        finishStream(run, { token });
      } catch (error) {
        pump?.stop(!(error?.code === 'aborted' || error?.name === 'AbortError'));
        failStream(run, error);
      }
    }

    function buildKitchenResult(input, data, { preserveScroll = false } = {}) {
      const recipe = toUnifiedRecipe(data);
      if (!recipe || !recipe.ingredients.length || !recipe.steps.length) {
        throw new Error('风味服务没有返回完整配方，请稍后重试。');
      }
      const pairs = data?.analysis?.pairs || data?.analysis?.results?.pairs || input.analysis?.results?.pairs || input.analysis?.pairs || [];
      const analysis = {
        pairs,
        notes: Array.isArray(data?.analysis?.notes) ? data.analysis.notes : Array.isArray(input.analysis?.notes) ? input.analysis.notes : []
      };
      const record = {
        id: `creation-${Date.now().toString(36)}`,
        at: Date.now(),
        created: data,
        ingredients: input.selection,
        options: input.options,
        analysis: data?.analysis || analysis,
        saved: false
      };
      pushCreationHistory(record);
      state.kitchen = { input, data, record };
      const context = kitchenRecipeContext(data, {
        extra: input.options.extra,
        taste: input.options.taste,
        servings: input.options.servings,
        analysis
      });
      showResult({
        source: 'kitchen',
        kind: 'creation',
        recipe,
        data,
        image: imageOf(data),
        reason: reasonOfKitchen(data, recipe),
        conditions: [
          { label: '风格', value: styleLabel(input.options.style) },
          { label: '难度', value: input.options.difficulty === 'easy' ? '简单' : input.options.difficulty === 'hard' ? '进阶' : '中等' },
          { label: '份量', value: `${input.options.servings} 人` },
          ...(input.options.extra ? [{ label: '要求', value: input.options.extra }] : [])
        ],
        alternatives: [],
        analysis,
        saved: false,
        record,
        context
      }, { preserveScroll });
    }

    async function runKitchen(input, { fromResult = false } = {}) {
      const run = beginStream('kitchen', {
        title: '正在核对真实风味搭配',
        detail: '先确认菜名，再逐项展开食材、步骤和 Epicure 搭配；未返回的数据不会提前显示。',
        onRetry: () => runKitchen(input, { fromResult: true })
      });
      if (!run) return;
      const { token, controller, preview } = run;
      preview.setConditions([
        { label: '风格', value: styleLabel(input.options.style) },
        { label: '难度', value: input.options.difficulty === 'easy' ? '简单' : input.options.difficulty === 'hard' ? '进阶' : '中等' },
        { label: '份量', value: `${input.options.servings} 人` },
        ...(input.options.extra ? [{ label: '要求', value: input.options.extra }] : [])
      ]);
      preview.setAnalysis({ used: false, pairs: [] }, { pending: true });
      const payload = { ...input.payload, requestId: `kitchen-${token}-${Date.now().toString(36)}` };
      let completeData = null;
      let pump = null;
      try {
        pump = createStreamPump((event) => {
          if (token !== state.streamToken) return;
          if (event.type === 'complete') {
            completeData = event.data || null;
            preview.complete();
            return;
          }
          applyKitchenEvent(preview, event, input);
        });
        await api.epicure.stream(payload, {
          signal: controller.signal,
          onMode: (mode) => {
            if (mode === 'buffered' && token === state.streamToken) {
              preview.setStatus('当前为兼容模式', { detail: '这个安装包还不能逐块接收，内容会在生成完成后按顺序显示。' });
            }
          },
          onEvent: (event) => pump.push(event)
        });
        await pump.done;
        if (!completeData) throw new Error('配方没有返回完整结果');
        buildKitchenResult(input, completeData, { preserveScroll: true });
        finishStream(run, { token });
      } catch (error) {
        pump?.stop(!(error?.code === 'aborted' || error?.name === 'AbortError'));
        failStream(run, error);
      }
    }

    function imageSourceLabel(source) {
      if (source === 'local' || source === 'library' || source === 'existing') return '成品图来自站内图库';
      if (source === 'search') return '成品图来自公开图片检索';
      return '';
    }

    async function runRecipe(input, { fromResult = false } = {}) {
      if (state.busy) return;
      const ingredientNames = (Array.isArray(input?.ingredients) ? input.ingredients : [])
        .map((row) => (typeof row === 'string' ? row : row?.name))
        .map((name) => String(name || '').trim())
        .filter(Boolean);
      const prefetch = loadRecipeImage({
        name: input.name,
        ingredients: ingredientNames,
        flavor: input.taste ? [input.taste] : [],
        description: input.notes
      }).catch((error) => {
        if (error?.name === 'AbortError' || error?.code === 'aborted') throw error;
        return { url: '', source: '', status: 'error', reason: String(error?.message || '').slice(0, 120) };
      });

      const run = beginStream('recipe', {
        title: '正在生成完整菜谱',
        detail: '菜名已确定，正在并行准备成品图、食材、用量和步骤…',
        onRetry: () => runRecipe(input, { fromResult: true })
      });
      if (!run) return;
      const { token, controller, preview } = run;
      preview.setDishName(input.name);
      preview.setImagePending();
      const previewImage = prefetch.then((image) => {
        if (token !== state.streamToken || state.streamPreview !== preview) return image;
        if (image?.url) preview.setImage(image.url, imageSourceLabel(image.source));
        else preview.setImage('', '');
        return image;
      });

      try {
        const data = await api.recipe(composers.recipe.getPayload(), { signal: controller.signal });
        const recipe = toUnifiedRecipe(data);
        if (!recipe || !recipe.ingredients.length || !recipe.steps.length) {
          throw new Error('菜谱接口没有返回完整做法，请稍后重试。');
        }
        const sameName = sameDishName(input.name, recipe.dish_name);
        const directImage = imageFromRecipeData(data, recipe.dish_name);
        const finalImagePromise = directImage
          ? Promise.resolve(directImage)
          : sameName
            ? previewImage
            : loadRecipeImage({
                name: recipe.dish_name,
                ingredients: recipe.ingredients.map((row) => row.name),
                flavor: recipe.taste_profile.slice(0, 4),
                description: recipe.intro
              }).catch(() => ({ url: '', source: '', status: 'error' }));
        const knownImage = directImage || (sameName && preview.state.imageUrl
          ? { url: preview.state.imageUrl, source: preview.state.imageSource || '', status: 'success' }
          : null);
        const context = normalizeRecipeContext({
          name: recipe.dish_name,
          description: recipe.intro,
          source: 'manual',
          servings: recipe.servings,
          ingredients: recipe.ingredients.map((x) => x.name),
          requirements: input.notes,
          notes: input.notes,
          taste: input.taste
        });
        const record = {
          id: `recipe-${Date.now().toString(36)}`,
          at: Date.now(),
          data,
          context,
          input,
          saved: false,
          imageUrl: knownImage?.url || '',
          imageSource: knownImage?.source || '',
          imageStatus: knownImage ? 'success' : 'pending'
        };
        pushRecipeHistory(record);
        state.recipe = { input, data, record, context };
        showResult({
          source: 'recipe',
          kind: 'recipe',
          recipe,
          data,
          image: { url: knownImage?.url || '', source: knownImage?.source || '' },
          imagePromise: finalImagePromise,
          reason: '',
          conditions: [
            { label: '份量', value: `${recipe.servings} 人` },
            ...(recipe.taste_profile.length ? [{ label: '口味', value: recipe.taste_profile.slice(0, 3).join('、') }] : [])
          ],
          alternatives: [],
          analysis: null,
          saved: false,
          record,
          context
        });
        finishStream(run, { token });
      } catch (error) {
        failStream(run, error);
        if (fromResult) preview.setStatus('生成中断', { tone: 'error', detail: errorMessage(error) });
      }
    }

    async function saveResult(model) {
      const record = model.record || state.currentRecord;
      if (!record) return false;
      if (model.source === 'recipe') {
        const imagePatch = model.image?.url
          ? { imageUrl: model.image.url, imageSource: model.image.source || '' }
          : {};
        const next = updateRecipeHistory(record.id, { saved: true, ...imagePatch })
          || pushRecipeHistory({ ...record, ...imagePatch, saved: true });
        if (next) {
          record.saved = true;
          return true;
        }
        return false;
      }
      if (model.source === 'kitchen') {
        const next = pushCreationHistory({
          ...record,
          imageUrl: model.image?.url || record.imageUrl || '',
          imageSource: model.image?.source || record.imageSource || '',
          saved: true
        });
        if (next) {
          record.saved = true;
          return true;
        }
        return false;
      }
      if (model.source === 'recommendation') {
        const recItem = state.recItem || recommendationItem({ result: state.recData }, model.recipe.dish_name);
        const recContext = recommendationRecipeContext(recItem, {
          freeText: state.recInput?.freeText || '',
          usedConditions: model.conditions || []
        });
        const next = pushRecipeHistory({
          id: `favorite-${Date.now().toString(36)}`,
          at: Date.now(),
          data: model.data,
          context: recContext,
          imageUrl: model.image?.url || '',
          imageSource: model.image?.source || '',
          saved: true,
          source: 'recommendation'
        });
        if (next) {
          record.saved = true;
          return true;
        }
      }
      return false;
    }

    function regenerate(model) {
      const mode = SOURCE_TO_MODE[model.source] || state.active;
      // 从历史直接打开成果页时，先把当时的条件还原到对应 composer，避免用空白表单重做。
      if (model.record) restoreConditions(model);
      const composer = ensureComposer(mode);
      if (mode === 'recommend') {
        const input = state.recInput || composer.getInput();
        runRecommendation(input, { fromResult: true });
      } else if (mode === 'kitchen') {
        runKitchen(composer.getInput(), { fromResult: true });
      } else {
        runRecipe(composer.getInput(), { fromResult: true });
      }
    }

    function openRecord(kind, id) {
      if (kind === 'recommend') {
        const record = listRecommendationHistory().find((x) => x.id === id);
        if (!record) return;
        const item = recommendationItem(record);
        if (record.recipeData) {
          const recipe = toUnifiedRecipe(record.recipeData);
          if (!recipe) {
            toast('这条历史缺少菜谱数据', 'warn');
            return;
          }
          state.recData = record.result;
          state.recInput = recommendationInputOf(record);
          state.recItem = item;
          showResult({
            source: 'recommendation',
            kind: 'recommend',
            recipe,
            data: record.recipeData,
            image: imageOf(record.recipeData, record.imageUrl || item?.image || item?.imageUrl),
            reason: item?.matchReason || '',
            recommendationItem: item,
            conditions: Array.isArray(record.result?.usedConditions) ? record.result.usedConditions : [],
            alternatives: recommendationAll(record).filter((x) => x.name && x.name !== item?.name).slice(0, 4),
            analysis: null,
            saved: Boolean(record.saved),
            record
          });
          return;
        }
        const input = recommendationInputOf(record);
        state.recData = record.result;
        state.recInput = input;
        state.recItem = item;
        runTask(
          {
            mode: 'recommend',
            title: `正在补全「${item?.name || '这条推荐'}」`,
            sub: '这条旧历史只有推荐，没有完整菜谱；现在用现有菜谱接口补全。',
            fromResult: false
          },
          async () => {
            await buildRecommendationResult({ data: record.result, item, input, fromResult: false });
          }
        );
        return;
      }

      if (kind === 'creation') {
        const record = listCreationHistory().find((x) => x.id === id);
        const recipe = toUnifiedRecipe(record?.created);
        if (!record || !recipe) {
          toast('这条创作历史缺少配方', 'warn');
          return;
        }
        const pairs = record.created?.analysis?.pairs || record.analysis?.pairs || record.analysis?.results?.pairs || [];
        const analysis = { pairs, notes: record.created?.analysis?.notes || record.analysis?.notes || [] };
        showResult({
          source: 'kitchen',
          kind: 'creation',
          recipe,
          data: record.created,
          image: imageOf(record.created, record.imageUrl),
          reason: reasonOfKitchen(record.created, recipe),
          conditions: [],
          alternatives: [],
          analysis,
          saved: Boolean(record.saved),
          record
        });
        return;
      }

      const record = listRecipeHistory().find((x) => x.id === id);
      const recipe = toUnifiedRecipe(record?.data);
      if (!record || !recipe) {
        toast('这条菜谱历史缺少完整数据', 'warn');
        return;
      }
      showResult({
        source: 'recipe',
        kind: 'recipe',
        recipe,
        data: record.data,
        image: imageOf(record.data, record.imageUrl || record.context?.image),
        reason: '',
        conditions: record.context?.taste ? [{ label: '口味', value: record.context.taste }] : [],
        alternatives: [],
        analysis: null,
        saved: Boolean(record.saved),
        record
      });
    }

    function continueRecord(kind, id) {
      if (kind === 'recommend') {
        const record = listRecommendationHistory().find((x) => x.id === id);
        if (!record) return;
        const input = recommendationInputOf(record);
        ensureComposer('recommend').restore(input);
        showCompose('recommend');
        return;
      }
      if (kind === 'creation') {
        const record = listCreationHistory().find((x) => x.id === id);
        if (!record) return;
        ensureComposer('kitchen').restore(record);
        showCompose('kitchen');
        return;
      }
      const record = listRecipeHistory().find((x) => x.id === id);
      if (!record) return;
      const context = record.context || {};
      ensureComposer('recipe').restore({
        ...(record.input || {}),
        name: context.name || record.input?.name,
        servings: context.servings || record.input?.servings,
        ingredients: record.input?.ingredients?.length ? record.input.ingredients : context.ingredients,
        taste: context.taste || record.input?.taste,
        notes: record.input?.notes || context.notes || context.requirements,
        context
      });
      showCompose('recipe');
    }

    function historyRows(kind) {
      if (kind === 'recommend') {
        return listRecommendationHistory().map((record) => {
          const item = recommendationItem(record);
          return {
            id: record.id,
            kind,
            title: item?.name || '推荐结果',
            meta: [formatDate(record.at, true), item?.flavor?.join(' · ') || '', record.recipeData ? '含完整菜谱' : '仅推荐'].filter(Boolean).join(' · '),
            saved: Boolean(record.saved),
            canOpen: true
          };
        });
      }
      if (kind === 'creation') {
        return listCreationHistory().map((record) => ({
          id: record.id,
          kind,
          title: record.created?.recipe?.dish_name || '食材创作',
          meta: [formatDate(record.at, true), (record.ingredients || []).map((x) => x.cn || x.name || x).slice(0, 3).join('、')].filter(Boolean).join(' · '),
          saved: Boolean(record.saved),
          canOpen: true
        }));
      }
      return listRecipeHistory().map((record) => ({
        id: record.id,
        kind: 'recipe',
        title: record.data?.recipe?.dish_name || record.context?.name || '菜谱创作',
        meta: [formatDate(record.at, true), record.saved ? '本机收藏' : '本机历史'].filter(Boolean).join(' · '),
        saved: Boolean(record.saved),
        canOpen: true
      }));
    }

    function openHistory() {
      let tab = state.active === 'kitchen' ? 'creation' : state.active === 'recipe' ? 'recipe' : 'recommend';
      let confirmId = '';
      const sheet = openSheet({
        title: '本机历史',
        sub: '推荐、创作和菜谱都保存在这台设备；删除不可恢复',
        wide: true,
        content: html`
          <div class="wx-history">
            <div class="wx-history__tabs">
              <button type="button" class="is-on" data-history-tab="recommend">推荐历史 <em>${listRecommendationHistory().length}</em></button>
              <button type="button" data-history-tab="creation">创作历史 <em>${listCreationHistory().length}</em></button>
              <button type="button" data-history-tab="recipe">我的菜谱 <em>${listRecipeHistory().length}</em></button>
            </div>
            <div class="wx-history__list" data-history-list></div>
            <p class="wx-history__note">${icon('info')} 这里全部是本机临时记录，不等于已经上传到服务器。打开后可重新生成、继续修改或收藏。</p>
          </div>
        `,
        onMount(body) {
          const listHost = qs('[data-history-list]', body);
          const paint = () => {
            const rows = historyRows(tab);
            if (!rows.length) {
              listHost.innerHTML = html`
                <div class="wx-history-empty"><span>${icon('book')}</span><b>还没有${tab === 'recommend' ? '推荐' : tab === 'creation' ? '创作' : '菜谱'}记录</b><p>完成一次生成后，会自动留在这台设备。</p></div>
              `.toString();
              return;
            }
            listHost.innerHTML = rows
              .map(
                (row) => html`
                  <article class="wx-history-card">
                    <div class="wx-history-card__main">
                      <div class="wx-history-card__title"><h3>${row.title}</h3>${row.saved ? html`<span>已收藏</span>` : ''}</div>
                      <p>${row.meta}</p>
                    </div>
                    <div class="wx-history-card__actions">
                      <button class="btn btn--soft btn--xs" type="button" data-history-open="${row.id}" data-history-kind="${row.kind}">打开</button>
                      <button class="btn btn--ghost btn--xs" type="button" data-history-continue="${row.id}" data-history-kind="${row.kind}">继续</button>
                      <button class="wx-history-del ${confirmId === `${row.kind}:${row.id}` ? 'is-confirm' : ''}" type="button" data-history-delete="${row.id}" data-history-kind="${row.kind}" aria-label="${confirmId === `${row.kind}:${row.id}` ? '再次点击确认删除' : '删除这条历史'}">${confirmId === `${row.kind}:${row.id}` ? '确认删除' : icon('trash')}</button>
                    </div>
                  </article>
                `
              )
              .join('');
            bindList();
          };
          const bindList = () => {
            qs('[data-history-list]', body)
              .querySelectorAll('[data-history-open]')
              .forEach((button) => {
                button.addEventListener('click', () => {
                  const kind = button.dataset.historyKind;
                  const id = button.dataset.historyOpen;
                  sheet.close();
                  openRecord(kind, id);
                });
              });
            qs('[data-history-list]', body)
              .querySelectorAll('[data-history-continue]')
              .forEach((button) => {
                button.addEventListener('click', () => {
                  const kind = button.dataset.historyKind;
                  const id = button.dataset.historyContinue;
                  sheet.close();
                  continueRecord(kind, id);
                });
              });
            qs('[data-history-list]', body)
              .querySelectorAll('[data-history-delete]')
              .forEach((button) => {
                button.addEventListener('click', () => {
                  const kind = button.dataset.historyKind;
                  const id = button.dataset.historyDelete;
                  const key = `${kind}:${id}`;
                  if (confirmId !== key) {
                    confirmId = key;
                    paint();
                    return;
                  }
                  confirmId = '';
                  if (kind === 'recommend') removeRecommendationHistory(id);
                  else if (kind === 'creation') deleteCreationHistory(id);
                  else deleteRecipeHistory(id);
                  paint();
                  body.querySelectorAll('[data-history-tab]').forEach((x) => {
                    const count = historyRows(x.dataset.historyTab).length;
                    const em = qs('em', x);
                    if (em) em.textContent = String(count);
                  });
                });
              });
          };
          body.querySelectorAll('[data-history-tab]').forEach((button) => {
            button.addEventListener('click', () => {
              tab = button.dataset.historyTab;
              confirmId = '';
              body.querySelectorAll('[data-history-tab]').forEach((x) => x.classList.toggle('is-on', x === button));
              paint();
            });
          });
          paint();
        }
      });
      sheet.root.querySelector('.sheet')?.classList.add('sheet--history');
    }

    // 顶栏事件
    root.querySelectorAll('[data-wx-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        if (state.busy) return;
        if (state.view === 'result') showCompose(button.dataset.wxTab);
        else activate(button.dataset.wxTab);
      });
    });
    root.querySelectorAll('[data-wx-history]').forEach((button) => button.addEventListener('click', openHistory));
    qs('[data-wx-back]', root)?.addEventListener('click', () => {
      if (state.result) backToConditions(state.result);
      else showCompose();
    });

    // 首页/广场等页面内子状态也走同一套返回优先级：先回条件，再弹模块栈。
    const workshopBackInterceptor = () => {
      if (state.view === 'result') {
        if (state.result) backToConditions(state.result);
        else showCompose();
        return true;
      }
      // 食材厨房 / 菜谱制作都是 AI 味想的子功能：先退出到入口，
      // 不要在子页面上直接触发模块根节点的“再按一次退出”。
      if (state.active !== 'recommend') {
        activate('recommend', { updateUrl: false });
        replaceCurrentPath('/workshop');
        return true;
      }
      return false;
    };
    addBackInterceptor(workshopBackInterceptor);

    // 首屏只创建当前模式，其余模式在第一次切换时创建；创建后 DOM 保留，输入不清空。
    setView('compose');
    ensureComposer(state.active);

    return {
      onShow() {
        // 从其他底栏页面回到缓存的 AI味想时，恢复创作态的视口锁定；
        // 离开时必须解除，否则 app-main 的 overflow:hidden 会锁死首页和我的页面的滚动。
        if (state.view === 'compose') {
          root.closest('.app-main')?.classList.add('is-workshop-fixed');
        } else {
          root.closest('.app-main')?.classList.remove('is-workshop-fixed');
        }
        addBackInterceptor(workshopBackInterceptor);
      },
      onLeave() {
        removeBackInterceptor(workshopBackInterceptor);
        // 不 abort 正在生成的请求：切到其他 Tab 再回来时应保留输入、选项和
        // 生成状态；真正的取消由页面内的“停止/重新生成”和内部返回负责。
        root.closest('.app-main')?.classList.remove('is-workshop-fixed');
      }
    };
  }
};