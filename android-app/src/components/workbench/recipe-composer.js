import { html, icon, qs } from '../../lib/ui.js';
import { recipeContextNotes } from '../../lib/workshop-context.js';

const DIFFICULTIES = [
  { id: 'easy', label: '简单' },
  { id: 'medium', label: '中等' },
  { id: 'hard', label: '进阶' }
];

function blankRow() {
  return { name: '', amount: '', unit: '' };
}

function rowsFromIngredients(ingredients = []) {
  const rows = (Array.isArray(ingredients) ? ingredients : [])
    .map((item) => (typeof item === 'string' ? { name: item, amount: '', unit: '' } : {
      name: String(item?.name || item?.cn || ''),
      amount: item?.amount ?? '',
      unit: String(item?.unit || '')
    }))
    .filter((item) => item.name);
  return rows;
}

function joinRows(rows) {
  return rows
    .map((row) => {
      const name = String(row.name || '').trim();
      if (!name) return '';
      const amount = String(row.amount || '').trim();
      const unit = String(row.unit || '').trim();
      return `${name}${amount ? ` ${amount}${unit}` : ''}`;
    })
    .filter(Boolean)
    .join('、');
}

export function createRecipeComposer(host, { onGenerate, initialContext = null } = {}) {
  const context = initialContext || {};
  const state = {
    name: String(context.name || ''),
    servings: Math.min(12, Math.max(1, Number(context.servings) || 2)),
    difficulty: 'medium',
    maxMinutes: 0,
    taste: String(context.taste || ''),
    ingredients: rowsFromIngredients(context.ingredients?.length ? context.ingredients : []),
    seasonings: [],
    notes: String(context.notes || context.requirements || ''),
    activeList: 'ingredients',
    busy: false,
    error: '',
    context
  };

  function rowsOf() {
    return state[state.activeList];
  }

  function render({ focusIndex = -1 } = {}) {
    const rows = rowsOf();
    host.innerHTML = html`
      <div class="wx-compose rp-compose">
        <div class="wx-compose__intro">
          <div><span class="eyebrow">RECIPE STUDIO</span><h2>把想吃的菜，写成能执行的步骤</h2></div>
          <span class="wx-compose__badge">${state.context.source === 'recommendation' ? '来自推荐' : state.context.source === 'kitchen' ? '来自厨房' : '完整菜谱'}</span>
        </div>

        <section class="rp-basic" aria-label="菜谱基本信息">
          <div class="rp-basic__head"><b>基本信息</b><small>先定菜名与份量</small></div>
          <label class="rp-name">
            <span>菜名</span>
            <input class="wx-input" data-rp-name maxlength="30" value="${state.name}" placeholder="例如：麻婆豆腐、菌香鸡" aria-label="菜名" />
          </label>

          <div class="rp-meta-grid">
            <div class="rp-meta"><small>人数</small><span class="stepper"><button type="button" data-rp-servings="-1" aria-label="减少人数">−</button><b data-rp-servings-label>${state.servings}</b><button type="button" data-rp-servings="1" aria-label="增加人数">+</button></span></div>
            <div class="rp-meta"><small>最长用时</small><label class="rp-inline"><input class="wx-input" type="number" min="0" max="300" data-rp-minutes value="${state.maxMinutes}" aria-label="最长用时" /><em>分钟</em></label></div>
            <div class="rp-meta rp-meta--wide"><small>难度</small><div class="rp-segmented">${DIFFICULTIES.map((item) => html`<button type="button" class="${state.difficulty === item.id ? 'is-on' : ''}" data-rp-difficulty="${item.id}">${item.label}</button>`)}</div></div>
            <div class="rp-meta rp-meta--wide"><small>口味</small><input class="wx-input" data-rp-taste maxlength="30" value="${state.taste}" placeholder="少辣、清淡…" aria-label="口味偏好" /></div>
          </div>
        </section>

        <section class="rp-list ${rows.length ? '' : 'is-empty'}">
          <div class="rp-list__head">
            <div class="rp-list__tabs">
              <button type="button" class="${state.activeList === 'ingredients' ? 'is-on' : ''}" data-rp-list="ingredients">食材 <em>${state.ingredients.filter((x) => x.name.trim()).length}</em></button>
              <button type="button" class="${state.activeList === 'seasonings' ? 'is-on' : ''}" data-rp-list="seasonings">调味 <em>${state.seasonings.filter((x) => x.name.trim()).length}</em></button>
            </div>
            <button class="wx-link-btn" type="button" data-rp-add>${icon('plus')} 添加</button>
          </div>
          <div class="rp-rows" data-rp-rows>
            ${rows.length
              ? rows.map((row, index) => html`
                <div class="rp-row" data-rp-row="${index}">
                  <input class="wx-input" data-rp-row-name maxlength="30" value="${row.name}" placeholder="${state.activeList === 'ingredients' ? '食材名' : '调味名'}" aria-label="${state.activeList === 'ingredients' ? '食材名' : '调味名'}" />
                  <input class="wx-input" data-rp-row-amount maxlength="10" value="${row.amount}" placeholder="用量" aria-label="用量" />
                  <input class="wx-input rp-row__unit" data-rp-row-unit maxlength="6" value="${row.unit}" placeholder="单位" aria-label="单位" />
                  <button class="rp-row__del" type="button" data-rp-remove="${index}" aria-label="删除这一行">${icon('x')}</button>
                </div>
              `)
              : html`<p class="rp-empty">还没有${state.activeList === 'ingredients' ? '食材' : '调味料'}，点右上角「添加」开始。</p>`}
          </div>
          ${state.activeList === 'seasonings' && rows.length ? html`<p class="rp-list__hint">${icon('info')} 调味会一起交给现有菜谱生成接口，不伪造独立接口。</p>` : ''}
        </section>

        <label class="rp-notes">
          <span>烹饪要求 <em>可选</em></span>
          <input class="wx-input" data-rp-notes maxlength="200" value="${state.notes}" placeholder="家里没有烤箱、孩子不吃辣、想少油…" aria-label="烹饪要求" />
        </label>

        <div class="wx-inline-error" data-error ${state.error ? '' : 'hidden'}>${icon('alert')}<span>${state.error}</span></div>
        <button class="wx-primary" type="button" data-rp-generate ${state.busy ? 'disabled' : ''}>
          ${state.busy ? html`${icon('refresh')} 正在生成完整菜谱…` : html`${icon('book')} 生成完整菜谱`}
          <span>食材、用量、步骤和营养一次展开</span>
        </button>
      </div>
    `.toString();
    bind();
    if (focusIndex >= 0) {
      const row = qs(`[data-rp-row="${focusIndex}"] [data-rp-row-name]`, host);
      row?.focus();
    }
  }

  function bind() {
    qs('[data-rp-name]', host)?.addEventListener('input', (event) => {
      state.name = event.target.value;
    });
    qs('[data-rp-taste]', host)?.addEventListener('input', (event) => {
      state.taste = event.target.value;
    });
    qs('[data-rp-notes]', host)?.addEventListener('input', (event) => {
      state.notes = event.target.value;
    });
    qs('[data-rp-minutes]', host)?.addEventListener('input', (event) => {
      state.maxMinutes = Math.max(0, Math.min(300, Number(event.target.value) || 0));
    });
    host.querySelectorAll('[data-rp-servings]').forEach((button) => {
      button.addEventListener('click', () => {
        state.servings = Math.min(12, Math.max(1, state.servings + Number(button.dataset.rpServings)));
        qs('[data-rp-servings-label]', host).textContent = String(state.servings);
      });
    });
    host.querySelectorAll('[data-rp-difficulty]').forEach((button) => {
      button.addEventListener('click', () => {
        state.difficulty = button.dataset.rpDifficulty;
        host.querySelectorAll('[data-rp-difficulty]').forEach((x) => x.classList.toggle('is-on', x === button));
      });
    });
    host.querySelectorAll('[data-rp-list]').forEach((button) => {
      button.addEventListener('click', () => {
        state.activeList = button.dataset.rpList;
        render();
      });
    });
    qs('[data-rp-add]', host)?.addEventListener('click', () => {
      state[state.activeList].push(blankRow());
      render({ focusIndex: state[state.activeList].length - 1 });
    });
    host.querySelectorAll('[data-rp-remove]').forEach((button) => {
      button.addEventListener('click', () => {
        const list = state[state.activeList];
        list.splice(Number(button.dataset.rpRemove), 1);
        render();
      });
    });
    host.querySelectorAll('[data-rp-row]').forEach((row) => {
      const index = Number(row.dataset.rpRow);
      qs('[data-rp-row-name]', row)?.addEventListener('input', (event) => {
        state[state.activeList][index].name = event.target.value;
      });
      qs('[data-rp-row-amount]', row)?.addEventListener('input', (event) => {
        state[state.activeList][index].amount = event.target.value;
      });
      qs('[data-rp-row-unit]', row)?.addEventListener('input', (event) => {
        state[state.activeList][index].unit = event.target.value;
      });
    });
    qs('[data-rp-generate]', host)?.addEventListener('click', () => {
      if (state.busy) return;
      const name = state.name.trim();
      if (!name) {
        setError('先写一个菜名，再生成完整菜谱。');
        qs('[data-rp-name]', host)?.focus();
        return;
      }
      state.error = '';
      onGenerate?.(getInput());
    });
  }

  function getInput() {
    return {
      name: state.name.trim(),
      servings: state.servings,
      difficulty: state.difficulty,
      maxMinutes: state.maxMinutes,
      taste: state.taste.trim(),
      ingredients: state.ingredients.map((row) => ({ ...row })),
      seasonings: state.seasonings.map((row) => ({ ...row })),
      notes: state.notes.trim(),
      context: state.context
    };
  }

  function payload() {
    const input = getInput();
    const ingredientText = joinRows(state.ingredients);
    const seasoningText = joinRows(state.seasonings);
    const contextNotes = recipeContextNotes(state.context);
    const notes = [
      state.notes.trim(),
      seasoningText ? `调味料：${seasoningText}` : '',
      contextNotes
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 600);
    return {
      dishId: state.context.dishId && state.context.name === input.name ? state.context.dishId : '',
      dishName: input.name,
      servings: input.servings,
      difficulty: input.difficulty,
      ingredients: [ingredientText, seasoningText ? `调味：${seasoningText}` : ''].filter(Boolean).join('；'),
      maxMinutes: input.maxMinutes,
      taste: input.taste,
      notes
    };
  }

  function restore(input = {}) {
    state.name = String(input.name || '');
    state.servings = Math.min(12, Math.max(1, Number(input.servings) || 2));
    state.difficulty = ['easy', 'medium', 'hard'].includes(input.difficulty) ? input.difficulty : 'medium';
    state.maxMinutes = Math.max(0, Number(input.maxMinutes) || 0);
    state.taste = String(input.taste || '');
    const rows = rowsFromIngredients(input.ingredients || []);
    const seasonings = rowsFromIngredients(input.seasonings || []);
    state.ingredients = rows;
    state.seasonings = seasonings;
    state.notes = String(input.notes || '');
    state.context = input.context || {};
    state.error = '';
    render();
  }

  function setContext(next) {
    state.context = next || {};
    if (next?.name && !state.name) state.name = next.name;
    if (next?.servings) state.servings = Math.min(12, Math.max(1, Number(next.servings) || 2));
    if (next?.ingredients?.length) state.ingredients = rowsFromIngredients(next.ingredients);
    if (next?.taste) state.taste = next.taste;
    if (next?.notes) state.notes = next.notes;
    render();
  }

  function setBusy(value) {
    state.busy = Boolean(value);
    const button = qs('[data-rp-generate]', host);
    if (!button) return;
    button.disabled = state.busy;
    button.innerHTML = state.busy
      ? `${icon('refresh')} 正在生成完整菜谱…<span>通常需要 20–60 秒</span>`
      : `${icon('book')} 生成完整菜谱<span>食材、用量、步骤和营养一次展开</span>`;
  }

  function setError(message) {
    state.error = String(message || '');
    const box = qs('[data-error]', host);
    if (!box) return;
    box.hidden = !state.error;
    const span = qs('span', box);
    if (span) span.textContent = state.error;
  }

  render();
  return {
    el: host,
    getInput,
    getPayload: payload,
    restore,
    setContext,
    setBusy,
    setError,
    focus: () => qs('[data-rp-name]', host)?.focus()
  };
}