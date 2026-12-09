import {
  BUDGETS,
  METHODS,
  MOODS,
  PEOPLE,
  TASTES,
  TIMES
} from '../../data/taxonomy.js';
import { html, icon, openSheet, qs, toast } from '../../lib/ui.js';

// 工作台只暴露需求里确认的七种味型；站内其他页面仍保留完整 taxonomy。
const RECOMMEND_TASTES = TASTES.filter((item) => item.id !== 'xiantian');
const MOOD_OPTIONS = MOODS.map((item) => (
  item.id === 'happy' ? { ...item, label: '开心想庆祝' } : item
));

const DIFFICULTIES = [
  { id: '', label: '不限' },
  { id: 'easy', label: '简单快手' },
  { id: 'medium', label: '中等难度' },
  { id: 'hard', label: '愿意挑战' }
];

const ENVIRONMENTS = [
  { id: 'at-home', label: '在家吃' },
  { id: 'dining-out', label: '外出堂食' },
  { id: 'takeout', label: '外卖 / 带走' },
  { id: 'office', label: '办公室 / 学校' }
];

const ATMOSPHERES = [
  { id: 'homey', label: '家常' },
  { id: 'gathering', label: '聚餐' },
  { id: 'afternoon-tea', label: '下午茶' },
  { id: 'late-night', label: '夜宵' },
  { id: 'date', label: '约会' },
  { id: 'banquet', label: '宴客' }
];

const TASTE_NOTES = [
  { id: 'sweet-sour', label: '酸甜' },
  { id: 'spicy', label: '香辣' },
  { id: 'savory', label: '咸鲜' },
  { id: 'light', label: '清淡' }
];

// 需求里明确列出的八项；纯素是原有能力，继续保留。
const DIET_OPTIONS = [
  { id: 'vegetarian', label: '素食' },
  { id: 'lowfat', label: '低脂' },
  { id: 'lowsugar', label: '低糖' },
  { id: 'nospicy', label: '不吃辣' },
  { id: 'lowoil', label: '少油' },
  { id: 'lowsalt', label: '少盐' },
  { id: 'lesssugar', label: '少糖' },
  { id: 'lessspicy', label: '少辣' },
  { id: 'vegan', label: '纯素' }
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
    atmosphere: new Set(),
    tasteNotes: new Set(),
    diets: new Set(),
    excludedText: '',
    specialText: '',
    freeText: ''
  };
}

function splitExcluded(text) {
  return [...new Set(String(text || '').split(/[、,，;；\n]+/).map((x) => x.trim().slice(0, 12)).filter(Boolean))].slice(0, 20);
}

function labelOf(list, id, key = 'label') {
  return list.find((item) => item.id === id)?.[key] || '';
}

function multiChips(list, selected, group, labelKey = 'label') {
  return list.map(
    (item) => html`<button class="wx-chip ${selected.has(item.id) ? 'is-on' : ''}" type="button" data-multi="${group}" data-value="${item.id}" aria-pressed="${selected.has(item.id)}">
      ${item[labelKey]}
    </button>`
  );
}

/** 统一成果页和推荐上下文都用同一份条件标签，避免展示与服务端理解不一致。 */
export function recommendConditions(input) {
  const chips = [];
  if (input.mood?.length) chips.push({ label: '心情', value: input.mood.map((id) => labelOf(MOOD_OPTIONS, id)).filter(Boolean).join('、') });
  if (input.flavors?.length) chips.push({ label: '口味', value: input.flavors.map((id) => labelOf(TASTES, id, 'name')).filter(Boolean).join('、') });
  if (input.budget) chips.push({ label: '预算', value: labelOf(BUDGETS, input.budget) });
  if (input.people) chips.push({ label: '人数', value: labelOf(PEOPLE, input.people) });
  if (input.scene) chips.push({ label: '环境', value: labelOf(ENVIRONMENTS, input.scene) });
  if (input.time) chips.push({ label: '时间', value: labelOf(TIMES, input.time) });
  if (input.difficulty) chips.push({ label: '难度', value: labelOf(DIFFICULTIES, input.difficulty) });
  if (input.methods?.length) chips.push({ label: '做法', value: input.methods.join('、') });
  if (input.atmosphere?.length) chips.push({ label: '氛围', value: input.atmosphere.map((id) => labelOf(ATMOSPHERES, id)).filter(Boolean).join('、') });
  if (input.tasteNotes?.length) chips.push({ label: '细分口味', value: input.tasteNotes.map((id) => labelOf(TASTE_NOTES, id)).filter(Boolean).join('、') });
  if (input.diets?.length) chips.push({ label: '饮食限制', value: input.diets.map((id) => labelOf(DIET_OPTIONS, id)).filter(Boolean).join('、') });
  if (input.excludedText) chips.push({ label: '忌口', value: input.excludedText });
  if (input.specialText) chips.push({ label: '特殊要求', value: input.specialText });
  if (input.freeText) chips.push({ label: '补充', value: input.freeText });
  return chips.filter((item) => item.value);
}

export function createRecommendComposer(host, { onGenerate } = {}) {
  const state = makeState();
  let busy = false;
  let error = '';

  function conditionButton(key, label, value) {
    return html`
      <button class="wx-condition" type="button" data-open-condition="${key}">
        <small>${label}</small>
        <b>${value || '不限'}</b>
        ${icon('chevronRight')}
      </button>
    `;
  }

  function render() {
    const scrollTop = qs('.rc-scroll', host)?.scrollTop || 0;
    host.innerHTML = html`
      <div class="wx-compose rc-compose">
        <div class="rc-scroll" data-rc-scroll>
          <div class="wx-compose__intro">
            <div><span class="eyebrow">AI RECOMMENDATION</span><h2>今天，想吃点什么？</h2></div>
            <span class="wx-compose__badge">真实 AI 推荐</span>
          </div>

          <section class="wx-field">
            <div class="wx-field__head"><b>此刻心情</b><small>可多选</small></div>
            <div class="wx-chip-grid wx-chip-grid--four">${multiChips(MOOD_OPTIONS, state.mood, 'mood')}</div>
          </section>

          <section class="wx-field">
            <div class="wx-field__head"><b>想吃的味道</b><small>可多选，不选也可以</small></div>
            <div class="wx-chip-grid wx-chip-grid--four">${multiChips(RECOMMEND_TASTES, state.flavors, 'flavors', 'name')}</div>
          </section>

          <section class="wx-field">
            <div class="wx-field__head"><b>这顿饭的条件</b><small>会被认真核对</small></div>
            <div class="rc-condition-grid">
              ${conditionButton('budget', '预算', state.budget ? labelOf(BUDGETS, state.budget) : '')}
              ${conditionButton('people', '人数', labelOf(PEOPLE, state.people))}
              ${conditionButton('scene', '环境', state.scene ? labelOf(ENVIRONMENTS, state.scene) : '')}
              ${conditionButton('time', '时间', state.time ? labelOf(TIMES, state.time) : '')}
            </div>
          </section>

          <section class="wx-field">
            <div class="wx-field__head"><b>烹饪方式</b><small>可多选，不选由 AI 判断</small></div>
            <div class="wx-chip-grid wx-chip-grid--auto">${METHODS.map((method) => html`
              <button class="wx-chip ${state.methods.has(method) ? 'is-on' : ''}" type="button" data-multi="methods" data-value="${method}" aria-pressed="${state.methods.has(method)}">${method}</button>
            `)}</div>
          </section>

          <section class="wx-field">
            <div class="wx-field__head"><b>用餐场景</b><small>氛围和目的，可多选</small></div>
            <div class="wx-chip-grid wx-chip-grid--three">${multiChips(ATMOSPHERES, state.atmosphere, 'atmosphere')}</div>
          </section>

          <section class="wx-field">
            <div class="wx-field__head"><b>口味偏好</b><small>在味道之上再细选</small></div>
            <div class="wx-chip-grid wx-chip-grid--four">${multiChips(TASTE_NOTES, state.tasteNotes, 'tasteNotes')}</div>
          </section>

          <section class="wx-field">
            <div class="wx-field__head"><b>饮食限制</b><small>可多选，会作为硬条件</small></div>
            <div class="wx-chip-grid wx-chip-grid--auto">${multiChips(DIET_OPTIONS, state.diets, 'diets')}</div>
          </section>

          <section class="wx-field wx-field--compact">
            <div class="wx-field__head"><b>烹饪难度</b><small>不选由 AI 判断</small></div>
            <div class="wx-chip-grid wx-chip-grid--four">${DIFFICULTIES.map((item) => html`
              <button class="wx-chip ${state.difficulty === item.id ? 'is-on' : ''}" type="button" data-multi-single="difficulty" data-value="${item.id}" aria-pressed="${state.difficulty === item.id}">${item.label}</button>
            `)}</div>
          </section>

          <label class="rc-text-field">
            <span>忌口 / 过敏原 <em>硬性约束</em></span>
            <input class="wx-input" data-text="excludedText" maxlength="160" value="${state.excludedText}" placeholder="例如：花生、香菜、海鲜" />
          </label>

          <label class="rc-text-field">
            <span>特殊饮食要求 <em>会参与推荐策略</em></span>
            <input class="wx-input" data-text="specialText" maxlength="160" value="${state.specialText}" placeholder="例如：低盐、术后饮食、儿童餐" />
          </label>

          <label class="rc-text-field">
            <span>更多补充需求 <em>可选</em></span>
            <textarea class="wx-textarea rc-textarea" data-text="freeText" maxlength="300" placeholder="例如：今天不想吃米饭；想吃一道适合下班后制作的菜；希望食材容易购买…">${state.freeText}</textarea>
          </label>
        </div>

        <div class="rc-footer">
          <div class="wx-inline-error" data-error ${error ? '' : 'hidden'}>${icon('alert')}<span>${error}</span></div>
          <button class="wx-primary" type="button" data-generate ${busy ? 'disabled' : ''}>
            ${busy ? html`${icon('refresh')} 正在理解你的条件…` : html`${icon('sparkles')} 为我寻味`}
            <span>AI 会结合心情、口味和硬条件推荐美食</span>
          </button>
        </div>
      </div>
    `.toString();
    const scroller = qs('.rc-scroll', host);
    if (scroller && scrollTop) scroller.scrollTop = scrollTop;
    bind();
  }

  function bind() {
    host.querySelectorAll('[data-multi]').forEach((button) => {
      button.addEventListener('click', () => {
        const group = button.dataset.multi;
        const value = button.dataset.value;
        if (!(state[group] instanceof Set)) return;
        if (state[group].has(value)) state[group].delete(value);
        else state[group].add(value);
        button.classList.toggle('is-on', state[group].has(value));
        button.setAttribute('aria-pressed', String(state[group].has(value)));
      });
    });
    host.querySelectorAll('[data-multi-single]').forEach((button) => {
      button.addEventListener('click', () => {
        const group = button.dataset.multiSingle;
        const value = button.dataset.value;
        state[group] = state[group] === value ? '' : value;
        host.querySelectorAll(`[data-multi-single="${group}"]`).forEach((item) => {
          const on = item.dataset.value === state[group];
          item.classList.toggle('is-on', on);
          item.setAttribute('aria-pressed', String(on));
        });
      });
    });
    host.querySelectorAll('[data-text]').forEach((input) => {
      input.addEventListener('input', (event) => {
        state[event.target.dataset.text] = event.target.value;
      });
    });
    host.querySelectorAll('[data-open-condition]').forEach((button) => {
      button.addEventListener('click', () => openCondition(button.dataset.openCondition));
    });
    qs('[data-generate]', host)?.addEventListener('click', () => {
      const input = serialize();
      if (!hasClues(input)) {
        toast('先选一个心情、口味或写一句想吃的', 'err');
        return;
      }
      if (busy) return;
      error = '';
      onGenerate?.(input);
    });
  }

  function chooseOne({ title, sub, options, current, allowEmpty = true }, onPick) {
    const sheet = openSheet({
      title,
      sub,
      content: html`
        <div class="sheet-option-list">
          ${allowEmpty ? html`<button class="sheet-option ${!current ? 'is-on' : ''}" type="button" data-choice="">不限</button>` : ''}
          ${options.filter((item) => item.id !== '').map((item) => html`
            <button class="sheet-option ${current === item.id ? 'is-on' : ''}" type="button" data-choice="${item.id}">
              <span>${item.label}</span>${current === item.id ? icon('check') : ''}
            </button>
          `)}
        </div>
      `,
      onMount(body, close) {
        body.querySelectorAll('[data-choice]').forEach((button) => {
          button.addEventListener('click', () => {
            onPick(button.dataset.choice);
            close();
          });
        });
      }
    });
    return sheet;
  }

  function openCondition(key) {
    const meta = {
      budget: { title: '人均预算', options: BUDGETS, current: state.budget },
      people: { title: '这顿饭几个人', options: PEOPLE, current: state.people },
      scene: { title: '实际用餐环境', options: ENVIRONMENTS, current: state.scene },
      time: { title: '愿意花多久', options: TIMES, current: state.time }
    }[key];
    if (!meta) return;
    chooseOne(
      { ...meta, sub: '选一个最接近的条件，AI 会按它核对' },
      (value) => {
        state[key] = value;
        render();
      }
    );
  }

  function hasClues(input) {
    return Boolean(
      input.mood.length ||
        input.flavors.length ||
        input.budget ||
        input.people ||
        input.scene ||
        input.time ||
        input.difficulty ||
        input.methods.length ||
        input.atmosphere.length ||
        input.tasteNotes.length ||
        input.diets.length ||
        input.excludedText ||
        input.specialText ||
        input.freeText
    );
  }

  function serialize() {
    return {
      mood: [...state.mood],
      flavors: [...state.flavors],
      budget: state.budget,
      people: state.people,
      scene: state.scene,
      time: state.time,
      difficulty: state.difficulty,
      methods: [...state.methods],
      atmosphere: [...state.atmosphere],
      tasteNotes: [...state.tasteNotes],
      diets: [...state.diets],
      excludedText: splitExcluded(state.excludedText).join('、'),
      specialText: state.specialText.trim(),
      freeText: state.freeText.trim()
    };
  }

  function payloadOf(input) {
    return {
      mood: input.mood,
      flavors: input.flavors,
      budget: input.budget,
      peopleCount: input.people,
      diningScenario: input.scene,
      timeLimit: input.time,
      difficulty: input.difficulty,
      cookingMethods: input.methods,
      diningAtmosphere: input.atmosphere,
      tasteNotes: input.tasteNotes,
      dietaryRestrictions: input.diets,
      excludedIngredients: splitExcluded(input.excludedText),
      specialRequirements: input.specialText,
      freeText: input.freeText,
      excludedDishIds: [],
      excludedDishNames: [],
      batchIndex: 0,
      refine: ''
    };
  }

  function restore(input = {}) {
    state.mood = new Set(Array.isArray(input.mood) ? input.mood : []);
    state.flavors = new Set(Array.isArray(input.flavors) ? input.flavors : []);
    state.budget = String(input.budget || '');
    state.people = String(input.people || '');
    state.scene = String(input.scene || '');
    state.time = String(input.time || '');
    state.difficulty = String(input.difficulty || '');
    state.methods = new Set(Array.isArray(input.methods) ? input.methods : []);
    state.atmosphere = new Set(Array.isArray(input.atmosphere) ? input.atmosphere : []);
    state.tasteNotes = new Set(Array.isArray(input.tasteNotes) ? input.tasteNotes : []);
    state.diets = new Set(Array.isArray(input.diets) ? input.diets : []);
    state.excludedText = String(input.excludedText || '');
    state.specialText = String(input.specialText || '');
    state.freeText = String(input.freeText || '');
    error = '';
    render();
  }

  function setBusy(value) {
    busy = Boolean(value);
    const button = qs('[data-generate]', host);
    if (!button) return;
    button.disabled = busy;
    button.innerHTML = busy
      ? `${icon('refresh')} 正在理解你的条件…<span>通常需要 20–60 秒</span>`
      : `${icon('sparkles')} 为我寻味<span>AI 会结合心情、口味和硬条件推荐美食</span>`;
  }

  function setError(message) {
    error = String(message || '');
    const box = qs('[data-error]', host);
    if (!box) return;
    box.hidden = !error;
    const span = qs('span', box);
    if (span) span.textContent = error;
  }

  render();

  return {
    el: host,
    getInput: serialize,
    getPayload: () => payloadOf(serialize()),
    restore,
    setBusy,
    setError,
    focus: () => qs('[data-generate]', host)?.focus()
  };
}