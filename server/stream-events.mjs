/**
 * 把模型的部分 JSON 转成前端认识的渐进式事件。
 *
 * 事件只描述"已经完整到达"的内容，不做字段猜测，也不提前补默认值。
 * 最终结果仍由原来的校验/normalize 函数生成，流式事件只负责让页面先看到。
 */

function text(value, max = 400) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function list(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => (typeof item === 'string' ? text(item, 60) : text(item?.name || item?.label, 60)))
    .filter(Boolean);
}

function emitOnce(seen, key, event, onEvent) {
  if (seen.has(key)) return;
  seen.add(key);
  onEvent?.(event);
}

function field(seen, key, value, onEvent, event) {
  const valueText = text(value, event.max || 400);
  if (!valueText) return;
  emitOnce(seen, key, { type: event.type, value: valueText, ...(event.extra || {}) }, onEvent);
}

function stringList(seen, key, value, onEvent, event) {
  const values = list(value);
  if (!values.length) return;
  values.forEach((item, index) => {
    emitOnce(seen, `${key}:${index}:${item}`, { type: event.type, value: item, index }, onEvent);
  });
}

/**
 * 推荐：优先菜名、推荐理由、简介、风味/食材/时间等菜品信息。
 * 兼容模型把 topPick 写成 featured / top 的情况。
 */
export function emitRecommendationPartial(raw, onEvent, seen = new Set()) {
  if (!raw || typeof raw !== 'object') return;
  const top = raw.topPick || raw.featured || raw.top;
  if (top && typeof top === 'object') {
    field(seen, 'dish_name', top.name, onEvent, { type: 'dish_name', max: 32 });
    field(seen, 'recommendation_reason', top.matchReason ?? top.reason ?? top.why, onEvent, {
      type: 'recommendation_reason',
      max: 320,
    });
    field(seen, 'description', top.description ?? top.intro ?? top.oneLiner, onEvent, {
      type: 'description',
      max: 240,
    });
    stringList(seen, 'flavor', top.flavor ?? top.flavors ?? top.taste, onEvent, { type: 'flavor' });
    stringList(seen, 'ingredients', top.ingredients, onEvent, { type: 'ingredient_name' });
    field(seen, 'cooking_method', top.cookingMethod ?? top.cookingStyle ?? top.method, onEvent, {
      type: 'cooking_method',
      max: 60,
    });
    field(seen, 'cooking_time', top.cookingTime ?? top.time, onEvent, { type: 'cooking_time', max: 60 });
    field(seen, 'estimated_cost', top.estimatedCost ?? top.cost, onEvent, { type: 'estimated_cost', max: 80 });
    field(seen, 'scene', top.scene ?? top.suitableScene ?? top.diningScene, onEvent, { type: 'scene', max: 60 });
    field(seen, 'difficulty', top.difficulty, onEvent, { type: 'difficulty', max: 20 });
    field(seen, 'confidence', top.confidence, onEvent, { type: 'confidence', max: 20 });
  }
  field(seen, 'summary', raw.summary, onEvent, { type: 'summary', max: 260 });
}

/**
 * 食材厨房：菜名先到，然后简介/风味、食材逐项、步骤逐项、配方设计。
 * ingredients 与 steps 的每一项都是完整对象才会解析出来，天然满足"一项一项出现"。
 */
export function emitKitchenPartial(raw, onEvent, seen = new Set()) {
  if (!raw || typeof raw !== 'object') return;
  field(seen, 'dish_name', raw.dish_name ?? raw.name, onEvent, { type: 'dish_name', max: 24 });
  field(seen, 'intro', raw.intro ?? raw.summary, onEvent, { type: 'description', max: 160 });
  stringList(seen, 'flavor_profile', raw.flavor_profile ?? raw.taste_profile, onEvent, { type: 'flavor' });
  field(seen, 'difficulty', raw.difficulty, onEvent, { type: 'difficulty', max: 20 });
  if (raw.servings !== undefined) {
    emitOnce(seen, `servings:${raw.servings}`, { type: 'servings', value: Number(raw.servings) || 2 }, onEvent);
  }
  if (raw.prep_minutes !== undefined) {
    emitOnce(seen, `prep_minutes:${raw.prep_minutes}`, {
      type: 'prep_minutes',
      value: Math.max(0, Number(raw.prep_minutes) || 0),
    }, onEvent);
  }
  if (raw.cook_minutes !== undefined) {
    emitOnce(seen, `cook_minutes:${raw.cook_minutes}`, {
      type: 'cook_minutes',
      value: Math.max(0, Number(raw.cook_minutes) || 0),
    }, onEvent);
  }

  if (Array.isArray(raw.ingredients)) {
    raw.ingredients.forEach((item, index) => {
      if (!item || typeof item !== 'object') return;
      const name = text(item.name, 30);
      if (!name) return;
      emitOnce(seen, `ingredient:${index}:${name}`, {
        type: 'ingredient',
        index,
        value: {
          name,
          amount: Number(item.amount) > 0 ? Number(item.amount) : null,
          unit: text(item.unit, 10) || 'g',
          role: item.role === 'aux' ? 'aux' : 'main',
          substitutable: item.substitutable !== false,
        },
      }, onEvent);
    });
  }

  if (Array.isArray(raw.steps)) {
    raw.steps.forEach((item, index) => {
      if (!item || typeof item !== 'object') return;
      const action = text(item.action ?? item.description, 300);
      if (!action) return;
      emitOnce(seen, `step:${index}:${action.slice(0, 24)}`, {
        type: 'step',
        index,
        value: {
          step: Math.max(1, Number(item.step) || index + 1),
          action,
          heat: text(item.heat ?? item.heat_level, 20),
          minutes: Math.max(0, Number(item.minutes ?? item.duration_minutes) || 0),
          note: text(item.note ?? item.tips, 160),
        },
      }, onEvent);
    });
  }

  const design = raw.flavor_design;
  if (design && typeof design === 'object') {
    const payload = {
      pairing_notes: text(design.pairing_notes ?? design.notes, 400),
      key_flavors: list(design.key_flavors ?? design.flavors),
      risk: text(design.risk, 200),
    };
    if (payload.pairing_notes || payload.key_flavors.length || payload.risk) {
      emitOnce(seen, `flavor_design:${payload.pairing_notes.slice(0, 24)}`, {
        type: 'flavor_design',
        value: payload,
      }, onEvent);
    }
  }
  field(seen, 'creation_notes', raw.creation_notes, onEvent, { type: 'creation_notes', max: 500 });
}

export { text as cleanStreamText };