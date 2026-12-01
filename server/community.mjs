import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.join(process.cwd(), 'data');
const FILE = path.join(DATA_DIR, 'community.json');
const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads');

const SEED = {
  version: 1,
  posts: [
    {
      id: 'seed-post-1',
      author: { id: 'editorial', name: '食有灵编辑部' },
      content:
        '第一锅高汤是怎么吊的？我们把八个菜系的清汤、奶汤、红汤做法整理成了对照表，欢迎补充你们家的版本。',
      image: '/dishes/fo-tiao-qiang.jpg',
      dishId: 'fo-tiao-qiang',
      cuisineId: 'min',
      tasteId: 'chunhou',
      createdAt: Date.now() - 1000 * 60 * 60 * 30,
      likes: 18,
      likedBy: [],
      reports: 0,
      isSeed: true,
      comments: [
        {
          id: 'seed-c-1',
          author: { id: 'editorial', name: '食有灵编辑部' },
          content: '补一句：奶汤要大火冲，汤色才白；清汤全程小火，不能滚。',
          createdAt: Date.now() - 1000 * 60 * 60 * 29,
          isAI: false,
          parentId: null,
        },
      ],
    },
    {
      id: 'seed-post-2',
      author: { id: 'editorial', name: '食有灵编辑部' },
      content:
        '同样是"麻辣"，川菜的麻在花椒、湘菜的辣在鲜椒。你更习惯哪一种？说说你家的做法。',
      image: '/dishes/duo-jiao-yu-tou.jpg',
      dishId: 'duo-jiao-yu-tou',
      cuisineId: 'xiang',
      tasteId: 'xiangla',
      createdAt: Date.now() - 1000 * 60 * 60 * 9,
      likes: 26,
      likedBy: [],
      reports: 0,
      isSeed: true,
      comments: [],
    },
    {
      id: 'seed-post-3',
      author: { id: 'editorial', name: '食有灵编辑部' },
      content: '白切鸡的"虾眼水"到底怎么判断？拍了张图，水面刚冒小泡就对了。',
      image: '/dishes/bai-qie-ji.jpg',
      dishId: 'bai-qie-ji',
      cuisineId: 'yue',
      tasteId: 'qingxian',
      createdAt: Date.now() - 1000 * 60 * 90,
      likes: 11,
      likedBy: [],
      reports: 0,
      isSeed: true,
      comments: [],
    },
  ],
};

function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(FILE)) fs.writeFileSync(FILE, JSON.stringify(SEED, null, 2));
}

function read() {
  ensure();
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!Array.isArray(data.posts)) data.posts = [];
    return data;
  } catch {
    return { version: 1, posts: [] };
  }
}

function write(state) {
  ensure();
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, FILE);
}

export const KINDS = ['讨论', '菜谱分享', '提问', '角色话题', '美食打卡'];

export function listPosts({ sort = 'latest', dishId = '', authorId = '', page = 1, pageSize = 6 } = {}) {
  const { posts } = read();
  let list = posts.filter((p) => !p.deletedAt);
  if (dishId) list = list.filter((p) => p.dishId === dishId);
  if (authorId) list = list.filter((p) => p.author?.id === authorId);
  const heat = (p) => (p.likes || 0) + (p.comments?.length || 0) * 2;
  if (sort === 'hot') list.sort((a, b) => heat(b) - heat(a) || b.createdAt - a.createdAt);
  else if (sort === 'discussed') list.sort((a, b) => (b.comments?.length || 0) - (a.comments?.length || 0));
  else list.sort((a, b) => b.createdAt - a.createdAt);

  const total = list.length;
  const start = (page - 1) * pageSize;
  return {
    items: list.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    hasMore: start + pageSize < total,
  };
}

/** 按 id 直接取单帖（AI 回复、点赞等场景用，避免全量列表查找） */
export function findPost(id) {
  const { posts } = read();
  return posts.find((p) => p.id === id) || null;
}

/** 打卡同步帖子按 checkinId 反查；用于幂等和“帖子被删但打卡仍在”的展示。 */
export function findPostByCheckin(checkinId) {
  const id = String(checkinId || '');
  if (!id) return null;
  const { posts } = read();
  return posts.find((p) => p.checkinId === id) || null;
}

/**
 * 删除打卡但保留社区帖子时，解除帖子到打卡的引用。
 * 帖子本身继续存在；之后从帖子进入地图会退回城市页，而不是打开一个已删除的打卡。
 */
export function detachPostFromCheckin(postId) {
  const id = String(postId || '');
  if (!id) return null;
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p) return null;
  p.checkinId = '';
  p.checkinDetachedAt = Date.now();
  p.editedAt = Date.now();
  write(state);
  return p;
}


/** 把 Epicure 厨房生成的菜谱压成帖子可存储的结构；不合法就丢弃，不写半成品 */
function cleanRecipe(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ingredients = (Array.isArray(raw.ingredients) ? raw.ingredients : [])
    .slice(0, 24)
    .map((i) => ({
      name: String(i?.name || '').trim().slice(0, 30),
      amount: Math.max(0, Number(i?.amount) || 0),
      unit: String(i?.unit || '').slice(0, 6),
      role: i?.role === 'aux' ? 'aux' : 'main',
    }))
    .filter((i) => i.name);
  const steps = (Array.isArray(raw.steps) ? raw.steps : [])
    .slice(0, 20)
    .map((s, idx) => ({
      step: Math.max(1, Number(s?.step) || idx + 1),
      action: String(s?.action || '').trim().slice(0, 300),
      heat: String(s?.heat || '').slice(0, 12),
      minutes: Math.max(0, Number(s?.minutes) || 0),
    }))
    .filter((s) => s.action);
  if (!ingredients.length || !steps.length) return null;
  return {
    title: String(raw.title || '').trim().slice(0, 24),
    intro: String(raw.intro || '').slice(0, 160),
    cuisine: String(raw.cuisine || '').slice(0, 16),
    tastes: (Array.isArray(raw.tastes) ? raw.tastes : []).map((t) => String(t).slice(0, 10)).filter(Boolean).slice(0, 5),
    difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : 'medium',
    minutes: Math.max(0, Number(raw.minutes) || 0),
    ingredients,
    steps,
    flavor: String(raw.flavor || '').slice(0, 300),
    origin: raw.origin === 'traditional' ? 'traditional' : 'ai-original',
    model: String(raw.model || '').slice(0, 40),
  };
}

/** 用户改头像后，把历史帖子与评论里的作者快照一起更新，避免新旧头像混用。 */
export function updateAuthorAvatar(userId, avatar) {
  const id = String(userId || '');
  if (!id) return { ok: false, updated: 0 };
  const state = read();
  let updated = 0;
  for (const post of state.posts || []) {
    if (post.author?.id === id && (post.author.avatar || '') !== (avatar || '')) {
      post.author.avatar = avatar || '';
      updated += 1;
    }
    for (const comment of post.comments || []) {
      if (comment.author?.id === id && (comment.author.avatar || '') !== (avatar || '')) {
        comment.author.avatar = avatar || '';
        updated += 1;
      }
    }
  }
  if (updated) write(state);
  return { ok: true, updated };
}

export function addPost({
  title,
  content,
  image,
  images,
  kind,
  dishId,
  cuisineId,
  tasteId,
  author,
  recipe,
  checkinId = '',
  cityId = '',
  cityName = '',
  locationLabel = '',
  locationPrecision = '',
}) {
  const state = read();
  // 一次打卡最多生成一条帖子；即使前端重复点击或网络重试，也返回同一条。
  if (checkinId) {
    const existing = state.posts.find((p) => p.checkinId === checkinId && !p.deletedAt);
    if (existing) return existing;
  }
  const post = {
    id: crypto.randomUUID(),
    author,
    title: String(title || '').trim().slice(0, 80),
    content: content.trim().slice(0, 800),
    kind: KINDS.includes(kind) ? kind : '讨论',
    image: image || '',
    images: (Array.isArray(images) ? images : []).filter((u) => typeof u === 'string' && u).slice(0, 3),
    dishId: dishId || '',
    cuisineId: cuisineId || '',
    tasteId: tasteId || '',
    checkinId: checkinId || '',
    cityId: cityId || '',
    cityName: cityName || '',
    locationLabel: locationLabel || '',
    locationPrecision: locationPrecision === 'exact' ? 'exact' : locationPrecision === 'city' ? 'city' : '',
    createdAt: Date.now(),
    likes: 0,
    likedBy: [],
    reports: 0,
    isSeed: false,
    comments: [],
    // Epicure 厨房分享过来的原创菜谱（可为空）
    recipe: cleanRecipe(recipe),
  };
  state.posts.unshift(post);
  write(state);
  return post;
}

export function toggleLike(id, guestId) {
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p) return null;
  const i = p.likedBy.indexOf(guestId);
  if (i >= 0) {
    p.likedBy.splice(i, 1);
    p.likes = Math.max(0, p.likes - 1);
  } else {
    p.likedBy.push(guestId);
    p.likes += 1;
  }
  write(state);
  return { likes: p.likes, liked: p.likedBy.includes(guestId) };
}

export function addComment(postId, { content, author, isAI = false, parentId = null, aiDishId = '' }) {
  const state = read();
  const p = state.posts.find((x) => x.id === postId);
  if (!p) return { ok: false, error: 'post-missing' };
  // parentId 必须指向本帖的一级评论（只允许两层）
  if (parentId) {
    const parent = p.comments.find((c) => c.id === parentId);
    if (!parent || parent.parentId) return { ok: false, error: 'parent-invalid' };
  }
  const c = {
    id: crypto.randomUUID(),
    author,
    content: content.trim().slice(0, 400),
    createdAt: Date.now(),
    isAI,
    parentId,
    aiDishId: aiDishId || '',
  };
  p.comments.push(c);
  write(state);
  return { ok: true, comment: c };
}

/** 统计某帖已被 AI 代言的次数（用于限流：每帖 ≤3、同菜品 ≤2） */
export function aiReplyStats(post) {
  const aiComments = (post.comments || []).filter((c) => c.isAI);
  return {
    total: aiComments.length,
    byDish: (dishId) => aiComments.filter((c) => c.aiDishId === dishId).length,
  };
}

export function reportPost(id) {
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p || p.deletedAt) return null;
  p.reports = (p.reports || 0) + 1;
  write(state);
  return { reports: p.reports };
}

/**
 * 软删除：保留原始数据与管理记录，列表不再展示。
 * by: 操作人 id；reason: 删除原因
 */
export function softDeletePost(id, { by = '', reason = '' } = {}) {
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p) return { ok: false, reason: 'not-found' };
  if (p.deletedAt) return { ok: true, already: true, post: p };
  p.deletedAt = Date.now();
  p.deletedBy = by;
  p.deleteReason = String(reason || '').slice(0, 200);
  write(state);
  return { ok: true, post: p };
}

/**
 * 恢复被软删除（后台「隐藏」）的帖子：清掉删除标记，原文与互动数据原样回来。
 * 保留一次恢复记录（restoredAt/restoredBy），方便审计追溯。
 */
export function restorePost(id, { by = '' } = {}) {
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p) return { ok: false, reason: 'not-found' };
  if (!p.deletedAt) return { ok: true, already: true, post: p };
  p.deletedAt = null;
  p.deletedBy = '';
  p.deleteReason = '';
  p.restoredAt = Date.now();
  p.restoredBy = by;
  write(state);
  return { ok: true, post: p };
}

/**
 * 编辑帖子正文 / 分类（只允许这两项，作者、时间、互动数不动）。
 * 每次编辑留痕：editedAt / editedBy / editCount。
 */
export function updatePost(id, { content = '', kind = '', by = '' } = {}) {
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p) return { ok: false, reason: 'not-found' };
  const nextContent = String(content || '').trim().slice(0, 2000);
  const nextKind = String(kind || '').trim().slice(0, 20);
  if (!nextContent && !nextKind) return { ok: false, reason: 'empty' };
  if (nextContent) p.content = nextContent;
  if (nextKind) p.kind = nextKind;
  p.editedAt = Date.now();
  p.editedBy = by;
  p.editCount = Number(p.editCount || 0) + 1;
  write(state);
  return { ok: true, post: p };
}

/**
 * 打卡编辑后同步它自动生成的帖子。
 * 只更新打卡拥有的字段；不触碰点赞、评论、作者与创建时间。
 * 帖子已删除时返回 { ok:false, reason:'deleted' }，不偷偷复活。
 */
export function syncCheckinPost(checkinId, patch = {}) {
  const state = read();
  const p = state.posts.find((x) => x.checkinId === checkinId);
  if (!p) return { ok: false, reason: 'not-found' };
  if (p.deletedAt) return { ok: false, reason: 'deleted', post: p };
  if (typeof patch.title === 'string') p.title = patch.title.trim().slice(0, 80);
  if (typeof patch.content === 'string' && patch.content.trim()) p.content = patch.content.trim().slice(0, 800);
  if (Array.isArray(patch.images)) {
    p.images = patch.images.filter((u) => typeof u === 'string' && u).slice(0, 3);
    p.image = p.images[0] || '';
  }
  if (typeof patch.dishId === 'string') p.dishId = patch.dishId;
  if (typeof patch.cityId === 'string') p.cityId = patch.cityId;
  if (typeof patch.cityName === 'string') p.cityName = patch.cityName;
  if (typeof patch.locationLabel === 'string') p.locationLabel = patch.locationLabel;
  if (patch.locationPrecision === 'exact' || patch.locationPrecision === 'city') {
    p.locationPrecision = patch.locationPrecision;
  }
  p.editedAt = Date.now();
  p.editedBy = patch.by || '';
  p.editCount = Number(p.editCount || 0) + 1;
  write(state);
  return { ok: true, post: p };
}

/** 管理端列表：关键词 / 分类 / 状态（正常·已隐藏）/ 时间范围 / 仅看被举报 */
export function adminListPosts({
  q = '',
  page = 1,
  pageSize = 10,
  includeDeleted = false,
  status = '',
  kind = '',
  from = 0,
  to = 0,
  reported = false,
} = {}) {
  const { posts } = read();
  const kw = String(q || '').trim().toLowerCase();
  const st = String(status || '').trim();
  let list = posts.slice();
  if (st === 'deleted') list = list.filter((p) => p.deletedAt);
  else if (st === 'visible') list = list.filter((p) => !p.deletedAt);
  else if (!includeDeleted) list = list.filter((p) => !p.deletedAt);
  if (kind) list = list.filter((p) => p.kind === kind);
  if (from) list = list.filter((p) => Number(p.createdAt) >= Number(from));
  if (to) list = list.filter((p) => Number(p.createdAt) <= Number(to));
  if (reported) list = list.filter((p) => Number(p.reports || 0) > 0);
  if (kw) {
    list = list.filter((p) =>
      [p.content, p.author?.name, p.kind, p.dishId].filter(Boolean).join(' ').toLowerCase().includes(kw)
    );
  }
  list.sort((a, b) => b.createdAt - a.createdAt);
  const total = list.length;
  const start = (page - 1) * pageSize;
  return {
    items: list.slice(start, start + pageSize).map((p) => ({
      id: p.id,
      content: p.content,
      author: p.author,
      kind: p.kind,
      dishId: p.dishId || '',
      image: p.image || '',
      images: p.images || [],
      createdAt: p.createdAt,
      likes: p.likes || 0,
      comments: p.comments?.length || 0,
      reports: p.reports || 0,
      deletedAt: p.deletedAt || null,
      deleteReason: p.deleteReason || '',
      editedAt: p.editedAt || null,
      editCount: Number(p.editCount || 0),
    })),
    total,
    page,
    pageSize,
    hasMore: start + pageSize < total,
  };
}

export function removePost(id, userId) {
  const state = read();
  const p = state.posts.find((x) => x.id === id);
  if (!p || p.deletedAt) return { ok: false, reason: 'not-found' };
  if (p.author.id !== userId) return { ok: false, reason: 'forbidden' };
  const res = softDeletePost(id, { by: userId, reason: '作者本人删除' });
  return res.ok ? { ok: true } : { ok: false, reason: res.reason };
}

const ALLOWED = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };

// 文件头魔数校验：防止伪造 Content-Type 上传其他内容
const MAGIC = {
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.length > 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/gif': (b) => b.length > 4 && b.slice(0, 4).toString('ascii') === 'GIF8',
  'image/webp': (b) => b.length > 12 && b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP',
};

// 每个访客每小时最多 20 张上传（内存计数，重启清零）
const uploadWindow = new Map();
const UPLOAD_LIMIT = 20;
const UPLOAD_WINDOW_MS = 3600_000;

/** 图片以 dataURL 上传，服务端校验类型、魔数与大小后落盘 */
export function saveImage(dataUrl, guestId = 'anon') {
  const m = /^data:(image\/[a-z+]+);base64,([\s\S]+)$/i.exec(dataUrl || '');
  if (!m) return { ok: false, error: '图片格式不正确' };
  const mime = m[1].toLowerCase();
  const ext = ALLOWED[mime];
  if (!ext) return { ok: false, error: '只支持 JPG / PNG / WebP / GIF' };
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 3 * 1024 * 1024) return { ok: false, error: '图片不能超过 3MB' };
  if (!MAGIC[mime]?.(buf)) return { ok: false, error: '图片内容与格式不符' };

  const now = Date.now();
  const rec = uploadWindow.get(guestId);
  const active = rec && now - rec.reset < UPLOAD_WINDOW_MS ? rec : null;
  if (active && active.count >= UPLOAD_LIMIT) return { ok: false, error: '上传太频繁，请稍后再试' };

  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const name = `${crypto.randomUUID()}${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  uploadWindow.set(guestId, { count: (active?.count || 0) + 1, reset: active?.reset || now });
  return { ok: true, url: `/uploads/${name}` };
}

export function postStats() {
  const { posts } = read();
  return {
    posts: posts.length,
    comments: posts.reduce((n, p) => n + (p.comments?.length || 0), 0),
  };
}
