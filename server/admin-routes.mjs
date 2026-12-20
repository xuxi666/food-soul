// 管理员后台接口：概览、社区管理、菜品图片、举报处理
// 所有写操作都经过 requireAdmin（服务端会话 + 环境变量白名单），前端声明无效。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DISHES } from '../src/data/dishes.js';
import { CUISINE_BY_ID, TASTE_BY_ID } from '../src/data/cuisines.js';
import { adminListPosts, findPost, softDeletePost, restorePost, updatePost, postStats, saveImage } from './community.mjs';
import { generatedDishes } from './dish-search.mjs';
import { diagnoseEpicure, epicureConfig } from './epicure-client.mjs';
import { readServiceHealth, recordServiceHealth } from './service-health.mjs';
import { requireAdmin, sameOrigin } from './auth.mjs';
import {
  getSiteAIStatus,
  getSiteAIPanel,
  createSiteProfile,
  updateSiteProfileById,
  testSiteProfileById,
  enableSiteProfile,
  removeSiteProfile,
  setMasterSwitch,
  testSiteAIConfig,
  saveSiteAIConfig,
  toggleSiteAI,
} from './site-ai.mjs';
import {
  listDishImages,
  upsertDishImage,
  deleteDishImage,
  createReport,
  getReport,
  listReports,
  reportsForPost,
  findPendingReportBy,
  findUserById,
  transitionReportStatus,
  transitionReportsForPost,
  reportStats,
  addAudit,
  listAudit,
  countUsers,
} from './db.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

/**
 * 同一帖子的举报处理串行化。SQLite 的条件更新能挡住跨进程旧提交，
 * 这个内存队列则保证“删除帖子 + 结案举报”这类跨 JSON/SQLite 的动作
 * 在同一 Node 进程内不会互相穿插。
 */
const reportLocks = new Map();
async function withReportLock(key, task) {
  const id = String(key || 'unknown');
  const previous = reportLocks.get(id) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  reportLocks.set(id, tail);
  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    release();
    if (reportLocks.get(id) === tail) reportLocks.delete(id);
  }
}

function handledByName(actor) {
  return actor?.name || actor?.email || actor?.id || '';
}

function reportHandlerName(report) {
  if (report?.handled_by_name) return report.handled_by_name;
  if (!report?.handled_by) return '';
  return findUserById(report.handled_by)?.name || report.handled_by;
}

/* ---------------- 工具 ---------------- */

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readJson(req, limit = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        req.resume(); // 不 destroy，保证还能写回 413 而不是让 Nginx 报 502
        const err = new Error('请求体过大');
        err.status = 413;
        err.code = 'payload_too_large';
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('invalid-json'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * 只接受两类图片地址，避免任意路径写入/读取：
 * 1. 本服务上传目录 /uploads/<uuid>.<ext>
 * 2. public 下真实存在的站内资源
 */
export function normalizeImageUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  if (/^\/uploads\/[a-f0-9-]+\.(jpg|jpeg|png|webp|gif)$/i.test(raw)) return raw;
  if (!raw.startsWith('/') || raw.includes('..') || raw.includes('\\')) return null;
  const abs = path.resolve(PUBLIC_DIR, '.' + raw);
  if (!abs.startsWith(PUBLIC_DIR + path.sep)) return null;
  try {
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return raw;
  } catch {
    /* noop */
  }
  return null;
}

function audit(actor, action, targetType, targetId, detail) {
  addAudit({
    id: crypto.randomUUID(),
    actorId: actor.id,
    actorName: actor.name || actor.email,
    action,
    targetType,
    targetId,
    detail: typeof detail === 'string' ? detail : JSON.stringify(detail || {}),
  });
}

/* ---------------- 公共：图片覆盖 ---------------- */

/** 前端启动时读取：菜品图片覆盖（菜系/口味卡图随旧首页转盘一起下线） */
export function getAssetOverrides() {
  const dishes = {};
  for (const row of listDishImages()) dishes[row.dish_id] = row.url;
  return { dishes, updatedAt: Date.now() };
}

/* ---------------- 摘要 ---------------- */

function allDishes() {
  const map = new Map();
  for (const d of DISHES) map.set(d.id, d);
  for (const d of generatedDishes()) if (!map.has(d.id)) map.set(d.id, d);
  return [...map.values()];
}

/* ---------------- 服务状态摘要 ---------------- */

/** 内置 AI（GLM / DeepSeek 等）：全部来自 site_ai / site_ai_profiles 的实测字段，不含 Key */
function aiSummary() {
  const panel = getSiteAIPanel();
  const active = panel.profiles.find((p) => p.active) || null;
  const verified = panel.profiles.filter((p) => p.verified).length;
  const canCall = Boolean(panel.master.enabled && active && active.verified && active.hasKey);
  return {
    service: 'built-in-ai',
    name: '内置 AI 模型',
    external: false,
    masterEnabled: panel.master.enabled,
    enabled: Boolean(panel.master.enabled),
    activeId: panel.activeId,
    activeName: active?.name || '',
    providerId: active?.provider || '',
    provider: active?.providerLabel || '',
    model: active?.model || '',
    baseUrl: active?.baseUrl || '',
    hasKey: Boolean(active?.hasKey),
    status: active?.status || 'unconfigured',
    canCall,
    lastError: active?.lastError || null,
    lastTestedAt: active?.lastTestedAt || null,
    total: panel.profiles.length,
    verified,
    max: panel.max,
  };
}

/**
 * Epicure 外部风味服务：只反映「上次真实探测」的结果。
 * 没探测过就是 unchecked —— 不因为环境里有默认 URL 就显示在线。
 */
function epicureSummary() {
  const cfg = epicureConfig();
  const rec = readServiceHealth('epicure');
  const detail = rec?.detail || {};
  return {
    service: 'epicure',
    name: 'Epicure 外部风味服务（MCP）',
    external: true,
    enabled: cfg.enabled,
    endpoint: cfg.endpoint,
    endpointSource: cfg.endpointSource,
    callTimeoutMs: cfg.callTimeoutMs,
    ok: rec ? rec.ok : null,
    category: rec?.category || 'unchecked',
    label: rec?.label || '尚未检测',
    error: rec?.error || '',
    durationMs: rec?.durationMs || 0,
    toolCount: rec?.toolCount ?? null,
    tools: Array.isArray(detail.tools) ? detail.tools : [],
    toolCall: detail.toolCall || null,
    pageSnippet: detail.pageSnippet || '',
    checkedAt: rec?.checkedAt || 0,
    lastOkAt: rec?.lastOkAt || 0,
    lastFailAt: rec?.lastFailAt || 0,
    affected: ['厨房 · 风味网络', '厨房 · 智能加食材', '厨房 · 创意菜谱', '菜谱 · 风味分析', '聊天 · 风味背景'],
  };
}

/* ---------------- 路由 ---------------- */

export async function handleAdmin(req, res, url) {
  const parts = url.pathname.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);

  if (!sameOrigin(req)) return send(res, 403, { error: '非法请求来源' });
  const actor = requireAdmin(req, res, send);
  if (!actor) return;

  const method = req.method;
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(50, Math.max(5, Number(url.searchParams.get('pageSize')) || 10));

  /* 概览 */
  if (method === 'GET' && parts[0] === 'overview') {
    const ai = aiSummary();
    return send(res, 200, {
      ok: true,
      admin: { id: actor.id, name: actor.name, email: actor.email },
      stats: {
        users: { total: countUsers() },
        posts: postStats(),
        reports: reportStats(),
        dishes: { total: allDishes().length, overridden: listDishImages().length },
        ai: { activeName: ai.activeName, enabled: ai.enabled, model: ai.model, verified: ai.verified, total: ai.total },
      },
      services: {
        ai,
        // Epicure 只读「上次真实探测的结果」，概览不现探测（避免 8s 阻塞）；
        // 面板上的「立即检测」才会真正连一次外部服务。
        epicure: epicureSummary(),
      },
      recentAudit: listAudit(8),
    });
  }

  /* 服务状态：内置 AI 与 Epicure 外部 MCP 分开返回，互不冒充 */
  if (method === 'GET' && parts[0] === 'service-health') {
    const wantProbe = url.searchParams.get('probe') === '1';
    let epicure = epicureSummary();
    if (wantProbe) {
      // 外部 MCP 在高峰期「握手 + 工具调用」会接近 8 秒，这里放宽到 12 秒再判超时，
      // 避免把「慢」误报成「不可用」；真实耗时仍如实显示在概览里。
      const result = await diagnoseEpicure({ timeoutMs: 12000, toolProbe: true });
      recordServiceHealth('epicure', {
        ...result,
        detail: {
          enabled: result.enabled,
          endpointSource: result.endpointSource,
          toolCall: result.toolCall || null,
          tools: result.tools || [],
          pageSnippet: result.pageSnippet || '',
        },
      });
      epicure = epicureSummary();
      audit(actor, 'epicure.probe', 'service', 'epicure', {
        ok: result.ok,
        category: result.category,
        ms: result.ms,
      });
    }
    return send(res, 200, {
      ok: true,
      probed: wantProbe,
      ai: aiSummary(),
      epicure,
      now: Date.now(),
    });
  }

  /* 社区帖子 */
  if (parts[0] === 'posts') {
    if (method === 'GET' && parts.length === 1) {
      const q = String(url.searchParams.get('q') || '').slice(0, 60);
      const status = String(url.searchParams.get('status') || '').slice(0, 12);
      const kind = String(url.searchParams.get('kind') || '').slice(0, 20);
      const from = Number(url.searchParams.get('from')) || 0;
      const to = Number(url.searchParams.get('to')) || 0;
      const reported = url.searchParams.get('reported') === '1';
      return send(
        res,
        200,
        adminListPosts({ q, page, pageSize, status, kind, from, to, reported, includeDeleted: status === 'all' })
      );
    }
    if (method === 'GET' && parts.length === 2) {
      const post = findPost(parts[1]);
      if (!post) return send(res, 404, { error: '帖子不存在' });
      return send(res, 200, { post, reports: reportsForPost(post.id) });
    }
    /* 恢复（把「隐藏」撤销，原文与互动数据原样回来） */
    if (method === 'POST' && parts.length === 3 && parts[2] === 'restore') {
      const post = findPost(parts[1]);
      if (!post) return send(res, 404, { error: '帖子不存在' });
      const result = restorePost(post.id, { by: actor.id });
      if (!result.ok) return send(res, 400, { error: '恢复失败' });
      audit(actor, 'post.restore', 'post', post.id, { author: post.author?.name, already: Boolean(result.already) });
      return send(res, 200, { ok: true, already: Boolean(result.already) });
    }
    /* 编辑正文 / 分类（不触碰作者、时间与互动数据） */
    if (method === 'POST' && parts.length === 2) {
      const body = await readJson(req).catch(() => ({}));
      const post = findPost(parts[1]);
      if (!post) return send(res, 404, { error: '帖子不存在' });
      const content = String(body.content ?? '').trim();
      const kind = String(body.kind ?? '').trim();
      if (content.length > 2000) return send(res, 400, { error: '正文最多 2000 字' });
      if (!content && !kind) return send(res, 400, { error: '没有要修改的内容' });
      const result = updatePost(post.id, { content, kind, by: actor.id });
      if (!result.ok) return send(res, 400, { error: result.reason === 'empty' ? '没有要修改的内容' : '保存失败' });
      audit(actor, 'post.edit', 'post', post.id, {
        author: post.author?.name,
        kind: kind || post.kind,
        len: String(result.post.content || '').length,
      });
      return send(res, 200, {
        ok: true,
        post: {
          id: result.post.id,
          content: result.post.content,
          kind: result.post.kind,
          editedAt: result.post.editedAt,
          editCount: result.post.editCount,
        },
      });
    }
    if (method === 'DELETE' && parts.length === 2) {
      const body = await readJson(req).catch(() => ({}));
      const post = findPost(parts[1]);
      if (!post) return send(res, 404, { error: '帖子不存在' });
      if (post.deletedAt) {
        // 历史帖子可能先被隐藏、后才有举报；再次删除也要把未结案举报收口。
        const handledReports = transitionReportsForPost({
          postId: post.id,
          status: 'resolved',
          handledBy: actor.id,
          handledByName: handledByName(actor),
          action: 'delete-post',
          note: '内容已被管理员删除',
        });
        return send(res, 200, { ok: true, already: true, handledReports, stats: reportStats() });
      }
      const reason = String(body.reason || '管理员删除').slice(0, 200);
      const result = softDeletePost(post.id, { by: actor.id, reason });
      if (!result.ok) return send(res, 400, { error: '删除失败' });
      audit(actor, 'post.delete', 'post', post.id, { reason, author: post.author?.name });
      // 该帖的未结案举报一并结案；已处理/已驳回的终态不会被覆盖。
      const handledReports = transitionReportsForPost({
        postId: post.id,
        status: 'resolved',
        handledBy: actor.id,
        handledByName: handledByName(actor),
        action: 'delete-post',
        note: '内容已被管理员删除',
      });
      return send(res, 200, { ok: true, handledReports, stats: reportStats() });
    }
  }

  /* 美食图鉴菜品图片 */
  if (parts[0] === 'dishes') {
    if (method === 'GET') {
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      const cuisine = String(url.searchParams.get('cuisine') || '').trim();
      const overrides = getAssetOverrides().dishes;
      let list = allDishes();
      if (cuisine) list = list.filter((d) => d.cuisine === cuisine);
      if (q) list = list.filter((d) => `${d.name} ${d.id} ${d.nameEn || ''}`.toLowerCase().includes(q));
      const total = list.length;
      const start = (page - 1) * pageSize;
      return send(res, 200, {
        cuisines: Object.entries(CUISINE_BY_ID).map(([id, c]) => ({ id, name: c.name })),
        items: list.slice(start, start + pageSize).map((d) => ({
          id: d.id,
          name: d.name,
          en: d.nameEn || '',
          cuisine: d.cuisine,
          cuisineName: CUISINE_BY_ID[d.cuisine]?.name || '',
          tastes: (d.tastes || []).map((t) => TASTE_BY_ID[t]?.name || t),
          tasteIds: d.tastes || [],
          desc: d.intro || d.oneLiner || '',
          time: [d.prep, d.cook].filter(Boolean).join(' / '),
          difficulty: d.difficulty || '',
          servings: d.servings || '',
          signature: d.signature || '',
          ingredients: (d.ingredients || []).slice(0, 12).map((i) => (typeof i === 'string' ? i : i?.name || '')),
          defaultImage: d.image || '',
          image: overrides[d.id] || d.image || '',
          overridden: Boolean(overrides[d.id]),
        })),
        total,
        page,
        pageSize,
        hasMore: start + pageSize < total,
      });
    }
    if (method === 'POST' && parts.length === 1) {
      const body = await readJson(req).catch(() => ({}));
      const id = String(body.id || '');
      if (!allDishes().some((d) => d.id === id)) return send(res, 404, { error: '菜品不存在' });
      const image = normalizeImageUrl(body.url);
      if (!image) return send(res, 400, { error: '图片地址不合法' });
      upsertDishImage({ dishId: id, url: image, updatedBy: actor.id });
      audit(actor, 'dish.image', 'dish', id, { url: image });
      return send(res, 200, { ok: true, id, image });
    }
    if (method === 'DELETE' && parts.length === 2) {
      deleteDishImage(parts[1]);
      audit(actor, 'dish.reset', 'dish', parts[1], {});
      return send(res, 200, { ok: true });
    }
  }

  /* 举报 */
  if (parts[0] === 'reports') {
    if (method === 'GET' && parts.length === 1) {
      const rawStatus = url.searchParams.get('status');
      const rawGroup = url.searchParams.get('group');
      const status = ['pending', 'processing', 'resolved', 'rejected'].includes(rawStatus) ? rawStatus : '';
      const group = ['pending', 'handled'].includes(rawGroup) ? rawGroup : '';
      const result = listReports({ status, group, page, pageSize });
      const items = result.items.map((r) => {
        const post = findPost(r.post_id);
        return {
          ...r,
          post: post
            ? {
                id: post.id,
                content: post.content,
                author: post.author,
                createdAt: post.createdAt,
                image: post.image || '',
                images: Array.isArray(post.images) ? post.images.slice(0, 6) : [],
                deletedAt: post.deletedAt || null,
                commentsCount: Array.isArray(post.comments) ? post.comments.length : 0,
              }
            : null,
          relatedCount: reportsForPost(r.post_id).length,
          handledByName: reportHandlerName(r),
        };
      });
      return send(res, 200, { ...result, group, status, items, stats: reportStats() });
    }

    if (method === 'GET' && parts.length === 2) {
      const report = getReport(parts[1]);
      if (!report) return send(res, 404, { error: '举报不存在' });
      const post = findPost(report.post_id);
      const reporter = report.reporter_id ? findUserById(report.reporter_id) : null;
      return send(res, 200, {
        ok: true,
        report: {
          ...report,
          handledByName: reportHandlerName(report),
          post: post
            ? {
                id: post.id,
                content: post.content,
                title: post.title || '',
                kind: post.kind || '',
                author: post.author || null,
                createdAt: post.createdAt,
                image: post.image || '',
                images: Array.isArray(post.images) ? post.images.slice(0, 6) : [],
                deletedAt: post.deletedAt || null,
                commentsCount: Array.isArray(post.comments) ? post.comments.length : 0,
                comments: Array.isArray(post.comments) ? post.comments.slice(0, 20) : [],
              }
            : null,
          reporter: reporter
            ? { id: reporter.id, name: reporter.name || '', avatar: reporter.avatar || '' }
            : { id: report.reporter_id || '', name: report.reporter_name || '匿名', avatar: '' },
        },
        stats: reportStats(),
      });
    }

    if (method === 'POST' && parts.length === 3 && parts[2] === 'handle') {
      const reportId = parts[1];
      const initial = getReport(reportId);
      if (!initial) return send(res, 404, { error: '举报不存在' });
      return withReportLock(initial.post_id, async () => {
        const body = await readJson(req).catch(() => ({}));
        const report = getReport(reportId);
        if (!report) return send(res, 404, { error: '举报不存在' });
        const action = String(body.action || '');
        const note = String(body.note || '').trim().slice(0, 200);
        const map = {
          processing: { status: 'processing', action: 'mark-processing' },
          reject: { status: 'rejected', action: 'reject' },
          resolve: { status: 'resolved', action: 'resolve' },
          'delete-post': { status: 'resolved', action: 'delete-post' },
        };
        const target = map[action];
        if (!target) return send(res, 400, { error: '处理动作不合法' });

        const open = report.status === 'pending' || report.status === 'processing';
        if (!open) {
          return send(res, 409, {
            error: '这条举报已被其他管理员处理，请刷新后查看最新状态',
            code: 'report_already_handled',
            report,
            stats: reportStats(),
          });
        }

        if (action === 'processing') {
          if (report.status === 'processing') {
            return send(res, 200, { ok: true, already: true, report, stats: reportStats() });
          }
          const moved = transitionReportStatus({
            id: report.id,
            status: 'processing',
            handledBy: actor.id,
            handledByName: handledByName(actor),
            action: target.action,
            note,
            allowedStatuses: ['pending'],
          });
          if (!moved.changed) {
            return send(res, 409, {
              error: '举报状态已变化，请刷新后重试',
              code: 'report_state_conflict',
              report: moved.report,
              stats: reportStats(),
            });
          }
          audit(actor, `report.${target.action}`, 'report', report.id, { note, from: report.status });
          return send(res, 200, { ok: true, report: moved.report, stats: reportStats() });
        }

        if (action === 'delete-post') {
          const post = findPost(report.post_id);
          if (!post) return send(res, 404, { error: '被举报内容不存在' });
          const del = softDeletePost(post.id, { by: actor.id, reason: `举报处理：${report.reason}` });
          if (!del.ok) return send(res, 500, { error: '删除内容失败，举报仍保留待处理' });
          const changed = transitionReportsForPost({
            postId: post.id,
            status: 'resolved',
            handledBy: actor.id,
            handledByName: handledByName(actor),
            action: 'delete-post',
            note: note || '内容已删除',
          });
          if (!changed) {
            return send(res, 409, {
              error: '内容已处理，但举报状态已被其他管理员更新，请刷新',
              code: 'report_state_conflict',
              report: getReport(report.id),
              stats: reportStats(),
            });
          }
          audit(actor, 'report.delete-post', 'post', post.id, {
            reportId: report.id,
            reason: report.reason,
            reports: changed,
          });
          return send(res, 200, { ok: true, report: getReport(report.id), affected: changed, stats: reportStats() });
        }

        const moved = transitionReportStatus({
          id: report.id,
          status: target.status,
          handledBy: actor.id,
          handledByName: handledByName(actor),
          action: target.action,
          note,
          allowedStatuses: ['pending', 'processing'],
        });
        if (!moved.changed) {
          return send(res, 409, {
            error: '这条举报已被其他管理员处理，请刷新后查看最新状态',
            code: 'report_already_handled',
            report: moved.report,
            stats: reportStats(),
          });
        }
        audit(actor, `report.${target.action}`, 'report', report.id, {
          note,
          from: report.status,
          to: target.status,
        });
        return send(res, 200, { ok: true, report: moved.report, stats: reportStats() });
      });
    }
  }

  /* 全站内置 AI：总开关 + 多套配置 */
  if (parts[0] === 'site-ai') {
    if (method === 'GET' && parts.length === 1) {
      return send(res, 200, { ok: true, ...getSiteAIPanel() });
    }

    /* 总开关 */
    if (method === 'POST' && parts[1] === 'master') {
      const body = await readJson(req).catch(() => ({}));
      const want = Boolean(body.enabled);
      const result = await setMasterSwitch(want, actor);
      if (!result.ok) return send(res, 400, { error: result.error });
      audit(actor, want ? 'site-ai.master.on' : 'site-ai.master.off', 'site_ai', '1', { enabled: want });
      return send(res, 200, { ok: true, ...getSiteAIPanel() });
    }

    /* 配置集合 */
    if (parts[1] === 'profiles') {
      if (method === 'POST' && parts.length === 2) {
        const body = await readJson(req).catch(() => ({}));
        const result = await createSiteProfile(body, actor);
        if (!result.ok) return send(res, 400, { error: result.error });
        audit(actor, 'site-ai.profile.create', 'site_ai_profile', result.profile?.id || '', {
          name: result.profile?.name,
          provider: result.profile?.provider,
          model: result.profile?.model,
          verified: Boolean(result.tested?.ok),
        });
        return send(res, 200, { ok: true, tested: result.tested, ...getSiteAIPanel() });
      }

      const id = parts[2] || '';
      if (id && method === 'POST' && parts.length === 3) {
        const body = await readJson(req).catch(() => ({}));
        const result = await updateSiteProfileById(id, body, actor);
        if (!result.ok) return send(res, result.code === 'not_found' ? 404 : 400, { error: result.error });
        audit(actor, 'site-ai.profile.update', 'site_ai_profile', id, {
          name: body.name || '',
          provider: body.provider || '',
          model: body.model || '',
          keyRotated: Boolean(String(body.apiKey || '').trim()),
          verified: Boolean(result.profile?.verified),
        });
        return send(res, 200, { ok: true, tested: result.tested, revalidated: result.revalidated, ...getSiteAIPanel() });
      }
      if (id && method === 'POST' && parts[3] === 'test') {
        const body = await readJson(req).catch(() => ({}));
        const result = await testSiteProfileById(id, body, { persist: body.preview !== true });
        if (result.code === 'not_found') return send(res, 404, { error: result.error });
        audit(actor, 'site-ai.profile.test', 'site_ai_profile', id, {
          ok: Boolean(result.ok),
          preview: body.preview === true,
        });
        return send(res, result.ok ? 200 : 400, { ...result, ...getSiteAIPanel() });
      }
      if (id && method === 'POST' && parts[3] === 'enable') {
        const result = await enableSiteProfile(id, actor);
        if (!result.ok) return send(res, result.code === 'not_found' ? 404 : 400, { error: result.error });
        audit(actor, 'site-ai.profile.enable', 'site_ai_profile', id, { name: result.profile?.name });
        return send(res, 200, { ok: true, ...getSiteAIPanel() });
      }
      if (id && method === 'DELETE' && parts.length === 3) {
        const result = removeSiteProfile(id);
        if (!result.ok) return send(res, result.code === 'not_found' ? 404 : 400, { error: result.error });
        audit(actor, 'site-ai.profile.delete', 'site_ai_profile', id, {
          wasEnabled: result.wasEnabled,
          masterDisabled: result.masterDisabled,
        });
        return send(res, 200, {
          ok: true,
          wasEnabled: result.wasEnabled,
          masterDisabled: result.masterDisabled,
          ...getSiteAIPanel(),
        });
      }
    }

    /* 兼容旧接口 */
    if (method === 'POST' && parts[1] === 'test') {
      const body = await readJson(req).catch(() => ({}));
      const result = await testSiteAIConfig(body);
      audit(actor, 'site-ai.test', 'site_ai', '1', { ok: result.ok, model: body.model || '' });
      return send(res, result.ok ? 200 : 400, result);
    }
    if (method === 'POST' && parts[1] === 'config') {
      const body = await readJson(req).catch(() => ({}));
      const result = await saveSiteAIConfig(body, actor);
      if (!result.ok) return send(res, 400, { error: result.error });
      audit(actor, 'site-ai.save', 'site_ai', '1', {
        provider: body.provider || '',
        model: body.model || '',
        verified: result.verified,
        keyRotated: Boolean(String(body.apiKey || '').trim()),
      });
      return send(res, 200, {
        ok: true,
        verified: result.verified,
        testError: result.testError,
        status: result.status,
      });
    }
    if (method === 'POST' && parts[1] === 'toggle') {
      const body = await readJson(req).catch(() => ({}));
      const want = Boolean(body.enabled);
      const result = await toggleSiteAI(want, actor);
      if (!result.ok) return send(res, 400, { error: result.error });
      audit(actor, want ? 'site-ai.enable' : 'site-ai.disable', 'site_ai', '1', { enabled: want });
      return send(res, 200, { ok: true, status: result.status });
    }
  }

  /* 审计日志 */
  if (method === 'GET' && parts[0] === 'audit') {
    return send(res, 200, { items: listAudit(Math.min(100, pageSize * 3)) });
  }

  /* 图片上传（仅管理员） */
  if (method === 'POST' && parts[0] === 'upload') {
    const body = await readJson(req).catch(() => ({}));
    if (!body.image) return send(res, 400, { error: '缺少图片数据' });
    const saved = saveImage(body.image, `admin-${actor.id}`);
    if (!saved.ok) return send(res, 400, { error: saved.error });
    return send(res, 200, { ok: true, url: saved.url });
  }

  return send(res, 404, { error: '未知的管理接口' });
}

/* ---------------- 公开：提交举报 ---------------- */

export function submitReport({ post, user, reason, note, source }) {
  const existing = findPendingReportBy(post.id, user.id);
  if (existing) return { ok: false, code: 'duplicate', message: '你已经举报过这条内容，我们正在处理' };
  try {
    const report = createReport({
      id: crypto.randomUUID(),
      postId: post.id,
      reason: String(reason || '其他').slice(0, 40),
      note: String(note || '').slice(0, 300),
      reporterId: user.id,
      reporterName: user.name || user.email,
      source: source || 'web',
    });
    return { ok: true, report };
  } catch (error) {
    // 两个标签页同时点举报时，唯一索引可能让第二条 INSERT 失败；
    // 这是业务上的重复提交，不应暴露成 500。
    const message = String(error?.message || '');
    if (/UNIQUE|constraint/i.test(message)) {
      return { ok: false, code: 'duplicate', message: '你已经举报过这条内容，我们正在处理' };
    }
    throw error;
  }
}
