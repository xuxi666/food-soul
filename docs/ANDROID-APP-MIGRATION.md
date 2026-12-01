# 食有灵 APP 美食地图：实现、隔离与迁移说明

## 1. 结论

本次只扩展 Android APP 前端与共享后端的**新增能力**。网页端目录 `src/`、`public/`、根 `index.html`、根 `vite.config.js` 没有改动；网页端导航、画册、翻页、书签、全局 CSS、现有路由均未触碰。

- APP 前端根：`android-app/`
- 网页前端根：仓库根目录（未改）
- 共享后端：`server/`，只新增地图接口、可选字段和两张新表
- APP 版本：`0.2.0` / `versionCode 4` / `APP_BUILD 4`

## 2. 隔离边界

### 2.1 明确未修改

```text
src/
public/
index.html
vite.config.js
```

回归命令（必须为空）：

```bash
git diff -- src public index.html vite.config.js
```

本次实现没有把 APP 的地图组件、样式、路由、依赖引用进网页端；APP 使用独立的 `android-app/src/` 和 `android-app/public/map/`。

### 2.2 共享后端的兼容方式

- `server/api.mjs` 只增加 `/api/map` 分发，不改旧接口分支。
- `server/community.mjs` 只给帖子类型增加 `美食打卡`，并追加可选字段：`checkinId`、`cityId`、`cityName`、`locationLabel`、`locationPrecision`、`mapLat`、`mapLng`。旧帖子没有这些字段时按原逻辑渲染。
- 新增 SQLite 表 `checkins`、`checkin_photos`，不改旧表结构。
- 网页端不调用新接口，因此新接口存在与否不影响网页端。

## 3. 六入口导航

底部顺序固定为：

```text
首页 | AI推荐 | AI厨房 | 美食地图 | 社区 | 我的
```

- `android-app/src/app.js`：`NAV` 增加 `{ tab:'map', href:'/map', label:'美食地图', icon:'globe' }`，位于社区之前；`tabRoots` 增加 `/map`。
- `android-app/src/router.js`：新增地图/打卡/足迹路由，`TABS`、`tabLast`、`tabForPath()` 覆盖 `/map`。
- `android-app/src/styles/components.css`：`.bottom-nav` 从 5 列改为 6 列，宽度上限 620px，窄屏内边距收紧。
- `android-app/src/styles/responsive.css`：620px 宽度断点与六列导航一致。

## 4. 新增路由

| 路由 | 页面 | 作用 |
|---|---|---|
| `/map` | `pages/map.js` | 中国地图、菜系/味型筛选、搜索、附近美食、城市面板、打卡入口 |
| `/checkins/new` | `pages/checkin.js` | 新建打卡 |
| `/checkins/:id` | `pages/checkin-detail.js` | 打卡详情、社区同步重试、编辑/删除 |
| `/checkins/:id/edit` | `pages/checkin.js` | 编辑打卡 |
| `/profile/footprints` | `pages/footprints.js` | 我的美食足迹、统计、个人地图、筛选、隐私管理 |

原有路由全部保留，未重命名、未改变参数语义。

## 5. 前端文件

### 5.1 新增

| 文件 | 职责 |
|---|---|
| `android-app/src/pages/map.js` | 地图页面、筛选、搜索、城市面板、附近美食、菜品卡、打卡点 |
| `android-app/src/lib/map-engine.js` | 省级 GeoJSON 加载、墨卡托投影、SVG 路径、平移/缩放/双指、聚合、标签避让、城市点 |
| `android-app/src/lib/location.js` | 原生/浏览器定位统一封装、错误中文化、距离与最近城市 |
| `android-app/src/data/map-taxonomy.js` | 八大菜系/八味型地图颜色 |
| `android-app/src/pages/checkin.js` | 打卡创建/编辑、照片压缩上传、真实菜品/城市选择、隐私与精确位置确认 |
| `android-app/src/pages/checkin-detail.js` | 打卡详情、权限、帖子/菜品/城市双向入口、同步重试、删除选择 |
| `android-app/src/pages/footprints.js` | 美食足迹统计、个人地图、年月/城市/菜系/味型筛选、管理 |
| `android-app/src/styles/map.css` | 地图、城市面板、菜品卡、打卡、足迹样式（只被 APP `app.css` 引入） |
| `android-app/public/map/china-provinces.json` | 内置省级边界（34 个省级单元 + 南海附属线；简化后约 442 KB） |
| `scripts/build-map-geojson.mjs` | 从公开数据源重建并简化 GeoJSON 的可复现脚本 |

### 5.2 修改

| 文件 | 变化 |
|---|---|
| `android-app/src/app.js` | 六入口导航、首屏文案“底部六栏” |
| `android-app/src/router.js` | 新路由、tab 根、缓存与返回 |
| `android-app/src/lib/api.js` | `api.map.*` 目录/城市/打卡/同步/足迹 |
| `android-app/src/lib/ui.js` | 地图缩放 `minus` 图标 |
| `android-app/src/pages/profile.js` | 「我的」首项「我的美食足迹」 |
| `android-app/src/components/post-card.js` | 打卡帖子显示城市/地点/「打卡同步」 |
| `android-app/src/pages/post.js` | 帖子详情展示关联打卡与城市入口；旧帖子不显示 |
| `android-app/src/styles/app.css` | 仅 APP 引入 `map.css` |
| `android-app/src/styles/components.css` | 六列底栏 |
| `android-app/src/styles/pages.css` | 帖子位置、打卡详情的少量 APP 样式 |
| `android-app/src/config.js` | 版本 0.2.0 / build 4 |
| `android-app/package.json`、`package-lock.json` | 版本号、`@capacitor/geolocation@7.1.8` |
| `android-app/android/app/build.gradle` | `versionCode 4`、`versionName "0.2.0"` |
| `android-app/android/app/src/main/AndroidManifest.xml` | 粗略/精确位置权限；保留网络与明文 HTTP 配置 |
| `android-app/android/app/capacitor.build.gradle`、`capacitor.settings.gradle` | Geolocation 原生插件注册（Capacitor 生成） |

## 6. 后端文件

### 6.1 新增

| 文件 | 职责 |
|---|---|
| `server/map-api.mjs` | `/api/map/*` 路由、权限、序列化、隐私、社区同步、足迹统计 |
| `server/checkin-store.mjs` | SQLite 打卡表、照片表、CRUD、幂等、软删除 |
| `server/food-map.mjs` | 34 省、49 城、81 道菜品—城市映射、省级聚合、城市详情 |

### 6.2 修改

| 文件 | 变化 |
|---|---|
| `server/api.mjs` | 只增加 `handleMapApi` 导入和 `/api/map` 分发 |
| `server/community.mjs` | 新增 `美食打卡` 类型、按 `checkinId` 查重、帖子可选地图字段、更新图片、软删除 |

## 7. 数据库迁移

### 7.1 新增表

`server/checkin-store.mjs` 在模块首次导入时执行幂等 DDL：

- `checkins`：用户、客户端幂等键、菜品、城市/省、地点文字、经纬度、定位来源/精度、公开/私密、正文、口味、关联帖子、时间、软删除。
- `checkin_photos`：打卡多图，最多 6 张，按 `sort_order`。
- 索引：用户+客户端唯一、用户时间、城市时间、公开状态、帖子、照片排序。

### 7.2 生产升级步骤

1. 部署代码并重启 `food-soul.service`。
2. 服务启动导入 `checkin-store.mjs` 时自动建表；无需手工 SQL、无需迁移旧数据。
3. 旧代码不读取新表；回滚时新表可保留，不影响网页端。
4. 社区仍是 `data/community.json`，没有迁库；打卡与帖子通过 `checkinId`/`postId` 关联。

## 8. 版本与应用内更新

- `android-app/package.json`：`0.2.0`
- `src/config.js`：`APP_VERSION='0.2.0'`、`APP_BUILD=4`
- `android/app/build.gradle`：`versionCode 4`、`versionName "0.2.0"`
- 沿用现有 `AppUpdaterPlugin` 和 `/api/app/version`，未改更新机制。

### 8.1 0.2.0 生产推送记录（2026-12-01）

已把最终 APK 与更新清单推送到生产 APP 更新目录，不需要改服务器代码，也不需要重启服务：

```text
清单：/opt/food-soul/data/app-release.json
安装包：/opt/food-soul/data/app-release/food-soul-0.2.0.apk
版本：versionCode 4 / versionName 0.2.0
大小：5,114,019 字节
SHA-256：19dde3b296faaf9cd73828c245b8d712c85e7acb1785539c7d82f2c9d42f228c
minVersionCode：1
force：false（用户可稍后；旧版设置页也可手动检查）
```

清单要点：

```json
{
  "versionCode": 4,
  "versionName": "0.2.0",
  "minVersionCode": 1,
  "force": false,
  "file": "food-soul-0.2.0.apk",
  "size": 5114019,
  "sha256": "19dde3b296faaf9cd73828c245b8d712c85e7acb1785539c7d82f2c9d42f228c",
  "notes": [
    "新增美食地图：省份、城市、菜系、味型筛选与搜索",
    "新增美食打卡：照片、定位、隐私与社区同步",
    "新增我的美食足迹与个人地图",
    "修复地图纵向投影与点位显示"
  ]
}
```

接口：

```text
GET /api/app/version   → versionCode 4、versionName 0.2.0、下载地址、大小、SHA-256
GET /api/app/download  → application/vnd.android.package-archive，支持 Range
```

发布后完成真实升级验证：

1. 模拟器安装旧版 `0.1.2`（versionCode 3）。
2. 启动后自动弹出更新层：`v0.1.2 → v0.2.0`，显示上述 4 条更新说明和「立即更新 / 稍后」。
3. 点击「立即更新」，APP 下载 APK、校验 SHA-256、拉起 Android 系统安装器。
4. 在系统安装器确认更新；安装完成后 `versionName=0.2.0`、`versionCode=4`。
5. 重新打开 APP：六入口为「首页/AI推荐/AI厨房/美食地图/社区/我的」，不再弹出更新层。

以后发版只需：

1. 构建新的生产 API APK；
2. 上传到 `/opt/food-soul/data/app-release/`；
3. 更新 `/opt/food-soul/data/app-release.json` 的版本、文件名、大小、SHA-256、说明；
4. 用 `/api/app/version` 与 `/api/app/download` 验证；服务会直接读取新文件，无需重启。

> 清单必须是 **无 BOM 的 UTF-8 JSON**。带 BOM 时 `JSON.parse` 会失败，接口返回 `{"ok":false}`，APP 收不到更新。

## 9. 构建与运行

```bash
# 网页端（仅回归，不改前端）
npm install
npm run dev
npm run build

# APP 前端
cd android-app
npm install
npm run dev

# 生产 API 的 APK
$env:VITE_API_BASE_URL='http://115.29.162.117'
npm run build
npx cap sync android
cd android
./gradlew assembleDebug

# 安装到已连接设备
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

- 原生默认请求生产 API；测试构建可临时设 `VITE_API_BASE_URL=http://127.0.0.1:5199`，但最终 APK 必须重新用生产地址构建。
- 地图 GeoJSON 已内置，不依赖在线瓦片；首次进入从本地 `public/map/china-provinces.json` 加载。

## 10. 明确未做/限制

- 不是高德/百度底图，不显示道路、卫星、餐厅 POI；显示的是矢量行政区划 + 站内菜品/打卡。
- 没有审图号，正式上架前必须替换为合规标准地图。
- 没有逆地理编码，地点名由用户填写。
- 没有餐厅评分、排队、人均消费等站内不存在的数据，不编造。
- 物理设备 `PEYM00` 因锁屏无法完成原生 UI 点击验证；已在模拟器完成真实 WebView/API 验证，细节见测试报告。