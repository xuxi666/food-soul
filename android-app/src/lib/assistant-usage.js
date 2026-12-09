/**
 * AI 助手的轻量使用记录与动态推荐。
 *
 * 这里只保存“功能、时间、次数、最近一个菜名/食材关键词”，不保存完整聊天记录，
 * 也不上传到服务端。推荐和快捷功能排序全部由本机真实操作 + 现有历史记录推导；
 * 没有记录时严格回退到原来的五条通用示例。
 */
import {
  listCreationHistory,
  listRecipeHistory,
  listRecommendationHistory,
  listSearchHistory
} from './store.js';

const STORAGE_KEY = 'foodsoul.android.v1.assistantUsage';
const MAX_RECENT = 6;

export const ASSISTANT_FEATURE_IDS = ['recommend', 'recipe', 'nutrition', 'epicure', 'atlas'];

export const MODE_PREFIX = {
  recommend: '寻味推荐（告诉我你的心情、口味或预算）：',
  recipe: '智能菜谱（输入您想做的菜）：',
  nutrition: '营养测算（输入菜品或食材及用量）：',
  epicure: '风味厨房（输入现有食材或搭配需求）：',
  atlas: '美食图鉴（输入菜名或想了解的内容）：'
};

export const DEFAULT_PROMPTS = [
  '今天不知道吃什么，根据我的口味和预算推荐几道菜',
  '查询红烧肉或家常菜的详细做法与食材清单',
  '帮我算算一碗牛肉面加一个煎蛋的热量和营养成分',
  '手头有鸡胸肉和番茄，用风味图谱帮我设计创意搭配',
  '聊聊八大菜系里川菜和粤菜的核心味型区别'
];

function emptyUsage() {
  return {
    features: Object.fromEntries(ASSISTANT_FEATURE_IDS.map((id) => [id, { count: 0, lastAt: 0 }])),
    lastMode: '',
    lastNeed: '',
    lastDish: '',
    lastIngredients: [],
    promptCursor: 0,
    updatedAt: 0
  };
}

function readUsage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyUsage();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyUsage();
    const base = emptyUsage();
    const features = base.features;
    for (const id of ASSISTANT_FEATURE_IDS) {
      const item = parsed.features?.[id];
      features[id] = {
        count: Math.max(0, Number(item?.count) || 0),
        lastAt: Math.max(0, Number(item?.lastAt) || 0)
      };
    }
    return {
      ...base,
      ...parsed,
      features,
      lastIngredients: Array.isArray(parsed.lastIngredients)
        ? parsed.lastIngredients.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 3)
        : []
    };
  } catch {
    return emptyUsage();
  }
}

function writeUsage(usage) {
  try {
    usage.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // 存储不可用时不阻断语音/输入；只是本轮无法跨重启保留排序。
  }
}

function cleanNeed(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^[（(].*?[）)]\s*/, '')
    .slice(0, 80)
    .trim();
}

/** 只截取用户输入里适合做推荐语的关键词，不保存整段对话。 */
function extractNeed(text) {
  let value = cleanNeed(text);
  for (const prefix of Object.values(MODE_PREFIX)) {
    if (value.startsWith(prefix)) value = value.slice(prefix.length);
  }
  value = value
    .replace(/^(请|帮我|麻烦|我想|想要|想|来|给我|查询|查一下|查查|计算|算算|介绍一下|介绍)/, '')
    .trim();
  return value.slice(0, 44);
}

function extractDish(text) {
  let value = extractNeed(text)
    .replace(/[。！？?；;].*$/, '')
    .replace(/^(做|学做|来一道|想吃|想做|要一个|要一份)/, '')
    .replace(/^(?:一道|一份|一个)/, '')
    .replace(/的?(?:详细)?(?:做法|菜谱|步骤|食材清单|热量|营养|卡路里|介绍).*$/, '')
    .replace(/^(?:用|把|拿)/, '')
    .trim();
  value = value.split(/[、，,和或]/).map((x) => x.trim()).filter(Boolean)[0] || value;
  if (!value || value.length > 24) return '';
  return value;
}

function extractIngredients(text) {
  const value = extractNeed(text)
    .replace(/^(?:手头有|冰箱里有|家里有|有|用)/, '')
    .replace(/(?:帮我|请|设计|创意|搭配|做一道|做什么).*$/, '')
    .trim();
  return value
    .split(/[、，,和+＋/]/)
    .map((x) => x.trim().replace(/^(?:用|把|拿|从)/, ''))
    .filter((x) => x.length >= 1 && x.length <= 12)
    .filter((x) => !/风味|图谱|搭配|食材|推荐|菜谱|帮我|设计|创意/.test(x))
    .slice(0, 3);
}

/** 记录一次真实点击/发送；不记录 AI 回答，也不记录完整对话。 */
export function recordAssistantUse(mode, text = '') {
  if (!ASSISTANT_FEATURE_IDS.includes(mode)) return;
  const usage = readUsage();
  const feature = usage.features[mode] || { count: 0, lastAt: 0 };
  feature.count += 1;
  feature.lastAt = Date.now();
  usage.features[mode] = feature;
  usage.lastMode = mode;
  if (text) {
    const need = extractNeed(text);
    if (need) usage.lastNeed = need;
    if (mode === 'recipe' || mode === 'nutrition' || mode === 'atlas') {
      const dish = extractDish(text);
      if (dish) usage.lastDish = dish;
    }
    if (mode === 'epicure') {
      const items = extractIngredients(text);
      if (items.length) usage.lastIngredients = items;
    }
  }
  writeUsage(usage);
}

function recipeNameOf(record) {
  return String(
    record?.context?.name ||
      record?.data?.recipe?.dish_name ||
      record?.data?.recipe?.name ||
      record?.created?.recipe?.dish_name ||
      record?.created?.recipe?.name ||
      record?.dish?.name ||
      ''
  ).trim();
}

function recommendationNamesOf(record) {
  const result = record?.result || record?.data || {};
  return [result?.topPick, ...(Array.isArray(result?.recommendations) ? result.recommendations : [])]
    .filter(Boolean)
    .map((item) => String(item?.name || '').trim())
    .filter(Boolean);
}

function unique(list) {
  const seen = new Set();
  return list.filter((item) => {
    const value = String(item || '').trim();
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function historyContext() {
  const usage = readUsage();
  const recipes = listRecipeHistory();
  const creations = listCreationHistory();
  const recommendations = listRecommendationHistory();
  const searches = listSearchHistory();
  const dishes = unique([
    usage.lastDish,
    ...recipes.map(recipeNameOf),
    ...creations.map(recipeNameOf),
    ...recommendations.flatMap(recommendationNamesOf),
    ...searches
  ]).slice(0, 8);
  const ingredients = unique(usage.lastIngredients || []).slice(0, 5);
  const hasHistory = Boolean(
    usage.lastMode ||
      usage.lastNeed ||
      recipes.length ||
      creations.length ||
      recommendations.length ||
      searches.length ||
      ASSISTANT_FEATURE_IDS.some((id) => usage.features[id]?.count > 0)
  );
  return { usage, dishes, ingredients, hasHistory };
}

/** 只按真实最近使用时间和次数排序；没有记录时保持产品默认顺序。 */
export function orderedFeatureIds(ids) {
  const usage = readUsage();
  const fallbackIndex = new Map(ids.map((id, index) => [id, index]));
  const hasHistory = ASSISTANT_FEATURE_IDS.some((id) => usage.features[id]?.lastAt > 0);
  if (!hasHistory) return [...ids];
  return [...ids].sort((a, b) => {
    const left = usage.features[a] || { count: 0, lastAt: 0 };
    const right = usage.features[b] || { count: 0, lastAt: 0 };
    if (right.lastAt !== left.lastAt) return right.lastAt - left.lastAt;
    if (right.count !== left.count) return right.count - left.count;
    return (fallbackIndex.get(a) || 0) - (fallbackIndex.get(b) || 0);
  });
}

function templatesFor(mode, { dish, ingredient, need }) {
  const d = dish || '';
  const i = ingredient || '';
  const n = need || '';
  // 有历史时，所有带具体菜名/食材的句子都必须来自真实记录；
  // 没有足够记录时只用不含具体菜名的通用句式，绝不虚构用户做过某道菜。
  const templates = {
    recommend: [
      n ? `按“${n}”帮我推荐几道合适的中餐` : '今天想吃点开胃的，预算 30 元左右，推荐几道菜',
      d ? `推荐一道和${d}口味相近、但做法更省事的菜` : '想吃得清淡一点，帮我配一桌两菜一汤',
      i ? `冰箱里有${i}，按这些食材帮我推荐今晚吃什么` : '两个人吃饭，想控制预算，帮我推荐三菜一汤',
      d ? `最近关注${d}，还有哪些口味相近的菜值得试？` : '推荐几道适合带饭、第二天加热也好吃的家常菜',
      i ? `用${i}再搭配两道菜，帮我凑一顿完整的饭` : '今天心情一般，想吃点热乎的，有什么推荐？',
      '想请朋友来家里吃饭，帮我按人数和预算配一桌',
      '最近想少吃点油，推荐几道少油但不寡淡的菜'
    ],
    recipe: [
      i ? `用${i}做一道简单的家常菜，告诉我详细步骤` : '用现有食材做一道简单的家常菜，告诉我详细步骤',
      d ? `帮我做一道适合两个人吃的${d}` : '帮我做一道适合两个人吃的家常菜，步骤写清楚',
      i ? `家里有${i}，可以做什么菜？` : '家里有常见食材，可以做什么菜？',
      d ? `帮我把${d}的做法改得少油一些` : '帮我把常做的家常菜改得少油一些',
      d ? `制作一道${d}，食材用量按两人份写` : '制作一道适合新手的家常菜，食材用量按两人份写',
      d ? `我想学做${d}，把食材用量和火候讲清楚` : '我想学做一道家常菜，把食材用量和火候讲清楚',
      '给我一道 30 分钟内能完成的下饭菜，步骤尽量简单'
    ],
    nutrition: [
      d ? `帮我计算一份${d}的热量和蛋白质` : '帮我计算一份家常菜的热量和蛋白质',
      d ? `${d}一份大概多少热量？` : '一顿普通家常饭大概有多少热量？',
      '帮我分析今天这顿饭的营养是否均衡',
      d ? `少油版${d}能减少多少脂肪？` : '少油做法能减少多少脂肪？',
      d ? `${d}的主要营养构成是什么？` : '一荤一素的搭配，蛋白质和碳水大概是多少？',
      d ? `${d}一份大概多少碳水，适合减脂期吃吗？` : '减脂期吃家常菜，碳水和脂肪怎么控制？',
      '帮我算算早餐常见搭配的营养'
    ],
    epicure: [
      i ? `${i}，帮我设计一道新菜` : '用现有食材，帮我设计一道新菜',
      i ? `用风味图谱分析${i}的搭配，再给一个创意做法` : '用风味图谱分析手头食材的搭配，再给一个创意做法',
      i ? `冰箱里有${i}，帮我找一组真实的风味搭配` : '手头有两种食材，帮我找一组真实的风味搭配',
      d ? `把${d}的味型拆开，换成另一种食材组合` : '把一道家常菜的味型拆开，换成另一种食材组合',
      i ? `用${i}做一道融合菜，配一组不违和的食材` : '想做一道融合菜，用风味图谱帮我配一组不违和的食材',
      i ? `${i}适合加什么香料？用图谱说明理由` : '常见食材适合加什么香料？用图谱说明理由',
      '冰箱里只剩几样食材，帮我设计一道创意菜'
    ],
    atlas: [
      d ? `介绍一下${d}的菜系、特色和口味` : '介绍一下我最近关注的菜属于什么菜系',
      d ? `${d}属于哪个菜系？有什么典故和代表做法` : '家常菜常见的菜系分类和口味特点是什么？',
      '川菜和粤菜的核心味型区别是什么？',
      '八大菜系里，哪几个最适合新手按味型入门？',
      d ? `我想了解${d}的特点，顺便推荐一道相近的菜` : '我想了解一个菜系的特点，顺便推荐相近的菜',
      '中国菜里的“鲜”和“香”分别靠什么技法建立？',
      '给我讲讲几个主要菜系各自最值得先了解的特点'
    ]
  };
  return templates[mode] || [];
}

/**
 * 生成五条推荐。同一条记录下，只有用户再次打开时才轮换顺序/句式；
 * 内容始终来自真实记录（菜名、食材、最近需求），不会编造一个不存在的历史。
 */
export function buildDynamicPrompts({ mode = '', rotate = false } = {}) {
  const { usage, dishes, ingredients, hasHistory } = historyContext();
  if (!hasHistory) {
    return DEFAULT_PROMPTS.slice(0, 5).map((text, index) => ({
      text,
      mode: ASSISTANT_FEATURE_IDS[index] || ''
    }));
  }

  let activeMode = mode || usage.lastMode;
  if (!ASSISTANT_FEATURE_IDS.includes(activeMode)) {
    activeMode = ASSISTANT_FEATURE_IDS
      .map((id) => ({ id, lastAt: usage.features[id]?.lastAt || 0 }))
      .sort((a, b) => b.lastAt - a.lastAt)[0]?.id || 'recommend';
  }

  if (rotate) {
    usage.promptCursor = (Number(usage.promptCursor) || 0) + 1;
    writeUsage(usage);
  }
  const offset = Math.max(0, Number(usage.promptCursor) || 0);
  const dish = dishes[0] || '';
  const ingredient = ingredients.slice(0, 3).join('、');
  const need = usage.lastNeed || '';
  const candidates = templatesFor(activeMode, { dish, ingredient, need });
  const rotated = candidates.length
    ? candidates.map((_, index) => candidates[(index + offset) % candidates.length])
    : [];
  const fromMode = unique(rotated).slice(0, 5);

  // 每条推荐带上它所属的功能，点击后直接切到对应前缀和业务流程；
  // 不能靠 detectIntent 二次猜，否则“推荐一道……”会被“做法”误判成菜谱。
  return fromMode.map((text) => ({ text, mode: activeMode }));
}

/** 只清空 AI 助手自身的行为记录；历史菜谱/收藏等业务数据不受影响。 */
export function resetAssistantUsage() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}