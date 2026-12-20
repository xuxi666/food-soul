/**
 * 美食地图 / 打卡 / 足迹接口。
 *
 * 独立挂载在 /api/map 下，只新增路由，不改变既有 /api/posts、/api/dishes。
 * 写操作要求登录 + 同源；原生 APP 无 Origin 的请求沿用现有 sameOrigin 规则。
 */
import crypto from 'node:crypto';
import { findUserById } from './db.mjs';
import { getCurrentUser, requireUser, sameOrigin } from './auth.mjs';
import {
  CITY_BY_ID,
  DISH_BY_ID,
  PROVINCE_BY_ID,
  cityDetail,
  dishExists,
  findCity,
  mapCatalog
} from './food-map.mjs';
import { TASTE_BY_ID } from '../src/data/cuisines.js';
import {
  createCheckin,
  findCheckinByClient,
  findCheckinById,
  listCheckins,
  listUserCheckins,
  publicCountsByCity,
  setCheckinPost,
  softDeleteCheckin,
  statsForUser,
  updateCheckin
} from './checkin-store.mjs';
import {
  addPost,
  detachPostFromCheckin,
  findPost,
  findPostByCheckin,
  listPosts,
  softDeletePost,
  syncCheckinPost
} from './community.mjs';
import { reverseGeocode, wgs84ToGcj02 } from './geo.mjs';
import { coverageSummary, listCoverageCities } from './map-coverage.mjs';

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readBody(req, limit = 200_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let over = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        req.resume();
        const err = new Error('请求体过大');
        err.status = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('请求体不是合法 JSON');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function communityCheckins({ cityId = '' } = {}) {
  // 迁移前的老打卡只有 community.json 里的帖子，没有 checkins 表记录。
  // 对这类“有 checkinId 的社区打卡帖”做只读投影，让地图和城市面板也能看到；
  // 不写数据库、不伪造用户，帖子删除后会自然下线。
  const { items } = listPosts({ page: 1, pageSize: 10000, sort: 'latest' });
  return items
    .filter((post) => !post.deletedAt && (post.checkinId || post.kind === '美食打卡'))
    .filter((post) => !cityId || post.cityId === cityId)
    .map((post) => {
      const photos = (Array.isArray(post.images) && post.images.length ? post.images : post.image ? [post.image] : [])
        .filter(Boolean)
        .slice(0, 6);
      return {
        id: post.checkinId || `legacy-post-${post.id}`,
        userId: post.author?.id || '',
        clientId: `legacy-${post.id}`,
        dishId: post.dishId || '',
        dishName: '',
        cityId: post.cityId || '',
        provinceId: '',
        locationLabel: post.locationLabel || '',
        latitude: null,
        longitude: null,
        locationAccuracy: null,
        locationSource: 'community',
        locationPrecision: post.locationPrecision === 'exact' ? 'exact' : 'city',
        visibility: 'public',
        content: post.content || '',
        tasteTags: [],
        postId: post.id,
        createdAt: Number(post.createdAt) || 0,
        updatedAt: Number(post.updatedAt || post.createdAt) || 0,
        deletedAt: null,
        photos
      };
    });
}

function mergeCommunityCheckins(rows, options = {}) {
  const dbIds = new Set(rows.map((row) => row.id));
  const dbPostIds = new Set(rows.map((row) => row.postId).filter(Boolean));
  const legacy = communityCheckins(options).filter(
    (row) => !dbIds.has(row.id) && (!row.postId || !dbPostIds.has(row.postId))
  );
  return [...rows, ...legacy].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function authorOf(userId) {
  const user = findUserById(userId);
  if (!user) return { id: userId || '', name: '已注销食客', avatar: '' };
  return { id: user.id, name: user.name || String(user.email || '').split('@')[0] || '食客', avatar: user.avatar || '' };
}

function dishOf(id) {
  const dish = DISH_BY_ID.get(String(id || ''));
  if (!dish) return null;
  return {
    id: dish.id,
    name: dish.name,
    image: dish.image || '',
    cuisine: dish.cuisine || '',
    tastes: Array.isArray(dish.tastes) ? dish.tastes : []
  };
}

function tasteNames(ids) {
  return (Array.isArray(ids) ? ids : []).map((id) => TASTE_BY_ID[id]?.name).filter(Boolean);
}

function serializeCheckin(c, { viewerId = '', postCache = new Map() } = {}) {
  const city = findCity(c.cityId);
  const province = c.provinceId ? PROVINCE_BY_ID.get(c.provinceId) : city ? PROVINCE_BY_ID.get(city.provinceId) : null;
  const isOwner = Boolean(viewerId && viewerId === c.userId);
  const dish = dishOf(c.dishId);
  // 新打卡保存手填描述；旧打卡没有 dish_name 时继续回退到图鉴菜名。
  const dishName = String(c.dishName || '').trim() || dish?.name || '';
  const post = c.postId ? (postCache.has(c.postId) ? postCache.get(c.postId) : findPost(c.postId)) : null;
  if (c.postId && !postCache.has(c.postId)) postCache.set(c.postId, post);
  const exact = c.locationPrecision === 'exact' && c.latitude != null && c.longitude != null;
  const exactGcj = exact ? wgs84ToGcj02(c.longitude, c.latitude) : null;
  // 城市中心坐标按 WGS84 维护；公开地图底图是 GCJ-02，城市级打卡也必须先转换，
  // 否则“大致位置”会偏移到真实城市中心几百米外。
  const cityGcj = !exact && Array.isArray(city?.coord) ? wgs84ToGcj02(city.coord[0], city.coord[1]) : null;
  const mapLat = exact ? exactGcj.lat : cityGcj?.lat ?? null;
  const mapLng = exact ? exactGcj.lng : cityGcj?.lng ?? null;
  return {
    id: c.id,
    dishId: c.dishId || '',
    dishName,
    dish,
    cityId: c.cityId,
    cityName: city?.name || '',
    provinceId: province?.id || c.provinceId || '',
    provinceName: province?.shortName || '',
    locationLabel: c.locationLabel || '',
    locationPrecision: c.locationPrecision,
    latitude: isOwner || exact ? c.latitude : null,
    longitude: isOwner || exact ? c.longitude : null,
    mapLat,
    mapLng,
    mapCoordSystem: 'GCJ-02',
    locationAccuracy: isOwner ? c.locationAccuracy : null,
    locationSource: isOwner ? c.locationSource : '',
    visibility: c.visibility,
    content: c.content,
    tasteTags: c.tasteTags,
    tasteNames: tasteNames(c.tasteTags),
    photos: c.photos,
    postId: c.postId || '',
    postDeleted: Boolean(post?.deletedAt),
    // 迁移前只保留了社区帖、没有对应 users/checkins 行的打卡，
    // 作者以帖子里的快照为准，避免地图显示成“已注销食客”。
    author: post?.author?.name ? { id: post.author.id || c.userId || '', name: post.author.name, avatar: post.author.avatar || '' } : authorOf(c.userId),
    canEdit: isOwner,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt
  };
}

function publicOnlyCatalog() {
  const catalog = mapCatalog();
  const counts = publicCountsByCity();
  catalog.cities = catalog.cities.map((city) => ({ ...city, checkinCount: counts[city.id] || 0 }));
  catalog.meta = {
    ...catalog.meta,
    publicCheckinTotal: Object.values(counts).reduce((sum, n) => sum + n, 0)
  };
  return catalog;
}

function checkCity(cityId) {
  const city = CITY_BY_ID.get(String(cityId || ''));
  if (!city) return null;
  const province = PROVINCE_BY_ID.get(city.provinceId);
  return { city, province };
}

function normalizePhotos(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const list = value.filter((x) => typeof x === 'string' && /^\/uploads\/[A-Za-z0-9._-]+$/.test(x));
  if (list.length !== value.length) return null;
  return list.slice(0, 6);
}

function normalizeTastes(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) return null;
  const list = [...new Set(value.filter((x) => typeof x === 'string' && TASTE_BY_ID[x]))];
  return list.slice(0, 8);
}

function validateLocation(body) {
  const lat = body.latitude === '' || body.latitude == null ? null : Number(body.latitude);
  const lng = body.longitude === '' || body.longitude == null ? null : Number(body.longitude);
  if (lat != null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) return { error: '纬度不合法' };
  if (lng != null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) return { error: '经度不合法' };
  if ((lat == null) !== (lng == null)) return { error: '经纬度必须同时提供' };
  const precision = body.locationPrecision === 'exact' ? 'exact' : 'city';
  if (precision === 'exact' && (lat == null || lng == null)) return { error: '精确位置需要经纬度' };
  const source = ['gps', 'manual'].includes(body.locationSource) ? body.locationSource : lat != null ? 'gps' : 'manual';
  const accuracy = body.locationAccuracy == null ? null : Number(body.locationAccuracy);
  return {
    latitude: lat,
    longitude: lng,
    locationAccuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : null,
    locationSource: source,
    locationPrecision: precision
  };
}

function buildPostContent(checkin, city, dishName = '') {
  const location = `📍 ${city.name}${checkin.locationLabel ? ` · ${checkin.locationLabel}` : ''}`;
  let content = String(checkin.content || '').trim();
  content = `${content}\n\n${location}`.slice(0, 800);
  const title = `在${city.name}打卡${dishName ? ` · ${dishName}` : ''}`.slice(0, 80);
  return { title, content };
}

function createPostForCheckin(checkin, user, body = {}) {
  const found = checkCity(checkin.cityId);
  if (!found) return { ok: false, error: '城市不存在' };
  const { city, province } = found;
  const dish = dishOf(checkin.dishId);
  const dishName = String(checkin.dishName || '').trim() || dish?.name || '';
  const { title, content } = buildPostContent(checkin, city, dishName);
  try {
    const post = addPost({
      title,
      content,
      kind: '美食打卡',
      images: checkin.photos.slice(0, 3),
      image: checkin.photos[0] || '',
      dishId: checkin.dishId || '',
      author: { id: user.id, name: user.name || String(user.email || '').split('@')[0] || '食客', avatar: user.avatar || '' },
      checkinId: checkin.id,
      cityId: city.id,
      cityName: city.name,
      locationLabel: checkin.locationLabel,
      locationPrecision: checkin.locationPrecision
    });
    setCheckinPost(checkin.id, user.id, post.id);
    return { ok: true, post };
  } catch (error) {
    console.error('[map] 打卡同步社区失败', error?.stack || error);
    return { ok: false, error: '社区同步失败，打卡已保存，可稍后重试' };
  }
}

function syncExistingPost(checkin, patch = {}) {
  if (!checkin.postId) return { ok: false, reason: 'no-post' };
  const result = syncCheckinPost(checkin.id, patch);
  if (!result.ok) return result;
  return { ok: true, post: result.post };
}

function ensureIdempotentPost(checkin, user) {
  if (!checkin.postId) return { ok: false, reason: 'no-post' };
  const post = findPost(checkin.postId);
  if (!post) return { ok: false, reason: 'missing' };
  if (post.deletedAt) return { ok: false, reason: 'deleted' };
  return { ok: true, post };
}

async function handleCatalog(req, res) {
  return send(res, 200, publicOnlyCatalog());
}

function handleCoverage(res, url) {
  const include = url.searchParams.get('include') || '';
  const payload = coverageSummary();
  if (include === 'cities' || url.searchParams.get('cities') === '1') {
    payload.cities = listCoverageCities({
      province: url.searchParams.get('province') || '',
      status: url.searchParams.get('status') || '',
      kind: url.searchParams.get('kind') || '',
      limit: url.searchParams.get('limit') || 100,
      offset: url.searchParams.get('offset') || 0
    });
  }
  return send(res, 200, payload);
}

async function handleCity(req, res, cityId) {
  const detail = cityDetail(cityId);
  if (!detail) return send(res, 404, { error: '城市不存在' });
  const viewer = getCurrentUser(req);
  const rows = mergeCommunityCheckins(listCheckins({ cityId, publicOnly: true, limit: 30 }), { cityId });
  const postCache = new Map();
  // 关联社区帖子被作者/管理员删除后，城市面板不再展示这条公开打卡；
  // 打卡本身与作者足迹保持不变，不会偷偷复活帖子。
  detail.checkins = rows
    .map((c) => serializeCheckin(c, { viewerId: viewer?.id || '', postCache }))
    .filter((c) => !c.postDeleted);
  detail.city.checkinCount = detail.checkins.length;
  return send(res, 200, detail);
}

async function handleListCheckins(req, res, url) {
  const viewer = getCurrentUser(req);
  const cityId = String(url.searchParams.get('cityId') || '');
  const userId = String(url.searchParams.get('userId') || '');
  const limit = Math.min(300, Math.max(1, Number(url.searchParams.get('limit')) || 200));
  let rows;
  if (userId && viewer?.id === userId) rows = listCheckins({ userId, limit });
  else rows = listCheckins({ publicOnly: true, cityId, limit });
  if (userId && viewer?.id !== userId) rows = rows.filter((c) => c.userId === userId);
  const ownerList = Boolean(userId && viewer?.id === userId);
  if (!ownerList) rows = mergeCommunityCheckins(rows, { cityId });

  let bbox = null;
  const bboxRaw = String(url.searchParams.get('bbox') || '');
  if (bboxRaw) {
    const nums = bboxRaw.split(',').map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite)) bbox = nums;
  }
  const postCache = new Map();
  let items = rows.map((c) => serializeCheckin(c, { viewerId: viewer?.id || '', postCache }));
  // 公开地图/社区列表：关联帖子被删除或隐藏时，打卡照片立即从公开地图下线。
  // 作者自己的足迹列表不过滤，仍可在个人页看到这条记录。
  if (!ownerList) items = items.filter((c) => !c.postDeleted);
  if (bbox) {
    const [minLng, minLat, maxLng, maxLat] = bbox;
    items = items.filter(
      (c) =>
        c.mapLng != null &&
        c.mapLat != null &&
        c.mapLng >= minLng &&
        c.mapLng <= maxLng &&
        c.mapLat >= minLat &&
        c.mapLat <= maxLat
    );
  }
  return send(res, 200, { items, total: items.length });
}

async function handleGetCheckin(req, res, id) {
  const viewer = getCurrentUser(req);
  const legacy = communityCheckins().find((item) => item.id === id);
  const c = findCheckinById(id) || legacy;
  if (!c) return send(res, 404, { error: '打卡不存在' });
  if (c.visibility !== 'public' && viewer?.id !== c.userId) return send(res, 404, { error: '打卡不存在' });
  return send(res, 200, { checkin: serializeCheckin(c, { viewerId: viewer?.id || '' }) });
}

async function handleCreateCheckin(req, res) {
  if (!sameOrigin(req)) return send(res, 403, { error: '来源不合法' });
  const user = requireUser(req, res, send, '登录后才能打卡');
  if (!user) return;
  const body = await readBody(req);
  const clientId = String(body.clientId || '').trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientId)) return send(res, 400, { error: '缺少有效的 clientId' });
  const existing = findCheckinByClient(user.id, clientId);
  if (existing) {
    let post = existing.postId ? findPost(existing.postId) : null;
    if (!post && body.syncToCommunity === true && existing.visibility === 'public') {
      const created = createPostForCheckin(existing, user);
      if (created.ok) post = created.post;
    }
    return send(res, 200, {
      ok: true,
      deduplicated: true,
      checkin: serializeCheckin(existing, { viewerId: user.id }),
      post: post && !post.deletedAt ? post : null
    });
  }

  const found = checkCity(body.cityId);
  if (!found) return send(res, 400, { error: '请选择有效城市' });
  const dishId = String(body.dishId || '');
  if (dishId && !dishExists(dishId)) return send(res, 400, { error: '关联菜品不存在' });
  // 旧客户端只传 dishId 时继续兼容；新客户端传手填描述，不再要求图鉴菜品。
  const dishName = String(body.dishName || '').trim().slice(0, 120) || (dishId ? dishOf(dishId)?.name || '' : '');
  const content = String(body.content || '').trim();
  if (content.length < 2) return send(res, 400, { error: '打卡内容至少 2 个字' });
  if (content.length > 800) return send(res, 400, { error: '打卡内容最多 800 字' });
  const tastes = normalizeTastes(body.tasteTags);
  if (!tastes) return send(res, 400, { error: '口味标签不合法' });
  const photos = normalizePhotos(body.photos);
  if (!photos) return send(res, 400, { error: '照片地址不合法' });
  const location = validateLocation(body);
  if (location.error) return send(res, 400, { error: location.error });
  const visibility = body.visibility === 'private' ? 'private' : 'public';
  if (body.syncToCommunity === true && visibility !== 'public') {
    return send(res, 400, { error: '私密打卡不能同步到公开社区' });
  }

  const checkin = createCheckin({
    userId: user.id,
    clientId,
    dishId,
    dishName,
    cityId: found.city.id,
    provinceId: found.province?.id || found.city.provinceId,
    locationLabel: String(body.locationLabel || '').trim().slice(0, 60),
    ...location,
    visibility,
    content,
    tasteTags: tastes,
    photos
  });

  let post = null;
  let syncError = '';
  if (body.syncToCommunity === true) {
    const created = createPostForCheckin(checkin, user, body);
    if (created.ok) post = created.post;
    else syncError = created.error;
  }
  const latest = findCheckinById(checkin.id) || checkin;
  return send(res, 201, {
    ok: true,
    checkin: serializeCheckin(latest, { viewerId: user.id }),
    post: post && !post.deletedAt ? post : null,
    syncError
  });
}

async function handleUpdateCheckin(req, res, id) {
  if (!sameOrigin(req)) return send(res, 403, { error: '来源不合法' });
  const user = requireUser(req, res, send, '登录后才能编辑打卡');
  if (!user) return;
  const current = findCheckinById(id);
  if (!current) return send(res, 404, { error: '打卡不存在' });
  if (current.userId !== user.id) return send(res, 403, { error: '只能编辑自己的打卡' });
  const body = await readBody(req);
  const patch = {};

  if (body.cityId !== undefined) {
    const found = checkCity(body.cityId);
    if (!found) return send(res, 400, { error: '请选择有效城市' });
    patch.city_id = found.city.id;
    patch.province_id = found.province?.id || found.city.provinceId;
  }
  if (body.dishId !== undefined) {
    const dishId = String(body.dishId || '');
    if (dishId && !dishExists(dishId)) return send(res, 400, { error: '关联菜品不存在' });
    patch.dish_id = dishId;
  }
  if (body.dishName !== undefined) {
    patch.dish_name = String(body.dishName || '').trim().slice(0, 120);
    // 手填描述取代旧的图鉴关联，避免编辑后详情仍优先显示旧菜品卡片。
    if (body.dishId === undefined) patch.dish_id = '';
  }
  if (body.content !== undefined) {
    const content = String(body.content || '').trim();
    if (content.length < 2) return send(res, 400, { error: '打卡内容至少 2 个字' });
    patch.content = content.slice(0, 800);
  }
  if (body.tasteTags !== undefined) {
    const tastes = normalizeTastes(body.tasteTags);
    if (!tastes) return send(res, 400, { error: '口味标签不合法' });
    patch.taste_tags = JSON.stringify(tastes);
  }
  if (body.photos !== undefined) {
    const photos = normalizePhotos(body.photos);
    if (!photos) return send(res, 400, { error: '照片地址不合法' });
    patch.photos = photos;
  }
  if (
    body.latitude !== undefined ||
    body.longitude !== undefined ||
    body.locationPrecision !== undefined ||
    body.locationSource !== undefined
  ) {
    const loc = validateLocation({
      latitude: body.latitude !== undefined ? body.latitude : current.latitude,
      longitude: body.longitude !== undefined ? body.longitude : current.longitude,
      locationAccuracy: body.locationAccuracy !== undefined ? body.locationAccuracy : current.locationAccuracy,
      locationSource: body.locationSource || current.locationSource,
      locationPrecision: body.locationPrecision || current.locationPrecision
    });
    if (loc.error) return send(res, 400, { error: loc.error });
    Object.assign(patch, loc);
  }
  if (body.locationLabel !== undefined) patch.location_label = String(body.locationLabel || '').trim().slice(0, 60);
  if (body.visibility !== undefined) {
    const visibility = body.visibility === 'private' ? 'private' : 'public';
    if (visibility === 'private' && current.postId) {
      const post = findPost(current.postId);
      if (post && !post.deletedAt && body.hidePost !== true) {
        return send(res, 409, {
          error: '改为私密会隐藏已同步的社区帖子，请确认后重试',
          code: 'linked_post_requires_hide'
        });
      }
      if (body.hidePost === true && post && !post.deletedAt) {
        softDeletePost(post.id, { by: user.id, reason: '打卡改为私密，作者选择隐藏关联帖子' });
      }
    }
    patch.visibility = visibility;
  }

  const updated = updateCheckin(id, user.id, patch);
  if (!updated) return send(res, 404, { error: '打卡不存在' });
  let postSyncError = '';
  if (updated.postId) {
    const updatedCity = findCity(updated.cityId) || { name: '' };
    const updatedDishName = String(updated.dishName || '').trim() || dishOf(updated.dishId)?.name || '';
    const result = syncExistingPost(updated, {
      title: `在${updatedCity.name}打卡${updatedDishName ? ` · ${updatedDishName}` : ''}`,
      content: buildPostContent(updated, updatedCity, updatedDishName).content,
      images: updated.photos.slice(0, 3),
      dishId: updated.dishId,
      cityId: updated.cityId,
      cityName: findCity(updated.cityId)?.name || '',
      locationLabel: updated.locationLabel,
      locationPrecision: updated.locationPrecision,
      by: user.id
    });
    if (!result.ok) postSyncError = result.reason === 'deleted' ? '关联帖子已删除，打卡已保存' : '关联帖子同步失败';
  }
  return send(res, 200, {
    ok: true,
    checkin: serializeCheckin(updated, { viewerId: user.id }),
    postSyncError
  });
}

async function handleDeleteCheckin(req, res, url, id) {
  if (!sameOrigin(req)) return send(res, 403, { error: '来源不合法' });
  const user = requireUser(req, res, send, '登录后才能删除打卡');
  if (!user) return;
  const current = findCheckinById(id);
  if (!current) return send(res, 404, { error: '打卡不存在' });
  if (current.userId !== user.id) return send(res, 403, { error: '只能删除自己的打卡' });
  const postAction = String(url.searchParams.get('post') || '');
  if (!['delete', 'keep'].includes(postAction)) {
    return send(res, 400, { error: '请明确选择是否删除关联帖子（post=delete|keep）' });
  }
  let postDeleted = false;
  if (postAction === 'delete' && current.postId) {
    const result = softDeletePost(current.postId, { by: user.id, reason: '打卡作者删除打卡并选择删除关联帖子' });
    postDeleted = Boolean(result.ok);
  } else if (postAction === 'keep' && current.postId) {
    // 保留帖子时解除引用；帖子不再指向一条已删除的打卡。
    detachPostFromCheckin(current.postId);
  }
  const deleted = softDeleteCheckin(id, user.id);
  if (!deleted) return send(res, 404, { error: '打卡不存在' });
  return send(res, 200, { ok: true, postDeleted });
}

async function handleSyncCheckin(req, res, id) {
  if (!sameOrigin(req)) return send(res, 403, { error: '来源不合法' });
  const user = requireUser(req, res, send, '登录后才能同步社区');
  if (!user) return;
  const current = findCheckinById(id);
  if (!current) return send(res, 404, { error: '打卡不存在' });
  if (current.userId !== user.id) return send(res, 403, { error: '只能同步自己的打卡' });
  if (current.visibility !== 'public') {
    return send(res, 400, { error: '私密打卡不能同步到公开社区' });
  }
  if (current.postId) {
    const existing = ensureIdempotentPost(current, user);
    if (existing.ok) return send(res, 200, { ok: true, post: existing.post, already: true });
    if (existing.reason === 'deleted') {
      return send(res, 409, { error: '关联帖子已被删除；为避免重复内容，不会自动重建', code: 'post_deleted' });
    }
  }
  const existingByCheckin = findPostByCheckin(current.id);
  if (existingByCheckin && !existingByCheckin.deletedAt) {
    setCheckinPost(current.id, user.id, existingByCheckin.id);
    return send(res, 200, { ok: true, post: existingByCheckin, already: true });
  }
  const created = createPostForCheckin(current, user);
  if (!created.ok) return send(res, 502, { error: created.error, code: 'sync_failed' });
  return send(res, 201, { ok: true, post: created.post });
}

async function handleFootprints(req, res, url) {
  const user = requireUser(req, res, send, '登录后才能查看美食足迹');
  if (!user) return;
  const all = listUserCheckins(user.id, 300);
  const postCache = new Map();
  const items = all.map((c) => serializeCheckin(c, { viewerId: user.id, postCache }));
  const years = [...new Set(items.map((c) => new Date(c.createdAt).getFullYear()))].sort((a, b) => b - a);
  const cities = [...new Map(items.map((c) => [c.cityId, { id: c.cityId, name: c.cityName }])).values()];
  const cuisines = [...new Set(items.map((c) => c.dish?.cuisine).filter(Boolean))];
  const tastes = [...new Set(items.flatMap((c) => c.tasteTags))];

  const year = Number(url.searchParams.get('year')) || 0;
  const month = Number(url.searchParams.get('month')) || 0;
  const cityId = String(url.searchParams.get('cityId') || '');
  const cuisine = String(url.searchParams.get('cuisine') || '');
  const taste = String(url.searchParams.get('taste') || '');
  let filtered = items;
  if (year) filtered = filtered.filter((c) => new Date(c.createdAt).getFullYear() === year);
  if (month) filtered = filtered.filter((c) => new Date(c.createdAt).getMonth() + 1 === month);
  if (cityId) filtered = filtered.filter((c) => c.cityId === cityId);
  if (cuisine) filtered = filtered.filter((c) => c.dish?.cuisine === cuisine);
  if (taste) filtered = filtered.filter((c) => c.tasteTags.includes(taste));

  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(url.searchParams.get('pageSize')) || 50));
  const start = (page - 1) * pageSize;
  return send(res, 200, {
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
    hasMore: start + pageSize < filtered.length,
    stats: statsForUser(user.id),
    filters: { years, cities, cuisines, tastes }
  });
}

const districtCache = new Map();
const districtInflight = new Map();
const DISTRICTS_MAX = 80;

async function fetchDistricts(adcode) {
  if (districtCache.has(adcode)) return districtCache.get(adcode);
  if (districtInflight.has(adcode)) return districtInflight.get(adcode);
  const task = (async () => {
    const source = `https://geo.datav.aliyun.com/areas_v3/bound/${adcode}_full.json`;
    const response = await fetch(source, {
      headers: { Accept: 'application/json', 'User-Agent': 'FoodSoul-Android-Map/0.3' },
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error(`区县边界服务 HTTP ${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload?.features)) throw new Error('区县边界数据格式不正确');
    if (districtCache.size >= DISTRICTS_MAX) {
      const first = districtCache.keys().next().value;
      if (first) districtCache.delete(first);
    }
    districtCache.set(adcode, payload);
    return payload;
  })();
  districtInflight.set(adcode, task);
  try {
    return await task;
  } finally {
    districtInflight.delete(adcode);
  }
}

async function handleReverse(req, res, url) {
  const latitude = url.searchParams.get('lat') ?? url.searchParams.get('latitude');
  const longitude = url.searchParams.get('lng') ?? url.searchParams.get('longitude');
  if (latitude == null || longitude == null) {
    return send(res, 400, { error: '缺少经纬度参数' });
  }
  try {
    const result = await reverseGeocode(latitude, longitude);
    return send(res, 200, result);
  } catch (error) {
    const status = Number(error?.status) || 502;
    return send(res, status, {
      error: error?.message || '暂时无法解析当前位置',
      code: 'REVERSE_GEOCODE_FAILED'
    });
  }
}

async function handleDistricts(req, res, url) {
  const adcode = String(url.searchParams.get('adcode') || '').trim();
  if (!/^\d{6}$/.test(adcode)) {
    return send(res, 400, { error: 'adcode 必须是 6 位行政区划代码' });
  }
  try {
    const payload = await fetchDistricts(adcode);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.end(JSON.stringify(payload));
  } catch (error) {
    return send(res, 502, {
      error: error?.message || '区县边界暂时不可用',
      code: 'DISTRICTS_UNAVAILABLE'
    });
  }
}

export async function handleMapApi(req, res, url) {
  const path = url.pathname.replace(/^\/api\/map\/?/, '');
  const parts = path.split('/').filter(Boolean);
  try {
    if (req.method === 'GET' && !parts.length) return send(res, 200, publicOnlyCatalog());
    if (req.method === 'GET' && parts[0] === 'catalog') return await handleCatalog(req, res);
    if (req.method === 'GET' && parts[0] === 'coverage' && !parts[1]) return handleCoverage(res, url);
    if (req.method === 'GET' && parts[0] === 'reverse') return await handleReverse(req, res, url);
    if (req.method === 'GET' && parts[0] === 'districts') return await handleDistricts(req, res, url);
    if (req.method === 'GET' && parts[0] === 'cities' && parts[1]) return await handleCity(req, res, parts[1]);
    if (req.method === 'GET' && parts[0] === 'checkins' && !parts[1]) return await handleListCheckins(req, res, url);
    if (req.method === 'GET' && parts[0] === 'checkins' && parts[1]) return await handleGetCheckin(req, res, parts[1]);
    if (req.method === 'POST' && parts[0] === 'checkins' && !parts[1]) return await handleCreateCheckin(req, res);
    if (req.method === 'POST' && parts[0] === 'checkins' && parts[2] === 'sync') {
      return await handleSyncCheckin(req, res, parts[1]);
    }
    if (req.method === 'PATCH' && parts[0] === 'checkins' && parts[1]) {
      return await handleUpdateCheckin(req, res, parts[1]);
    }
    if (req.method === 'DELETE' && parts[0] === 'checkins' && parts[1]) {
      return await handleDeleteCheckin(req, res, url, parts[1]);
    }
    if (req.method === 'GET' && parts[0] === 'footprints') return await handleFootprints(req, res, url);
    return send(res, 404, { error: '地图接口不存在' });
  } catch (error) {
    console.error('[map] %s %s -> %s', req.method, req.url, error?.stack || error);
    return send(res, error?.status || 500, { error: error?.message || '地图服务异常' });
  }
}

export function newClientId() {
  return crypto.randomUUID();
}