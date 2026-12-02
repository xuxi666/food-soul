/**
 * 美食工坊统一菜谱上下文。
 *
 * AI推荐、食材厨房、图鉴、本机历史都先整理成这个结构，再交给菜谱制作标签。
 * 字段允许为空；菜谱页只把服务端实际支持的字段发送给 /api/recipe，
 * 其余上下文会合并进 notes / ingredients / taste，不伪造不存在的接口。
 */

const SOURCES = new Set(['recommendation', 'kitchen', 'atlas', 'manual', 'history']);

function safeJSON(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(String(value));
  } catch {
    return null;
  }
}

function text(value, max = 300) {
  return String(value || '').trim().slice(0, max);
}

export function normalizeRecipeContext(raw = {}) {
  const source = SOURCES.has(raw.source) ? raw.source : 'manual';
  const ingredients = (Array.isArray(raw.ingredients) ? raw.ingredients : [])
    .map((item) => (typeof item === 'string' ? item : item?.name || item?.cn || ''))
    .map((name) => text(name, 30))
    .filter(Boolean)
    .slice(0, 20);
  const analysis = raw.analysis && typeof raw.analysis === 'object' ? raw.analysis : null;
  const pairSource = analysis?.results?.pairs || analysis?.pairs;
  const pairs = Array.isArray(pairSource)
    ? pairSource
        .slice(0, 12)
        .map((pair) => ({ a: text(pair.a, 20), b: text(pair.b, 20), score: Number(pair.score) || 0, label: text(pair.label, 20) }))
        .filter((pair) => pair.a && pair.b)
    : [];
  return {
    name: text(raw.name || raw.dishName, 30),
    description: text(raw.description || raw.intro, 300),
    image: text(raw.image || raw.imageUrl, 500),
    source,
    dishId: text(raw.dishId, 40),
    servings: Math.min(12, Math.max(1, Number(raw.servings) || 2)),
    ingredients,
    requirements: text(raw.requirements || raw.extra, 300),
    notes: text(raw.notes, 600),
    taste: text(raw.taste, 30),
    recommendation: raw.recommendation && typeof raw.recommendation === 'object' ? raw.recommendation : null,
    analysis: analysis ? { ok: analysis.ok !== false, pairs, notes: Array.isArray(analysis.notes) ? analysis.notes.slice(0, 4) : [] } : null,
    createdRecipe: raw.createdRecipe && typeof raw.createdRecipe === 'object' ? raw.createdRecipe : null
  };
}

export function contextFromQuery(query = {}) {
  const rawIngredients = safeJSON(query.ingredients) ||
    (query.ingredients ? String(query.ingredients).split(/[、,，\n]/).map((x) => x.trim()).filter(Boolean) : []);
  return normalizeRecipeContext({
    name: query.name || query.dishName,
    description: query.description || query.intro,
    image: query.image || query.imageUrl,
    source: query.source,
    dishId: query.dishId,
    servings: query.servings,
    ingredients: rawIngredients,
    requirements: query.requirements || query.extra,
    notes: query.notes,
    taste: query.taste,
    recommendation: safeJSON(query.recommendation),
    analysis: safeJSON(query.analysis)
  });
}

export function recommendationRecipeContext(item, conditions = null) {
  if (!item?.name) return normalizeRecipeContext();
  const context = normalizeRecipeContext({
    name: item.name,
    description: item.description,
    image: item.image || item.imageUrl,
    source: 'recommendation',
    servings: 2,
    ingredients: (Array.isArray(item.ingredients) ? item.ingredients : []).map((x) => (typeof x === 'string' ? x : x?.name || '')),
    requirements: conditions?.freeText || '',
    recommendation: {
      summary: conditions?.summary || '',
      matchReason: item.matchReason || '',
      cookingMethod: Array.isArray(item.cookingMethod) ? item.cookingMethod.join(' / ') : item.cookingMethod || '',
      time: item.timeMinutes ? `${item.timeMinutes} 分钟` : item.cookingTime || '',
      difficulty: item.difficulty || '',
      conditions: conditions?.usedConditions || []
    }
  });
  return context;
}

export function kitchenRecipeContext(data, state = {}) {
  const recipe = data?.recipe || {};
  const analysis = data?.analysis || state.analysis || null;
  const pairs = Array.isArray(analysis?.pairs)
    ? analysis.pairs
    : Array.isArray(analysis?.results?.pairs)
      ? analysis.results.pairs
      : [];
  return normalizeRecipeContext({
    name: recipe.dish_name || state.dishName || 'AI 原创菜',
    description: recipe.intro || '',
    source: 'kitchen',
    servings: Number(recipe.servings) || Number(state.servings) || 2,
    ingredients: (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).map((item) => item?.name || ''),
    requirements: state.extra || '',
    taste: state.taste || '',
    createdRecipe: recipe,
    analysis: {
      ok: analysis?.ok !== false,
      pairs,
      notes: Array.isArray(analysis?.notes) ? analysis.notes : []
    }
  });
}

export function recipeContextNotes(context) {
  const parts = [];
  if (context.description) parts.push(context.description);
  if (context.recommendation?.matchReason) parts.push(`推荐理由：${context.recommendation.matchReason}`);
  if (context.recommendation?.conditions?.length) {
    const conditions = context.recommendation.conditions
      .map((item) => (typeof item === 'string' ? item : `${item?.label || ''}${item?.value || ''}`))
      .filter(Boolean)
      .join('；');
    if (conditions) parts.push(`推荐条件：${conditions}`);
  }
  if (context.analysis?.pairs?.length) {
    parts.push(
      `Epicure 真实搭配：${context.analysis.pairs
        .slice(0, 8)
        .map((pair) => `${pair.a}×${pair.b} ${Number(pair.score).toFixed(2)}`)
        .join('、')}`
    );
  }
  if (context.requirements) parts.push(`补充要求：${context.requirements}`);
  if (context.notes) parts.push(context.notes);
  return parts.join('\n').slice(0, 600);
}

export function recipeContextIngredients(context) {
  return (context.ingredients || []).join('、').slice(0, 200);
}

/** 转成广场发布页认识的菜谱草稿结构，保留原有分享接口。 */
export function toCommunityRecipe(data) {
  const recipe = data?.recipe;
  if (!recipe) return null;
  const ingredients = (Array.isArray(recipe.ingredients) ? recipe.ingredients : [])
    .map((item) => ({
      name: String(item?.name || '').slice(0, 30),
      amount: Number(item?.amount) || 0,
      unit: String(item?.unit || '').slice(0, 6)
    }))
    .filter((item) => item.name)
    .slice(0, 24);
  const steps = (Array.isArray(recipe.steps) ? recipe.steps : [])
    .map((step, index) => ({
      step: Number(step?.step) || index + 1,
      action: String(step?.description || step?.title || '').slice(0, 300),
      heat: String(step?.heat_level || '').slice(0, 12),
      minutes: Number(step?.duration_minutes) || 0
    }))
    .filter((step) => step.action)
    .slice(0, 20);
  if (!ingredients.length || !steps.length) return null;
  return {
    title: String(recipe.dish_name || 'AI 菜谱').slice(0, 24),
    intro: String(recipe.intro || '').slice(0, 160),
    cuisine: String(recipe.cuisine_style || '').slice(0, 16),
    tastes: (Array.isArray(recipe.taste_profile) ? recipe.taste_profile : []).slice(0, 5),
    difficulty: ['easy', 'medium', 'hard'].includes(recipe.difficulty) ? recipe.difficulty : 'medium',
    minutes: (Number(recipe.prep_time_minutes) || 0) + (Number(recipe.cook_time_minutes) || 0),
    ingredients,
    steps,
    flavor: (Array.isArray(recipe.taste_profile) ? recipe.taste_profile.join('、') : '').slice(0, 300),
    origin: 'ai-original',
    model: ''
  };
}