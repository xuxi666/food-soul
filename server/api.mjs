import crypto from 'node:crypto';

import { DISHES } from '../src/data/dishes.js';
import { PERSONALITY_BY_ID } from '../src/data/personalities.js';
import { TASTE_BY_ID, CUISINE_BY_ID, TASTES } from '../src/data/cuisines.js';
import { buildDishSystemPrompt, buildAIDishSystemPrompt, buildCategorySystemPrompt, buildMascotSystemPrompt, buildRecipePrompt, buildSuggestionPrompt } from './prompt.mjs';
import { validateRecipe } from './recipe-schema.mjs';
import { getRecipeImage } from './recipe-image.mjs';
import { resolveRecommendationImage } from './recommendation-image.mjs';
import { epicureStatus, toolsPublic } from './epicure-client.mjs';
import { ingredientLibrary, buildNetwork, pairingOf } from './epicure-service.mjs';
import { queryCatalog, catalogStats, catalogCategories, syncCatalog, catalogReady, randomStarters } from './epicure-catalog.mjs';
import { resolveIngredient, resolveLoose as resolveLooseIngredient, analyze as epicureAnalyze, scoreDishes, runTool, autoAddIngredients } from './epicure-service.mjs';
import { buildCreativePrompt, buildChatFlavorContext } from './epicure-prompts.mjs';
import { validateCreative } from './epicure-recipe-schema.mjs';
import { callTool as epicureCall } from './epicure-client.mjs';
import { demoGreeting, demoCategoryGreeting } from './demo.mjs';
import { listComments, addComment, toggleLike, reportComment, deleteComment, commentCountByDish, updateCommentAvatar } from './store.mjs';
import { listPosts, addPost, toggleLike as togglePostLike, addComment as addPostComment, reportPost, removePost, saveImage, postStats, findPost, aiReplyStats, updateAuthorAvatar, KINDS } from './community.mjs';
import { searchDishVideos, searchVideos } from './videos.mjs';
import { searchDishes, findDish, generatedDishes, localDishesPage } from './dish-search.mjs';
import { recommend, normalizeConditions, normalizeFeedbackPayload } from './recommendations.mjs';
import { lookupDish, lookupLibrary, rememberLookup, takeLookup, attachSourceSupport } from './recipe-lookup.mjs';
import { personaForCategory, dishesForCategory } from '../src/data/categories.js';
import { extractJSON } from './json-utils.mjs';
import { parsePartialJson } from './partial-json.mjs';
import { emitKitchenPartial } from './stream-events.mjs';
import { chatStream, complete } from './ai-adapter.mjs';
import { checkDomainConversation, checkDomainText, domainRefusal, guardDomainRequest, isDomainRefusal } from './ai-domain.mjs';
import { getCurrentUser, setSessionCookie, clearSessionCookie, requireUser, requireAdmin, sameOrigin, syncRole } from './auth.mjs';
import { createUser, findUserByEmail, findUserById, insertRecommendationFeedback, updateUserName, updateUserAvatar } from './db.mjs';
import { getAppRelease, publicAppRelease } from './app-release.mjs';
import { hashPassword, verifyPassword } from './security.mjs';
import { getAIStatus, getAIConfig, testUserConfig, saveUserConfig, deleteUserConfig, listUserModels, markAIConfigStatus } from './ai-config.mjs';
import { resolveAIConfig, getSiteMode, getSiteAIStatus } from './site-ai.mjs';
import { analyzeNutrition, nutritionPublicInfo } from './nutrition-service.mjs';
import { rateLimit } from './rate-limit.mjs';
import { handleAdmin, getAssetOverrides, submitReport } from './admin-routes.mjs';
import { handleMapApi } from './map-api.mjs';

/* ------------------------------------------------------------------ *
 * 小工具
 * ------------------------------------------------------------------ */

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function httpError(status, message, code = '') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * 读取 JSON 请求体。
 * 超过上限时不再 req.destroy()（那会让 Nginx 看到上游断连并返回 502），
 * 而是丢弃剩余数据并抛出带 413 的异常，由入口统一回明确状态码。
 */
function readJson(req, limit = 200_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        req.resume(); // 继续消费但丢弃，保证还能正常写回响应
        reject(httpError(413, `请求体过大（上限 ${Math.round(limit / 1024 / 1024)}MB）`, 'payload_too_large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) return;
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(httpError(400, '请求体不是合法 JSON', 'invalid_json'));
      }
    });
    req.on('error', reject);
  });
}


function guest(req) {
  const id = String(req.headers['x-guest-id'] || '').slice(0, 60);
  const name = decodeURIComponent(String(req.headers['x-guest-name'] || '')).slice(0, 16);
  return { id: id || 'anonymous', name: name || '访客' };
}

/* ------------------------------------------------------------------ *
 * 聊天（SSE 流式）
 * ------------------------------------------------------------------ */

function openSSE(res) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
}

function sse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

// 人格解析：dish.personality 优先，缺失时回退到主味型人格（口味共享人格基底）
function personaFor(dish) {
  if (!dish) return null;
  return PERSONALITY_BY_ID[dish.personality] || PERSONALITY_BY_ID[dish.tastes?.[0]] || null;
}

// 分类人格与分类菜品由 src/data/categories.js 统一推导（前端聊天页共用同一份逻辑）

/* ------------------------------------------------------------------ *
 * 账号与用户级 AI 配置
 * ------------------------------------------------------------------ */

/** 当前请求的操作者标识：登录用户用 id，游客按 IP 区分（限流与短时缓存隔离） */
function actorKey(req, user) {
  if (user) return user.id;
  const ip =
    String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
    req.socket?.remoteAddress ||
    'unknown';
  return `guest:${ip}`;
}

/**
 * AI 入口统一鉴权（后端最终裁决，不看前端传的任何身份字段）。
 * - 登录用户：内置 AI 开启时用内置，否则用自己已验证的个人配置
 * - 游客：只能用管理员开启的内置 AI；未开启时返回 ai_disabled，而不是要求登录
 * - 游客单独限流，避免内置 AI 被匿名刷量
 * 返回 null 表示已经写过错误响应。
 */
function resolveAIForRequest(req, res, scope = 'ai') {
  const user = getCurrentUser(req);
  if (!user) {
    const rl = rateLimit(req, `guest-${scope}`, 20, 60_000);
    if (!rl.ok) {
      send(res, 429, { error: `AI 调用过于频繁，请 ${rl.retryAfter} 秒后再试`, code: 'rate_limited' });
      return null;
    }
  }
  const ai = resolveAIConfig(user);
  if (!ai.ok) {
    const status = ai.code === 'auth_required' ? 401 : 409;
    send(res, status, { error: ai.message, code: ai.code });
    return null;
  }
  return { user, ai };
}

/** 记录个人 AI 配置的健康状态；游客走内置 AI，没有个人配置可记 */
function noteAIStatus(user, status, err) {
  if (!user) return;
  markAIConfigStatus(user.id, status, err);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function publicUser(user) {
  return user
    ? { id: user.id, email: user.email, name: user.name, avatar: user.avatar || '', role: user.role || 'user' }
    : null;
}

function authPayload(user) {
  return {
    user: publicUser(user),
    ai: getAIStatus(user?.id),
    // 全站内置 AI 模式（只含开关与模型名，不含任何密钥）
    siteAi: getSiteMode(),
  };
}

async function handleRegister(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const rl = rateLimit(req, 'register', 8, 60_000);
  if (!rl.ok) return send(res, 429, { error: `尝试过于频繁，请 ${rl.retryAfter} 秒后再试` });

  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
  const password = String(body.password || '');
  const name = String(body.name || '').trim().slice(0, 20) || email.split('@')[0].slice(0, 20) || '食客';

  if (!EMAIL_RE.test(email)) return send(res, 400, { error: '请输入有效邮箱' });
  if (password.length < 8 || password.length > 128) return send(res, 400, { error: '密码至少 8 位' });
  if (findUserByEmail(email)) return send(res, 409, { error: '该邮箱已注册' });

  const { hash, salt } = hashPassword(password);
  const user = createUser({
    id: crypto.randomUUID(),
    email,
    name,
    passwordHash: hash,
    passwordSalt: salt,
  });
  setSessionCookie(req, res, user.id);
  // 白名单邮箱注册即为管理员（角色由服务端环境变量决定）
  return send(res, 200, authPayload(syncRole(user)));
}

async function handleLogin(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const rl = rateLimit(req, 'login', 10, 60_000);
  if (!rl.ok) return send(res, 429, { error: `尝试过于频繁，请 ${rl.retryAfter} 秒后再试` });

  const body = await readJson(req);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 120);
  const password = String(body.password || '');
  const row = findUserByEmail(email);
  if (!row || !verifyPassword(password, row.password_hash, row.password_salt)) {
    return send(res, 401, { error: '邮箱或密码错误' });
  }
  setSessionCookie(req, res, row.id);
  return send(
    res,
    200,
    authPayload(syncRole({ id: row.id, email: row.email, name: row.name, avatar: row.avatar || '', role: row.role }))
  );
}

const PROFILE_AVATAR_RE = /^\/uploads\/[a-f0-9-]+\.(jpg|jpeg|png|webp|gif)$/i;

async function handleUpdateProfile(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const user = requireUser(req, res, send, '请先登录后再修改资料');
  if (!user) return;
  const body = await readJson(req);

  const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
  const name = hasName ? String(body.name || '').trim().slice(0, 20) : user.name;
  if (!name || name.length < 1) return send(res, 400, { error: '昵称至少 1 个字' });

  const hasAvatar = Object.prototype.hasOwnProperty.call(body, 'avatar');
  const avatar = hasAvatar ? String(body.avatar || '').trim() : user.avatar || '';
  if (avatar && !PROFILE_AVATAR_RE.test(avatar)) {
    return send(res, 400, { error: '头像地址不合法，请重新上传' });
  }

  const nameChanged = name !== user.name;
  const avatarChanged = avatar !== (user.avatar || '');
  if (nameChanged) updateUserName(user.id, name);
  if (avatarChanged) updateUserAvatar(user.id, avatar);
  if (avatarChanged) {
    // 社区帖子、帖子评论、菜品评论都保存了作者快照，改头像时一起刷新。
    updateAuthorAvatar(user.id, avatar);
    updateCommentAvatar(user.id, avatar);
  }

  const updated = findUserById(user.id) || { ...user, name, avatar };
  return send(res, 200, authPayload(updated));
}

async function handleLogout(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  clearSessionCookie(req, res);
  return send(res, 200, { ok: true });
}

async function handleMe(req, res) {
  const user = getCurrentUser(req);
  return send(res, 200, authPayload(user));
}

async function handleAIConfigGet(req, res) {
  const user = requireUser(req, res, send);
  if (!user) return;
  const config = getAIConfig(user.id);
  const status = getAIStatus(user.id);
  return send(res, 200, {
    ...status,
    baseUrl: config?.baseUrl || '',
    keyConfigured: Boolean(config?.apiKey),
  });
}

async function handleAITest(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const user = requireUser(req, res, send);
  if (!user) return;
  const rl = rateLimit(req, `ai-test:${user.id}`, 10, 60_000);
  if (!rl.ok) return send(res, 429, { error: `测试过于频繁，请 ${rl.retryAfter} 秒后再试` });

  const body = await readJson(req);
  const result = await testUserConfig(user.id, body);
  return send(res, 200, result);
}

async function handleAISave(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const user = requireUser(req, res, send);
  if (!user) return;
  const rl = rateLimit(req, `ai-save:${user.id}`, 10, 60_000);
  if (!rl.ok) return send(res, 429, { error: `保存过于频繁，请 ${rl.retryAfter} 秒后再试` });

  const body = await readJson(req);
  const result = await saveUserConfig(user.id, body);
  if (!result.ok) return send(res, 400, { error: result.error, code: result.code });
  return send(res, 200, result);
}

async function handleAIDelete(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const user = requireUser(req, res, send);
  if (!user) return;
  const ai = deleteUserConfig(user.id);
  return send(res, 200, { ok: true, ai });
}

async function handleAIModels(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const user = requireUser(req, res, send);
  if (!user) return;
  const rl = rateLimit(req, `ai-models:${user.id}`, 15, 60_000);
  if (!rl.ok) return send(res, 429, { error: `请求过于频繁，请 ${rl.retryAfter} 秒后再试` });

  const body = await readJson(req);
  const result = await listUserModels(user.id, body);
  return send(res, 200, result);
}

function normalizeAIDishContext(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').replace(/\s+/g, ' ').trim().slice(0, 32);
  if (name.length < 2) return null;
  const text = (value, len) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, len);
  const strings = (value, max, len) => (Array.isArray(value) ? value : [])
    .map((x) => text(x, len))
    .filter(Boolean)
    .slice(0, max);
  const number = (value) => {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const ingredientDetails = (Array.isArray(raw.ingredientDetails) ? raw.ingredientDetails : [])
    .slice(0, 16)
    .map((row) => {
      if (!row || typeof row !== 'object') return null;
      const label = text(row.name || row.inputName, 30);
      if (!label) return null;
      return {
        name: label,
        inputName: text(row.inputName || row.name, 30),
        amount: number(row.amount),
        unit: text(row.unit, 12),
        estimated: Boolean(row.estimated),
        matched: Boolean(row.matched),
      };
    })
    .filter(Boolean);
  const nutrientKeys = ['energyKcal', 'proteinG', 'fatG', 'carbsG', 'fiberG', 'sugarG', 'sodiumMg', 'saturatedFatG', 'cholesterolMg'];
  const rawPerServing = raw.nutrition && typeof raw.nutrition === 'object' ? raw.nutrition.perServing : null;
  const perServing = rawPerServing && typeof rawPerServing === 'object'
    ? Object.fromEntries(nutrientKeys.map((key) => [key, number(rawPerServing[key])]))
    : null;
  const hasNutrition = perServing && Object.values(perServing).some((value) => value !== null);
  return {
    name,
    description: text(raw.description || raw.intro, 300),
    flavor: strings(raw.flavor ?? raw.tasteNames, 8, 24),
    ingredients: strings(raw.ingredients, 16, 30),
    ingredientDetails,
    cookingMethod: text(raw.cookingMethod || raw.cookingStyle, 40),
    nutrition: hasNutrition
      ? {
          dataLabel: text(raw.nutrition.dataLabel, 30),
          dataType: text(raw.nutrition.dataType, 20),
          servings: number(raw.nutrition.servings),
          perServing,
        }
      : null,
    cookingTime: text(raw.cookingTime, 60),
    estimatedCost: text(raw.estimatedCost, 80),
    difficulty: text(raw.difficulty, 30),
    matchReason: text(raw.matchReason || raw.reason, 320),
    confidence: text(raw.confidence, 20),
  };
}

async function handleChat(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const ctx = resolveAIForRequest(req, res, 'chat');
  if (!ctx) return;
  const { user, ai } = ctx;

  const body = await readJson(req);
  const askedKind = body.kind || body.mode;
  const kind = askedKind === 'taste' ? 'taste' : askedKind === 'cuisine' ? 'cuisine' : '';
  const mode = kind ? 'category' : body.mode === 'mascot' ? 'mascot' : body.mode === 'ai_dish' ? 'ai_dish' : 'dish';
  const aiDish = mode === 'ai_dish' ? normalizeAIDishContext(body.aiDish) : null;
  if (mode === 'ai_dish' && !aiDish) {
    return send(res, 400, { error: '缺少 AI 推荐菜品信息', code: 'ai_dish_context_required' });
  }
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1200) }));

  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  if (!lastUser) return send(res, 400, { error: '缺少用户消息' });
  const domain = checkDomainConversation(messages, lastUser.content);

  let meta = null;
  let persona = null;
  let dish = null;
  let categoryDishes = [];

  if (mode === 'category') {
    const categoryId = String(body.categoryId || '').slice(0, 40);
    meta = kind === 'taste' ? TASTE_BY_ID[categoryId] : CUISINE_BY_ID[categoryId];
    if (!meta) return send(res, 404, { error: '未找到该菜系或口味' });
    persona = personaForCategory(kind, meta.id);
    categoryDishes = dishesForCategory(kind, meta.id);
    // 上下文菜品是可选的：只作为聊天话题，不决定人格
    dish = body.contextDishId ? findDish(body.contextDishId) : null;
  } else if (mode === 'dish') {
    dish = findDish(body.dishId);
    if (!dish) return send(res, 404, { error: '未找到该菜品' });
    persona = personaFor(dish);
  }

  openSSE(res);
  const controller = new AbortController();
  req.on('close', () => controller.abort());

  sse(res, {
    type: 'meta',
    mode,
    kind: kind || null,
    categoryId: meta?.id || null,
    categoryName: meta?.name || null,
    aiConfigured: true,
    provider: ai.config.provider,
    model: ai.config.model,
    dishId: dish?.id || null,
    personaId: persona?.id || null,
    dishName: aiDish?.name || null,
  });

  // 明显无关的请求不进入模型，直接用同一套自然拒绝话术回流。
  if (!domain.ok) {
    sse(res, { type: 'delta', text: domainRefusal(lastUser.content) });
    sse(res, { type: 'done' });
    res.end();
    return;
  }

  try {
    const system =
      mode === 'mascot'
        ? buildMascotSystemPrompt()
        : mode === 'ai_dish'
          ? buildAIDishSystemPrompt(aiDish, body.userNeeds)
          : mode === 'category'
            ? buildCategorySystemPrompt({
                kind,
                meta,
                persona,
                dishes: categoryDishes,
                contextDish: dish,
              })
            : buildDishSystemPrompt(dish, persona);

    // Epicure 只在用户明确问搭配/相似/菜系/差异时补一段实测数据，失败静默跳过
    let finalSystem = system;
    try {
      const flavor = await Promise.race([
        buildChatFlavorContext({
          text: lastUser.content,
          lexiconItems: ingredientLibrary().items,
          runTool,
        }),
        new Promise((r) => setTimeout(() => r({ used: false, block: '', tools: [] }), 5000)),
      ]);
      if (flavor.used && flavor.block) finalSystem = `${system}\n${flavor.block}`;
    } catch {
      /* Epicure 不可用不影响聊天 */
    }

    await chatStream({
      baseUrl: ai.config.baseUrl,
      apiKey: ai.config.apiKey,
      model: ai.config.model,
      system: finalSystem,
      messages,
      signal: controller.signal,
      onDelta: (text) => sse(res, { type: 'delta', text }),
    });
    noteAIStatus(user, 'ok', null);
    sse(res, { type: 'done' });
  } catch (err) {
    if (!controller.signal.aborted) {
      const code = err?.code || 'network';
      noteAIStatus(user, code, err?.message || String(err));
      sse(res, { type: 'error', message: String(err?.message || err).slice(0, 300) });
    }
  } finally {
    res.end();
  }
}

/* ------------------------------------------------------------------ *
 * 对话延伸建议（独立调用，不阻塞主回答）
 * ------------------------------------------------------------------ */

function normalizeSuggestionText(value) {
  return String(value || '')
    .replace(/\s+/g, '')
    .replace(/[，。！？、；：""''（）()【】《》…—\-~～]/g, '')
    .toLowerCase();
}

function sanitizeSuggestions(raw, { mode, dish, categoryDishes = [], kind, meta, lastUser, exclude = [] }) {
  const list = Array.isArray(raw?.suggestions) ? raw.suggestions : [];
  const seen = new Set();
  const excludeSet = new Set((Array.isArray(exclude) ? exclude : []).map(normalizeSuggestionText));
  const lastUserNorm = normalizeSuggestionText(lastUser);
  const dishFallback = dish?.name || categoryDishes[0]?.name || meta?.name || '';
  const tasteFallback = dish?.tastes?.[0] || (kind === 'taste' ? meta?.id : categoryDishes[0]?.tastes?.[0]) || '';
  const out = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (text.length < 4) continue;
    const norm = normalizeSuggestionText(text);
    if (!norm || seen.has(norm) || excludeSet.has(norm) || norm === lastUserNorm) continue;

    let actionType = ['chat', 'recipe', 'recommend', 'video'].includes(item.actionType) ? item.actionType : 'chat';
    const payload = item.actionPayload && typeof item.actionPayload === 'object' ? item.actionPayload : {};
    let actionPayload = {};

    // 动作类型必须和文案意图一致，避免「一句话提示」被点成菜谱/推荐
    const recipeText = /菜谱|详细做法|具体步骤|教我|怎么做|学做|火候|用量|配方/.test(text) && !/其他|别的|换个|另一道|哪些/.test(text);
    const recommendText = /推荐|相似|类似|同类|几道菜|整桌|菜单/.test(text) && !/配菜|主食|饮品|蔬菜|米饭|汤|解腻/.test(text);
    if (actionType === 'recipe' && !recipeText) {
      actionType = 'chat';
    } else if (actionType === 'recommend' && !recommendText) {
      actionType = 'chat';
    } else if (actionType === 'video' && !/视频|教程|演示/.test(text)) {
      actionType = 'chat';
    }

    if (actionType === 'recipe') {
      const mentioned = categoryDishes.find((d) => text.includes(d.name));
      const dishName = String(
        payload.dishName || mentioned?.name || (mode === 'category' ? '' : dishFallback)
      )
        .trim()
        .slice(0, 30);
      if (!dishName) {
        // 分类聊天里无法确定是哪道菜：退回普通对话，避免点开错误菜谱
        actionType = 'chat';
        actionPayload = {};
      } else {
        actionPayload = { dishName };
      }
    } else if (actionType === 'recommend') {
      const tasteRaw = String(payload.taste || tasteFallback).trim().slice(0, 30);
      const hit = TASTES.find(
        (t) => t.id === tasteRaw || t.name === tasteRaw || t.name.includes(tasteRaw) || tasteRaw.includes(t.name)
      );
      const taste = hit?.id || (TASTE_BY_ID[tasteRaw] ? tasteRaw : tasteFallback);
      if (!taste) continue;
      actionPayload = { taste };
    } else if (actionType === 'video') {
      const query = String(payload.query || dishFallback).trim().slice(0, 40);
      if (!query) continue;
      actionPayload = { query };
    } else {
      actionType = 'chat';
      actionPayload = {};
    }

    seen.add(norm);
    out.push({ text, actionType, actionPayload });
    if (out.length >= 3) break;
  }
  return out;
}

async function handleSuggest(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const ctx = resolveAIForRequest(req, res, 'suggest');
  if (!ctx) return;
  const { user, ai } = ctx;
  const body = await readJson(req);
  const askedKind = body.kind || body.mode;
  const kind = askedKind === 'taste' ? 'taste' : askedKind === 'cuisine' ? 'cuisine' : '';
  const mode = kind ? 'category' : 'dish';
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-6)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 800) }));
  const lastUser = String(body.lastUser || '').trim().slice(0, 800);
  const lastAssistant = String(body.lastAssistant || '').trim().slice(0, 1200);
  if (!lastUser || !lastAssistant) return send(res, 400, { error: '缺少对话内容' });
  if (lastAssistant.length < 12) return send(res, 200, { suggestions: [] });
  // 领域拒绝、错误提示和明显无关问题都不再生成“下一步美食建议”。
  if (!checkDomainText(lastUser).ok || isDomainRefusal(lastAssistant)) {
    return send(res, 200, { suggestions: [] });
  }
  if (/^(抱歉|对不起|很抱歉|我无法|我不能|生成失败)/.test(lastAssistant)) {
    return send(res, 200, { suggestions: [] });
  }

  let meta = null;
  let persona = null;
  let dish = null;
  let categoryDishes = [];

  if (mode === 'category') {
    const categoryId = String(body.categoryId || '').slice(0, 40);
    meta = kind === 'taste' ? TASTE_BY_ID[categoryId] : CUISINE_BY_ID[categoryId];
    if (!meta) return send(res, 404, { error: '未找到该菜系或口味' });
    persona = personaForCategory(kind, meta.id);
    categoryDishes = dishesForCategory(kind, meta.id);
    dish = body.contextDishId ? findDish(body.contextDishId) : categoryDishes[0] || null;
  } else {
    dish = findDish(body.dishId);
    if (!dish) return send(res, 404, { error: '未找到该菜品' });
    persona = personaFor(dish);
  }

  const exclude = (Array.isArray(body.exclude) ? body.exclude : [])
    .map((x) => String(x || '').trim().slice(0, 60))
    .filter(Boolean)
    .slice(-20);

  const system = buildSuggestionPrompt({
    mode,
    kind,
    meta,
    persona,
    dish,
    categoryDishes,
    messages,
    lastUser,
    lastAssistant,
    exclude,
  });

  try {
    const raw = await complete({
      baseUrl: ai.config.baseUrl,
      apiKey: ai.config.apiKey,
      model: ai.config.model,
      system,
      messages: [{ role: 'user', content: '请生成 1-3 条后续建议 JSON。' }],
      temperature: 0.8,
      maxTokens: 500,
      timeout: 30000,
    });
    const base = { mode, dish, categoryDishes, kind, meta, lastUser, exclude };
    let suggestions = sanitizeSuggestions(extractJSON(raw), base);

    // 正常回答却拿到空结果时，补一次更明确的请求（拒绝/极短回答已在前面直接返回）
    if (!suggestions.length) {
      const retryRaw = await complete({
        baseUrl: ai.config.baseUrl,
        apiKey: ai.config.apiKey,
        model: ai.config.model,
        system: `${system}\n\n注意：本轮是正常回答，请至少给 1 条与本轮直接相关的具体建议；只有确实不适合延伸时才返回 {"suggestions":[]}。`,
        messages: [{ role: 'user', content: '请至少给 1 条具体建议 JSON。' }],
        temperature: 0.5,
        maxTokens: 500,
        timeout: 30000,
      });
      suggestions = sanitizeSuggestions(extractJSON(retryRaw), base);
    }

    noteAIStatus(user, 'ok', null);
    return send(res, 200, { suggestions });
  } catch (err) {
    console.warn(`[suggest] ${String(err.message || err).slice(0, 160)}`);
    noteAIStatus(user, err?.code || 'network', err?.message || String(err));
    return send(res, 200, { suggestions: [], error: '建议生成失败' });
  }
}

/* ------------------------------------------------------------------ *
 * 寻味推荐：整理完整用户需求 → 当前启用的模型独立构思 → 结构化校验
 * 主流程不读取图鉴、菜谱库或推荐候选库。
 * ------------------------------------------------------------------ */

async function handleRecommendation(req, res, { refresh = false, stream = false } = {}) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const ctx = resolveAIForRequest(req, res, 'recommendation');
  if (!ctx) return;
  const { user, ai } = ctx;

  const rl = rateLimit(req, `recommendation:${refresh ? 'refresh' : 'generate'}:${actorKey(req, user)}`, refresh ? 10 : 14, 60_000);
  if (!rl.ok) return send(res, 429, { error: `推荐请求过于频繁，请 ${rl.retryAfter} 秒后再试`, code: 'rate_limited' });

  const body = await readJson(req);
  const conditions = normalizeConditions(body);
  if (!conditions.hasInput) {
    return send(res, 400, { error: '先告诉食灵一点线索：心情、口味、预算或一句描述都可以。', code: 'empty_conditions' });
  }
  const freeTextForDomain = [conditions.specialRequirements, conditions.freeText]
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .join('\n');
  if (freeTextForDomain) {
    const domain = guardDomainRequest(freeTextForDomain, { scope: 'recommendation' });
    if (!domain.ok) {
      return send(res, 400, { error: domain.message, code: domain.code, category: domain.category });
    }
  }

  const excludedDishIds = Array.isArray(body.excludedDishIds)
    ? body.excludedDishIds.map((id) => String(id || '').trim()).filter(Boolean).slice(0, 120)
    : [];
  const excludedDishNames = Array.isArray(body.excludedDishNames)
    ? body.excludedDishNames.map((name) => String(name || '').trim()).filter(Boolean).slice(0, 120)
    : [];
  const batchIndex = refresh ? Math.max(1, Math.min(50, Number(body.batchIndex) || 1)) : 0;

  const requestId = String(body.requestId || '').slice(0, 80);
  let streamOpen = false;
  let heartbeat = 0;
  let abort = null;
  if (stream) {
    openSSE(res);
    streamOpen = true;
    abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* 连接已经关闭 */
      }
    }, 15000);
  }
  const emit = (event) => {
    if (!streamOpen) return;
    try {
      sse(res, { ...event, requestId });
    } catch {
      /* 客户端断开后继续生成没有意义，由 abort 结束 */
    }
  };

  try {
    const payload = await recommend({
      conditions,
      aiConfig: ai.config,
      batchIndex,
      excludedDishIds,
      excludedDishNames,
      onEvent: stream ? emit : null,
      signal: abort?.signal,
    });
    noteAIStatus(user, 'ok', null);
    if (stream) {
      emit({
        type: 'complete',
        data: { ...payload, model: ai.config.model || '', provider: ai.config.provider || '' },
      });
      res.end();
      return;
    }
    return send(res, 200, { ...payload, model: ai.config.model || '', provider: ai.config.provider || '' });
  } catch (err) {
    const code = err?.code || 'recommendation_failed';
    if (code === 'ai_output_invalid' || code === 'ai_failed' || code === 'network' || code === 'timeout') {
      noteAIStatus(user, code, err?.message || String(err));
    }
    const status = Number(err?.status) || 500;
    if (status >= 500) console.warn(`[recommendation] ${code}: ${String(err.message || err).slice(0, 200)}`);
    if (stream) {
      emit({
        type: 'error',
        code,
        message: String(err?.message || '推荐生成失败，请稍后重试').slice(0, 220),
        details: err?.details || {},
      });
      res.end();
      return;
    }
    return send(res, status, {
      error: String(err?.message || '推荐生成失败，请稍后重试').slice(0, 220),
      code,
      ...(err?.details || {}),
    });
  } finally {
    clearInterval(heartbeat);
  }
}

async function handleRecommendationFeedback(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const user = getCurrentUser(req);
  const rl = rateLimit(req, `recommendation-feedback:${actorKey(req, user)}`, 30, 60_000);
  if (!rl.ok) return send(res, 429, { error: '反馈过于频繁，请稍后再试', code: 'rate_limited' });

  const body = await readJson(req);
  try {
    const payload = normalizeFeedbackPayload(body);
    const id = insertRecommendationFeedback({
      recommendationId: payload.recommendationId,
      batchIndex: payload.batchIndex,
      dishId: payload.dishId,
      feedbackType: payload.feedbackType,
      userId: user?.id || null,
    });
    return send(res, 200, { ok: true, id });
  } catch (err) {
    return send(res, Number(err?.status) || 400, {
      error: String(err?.message || '反馈保存失败').slice(0, 160),
      code: err?.code || 'invalid_feedback',
    });
  }
}

/**
 * AI 原创菜品配图：只负责给已经生成的菜找图，不参与推荐内容决策。
 * GET 保留旧版单菜名调用；POST 接收完整菜品特征，用于更精确的检索与缓存。
 */
async function handleRecommendationImage(req, res) {
  const rl = rateLimit(req, 'recommendation-image', 60, 60_000);
  if (!rl.ok) return send(res, 429, { error: `配图请求过于频繁，请 ${rl.retryAfter} 秒后再试`, code: 'rate_limited' });
  const url = new URL(req.url, 'http://localhost');
  let dish = {
    name: String(url.searchParams.get('name') || '').replace(/\s+/g, ' ').trim().slice(0, 40),
    ingredients: String(url.searchParams.get('ingredients') || '')
      .split(/[、,，;；/\s]+/)
      .map((x) => x.replace(/\s+/g, '').slice(0, 20))
      .filter(Boolean)
      .slice(0, 12),
    flavor: String(url.searchParams.get('flavor') || '')
      .split(/[、,，;；/\s]+/)
      .map((x) => x.replace(/\s+/g, '').slice(0, 16))
      .filter(Boolean)
      .slice(0, 6),
  };

  if (req.method === 'POST') {
    let body = {};
    try {
      body = await readJson(req, 30_000);
    } catch (err) {
      return send(res, Number(err?.status) || 400, { error: '配图参数格式不正确', code: 'invalid_image_payload' });
    }
    const wrapped = body?.dish && typeof body.dish === 'object' ? body.dish : body;
    // 兼容旧版 APP 曾多包一层 { dish: { dish: {...} } }，避免升级间隔期配图 400。
    const source = wrapped?.dish && typeof wrapped.dish === 'object' ? wrapped.dish : wrapped;
    const list = (v, max, len) =>
      (Array.isArray(v) ? v : [])
        .map((x) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, len))
        .filter(Boolean)
        .slice(0, max);
    dish = {
      name: String(source?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40),
      ingredients: list(source?.ingredients, 12, 20),
      flavor: list(source?.flavor ?? source?.tasteNames, 6, 16),
      description: String(source?.description || source?.intro || '').slice(0, 240),
    };
  }

  if (dish.name.length < 2) return send(res, 400, { error: '缺少菜名', code: 'dish_name_required' });
  const image = await resolveRecommendationImage(dish, { budget: 12_000 });
  return send(res, 200, {
    // 兼容旧前端字段
    image: image?.url || '',
    // 新字段：推荐结果与图片结果分开处理
    imageUrl: image?.url || '',
    imageSource: image?.imageSource || 'fallback',
    imageStatus: image?.imageStatus || 'fallback',
    imageDescription: image?.imageDescription || '',
    imageGeneration: 'unavailable',
    alt: `${dish.name}的配图`,
    match: image?.match || '',
    source: image?.sourceUrl || '',
    provider: image?.provider || '',
    cached: Boolean(image?.cached),
    reason: image?.reason || '',
  });
}

/* ------------------------------------------------------------------ *
 * 菜谱生成：两阶段菜品查询
 * ------------------------------------------------------------------ */

/** 检索失败原因的一句话版本（给普通用户看，不含 HTTP 码与服务商原文） */
function searchReasonShort(search) {
  const kind = search?.errorKind || '';
  const map = {
    quota: '联网检索来源暂时不可用',
    auth: '联网检索认证失败',
    not_found: '检索接口地址异常',
    rate_limit: '检索服务限流',
    server: '检索服务暂时不可用',
    timeout: '联网检索超时',
    network: '联网检索网络异常',
    not_configured: '未配置联网检索',
  };
  if (map[kind]) return map[kind];
  if (search?.status === 'insufficient' || search?.status === 'empty') return '未检索到可靠资料';
  return '联网检索未完成';
}

function matchedDishPayload(d) {
  if (!d) return null;
  return { id: d.id, name: d.name, cuisine: d.cuisine, tastes: d.tastes, image: d.image, alt: d.alt };
}

/** 第一阶段 + 第二阶段查询（供前端分步展示状态） */
async function handleRecipeLookup(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  // 检索本身不调模型，游客也可用；按操作者（登录 id 或游客 IP）限流
  const user = getCurrentUser(req);
  const rl = rateLimit(req, `recipe-lookup:${actorKey(req, user)}`, 30, 60_000);
  if (!rl.ok) return send(res, 429, { error: `查询过于频繁，请 ${rl.retryAfter} 秒后再试` });

  const body = await readJson(req);
  const dishName = String(body.dishName || '').trim().slice(0, 30);
  const dishId = String(body.dishId || '').trim().slice(0, 40);
  if (!dishName && !dishId) return send(res, 400, { error: '请填写菜品名称' });

  const result = await lookupDish({ dishName, dishId });
  if (result.status === 'found') {
    return send(res, 200, {
      status: 'ok',
      dataSource: 'library',
      dish: result.dish,
      sources: [],
      matchedBy: result.matchedBy,
      message: result.message || `已在美食图鉴中找到「${result.dish.name}」。`,
    });
  }
  if (result.status === 'ambiguous') {
    return send(res, 200, {
      status: 'ambiguous',
      dataSource: 'library',
      candidates: result.candidates,
      sources: [],
      message: result.message,
    });
  }
  if (result.status === 'invalid') return send(res, 400, { error: result.message || '请填写菜品名称' });

  const lookupId = rememberLookup(result, actorKey(req, user));
  return send(res, 200, { ...result, lookupId });
}

/**
 * Epicure 创意厨房：真实风味分析 + 中国菜创作。
 * 流程：词表映射 → Epicure 搭配/文化分析 → 拼提示词 → 模型生成 → 结构校验
 */
async function handleEpicureCreate(req, res, { stream = false } = {}) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const ctx = resolveAIForRequest(req, res, 'epicure');
  if (!ctx) return;
  const { user, ai } = ctx;

  const rl = rateLimit(req, `epicure-create:${actorKey(req, user)}`, 8, 60_000);
  if (!rl.ok) return send(res, 429, { error: `生成过于频繁，请 ${rl.retryAfter} 秒后再试`, code: 'rate_limited' });

  const body = await readJson(req);
  const rawList = Array.isArray(body.ingredients) ? body.ingredients.slice(0, 8) : [];
  const picked = [];
  const unresolved = [];
  for (const it of rawList) {
    const entry = resolveIngredient(it.id || it.cn || it);
    if (entry) {
      picked.push({
        cn: entry.cn,
        epicure: entry.epicure,
        amount: Number(it.amount) > 0 ? Number(it.amount) : null,
        unit: String(it.unit || 'g').slice(0, 6),
        role: it.role === 'aux' ? 'aux' : 'main',
        required: Boolean(it.required),
      });
    } else if (it.cn || typeof it === 'string') {
      unresolved.push(String(it.cn || it).slice(0, 20));
    }
  }

  const input = {
    ingredients: picked,
    allowAdd: body.allowAdd !== false,
    style: ['home', 'refined', 'fusion', 'regional', 'snack', 'healthy', 'random'].includes(body.style) ? body.style : 'home',
    cuisine: String(body.cuisine || '').slice(0, 20),
    taste: String(body.taste || '').slice(0, 20),
    technique: String(body.technique || '').slice(0, 20),
    scene: String(body.scene || '').slice(0, 20),
    difficulty: ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium',
    innovation: ['low', 'mid', 'high'].includes(body.innovation) ? body.innovation : 'mid',
    servings: Math.min(12, Math.max(1, Number(body.servings) || 2)),
    dishName: String(body.dishName || '').slice(0, 24),
    extra: String(body.extra || '').slice(0, 200),
    dishType: String(body.dishType || '').slice(0, 12),
    complexity: String(body.complexity || '').slice(0, 12),
    flavorProfile: String(body.flavorProfile || '').slice(0, 12),
    specialRequests: String(body.specialRequests || '').slice(0, 160),
    mode: ['wizard', 'standard', 'pro'].includes(body.mode) ? body.mode : 'standard',
    advanced: {
      avoidIngredients: String(body.advanced?.avoidIngredients || '').slice(0, 60),
      highlightFlavor: String(body.advanced?.highlightFlavor || '').slice(0, 30),
      avoidFlavor: String(body.advanced?.avoidFlavor || '').slice(0, 30),
      allowSubstitute: body.advanced?.allowSubstitute !== false,
      allowAux: body.advanced?.allowAux !== false,
      budget: String(body.advanced?.budget || '').slice(0, 10),
      maxMinutes: Number(body.advanced?.maxMinutes) || 0,
      maxIngredients: Number(body.advanced?.maxIngredients) || 0,
    },
  };

  const epicureFreeText = [
    input.dishName,
    input.extra,
    input.specialRequests,
    input.cuisine,
    input.taste,
    input.technique,
    input.scene,
    input.dishType,
    input.complexity,
    input.flavorProfile,
    input.advanced.avoidIngredients,
    input.advanced.highlightFlavor,
    input.advanced.avoidFlavor,
  ]
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .join('\n');
  if (epicureFreeText) {
    const domain = guardDomainRequest(epicureFreeText, { scope: 'epicure' });
    if (!domain.ok) {
      return send(res, 400, { error: domain.message, code: domain.code, category: domain.category });
    }
  }

  if (!picked.length && !input.allowAdd) {
    return send(res, 400, { error: '请至少选择一种食材，或允许系统自行搭配' });
  }

  /* ---- 流式输出：先打开 SSE，再开始 Epicure 与模型 ---- */
  const requestId = String(body.requestId || '').slice(0, 80);
  const streamOpen = Boolean(stream);
  let heartbeat = 0;
  let abort = null;
  if (streamOpen) {
    openSSE(res);
    abort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* 连接已经关闭 */
      }
    }, 15000);
  }
  const emit = (event) => {
    if (!streamOpen) return;
    try {
      sse(res, { ...event, requestId });
    } catch {
      /* 客户端断开后由 abort 结束 */
    }
  };
  emit({
    type: 'status',
    stage: 'epicure',
    label: '正在核对真实风味搭配',
    detail: 'Epicure 会先检查食材之间的搭配关系，未返回前不会展示推测数据。',
  });

  /* ---- 第一步：Epicure 真实分析 ---- */
  const startedAt = Date.now();
  const analysis = { used: false, pairs: [], pairingText: '', cultural: '', unresolved, calls: 0 };

  if (picked.length) {
    const pairJobs = [];
    for (let i = 0; i < picked.length && pairJobs.length < 3; i += 1) {
      for (let j = i + 1; j < picked.length && pairJobs.length < 3; j += 1) {
        pairJobs.push([picked[i], picked[j]]);
      }
    }
    const pairResults = await Promise.all(
      pairJobs.map(async ([a, b]) => {
        const r = await epicureCall('pairing_score', { ingredient_a: a.epicure, ingredient_b: b.epicure }, { timeout: 10000 });
        analysis.calls += 1;
        if (!r.ok || !r.data) return null;
        const score = Number(r.data.pairing_score);
        if (!Number.isFinite(score)) return null;
        return { a: a.cn, b: b.cn, score, label: r.data.percentile_label || '' };
      })
    );
    analysis.pairs = pairResults.filter(Boolean);

    const [pairingGraph, cultural] = await Promise.all([
      epicureCall('find_pairings', { ingredients: picked.map((p) => p.epicure) }, { timeout: 12000 }),
      epicureCall('cultural_profile', { ingredient: picked[0].epicure }, { timeout: 10000 }),
    ]);
    analysis.calls += 2;
    if (pairingGraph.ok && pairingGraph.text) analysis.pairingText = pairingGraph.text;
    if (cultural.ok && cultural.text) analysis.cultural = cultural.text;
    analysis.used = analysis.pairs.length > 0 || Boolean(analysis.pairingText);
  }
  emit({
    type: 'analysis',
    used: analysis.used,
    pairs: analysis.pairs,
    pairingText: analysis.pairingText ? analysis.pairingText.slice(0, 1200) : '',
    unresolved,
    calls: analysis.calls,
  });
  emit({
    type: 'status',
    stage: 'design',
    label: '正在确定菜品与配方',
    detail: analysis.used ? '真实搭配已返回，AI 正在设计一道中国菜。' : '本次未取得 Epicure 搭配结果，页面会如实标注，不会编造分数。',
  });

  /* ---- 第二步：模型生成 ---- */
  const system = buildCreativePrompt(input, analysis);
  const temperature = input.innovation === 'high' ? 0.95 : input.innovation === 'low' ? 0.55 : 0.75;
  let lastIssues = [];
  let recipe = null;
  const seen = new Set();
  // 流式模式不重试：已经到达前端的菜名、食材和步骤必须保持稳定。
  // 失败时发送 error，让用户保留已经看到的内容并显式重试。
  const maxAttempts = streamOpen ? 1 : 2;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (abort?.signal.aborted) {
      lastIssues = ['生成已取消'];
      break;
    }
    let buffer = '';
    try {
      const raw = await complete({
        baseUrl: ai.config.baseUrl,
        apiKey: ai.config.apiKey,
        model: ai.config.model,
        system,
        messages: [
          {
            role: 'user',
            content:
              attempt === 0
                ? '请按上面的要求设计这道中国菜，只输出 JSON。'
                : `上一次输出未通过校验（${lastIssues.join('; ')}）。请严格按结构重新输出纯 JSON。`,
          },
        ],
        temperature: attempt === 0 ? temperature : 0.4,
        maxTokens: 2200,
        stream: true,
        timeout: 90000,
        signal: abort?.signal,
        onDelta: streamOpen
          ? (delta) => {
              buffer += delta;
              emitKitchenPartial(parsePartialJson(buffer), emit, seen);
            }
          : undefined,
      });
      const parsed = extractJSON(raw);
      const check = validateCreative(parsed, input.servings);
      if (check.ok) {
        noteAIStatus(user, 'ok', null);
        recipe = check.recipe;
        break;
      }
      lastIssues = check.issues;
    } catch (err) {
      console.warn(`[epicure] 生成失败 attempt=${attempt}：${String(err.message || err).slice(0, 160)}`);
      noteAIStatus(user, err?.code || 'network', err?.message || String(err));
      lastIssues = [String(err.message || err).slice(0, 160)];
    }
  }

  if (!recipe) {
    clearInterval(heartbeat);
    if (streamOpen) {
      if (!abort?.signal.aborted) {
        emit({
          type: 'error',
          code: 'epicure_incomplete',
          message: '配方没有通过结构校验，已经生成的内容会保留，可以重试。',
          issues: lastIssues,
        });
      }
      res.end();
      return;
    }
    return send(res, 200, {
      ok: false,
      error: '生成未通过结构校验，请重试或调整要求',
      issues: lastIssues,
      analysis: { used: analysis.used, pairs: analysis.pairs, unresolved },
    });
  }

  const payload = {
    ok: true,
    recipe,
    analysis: {
      used: analysis.used,
      pairs: analysis.pairs,
      pairingText: analysis.pairingText ? analysis.pairingText.slice(0, 1200) : '',
      cultural: analysis.cultural ? analysis.cultural.slice(0, 600) : '',
      unresolved,
      calls: analysis.calls,
    },
    model: ai.config.model,
    provider: ai.config.provider,
    ms: Date.now() - startedAt,
  };
  clearInterval(heartbeat);
  if (streamOpen) {
    if (!abort?.signal.aborted) emit({ type: 'complete', data: payload });
    res.end();
    return;
  }
  return send(res, 200, payload);
}

async function handleRecipe(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const ctx = resolveAIForRequest(req, res, 'recipe');
  if (!ctx) return;
  const { user, ai } = ctx;

  const body = await readJson(req);
  const input = {
    dishId: String(body.dishId || '').trim().slice(0, 40),
    dishName: String(body.dishName || '').trim().slice(0, 30),
    servings: Math.min(12, Math.max(1, Number(body.servings) || 2)),
    difficulty: ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'easy',
    ingredients: String(body.ingredients || '').slice(0, 200),
    maxMinutes: Number(body.maxMinutes) || 0,
    taste: String(body.taste || '').slice(0, 30),
    notes: String(body.notes || '').slice(0, 600),
    lookupId: String(body.lookupId || '').trim().slice(0, 60),
  };
  if (!input.dishName && !input.dishId) return send(res, 400, { error: '请填写菜品名称' });

  const recipeFreeText = [input.dishName, input.ingredients, input.taste, input.notes]
    .map((x) => String(x || '').trim())
    .filter(Boolean)
    .join('\n');
  if (recipeFreeText) {
    const domain = guardDomainRequest(recipeFreeText, { scope: 'recipe' });
    if (!domain.ok) {
      return send(res, 400, { error: domain.message, code: domain.code, category: domain.category });
    }
  }

  // 第一阶段：站内图鉴（含 AI 补全库）
  let dish = input.dishId ? findDish(input.dishId) : null;
  if (!dish && input.dishName) {
    const lib = lookupLibrary(input.dishName);
    if (lib.status === 'found') dish = lib.dish;
  }

  // 第二阶段：图鉴没有 → 使用当前用户已缓存的真实检索结果，或现场检索
  let lookup = null;
  let knowledgeOnly = false;
  if (!dish) {
    lookup = input.lookupId ? takeLookup(input.lookupId, actorKey(req, user)) : null;
    if (!lookup) {
      // 联网检索可能拖到一两分钟；菜谱生成不能一直等它。超时后走下面已有的
      // knowledgeOnly 降级路径，用模型知识先出完整做法，绝不编造检索来源。
      lookup = await Promise.race([
        lookupDish({ dishName: input.dishName }),
        new Promise((resolve) => setTimeout(() => resolve(null), 30_000)),
      ]);
    }
    if (!lookup || lookup.status !== 'ok') {
      // 检索失败（配额不足 / 鉴权失败 / 超时 / 无可靠结果）不再阻断生成：
      // 降级为「基于模型已有知识」，并在响应里如实标注未联网核实。
      knowledgeOnly = true;
    }
  }

  // 图鉴未收录：与模型调用并行去公开图片检索找一张配图，失败不影响菜谱
  const imageTask = dish ? null : getRecipeImage(input.dishName, { budget: 7000 });

  const searchSources = !knowledgeOnly && lookup?.status === 'ok' ? lookup.sources : [];
  const isAiSearch = !knowledgeOnly && Boolean(lookup);
  // Epicure 辅助：只用图鉴/用户给出的真实食材，失败不影响原有生成
  let epicureAnalysis = null;
  let epicureBlock = '';
  try {
    const rawNames = [
      ...(Array.isArray(dish?.ingredients) ? dish.ingredients : []),
      ...String(input.ingredients || '').split(/[、,，\s]+/),
    ].filter(Boolean);
    const mapped = [];
    for (const n of rawNames) {
      const hit = resolveLooseIngredient(n);
      if (hit && !mapped.some((m) => m.epicure === hit.epicure)) mapped.push({ cn: hit.cn, epicure: hit.epicure });
      if (mapped.length >= 4) break;
    }
    if (mapped.length) {
      const used = [];
      const pairRes = await Promise.race([
        runTool('find_pairings', { ingredients: mapped.map((m) => m.cn) }),
        new Promise((r) => setTimeout(() => r({ ok: false, error: 'timeout' }), 5000)),
      ]);
      used.push({ tool: 'find_pairings', ok: pairRes.ok });
      let topPair = null;
      if (mapped.length >= 2) {
        const ps = await runTool('pairing_score', { ingredient_a: mapped[0].cn, ingredient_b: mapped[1].cn });
        used.push({ tool: 'pairing_score', ok: ps.ok });
        if (ps.ok && Number.isFinite(Number(ps.data?.pairing_score))) {
          topPair = { a: mapped[0].cn, b: mapped[1].cn, score: Number(ps.data.pairing_score), label: ps.data.percentile_label || '' };
        }
      }
      if (pairRes.ok || topPair) {
        epicureAnalysis = {
          used: true,
          ingredients: mapped.map((m) => m.cn),
          topPair,
          pairingText: pairRes.ok ? String(pairRes.text || '').slice(0, 800) : '',
          used_tools: used,
        };
        const lines = ['', '## Epicure 风味参考（真实计算，非营养结论）'];
        if (topPair) lines.push(`- ${topPair.a} × ${topPair.b} 搭配分 ${topPair.score.toFixed(3)}${topPair.label ? `（${topPair.label}）` : ''}`);
        if (pairRes.ok && pairRes.text) lines.push(`- 搭配图谱摘要：${String(pairRes.text).replace(/\s+/g, ' ').slice(0, 360)}`);
        lines.push('规则：只能引用上面的数值，不要编造其它分数；不要把这些数字说成营养或安全结论。');
        epicureBlock = lines.join('\n');
      } else {
        epicureAnalysis = { used: false, ingredients: mapped.map((m) => m.cn), used_tools: used };
      }
    }
  } catch {
    epicureAnalysis = null;
  }

  const system = buildRecipePrompt(input, dish, searchSources, {
    knowledgeOnly,
    searchIssue: knowledgeOnly ? lookup?.message || '' : '',
  }) + epicureBlock;
  let lastIssues = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const raw = await complete({
        baseUrl: ai.config.baseUrl,
        apiKey: ai.config.apiKey,
        model: ai.config.model,
        system,
        messages: [
          {
            role: 'user',
            content:
              attempt === 0
                ? `请生成「${input.dishName}」的菜谱 JSON。`
                : `上一次输出未通过校验（${lastIssues.join('; ')}）。请严格按结构重新输出纯 JSON。`,
          },
        ],
        temperature: attempt === 0 ? 0.5 : 0.2,
        maxTokens: 2000,
        // 菜谱输出较长（约 900 tokens），免费档模型实测 30–45 秒。
        // 走流式累积：避免服务商在「长时间无字节」时掐断连接；超时留到 75s。
        stream: true,
        timeout: 75000,
      });
      const parsed = extractJSON(raw);
      const check = validateRecipe(parsed, input.servings);
      if (check.ok) {
        noteAIStatus(user, 'ok', null);
        const sources = isAiSearch ? attachSourceSupport(searchSources, check.recipe, input.dishName) : [];
        const dataSource = knowledgeOnly ? 'ai-knowledge' : isAiSearch ? 'ai-search' : 'library';
        return send(res, 200, {
          source: 'ai',
          dataSource,
          matchedDish: matchedDishPayload(dish),
          lookupStatus: knowledgeOnly ? 'unverified' : isAiSearch ? 'ok' : 'found',
          // 降级时把检索失败原因一并返回，前端据此显示「未联网核实」的原因
          search: knowledgeOnly
            ? (() => {
                const info = {
                  status: lookup?.searchStatus || lookup?.status || 'failed',
                  errorKind: lookup?.errorKind || 'not_configured',
                  httpStatus: lookup?.httpStatus || 0,
                  retryable: Boolean(lookup?.retryable),
                  message: lookup?.message || '未进行联网检索。',
                };
                return { ...info, reason: searchReasonShort(info) };
              })()
            : null,
          sources,
          sourceStats: isAiSearch
            ? { shown: sources.length, relevant: lookup.relevantCount ?? sources.length, total: lookup.totalCount ?? sources.length }
            : null,
          verification: knowledgeOnly
            ? {
                level: 'model-knowledge',
                label: '基于模型已有知识生成 · 未联网核实',
                // 面向普通用户：只给一句人话原因，HTTP 码与服务商原文留在 search.message 里备查
                note: `本次未能完成联网检索（${searchReasonShort({ errorKind: lookup?.errorKind, status: lookup?.searchStatus || lookup?.status })}），菜谱由模型依据自身知识生成，未与公开资料核对。地方做法差异较大，请按实际情况调整。`,
              }
            : isAiSearch
              ? {
                  level: 'ai-synthesized',
                  label: 'AI 综合公开资料整理',
                  note: '菜谱由已接入的模型综合下方来源整理，未逐条核验；「关键词匹配」只表示该来源提到相关食材或做法，请以原始资料为准。',
                }
              : {
                  level: 'library',
                  label: '美食图鉴（站内数据）',
                  note: '菜品档案来自站内图鉴；用量与步骤由已接入的模型按档案生成。',
                },
          valid: true,
          issues: [],
          recipe: check.recipe,
          // 图鉴已收录时前端用站内图，这里只给未收录菜品补图
          image: imageTask ? await imageTask : null,
          // Epicure 风味参考（可选字段，前端不认就忽略）
          epicureAnalysis,
        });
      }
      console.warn(
        `[recipe] attempt ${attempt} 未通过校验：raw_len=${String(raw || '').length} head=${JSON.stringify(String(raw || '').slice(0, 80))}`
      );
      lastIssues = check.issues;
    } catch (err) {
      console.warn(`[recipe] attempt ${attempt} 调用失败：${String(err.message || err).slice(0, 200)}`);
      noteAIStatus(user, err?.code || 'network', err?.message || String(err));
      lastIssues = [String(err.message || err).slice(0, 160)];
    }
  }

  // 不提供本地/模拟菜谱兜底：模型失败时明确告知
  return send(res, 200, {
    status: 'failed',
    dataSource: knowledgeOnly ? 'ai-knowledge' : isAiSearch ? 'ai-search' : 'library',
    matchedDish: matchedDishPayload(dish),
    search: knowledgeOnly
      ? (() => {
          const info = {
            status: lookup?.searchStatus || lookup?.status || 'failed',
            errorKind: lookup?.errorKind || 'not_configured',
            httpStatus: lookup?.httpStatus || 0,
            retryable: Boolean(lookup?.retryable),
            message: lookup?.message || '未进行联网检索。',
          };
          return { ...info, reason: searchReasonShort(info) };
        })()
      : null,
    sources: isAiSearch ? attachSourceSupport(searchSources, null, input.dishName) : [],
    message: knowledgeOnly
      ? '联网检索未完成，且模型没有返回可用菜谱。请稍后重试，或先检查右上角「接入 AI」的模型配置。'
      : '模型没有返回可用菜谱，请稍后重试。',
    issues: lastIssues,
    recipe: null,
  });
}

/* ------------------------------------------------------------------ *
 * 推荐
 * ------------------------------------------------------------------ */

const DIFF_RANK = { easy: 1, medium: 2, hard: 3 };



/* ------------------------------------------------------------------ *
 * 评论
 * ------------------------------------------------------------------ */

async function handleComments(req, res, url) {
  const path = url.pathname.replace(/^\/api\/comments\/?/, '');
  const parts = path.split('/').filter(Boolean);

  if (req.method === 'GET' && !parts.length) {
    const dishId = url.searchParams.get('dishId') || '';
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(20, Math.max(3, Number(url.searchParams.get('pageSize')) || 5));
    if (!dishId) return send(res, 400, { error: '缺少 dishId' });
    return send(res, 200, listComments(dishId, page, pageSize));
  }

  if (req.method === 'POST' && !parts.length) {
    // 评论属于社区内容，游客只能看不能发
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send, '登录后即可参与美食交流');
    if (!user) return;
    const body = await readJson(req);
    const who = { id: user.id, name: user.name || user.email.split('@')[0], avatar: user.avatar || '' };
    const content = String(body.content || '').trim();
    if (!body.dishId || !findDish(body.dishId)) return send(res, 400, { error: '菜品不存在' });
    if (content.length < 2) return send(res, 400, { error: '评论太短了，至少 2 个字' });
    if (content.length > 300) return send(res, 400, { error: '评论最多 300 字' });
    const result = addComment({
      dishId: body.dishId,
      parentId: body.parentId || null,
      content,
      author: who,
    });
    if (!result.ok) return send(res, 400, { error: '要回复的评论不存在' });
    return send(res, 201, { comment: result.comment });
  }

  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'like') {
    const user = requireUser(req, res, send, '登录后即可点赞');
    if (!user) return;
    const result = toggleLike(parts[0], user.id);
    if (!result) return send(res, 404, { error: '评论不存在' });
    return send(res, 200, result);
  }

  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'report') {
    const user = requireUser(req, res, send, '登录后即可举报');
    if (!user) return;
    const result = reportComment(parts[0]);
    if (!result) return send(res, 404, { error: '评论不存在' });
    return send(res, 200, { ...result, message: '已收到举报，演示环境不会自动处理。' });
  }

  if (req.method === 'DELETE' && parts.length === 1) {
    const user = requireUser(req, res, send, '登录后才能删除自己的评论');
    if (!user) return;
    const result = deleteComment(parts[0], user.id);
    if (!result.ok) {
      return send(res, result.reason === 'forbidden' ? 403 : 404, {
        error: result.reason === 'forbidden' ? '只能删除自己发布的评论' : '评论不存在',
      });
    }
    return send(res, 200, { ok: true });
  }

  // 用户主动触发的 AI 回复（明确标记 isAI）
  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'ai-reply') {
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send);
    if (!user) return;
    const ai = resolveAIConfig(user);
    if (!ai.ok) return send(res, 409, { error: ai.message, code: ai.code });

    const body = await readJson(req);
    const dish = findDish(body.dishId);
    if (!dish) return send(res, 404, { error: '菜品不存在' });
    const persona = personaFor(dish);
    const question = String(body.content || '').slice(0, 200);
    try {
      const text = await complete({
        baseUrl: ai.config.baseUrl,
        apiKey: ai.config.apiKey,
        model: ai.config.model,
        system: buildDishSystemPrompt(dish, persona),
        messages: [{ role: 'user', content: `有食客在评论区说：「${question}」。请用你的身份回应一句，80 字以内。` }],
        temperature: 0.9,
        maxTokens: 300,
        timeout: 30000,
      });
      const result = addComment({
        dishId: dish.id,
        parentId: body.parentId || null,
        content: text.slice(0, 200),
        author: { id: `ai-${dish.id}`, name: `${dish.name} · AI` },
        isAI: true,
      });
      if (!result.ok) return send(res, 400, { error: '要回复的评论不存在' });
      noteAIStatus(user, 'ok', null);
      return send(res, 201, { comment: result.comment });
    } catch (err) {
      noteAIStatus(user, err?.code || 'network', err?.message || String(err));
      return send(res, 503, { error: '模型暂时不可用，请稍后重试', code: 'ai_failed' });
    }
  }

  return send(res, 404, { error: 'not-found' });
}

/* ------------------------------------------------------------------ *
 * 社区帖子
 * ------------------------------------------------------------------ */

async function handlePosts(req, res, url) {
  const rest = url.pathname.replace(/^\/api\/posts\/?/, '');
  const parts = rest.split('/').filter(Boolean);

  if (req.method === 'GET' && !parts.length) {
    const sort = ['latest', 'hot', 'discussed'].includes(url.searchParams.get('sort'))
      ? url.searchParams.get('sort')
      : 'latest';
    const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
    const pageSize = Math.min(12, Math.max(3, Number(url.searchParams.get('pageSize')) || 6));
    const dishId = url.searchParams.get('dishId') || '';
    const authorId = String(url.searchParams.get('authorId') || '').slice(0, 80);
    return send(res, 200, listPosts({ sort, dishId, authorId, page, pageSize }));
  }

  if (req.method === 'POST' && !parts.length) {
    // 发帖必须登录：作者身份只从服务端会话读取，忽略请求体里的任何用户标识
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send, '请先登录后再发布内容');
    if (!user) return;

    // 允许最多 3 张 3MB 图片的 dataURL（base64 膨胀约 1.34 倍）
    const body = await readJson(req, 14 * 1024 * 1024);
    const who = { id: user.id, name: user.name || user.email.split('@')[0], avatar: user.avatar || '' };
    const content = String(body.content || '').trim();
    if (content.length < 2) return send(res, 400, { error: '说点什么吧，至少 2 个字' });
    if (content.length > 800) return send(res, 400, { error: '帖子最多 800 字' });
    // 关联数据必须真实存在，保证各入口数据一致
    if (body.dishId && !findDish(body.dishId)) return send(res, 400, { error: '关联菜品不存在' });
    if (body.cuisineId && !CUISINE_BY_ID[body.cuisineId]) return send(res, 400, { error: '菜系不存在' });
    if (body.tasteId && !TASTE_BY_ID[body.tasteId]) return send(res, 400, { error: '味型不存在' });
    if (body.kind && !KINDS.includes(body.kind)) return send(res, 400, { error: '分类不合法' });

    const UPLOAD_RE = /^\/uploads\/[a-f0-9-]+\.(jpg|jpeg|png|webp|gif)$/i;
    // 菜谱成品图与图鉴图已在站内落盘；分享时保留同一张，不再要求用户重复上传。
    const STOCK_IMAGE_RE = /^\/(?:dishes|uploads)\/(?!.*\.\.)[a-z0-9._\-\/]+\.(jpg|jpeg|png|webp|gif)$/i;
    // 图片统一落盘：dataURL 由服务端保存；已是站内白名单路径则放行
    const resolveImage = (raw) => {
      if (!raw) return '';
      if (typeof raw !== 'string') return null;
      if (raw.startsWith('data:')) {
        const saved = saveImage(raw, who.id);
        if (!saved.ok) return { error: saved.error };
        return saved.url;
      }
      if (UPLOAD_RE.test(raw) || STOCK_IMAGE_RE.test(raw)) return raw;
      return { error: '图片路径不合法' };
    };
    const imageList = [];
    let image = '';
    for (const raw of [...(Array.isArray(body.images) ? body.images : []).slice(0, 3), body.image].filter((x) => x)) {
      if (imageList.length >= 3) break;
      const out = resolveImage(raw);
      if (out && typeof out === 'object') return send(res, 400, { error: out.error });
      if (out) {
        imageList.push(out);
        if (!image) image = out;
      }
    }
    const post = addPost({
      title: body.title,
      content,
      image,
      images: imageList,
      kind: body.kind,
      dishId: body.dishId || '',
      cuisineId: body.cuisineId || '',
      tasteId: body.tasteId || '',
      author: { id: who.id, name: who.name, avatar: who.avatar },
      recipe: body.recipe,
    });
    return send(res, 201, { post });
  }

  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'like') {
    const user = requireUser(req, res, send, '登录后即可点赞');
    if (!user) return;
    const result = togglePostLike(parts[0], user.id);
    if (!result) return send(res, 404, { error: '帖子不存在' });
    return send(res, 200, result);
  }

  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'comments') {
    // 评论同样是社区内容，必须登录
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send, '请先登录后再评论');
    if (!user) return;

    const body = await readJson(req);
    const who = { id: user.id, name: user.name || user.email.split('@')[0], avatar: user.avatar || '' };
    const content = String(body.content || '').trim();
    if (content.length < 1) return send(res, 400, { error: '评论不能为空' });
    const result = addPostComment(parts[0], {
      content,
      author: { id: who.id, name: who.name, avatar: who.avatar },
      parentId: body.parentId || null,
    });
    if (!result.ok) {
      return send(res, result.error === 'parent-invalid' ? 400 : 404, {
        error: result.error === 'parent-invalid' ? '要回复的评论不存在' : '帖子不存在',
      });
    }
    return send(res, 201, { comment: result.comment });
  }

  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'report') {
    // 举报需登录，写入 reports 表并去重（同一用户对同一内容只保留一条待处理）
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send, '请先登录后再举报');
    if (!user) return;
    const body = await readJson(req).catch(() => ({}));
    const post = findPost(parts[0]);
    if (!post || post.deletedAt) return send(res, 404, { error: '帖子不存在' });
    const out = submitReport({
      post,
      user,
      reason: body.reason,
      note: body.note,
      source: body.source === 'app' ? 'app' : 'web',
    });
    if (!out.ok) return send(res, 429, { error: out.message, code: out.code });
    const counter = reportPost(parts[0]);
    return send(res, 201, {
      ok: true,
      reportId: out.report.id,
      reports: counter?.reports ?? 0,
      message: '已提交举报，管理员会尽快处理',
    });
  }

  if (req.method === 'DELETE' && parts.length === 1) {
    // 只能删自己发的帖：归属按会话用户判定
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send, '请先登录后再操作');
    if (!user) return;
    const result = removePost(parts[0], user.id);
    if (!result.ok) {
      return send(res, result.reason === 'forbidden' ? 403 : 404, {
        error: result.reason === 'forbidden' ? '只能删除自己发布的帖子' : '帖子不存在',
      });
    }
    return send(res, 200, { ok: true });
  }

  // 用户主动触发：让关联菜品以它的味型人格回帖
  if (req.method === 'POST' && parts.length === 2 && parts[1] === 'ai-reply') {
    if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
    const user = requireUser(req, res, send);
    if (!user) return;
    const ai = resolveAIConfig(user);
    if (!ai.ok) return send(res, 409, { error: ai.message, code: ai.code });

    const body = await readJson(req);
    const post = findPost(parts[0]);
    if (!post) return send(res, 404, { error: '帖子不存在' });
    const dish = findDish(body.dishId || post.dishId);
    if (!dish) return send(res, 400, { error: '这条帖子没有关联菜品' });
    // 限流：每帖 AI 回复 ≤3 条、同一菜品 ≤2 条
    const stats = aiReplyStats(post);
    if (stats.total >= 3) return send(res, 429, { error: '这道菜在本帖已经说得够多了' });
    if (stats.byDish(dish.id) >= 2) return send(res, 429, { error: '这道菜已经回过两次了，换一道菜问问' });
    const persona = personaFor(dish);
    const question = String(body.content || post.content || '').slice(0, 200);
    try {
      const text = await complete({
        baseUrl: ai.config.baseUrl,
        apiKey: ai.config.apiKey,
        model: ai.config.model,
        system: buildDishSystemPrompt(dish, persona),
        messages: [{ role: 'user', content: `有食客在社区里说：「${question}」。用你的身份回一句，80 字以内。` }],
        temperature: 0.9,
        maxTokens: 300,
        timeout: 30000,
      });
      const result = addPostComment(parts[0], {
        content: text.slice(0, 300),
        author: { id: `ai-${dish.id}`, name: `${dish.name} · AI` },
        isAI: true,
        aiDishId: dish.id,
      });
      if (!result.ok) return send(res, 404, { error: '帖子不存在' });
      noteAIStatus(user, 'ok', null);
      return send(res, 201, { comment: result.comment });
    } catch (err) {
      noteAIStatus(user, err?.code || 'network', err?.message || String(err));
      return send(res, 503, { error: '模型暂时不可用，请稍后重试', code: 'ai_failed' });
    }
  }

  return send(res, 404, { error: 'not-found' });
}

/* ------------------------------------------------------------------ *
 * 入口
 * ------------------------------------------------------------------ */

export async function handleApi(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;

  try {
    if (path.startsWith('/api/admin')) return await handleAdmin(req, res, url);

    // 美食地图 / 打卡 / 足迹：独立新增路由，不改变既有 API 行为。
    if (path === '/api/map' || path.startsWith('/api/map/')) return await handleMapApi(req, res, url);

    // 前端启动时拉取卡片/菜品图片覆盖（公开只读）
    if (req.method === 'GET' && path === '/api/assets/overrides') {
      return send(res, 200, getAssetOverrides());
    }

    // APP 检查更新：公开只读，不返回服务器路径；没有发布包时 ok:false。
    if (req.method === 'GET' && path === '/api/app/version') {
      return send(res, 200, publicAppRelease(getAppRelease()));
    }

    if (req.method === 'GET' && path === '/api/health') {
      return send(res, 200, {
        ok: true,
        auth: true,
        ai: 'user-config',
        dishes: DISHES.length,
        generated: generatedDishes().length,
        recommendations: true,
        comments: commentCountByDish(),
        community: postStats(),
      });
    }

    /* ---------------- 账号 ---------------- */
    if (req.method === 'POST' && path === '/api/auth/register') return await handleRegister(req, res);
    if (req.method === 'POST' && path === '/api/auth/login') return await handleLogin(req, res);
    if (req.method === 'PATCH' && path === '/api/auth/profile') return await handleUpdateProfile(req, res);
    if (req.method === 'POST' && path === '/api/auth/logout') return await handleLogout(req, res);
    if (req.method === 'GET' && path === '/api/auth/me') return await handleMe(req, res);

    /* ---------------- 用户级 AI 配置 ---------------- */
    if (req.method === 'GET' && path === '/api/ai/status') return await handleMe(req, res);
    if (req.method === 'GET' && path === '/api/ai/config') return await handleAIConfigGet(req, res);
    if (req.method === 'POST' && path === '/api/ai/test') return await handleAITest(req, res);
    if (req.method === 'POST' && path === '/api/ai/config') return await handleAISave(req, res);
    if (req.method === 'DELETE' && path === '/api/ai/config') return await handleAIDelete(req, res);
    if (req.method === 'POST' && path === '/api/ai/models') return await handleAIModels(req, res);

    if (req.method === 'GET' && path === '/api/greeting') {
      const user = getCurrentUser(req);
      const aiStatus = getAIStatus(user?.id);
      // 与聊天接口使用同一套路由：内置 AI 开启时游客也能用
      const resolved = resolveAIConfig(user);
      const aiConfigured = Boolean(resolved.ok);
      const aiSource = resolved.ok ? resolved.source : '';
      const aiModel = resolved.ok ? resolved.config?.model : aiStatus.model || null;
      const aiMessage = resolved.ok ? '' : resolved.message || 'AI 服务暂不可用，请稍后再试。';
      const kindParam = url.searchParams.get('kind');
      // 分类 AI 欢迎语：菜系 / 口味由 kind + categoryId 决定，菜品只是可选话题
      if (kindParam === 'cuisine' || kindParam === 'taste') {
        const categoryId = String(url.searchParams.get('categoryId') || url.searchParams.get('id') || '').slice(0, 40);
        const meta = kindParam === 'taste' ? TASTE_BY_ID[categoryId] : CUISINE_BY_ID[categoryId];
        if (!meta) return send(res, 404, { error: '菜系或口味不存在' });
        const persona = personaForCategory(kindParam, meta.id);
        const contextDish = findDish(url.searchParams.get('contextDishId') || url.searchParams.get('dishId'));
        return send(res, 200, {
          greeting: demoCategoryGreeting({
            kind: kindParam,
            meta,
            persona,
            contextDish,
            dishes: dishesForCategory(kindParam, meta.id),
          }),
          aiConfigured,
          aiSource,
          aiMessage,
          model: aiModel,
          provider: aiStatus.provider || null,
          kind: kindParam,
          categoryId: meta.id,
          categoryName: meta.name,
          personaId: persona?.id || null,
        });
      }
      const dish = findDish(url.searchParams.get('dishId'));
      if (!dish) return send(res, 404, { error: '菜品不存在' });
      const persona = personaFor(dish);
      return send(res, 200, {
        greeting: demoGreeting(dish, persona),
        aiConfigured,
        aiSource,
        aiMessage,
        model: aiModel,
        provider: aiStatus.provider || null,
      });
    }

    if (req.method === 'POST' && path === '/api/chat') return await handleChat(req, res);
    if (req.method === 'POST' && path === '/api/suggest') return await handleSuggest(req, res);
    if (req.method === 'POST' && path === '/api/recommendations/generate') return await handleRecommendation(req, res);
    if (req.method === 'POST' && path === '/api/recommendations/stream') return await handleRecommendation(req, res, { stream: true });
    if (req.method === 'POST' && path === '/api/recommendations/refresh') return await handleRecommendation(req, res, { refresh: true });
    if (req.method === 'POST' && path === '/api/recommendations/feedback') return await handleRecommendationFeedback(req, res);
    if ((req.method === 'GET' || req.method === 'POST') && path === '/api/recommendations/image') {
      return await handleRecommendationImage(req, res);
    }
    if (req.method === 'POST' && path === '/api/recipe/lookup') return await handleRecipeLookup(req, res);
    if (req.method === 'POST' && path === '/api/recipe') return await handleRecipe(req, res);

    /* ---------------- 统一营养分析 ---------------- */
    if (req.method === 'GET' && path === '/api/nutrition/status') {
      return send(res, 200, { ok: true, ...nutritionPublicInfo() });
    }
    if (req.method === 'POST' && path === '/api/nutrition/analyze') {
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源', code: 'forbidden' });
      const rl = rateLimit(req, `nutrition-${actorKey(req, getCurrentUser(req))}`, 60, 60_000);
      if (!rl.ok) {
        return send(res, 429, {
          error: `营养分析请求过于频繁，请 ${rl.retryAfter} 秒后再试`,
          code: 'rate_limited',
        });
      }
      const body = await readJson(req, 80_000);
      const result = analyzeNutrition(body);
      return send(res, result.ok ? 200 : result.status || 400, result);
    }

    /* ---------------- Epicure 厨房 ---------------- */
    if (req.method === 'GET' && path === '/api/epicure/status') {
      const rl = rateLimit(req, 'epicure-status', 60, 60_000);
      if (!rl.ok) return send(res, 429, { error: '请求过于频繁', code: 'rate_limited' });
      return send(res, 200, await epicureStatus());
    }
    if (req.method === 'GET' && path === '/api/epicure/tools') {
      const rl = rateLimit(req, 'epicure-tools', 60, 60_000);
      if (!rl.ok) return send(res, 429, { error: '请求过于频繁', code: 'rate_limited' });
      try {
        return send(res, 200, { ok: true, tools: await toolsPublic() });
      } catch (err) {
        return send(res, 200, { ok: false, error: String(err?.message || err).slice(0, 120), tools: [] });
      }
    }
    if (req.method === 'POST' && path === '/api/epicure/autoadd') {
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
      const rl = rateLimit(req, `epicure-autoadd:${actorKey(req, getCurrentUser(req))}`, 30, 60_000);
      if (!rl.ok) return send(res, 429, { error: '请求过于频繁', code: 'rate_limited' });
      const body = await readJson(req);
      const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => String(x).slice(0, 30)).slice(0, 8);
      const out = await autoAddIngredients({
        ids,
        count: Number(body.count) || 3,
        vegetarian: Boolean(body.vegetarian),
        plantBased: Boolean(body.plantBased),
      });
      return send(res, 200, out);
    }
    if (req.method === 'POST' && path === '/api/epicure/analyze') {
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
      const rl = rateLimit(req, `epicure-analyze:${actorKey(req, getCurrentUser(req))}`, 20, 60_000);
      if (!rl.ok) return send(res, 429, { error: `请求过于频繁，请 ${rl.retryAfter} 秒后再试`, code: 'rate_limited' });
      const body = await readJson(req);
      const mode = String(body.mode || 'single');
      if (!['single', 'pair', 'multi', 'cuisine', 'direction', 'atlas'].includes(mode)) {
        return send(res, 400, { error: 'mode 不合法' });
      }
      const ingredients = (Array.isArray(body.ingredients) ? body.ingredients : [body.ingredient])
        .filter(Boolean)
        .map((x) => String(x).slice(0, 30))
        .slice(0, 8);
      if (!ingredients.length) return send(res, 400, { error: '请至少提供一个食材' });
      const out = await epicureAnalyze({
        mode,
        ingredients,
        axis: body.axis ? String(body.axis).slice(0, 40) : '',
        target: body.target ? String(body.target).slice(0, 40) : '',
        angle: body.angle,
      });
      return send(res, 200, out);
    }
    if (req.method === 'GET' && path === '/api/epicure/ingredients') {
      // 首次访问若还没有目录，触发一次同步（不阻塞太久）
      if (!catalogReady()) {
        try {
          await Promise.race([syncCatalog(), new Promise((r) => setTimeout(r, 8000))]);
        } catch {
          /* 同步失败就返回空目录，前端会提示 */
        }
      }
      const stats = catalogStats();
      const page = queryCatalog({
        q: url.searchParams.get('q') || '',
        category: url.searchParams.get('category') || '',
        mode: url.searchParams.get('mode') || 'all',
        page: url.searchParams.get('page') || 1,
        pageSize: url.searchParams.get('pageSize') || 30,
        vegetarian: url.searchParams.get('vegetarian') === '1',
        vegan: url.searchParams.get('vegan') === '1',
        names: (url.searchParams.get('names') || '').split(',').map((x) => x.trim()).filter(Boolean),
      });
      return send(res, 200, {
        ok: true,
        ...stats,
        // 兼容旧字段：verified 表示目录内可用食材
        verified: stats.total,
        categories: catalogCategories(),
        page: page.page,
        pageSize: page.pageSize,
        hasMore: page.hasMore,
        resultTotal: page.total,
        items: page.items,
      });
    }
    if (req.method === 'GET' && path === '/api/epicure/starters') {
      // 空状态随机起点：从中国常用食材池里抽，每次请求都是一批新的
      const count = Math.min(12, Math.max(4, Number(url.searchParams.get('count')) || 10));
      const out = randomStarters(count);
      return send(res, 200, { ok: true, ...out });
    }
    if (req.method === 'POST' && path === '/api/epicure/sync') {
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
      const admin = requireAdmin(req, res, send, '仅管理员可同步食材目录');
      if (!admin) return;
      const out = await syncCatalog();
      return send(res, out.ok ? 200 : 500, { ...out, stats: catalogStats() });
    }
    if (req.method === 'POST' && path === '/api/epicure/network') {
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
      const rl = rateLimit(req, `epicure-net:${actorKey(req, getCurrentUser(req))}`, 30, 60_000);
      if (!rl.ok) return send(res, 429, { error: `请求过于频繁，请 ${rl.retryAfter} 秒后再试`, code: 'rate_limited' });
      const body = await readJson(req);
      const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => String(x).slice(0, 40)).slice(0, 6);
      if (!ids.length) return send(res, 400, { error: '请至少选择一个食材' });
      const net = await buildNetwork(ids, {
        depth: Number(body.depth) || 2,
        topK: Number(body.topK) || 8,
        expand: body.expand === undefined ? 2 : Number(body.expand),
      });
      if (!net.ok) return send(res, 200, { ok: false, error: net.error, unresolved: net.unresolved || [] });
      return send(res, 200, net);
    }
    if (req.method === 'POST' && path === '/api/epicure/create') return await handleEpicureCreate(req, res);
    if (req.method === 'POST' && path === '/api/epicure/stream') return await handleEpicureCreate(req, res, { stream: true });
    if (req.method === 'POST' && path === '/api/epicure/pair') {
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
      const rl = rateLimit(req, `epicure-pair:${actorKey(req, getCurrentUser(req))}`, 40, 60_000);
      if (!rl.ok) return send(res, 429, { error: '请求过于频繁', code: 'rate_limited' });
      const body = await readJson(req);
      const out = await pairingOf(String(body.a || '').slice(0, 40), String(body.b || '').slice(0, 40));
      return send(res, 200, out);
    }
    if (req.method === 'GET' && path === '/api/videos/search') {
      const bundle = await searchVideos({
        q: url.searchParams.get('q') || '',
        limit: url.searchParams.get('limit') || undefined,
        page: url.searchParams.get('page') || undefined,
      });
      return send(res, 200, bundle);
    }
    if (req.method === 'GET' && path === '/api/videos/dish') {
      const bundle = await searchDishVideos({
        dishId: url.searchParams.get('dishId') || '',
        dishName: url.searchParams.get('dishName') || '',
        englishName: url.searchParams.get('englishName') || '',
        aliases: url.searchParams.get('aliases') || '',
        cuisineType: url.searchParams.get('cuisineType') || '',
        flavorType: url.searchParams.get('flavorType') || '',
        mainIngredients: url.searchParams.get('mainIngredients') || '',
        cookingMethods: url.searchParams.get('cookingMethods') || '',
        exclude: url.searchParams.get('exclude') || '',
        limit: url.searchParams.get('limit') || undefined,
        page: url.searchParams.get('page') || undefined,
      });
      return send(res, 200, bundle);
    }
    if (req.method === 'POST' && path === '/api/upload') {
      // 上传只服务社区发图，必须登录；未授权请求不落盘
      if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
      const user = requireUser(req, res, send, '请先登录后再上传图片');
      if (!user) return;
      const body = await readJson(req, 4 * 1024 * 1024);
      const saved = saveImage(body.image, user.id);
      return send(res, saved.ok ? 200 : 400, saved);
    }
    if (req.method === 'POST' && path === '/api/dishes/search') {
      const ctx = resolveAIForRequest(req, res, 'dish-search');
      if (!ctx) return;
      const { ai } = ctx;
      const body = await readJson(req);
      const result = await searchDishes({
        kind: body.kind,
        id: body.id,
        excludeIds: body.excludeIds,
        limit: body.limit,
        modelConfig: ai.config,
      });
      const status = result.status === 'failed' ? 503 : 200;
      return send(res, status, result);
    }
    if (req.method === 'GET' && path === '/api/dishes') {
      const kind = url.searchParams.get('kind') === 'taste' ? 'taste' : url.searchParams.get('kind') === 'cuisine' ? 'cuisine' : '';
      const id = String(url.searchParams.get('id') || '').slice(0, 40);
      const excludeIds = String(url.searchParams.get('excludeIds') || '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
        .slice(0, 300);
      const page = localDishesPage({
        kind,
        id,
        offset: url.searchParams.get('offset') || 0,
        limit: url.searchParams.get('limit') || 120,
        excludeIds,
      });
      // 本地菜品（打包图鉴 + 已保存的 AI 补全）分页；不访问外部检索，
      // 供图鉴「加载更多」在外部服务不可用时继续分页。只返回已有记录，
      // 不在这里生成或猜测菜品。
      return send(res, 200, page);
    }
    if (req.method === 'GET' && path.startsWith('/api/dishes/')) {
      const id = decodeURIComponent(path.slice('/api/dishes/'.length));
      const dish = findDish(id);
      if (!dish) return send(res, 404, { error: '菜品不存在' });
      return send(res, 200, { dish });
    }
    if (path.startsWith('/api/posts')) return await handlePosts(req, res, url);
    if (path.startsWith('/api/comments')) return await handleComments(req, res, url);

    return send(res, 404, { error: 'not-found' });
  } catch (err) {
    if (res.headersSent) {
      try {
        res.end();
      } catch {
        /* noop */
      }
      return;
    }
    // 已知的业务错误按其状态码返回；未知异常记脱敏日志后回 500
    const status = Number(err?.status) || 500;
    if (status >= 500) {
      console.error(
        '[api] %s %s -> %s | %s',
        req.method,
        path,
        status,
        String(err?.stack || err).split('\n').slice(0, 4).join(' | ')
      );
    }
    return send(res, status, {
      error: status >= 500 ? '服务器处理失败，请稍后重试' : String(err.message || '请求失败'),
      code: err?.code || undefined,
    });
  }
}

