# 食有灵 APP 美食地图 API（新增，向后兼容）

- 基础路径：`/api/map`
- 鉴权：读取目录/城市/公开打卡无需登录；写打卡、同步、足迹必须登录。
- 写请求沿用服务端 `sameOrigin` 校验；Capacitor 原生 WebView 无 `Origin` 时按现有规则放行。
- 所有响应为 JSON；错误响应为 `{ "error": "中文提示", "code"?: "机器码" }`。
- 旧接口、旧帖子字段、网页端调用方式均未改动；地图接口只新增。

## 1. 地图目录

`GET /api/map/catalog`

返回省份、城市、菜品—城市映射、省级聚合、分类和公开打卡总数：

```json
{
  "meta": { "dishTotal": 87, "mappedDishTotal": 81, "unmappedDishTotal": 6, "publicCheckinTotal": 1 },
  "provinces": [{ "id": "510000", "name": "四川省", "shortName": "四川", "region": "西南" }],
  "cities": [{ "id": "chengdu", "name": "成都", "provinceId": "510000", "provinceName": "四川", "coord": [104.0665, 30.5723], "dishCount": 6, "checkinCount": 1 }],
  "dishes": [{ "id": "mapo-tofu", "name": "麻婆豆腐", "cuisine": "chuan", "cityId": "chengdu", "provinceId": "510000", "tastes": ["mala", "xianxian"] }],
  "distribution": {
    "cuisine": { "510000": { "total": 6, "counts": { "chuan": 6 } } },
    "taste": { "510000": { "total": 6, "counts": { "mala": 3, "xianxian": 3 } } }
  },
  "categories": { "cuisines": [], "tastes": [] }
}
```

说明：

- `dishTotal=87`，`mappedTotal=81`，`unmappedTotal=6`；未映射菜不会被硬塞进任何城市。
- `cities[].coord` 为 `[longitude, latitude]`；`dishes[].cityId` 是唯一跳转依据。
- 公开打卡数只统计 `visibility='public'` 且未软删除的记录。

## 2. 城市详情

`GET /api/map/cities/:id`

```json
{
  "city": { "id": "chengdu", "name": "成都", "provinceId": "510000", "checkinCount": 1 },
  "dishes": [],
  "cuisines": { "chuan": 6 },
  "tastes": { "mala": 3, "xianxian": 3 },
  "checkins": []
}
```

- 只返回该城市公开打卡；`404` 城市不存在。

## 3. 打卡列表

`GET /api/map/checkins?cityId=&userId=&bbox=&limit=`

| 参数 | 说明 |
|---|---|
| `cityId` | 可选，城市 id |
| `userId` | 可选；只有登录用户查询**自己**时才包含私密记录，查询他人时只返回其公开记录 |
| `bbox` | 可选，`minLng,minLat,maxLng,maxLat`；按 `mapLng/mapLat` 过滤 |
| `limit` | 1–300，默认 200 |

响应：`{ "items": [Checkin], "total": n }`

## 4. 打卡详情

`GET /api/map/checkins/:id`

响应：`{ "checkin": Checkin }`

- 私密打卡仅作者本人可读，其他访问返回 `404`（不泄露存在性）。
- `Checkin` 关键字段：
  - `id`、`dishId`、`dish`、`cityId`、`cityName`、`provinceId`、`provinceName`
  - `locationLabel`、`locationPrecision`（`city|exact`）
  - `latitude/longitude`：作者本人或精确公开时返回，否则 `null`
  - `mapLat/mapLng`：**城市级公开时返回城市坐标**，精确公开时返回真实坐标，用于地图落点
  - `visibility`、`content`、`tasteTags`、`photos`、`postId`、`postDeleted`
  - `author`、`canEdit`、`createdAt`、`updatedAt`

## 5. 创建打卡

`POST /api/map/checkins`

必须登录。请求体：

```json
{
  "clientId": "checkin-20261201-abc123",
  "cityId": "chengdu",
  "dishId": "mapo-tofu",
  "locationLabel": "春熙路附近",
  "latitude": 30.5723,
  "longitude": 104.0665,
  "locationAccuracy": 25,
  "locationSource": "gps",
  "locationPrecision": "city",
  "visibility": "public",
  "content": "今天这碗麻婆豆腐很香。",
  "tasteTags": ["mala", "xianxian"],
  "photos": ["/uploads/xxx.jpg"],
  "syncToCommunity": true
}
```

约束：

- `clientId` 必填，`[A-Za-z0-9_-]{8,80}`，同一用户幂等；重复提交返回 `200` + `deduplicated:true`。
- `cityId` 必须是目录内真实城市；`dishId` 若提供必须是真实菜品 id。
- `content` 2–800 字；`photos` 最多 6 个 `/uploads/*` 地址。
- `visibility` 缺省为 `public`，传 `private` 才是私密。
- `locationPrecision` 缺省 `city`；`exact` 必须同时提供经纬度。
- `syncToCommunity:true` 仅允许公开打卡；私密打卡同步会返回 `400`。
- 默认公开只展示到城市级；精确位置必须由用户在 APP 内二次确认后才提交。

成功：`201`

```json
{ "ok": true, "checkin": {}, "post": {}, "syncError": "" }
```

- 打卡已保存但社区同步失败时仍返回 `201`，`post:null` 且 `syncError` 有值；APP 显示失败并允许重试。
- 幂等命中：`200 { ok:true, deduplicated:true, checkin, post }`。

## 6. 编辑打卡

`PATCH /api/map/checkins/:id`

必须登录且只能编辑自己的记录。只传要修改的字段，支持 `cityId`、`dishId`、`content`、`tasteTags`、`photos`、`locationLabel`、`latitude/longitude`、`locationPrecision`、`locationSource`、`locationAccuracy`、`visibility`、`hidePost`。

- 已关联公开帖子时改为 `private`：必须同时传 `hidePost:true`，否则返回：

```json
{ "error": "改为私密会隐藏已同步的社区帖子，请确认后重试", "code": "linked_post_requires_hide" }
```

状态码 `409`。确认后服务端软删除关联帖子，打卡保留。

- 编辑成功后若已有帖子，会同步更新标题、正文、前 3 张图、菜品/城市关联；同步失败在响应 `postSyncError` 中返回，不丢失打卡修改。

## 7. 删除打卡

`DELETE /api/map/checkins/:id?post=delete|keep`

必须登录且只能删自己的记录；`post` 必填。

- `post=delete`：软删除关联帖子（如有），再软删除打卡。
- `post=keep`：只删打卡，帖子保留但断开关联。
- 成功：`200 { ok:true, postDeleted:boolean }`
- 只删除帖子不会删除打卡；帖子删除后打卡详情显示 `postDeleted:true`。

## 8. 重试社区同步

`POST /api/map/checkins/:id/sync`

必须登录、本人、公开打卡。

- 已同步：`200 { ok:true, post, already:true }`
- 新建成功：`201 { ok:true, post }`
- 关联帖子已被删除：`409 { error, code:"post_deleted" }`，不会自动重建，避免重复内容。
- 其他失败：`502 { error, code:"sync_failed" }`，打卡保留。

## 9. 我的美食足迹

`GET /api/map/footprints?year=&month=&cityId=&cuisine=&taste=&page=&pageSize=`

必须登录。

```json
{
  "items": [],
  "total": 2,
  "page": 1,
  "pageSize": 50,
  "hasMore": false,
  "stats": { "checkins": 2, "cities": 1, "dishes": 1, "photos": 2, "provinces": 1 },
  "filters": { "years": [2026], "cities": [], "cuisines": [], "tastes": [] }
}
```

- 统计基于当前用户**全部未删除**打卡；筛选只影响 `items/total`，不影响 `stats/filters` 的可选值。
- 私密记录只在这里返回给本人，不进入公开地图/公开城市接口。

## 10. 数据库迁移

服务启动时由 `server/checkin-store.mjs` 幂等创建，不需要手工 SQL：

```sql
CREATE TABLE IF NOT EXISTS checkins (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_id TEXT NOT NULL,
  dish_id TEXT NOT NULL DEFAULT '', city_id TEXT NOT NULL,
  province_id TEXT NOT NULL DEFAULT '', location_label TEXT NOT NULL DEFAULT '',
  latitude REAL, longitude REAL, location_accuracy REAL,
  location_source TEXT NOT NULL DEFAULT 'manual',
  location_precision TEXT NOT NULL DEFAULT 'city',
  visibility TEXT NOT NULL DEFAULT 'private',
  content TEXT NOT NULL, taste_tags TEXT NOT NULL DEFAULT '[]',
  post_id TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL, deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_checkins_client ON checkins(user_id, client_id);
CREATE TABLE IF NOT EXISTS checkin_photos (
  id TEXT PRIMARY KEY, checkin_id TEXT NOT NULL, url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
```

- 保留既有 `users/sessions/community` 等表；不迁移、不重写社区 JSON。
- 生产升级：部署代码并重启 `food-soul.service`，模块导入时建表；旧数据无需迁移。
- 回滚：新表可保留；旧代码不会读取它们，不影响网页端。

## 11. 明确限制

- 地图 GeoJSON 来自公开数据源，**没有审图号**；正式上架前必须替换为合规标准地图，代码层不声称已满足审图要求。
- 没有逆地理编码：`locationLabel` 由用户填写，GPS 只用于最近城市和可选精确坐标。
- 没有第三方地图瓦片、餐厅、评分或热度数据；不编造。