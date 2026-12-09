/**
 * 打卡持久化（SQLite）。
 *
 * 这是新增业务表，不改 users/sessions/community 等既有表。
 * 表在模块首次导入时通过 CREATE TABLE IF NOT EXISTS 幂等建立；
 * 生产环境升级只需重启服务，不需要手工删库。
 */
import crypto from 'node:crypto';
import { db } from './db.mjs';

db.exec(`
  CREATE TABLE IF NOT EXISTS checkins (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    dish_id TEXT NOT NULL DEFAULT '',
    dish_name TEXT NOT NULL DEFAULT '',
    city_id TEXT NOT NULL,
    province_id TEXT NOT NULL DEFAULT '',
    location_label TEXT NOT NULL DEFAULT '',
    latitude REAL,
    longitude REAL,
    location_accuracy REAL,
    location_source TEXT NOT NULL DEFAULT 'manual',
    location_precision TEXT NOT NULL DEFAULT 'city',
    visibility TEXT NOT NULL DEFAULT 'private',
    content TEXT NOT NULL,
    taste_tags TEXT NOT NULL DEFAULT '[]',
    post_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_checkins_client
    ON checkins(user_id, client_id);
  CREATE INDEX IF NOT EXISTS idx_checkins_user_time
    ON checkins(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_checkins_city_time
    ON checkins(city_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_checkins_visibility
    ON checkins(visibility, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_checkins_post
    ON checkins(post_id);

  CREATE TABLE IF NOT EXISTS checkin_photos (
    id TEXT PRIMARY KEY,
    checkin_id TEXT NOT NULL,
    url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (checkin_id) REFERENCES checkins(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_checkin_photos_checkin
    ON checkin_photos(checkin_id, sort_order);
`);

// 兼容已有数据库：旧版本 checkins 只有 dish_id（图鉴关联）。
// 新增 dish_name 保存手填菜品描述；旧记录继续用 dish_id 解析图鉴菜品。
const checkinColumns = db.prepare('PRAGMA table_info(checkins)').all();
if (!checkinColumns.some((column) => column.name === 'dish_name')) {
  db.exec("ALTER TABLE checkins ADD COLUMN dish_name TEXT NOT NULL DEFAULT ''");
}

const FIELDS = [
  'dish_id',
  'dish_name',
  'city_id',
  'province_id',
  'location_label',
  'latitude',
  'longitude',
  'location_accuracy',
  'location_source',
  'location_precision',
  'visibility',
  'content',
  'taste_tags',
  'post_id',
  'updated_at'
];

function parseTags(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
}

function rowToCheckin(row, photos = []) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    clientId: row.client_id,
    dishId: row.dish_id || '',
    dishName: row.dish_name || '',
    cityId: row.city_id,
    provinceId: row.province_id || '',
    locationLabel: row.location_label || '',
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    locationAccuracy: row.location_accuracy == null ? null : Number(row.location_accuracy),
    locationSource: row.location_source || 'manual',
    locationPrecision: row.location_precision === 'exact' ? 'exact' : 'city',
    visibility: row.visibility === 'public' ? 'public' : 'private',
    content: row.content || '',
    tasteTags: parseTags(row.taste_tags),
    postId: row.post_id || '',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    deletedAt: row.deleted_at == null ? null : Number(row.deleted_at),
    photos: photos.slice(0, 6)
  };
}

function photosFor(ids) {
  if (!ids.length) return new Map();
  const marks = ids.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT checkin_id, url FROM checkin_photos
       WHERE checkin_id IN (${marks}) ORDER BY sort_order ASC, created_at ASC`
    )
    .all(...ids);
  const map = new Map(ids.map((id) => [id, []]));
  for (const row of rows) {
    if (!map.has(row.checkin_id)) map.set(row.checkin_id, []);
    map.get(row.checkin_id).push(row.url);
  }
  return map;
}

function attachPhotos(rows) {
  const photos = photosFor(rows.map((r) => r.id));
  return rows.map((r) => rowToCheckin(r, photos.get(r.id) || []));
}

export function createCheckin(input) {
  const now = Date.now();
  const id = input.id || crypto.randomUUID();
  const tags = JSON.stringify(
    Array.isArray(input.tasteTags) ? input.tasteTags.filter((x) => typeof x === 'string').slice(0, 8) : []
  );
  db.prepare(
    `INSERT INTO checkins
      (id, user_id, client_id, dish_id, dish_name, city_id, province_id, location_label,
       latitude, longitude, location_accuracy, location_source, location_precision,
       visibility, content, taste_tags, post_id, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, NULL)`
  ).run(
    id,
    input.userId,
    input.clientId,
    input.dishId || '',
    input.dishName || '',
    input.cityId,
    input.provinceId || '',
    input.locationLabel || '',
    input.latitude ?? null,
    input.longitude ?? null,
    input.locationAccuracy ?? null,
    input.locationSource || 'manual',
    input.locationPrecision === 'exact' ? 'exact' : 'city',
    input.visibility === 'public' ? 'public' : 'private',
    input.content,
    tags,
    now,
    now
  );
  const photos = Array.isArray(input.photos) ? input.photos.filter(Boolean).slice(0, 6) : [];
  const insertPhoto = db.prepare(
    'INSERT INTO checkin_photos (id, checkin_id, url, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  photos.forEach((url, index) => insertPhoto.run(crypto.randomUUID(), id, url, index, now));
  return findCheckinById(id);
}

export function findCheckinById(id) {
  const row = db.prepare('SELECT * FROM checkins WHERE id = ? AND deleted_at IS NULL').get(String(id || ''));
  if (!row) return null;
  return attachPhotos([row])[0];
}

export function findCheckinByClient(userId, clientId) {
  const row = db
    .prepare('SELECT * FROM checkins WHERE user_id = ? AND client_id = ? AND deleted_at IS NULL')
    .get(userId, clientId);
  return row ? attachPhotos([row])[0] : null;
}

export function listCheckins({ userId = '', publicOnly = false, cityId = '', limit = 200 } = {}) {
  const where = ['deleted_at IS NULL'];
  const params = [];
  if (userId) {
    where.push('user_id = ?');
    params.push(userId);
  }
  if (publicOnly) where.push("visibility = 'public'");
  if (cityId) {
    where.push('city_id = ?');
    params.push(cityId);
  }
  const capped = Math.min(300, Math.max(1, Number(limit) || 200));
  const rows = db
    .prepare(
      `SELECT * FROM checkins WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(...params, capped);
  return attachPhotos(rows);
}

export function publicCountsByCity() {
  const rows = db
    .prepare(
      `SELECT city_id, COUNT(*) AS n FROM checkins
       WHERE deleted_at IS NULL AND visibility = 'public' GROUP BY city_id`
    )
    .all();
  return Object.fromEntries(rows.map((r) => [r.city_id, Number(r.n) || 0]));
}

export function updateCheckin(id, userId, patch = {}) {
  const current = findCheckinById(id);
  if (!current || current.userId !== userId) return null;
  const values = {};
  for (const field of FIELDS) {
    if (Object.prototype.hasOwnProperty.call(patch, field)) values[field] = patch[field];
  }
  if (!Object.keys(values).length && patch.photos === undefined) return current;
  values.updated_at = Date.now();

  const assignments = Object.keys(values)
    .map((key) => `${key} = ?`)
    .join(', ');
  const sqlValues = Object.values(values);
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE checkins SET ${assignments} WHERE id = ? AND user_id = ?`).run(...sqlValues, id, userId);
    if (Array.isArray(patch.photos)) {
      db.prepare('DELETE FROM checkin_photos WHERE checkin_id = ?').run(id);
      const insertPhoto = db.prepare(
        'INSERT INTO checkin_photos (id, checkin_id, url, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
      );
      patch.photos
        .filter((url) => typeof url === 'string' && url)
        .slice(0, 6)
        .forEach((url, index) => insertPhoto.run(crypto.randomUUID(), id, url, index, Date.now()));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return findCheckinById(id);
}

export function setCheckinPost(id, userId, postId) {
  db.prepare('UPDATE checkins SET post_id = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    String(postId || ''),
    Date.now(),
    id,
    userId
  );
  return findCheckinById(id);
}

export function softDeleteCheckin(id, userId) {
  const result = db
    .prepare('UPDATE checkins SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .run(Date.now(), Date.now(), id, userId);
  return Number(result.changes) > 0;
}

export function statsForUser(userId) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              COUNT(DISTINCT city_id) AS cities,
              COUNT(DISTINCT province_id) AS provinces,
              COUNT(DISTINCT COALESCE(NULLIF(dish_name, ''), NULLIF(dish_id, ''))) AS dishes,
              MIN(created_at) AS first_at,
              MAX(created_at) AS last_at
       FROM checkins WHERE user_id = ? AND deleted_at IS NULL`
    )
    .get(userId);
  const photoRow = db
    .prepare(
      `SELECT COUNT(*) AS n FROM checkin_photos p
       JOIN checkins c ON c.id = p.checkin_id
       WHERE c.user_id = ? AND c.deleted_at IS NULL`
    )
    .get(userId);
  return {
    total: Number(row?.total) || 0,
    cities: Number(row?.cities) || 0,
    provinces: Number(row?.provinces) || 0,
    dishes: Number(row?.dishes) || 0,
    photos: Number(photoRow?.n) || 0,
    firstAt: row?.first_at == null ? null : Number(row.first_at),
    lastAt: row?.last_at == null ? null : Number(row.last_at)
  };
}

export function listUserCheckins(userId, limit = 300) {
  return listCheckins({ userId, limit });
}