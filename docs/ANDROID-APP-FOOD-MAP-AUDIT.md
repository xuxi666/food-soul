# 食有灵 APP「美食地图」现状审核、功能映射与实施计划

- 审核日期：2026-12-01
- 范围：`android-app/`（独立 APP 前端）、`server/`（共享只增不改后端）
- 隔离红线：不修改网页端 `src/`、`public/`、`index.html`、根目录 `vite.config.js`；不修改网页导航、画册、翻页、书签、全局 CSS 与现有路由。审核时 `git diff -- src public index.html vite.config.js` 为空。

## 一、现状结论

### 1. 底部导航

现状是 **五个** 入口，不是六个：

`首页 / AI推荐 / AI厨房 / 社区 / 我的`

- `android-app/src/app.js` 的 `NAV` 只有 5 项。
- `android-app/src/styles/components.css` 的 `.bottom-nav` 是 `grid-template-columns: repeat(5, 1fr)`。
- `android-app/src/router.js` 的 `TABS`、`tabLast` 也只有 5 个 tab。
- 因此本任务需要新增第 4 位「美食地图」，最终顺序为：

`首页 | AI推荐 | AI厨房 | 美食地图 | 社区 | 我的`

### 2. 菜品数据

- 真实菜品共 **87 道**，来自 `src/data/dishes.js`（16 道精选 + 68 道扩充，合并后 87 道）。
- 每道菜已有：`id`、`name`、`nameEn`、`cuisine`、`tastes`、`image`、`alt`、`oneLiner`、`intro`、`ingredients`、`history` 等。
- 菜品详情接口：`GET /api/dishes/:id`，返回 `{ dish }`；APP 页面：`/dishes/:id`。
- **关键缺口：87 道菜没有 `province`、`city`、`origin` 字段。** 不能从现有字段直接得到城市坐标。
- 解决方式：新增独立的“菜品—城市”编辑映射，只收录能明确对应传统发源地/公认代表城市的菜品；查不到可靠城市的菜不强行上图，并在页面明确说明。最终逐道核对结果为 **81 道可归属、6 道通用菜不上图**（清蒸鱼、红烧肉、番茄炒蛋、蛋黄酥、叫花鸡、蒜蓉豆苗）。

### 3. 菜系与味型

- 八大菜系与八种味型已经在 `android-app/src/data/taxonomy.js` 中定义，可直接复用。
- 菜系：川、鲁、粤、苏、浙、闽、湘、徽。
- 味型：麻辣、香辣、酸辣、清鲜、咸鲜、鲜甜、酱香、醇厚。
- 现有菜系分类页 `/cuisines/:id`、味型页 `/tastes/:id` 可继续复用，不需要改网页端。

### 4. 地图能力

- APP 当前 **没有地图组件、没有 GeoJSON、没有投影/缩放/城市坐标**。
- 根目录网页端也没有可复用的 APP 地图组件。
- 结论：需要新增 APP 独立地图引擎；不能使用静态中国地图图片。
- 选型结论：使用 **内置省级 GeoJSON + 自绘 SVG 地图引擎**，不引入 ECharts 运行时。
  - 优点：包体增量可控、移动端手势可完全控制、HTML 菜品卡可自由叠加、坐标投影可精确换算。
  - 代价：需自己实现投影、平移缩放、聚合与碰撞避让，已纳入开发计划。

### 5. 社区与图片上传

- 社区帖子存储：`server/community.mjs` + `data/community.json`（不是 SQLite）。
- 发帖接口：`POST /api/posts`，必须登录，正文 2–800 字，最多 3 张图。
- 现有帖子字段：`id`、`author`、`title`、`content`、`kind`、`image`、`images`、`dishId`、`cuisineId`、`tasteId`、`createdAt`、`likes`、`likedBy`、`comments`、`recipe`。
- 现有分类：`讨论 / 菜谱分享 / 提问 / 角色话题`；没有「美食打卡」。
- 图片上传：`POST /api/upload`，必须登录，接收 dataURL，落盘为 `/uploads/<uuid>.<ext>`；社区发帖也可直接提交 dataURL 由服务端落盘。
- 结论：打卡照片复用现有上传；社区帖子通过服务端新增可选字段 `checkinId`、`cityId`、`cityName`、`locationLabel` 做双向关联，旧帖子保持兼容。

### 6. 账号、数据库与隔离

- 账号：`/api/auth/register|login|me|profile|logout`；服务端会话；APP 原生用 `CapacitorHttp` 携带会话。
- SQLite：`data/foodsoul.db`，已有 `users`、`sessions`、`ai_configs`、`dish_images`、`reports`、`site_ai_profiles` 等表。
- 社区帖子不在 SQLite；不要为了地图把社区整体迁库。
- 打卡是新增业务，适合新增 SQLite 表：`checkins`、`checkin_photos`。
- APP 已有本机收藏、浏览历史，但明确不是账号云同步；打卡必须是服务端持久化，不能只存 localStorage。

### 7. 定位能力

- AndroidManifest 当前无定位权限；APP 无定位插件。
- 需要新增 `@capacitor/geolocation`（Capacitor 7 对应 7.x）与 `ACCESS_COARSE_LOCATION` / `ACCESS_FINE_LOCATION`。
- 定位仅用于“本次附近美食/打卡位置”，不做后台追踪；拒绝授权时可手动选城市，功能不阻断。
- 没有逆地理编码服务：GPS 只用于计算最近城市与可选精确坐标，不伪造街道地址。用户可手填地点名。

### 8. 个人足迹

- 现有「我的」只有本机收藏、浏览历史、我的帖子/菜谱/互动记录。
- 没有打卡统计、个人地图、按年月/城市/菜系/味型筛选的日记。
- 需要新增 `/profile/footprints` 页面与 `/api/map/footprints` 接口。

## 二、现有功能与新增功能映射表

### A. 已有可直接复用

| 能力 | 现有实现 | 复用方式 |
|---|---|---|
| 账号登录/会话 | `/api/auth/*`、`server/auth.mjs` | 打卡、同步社区、足迹都要求登录；不新增账号体系 |
| 图片上传 | `/api/upload`、`saveImage()` | 打卡照片先上传，拿 `/uploads/*` URL 再提交 |
| 菜品详情 | `/api/dishes/:id` + `/dishes/:id` | 地图菜品卡点击使用真实 `dish.id` 跳转，不做菜名模糊匹配 |
| 菜品基础数据 | `src/data/dishes.js` 87 道 | 作为地图唯一菜品来源；不复制、不伪造 |
| 菜系/味型元数据 | `android-app/src/data/taxonomy.js` | 颜色、名称、筛选直接复用 |
| 社区帖子 | `server/community.mjs`、`/api/posts` | 打卡同步生成普通帖子，复用点赞/评论/收藏/个人内容 |
| 社区详情 | `/community/:id` | 打卡帖子与普通帖子共用详情页，增加位置/打卡入口 |
| APP 路由缓存 | `android-app/src/router.js` | 地图页按 URL 缓存 DOM；进入菜品详情再返回保留中心点、缩放、筛选与浮卡 |
| 图片原生桥 | `android-app/src/lib/ui.js` | 地图浮卡图片在原生 WebView 走现有 CapacitorHttp 图片桥 |
| 设计令牌 | `android-app/src/styles/tokens.css` | 地图只使用 APP 令牌，不引用网页 CSS |
| 应用内更新 | `AppUpdaterPlugin`、`/api/app/version` | 新版本继续沿用，不改更新机制 |

### B. 已有需调整接口或适配

| 能力 | 现状 | 需要的调整 |
|---|---|---|
| 底部导航 | 5 项、5 列 CSS | 增第 4 项「美食地图」，改 6 列；同步 `TABS`、`tabLast`、原生返回 |
| 路由 | 无 `/map` | 新增 `/map`、`/checkins/new`、`/checkins/:id`、`/checkins/:id/edit`、`/profile/footprints` |
| 社区帖子结构 | 无位置/打卡字段 | 追加可选字段，不改变旧字段语义；`addPost` 可选接收 |
| 社区分类 | 4 类 | 服务端增加「美食打卡」；仅打卡同步使用，不强迫普通发帖出现该分类 |
| 帖子详情 | 只关联菜品/菜系/味型 | 增加城市标签、打卡详情入口，旧帖子无字段时不显示 |
| 帖子卡片 | 关联菜品只显示 dishId | 改为显示真实城市/打卡标签；保留原有关联内容 |
| 菜品详情 | 无地图入口 | 增加“在地图上找这道菜 / 去打卡”入口，传真实 dish.id |
| 我的页面 | 无足迹入口 | 菜单增加「我的美食足迹」；保留现有菜单 |
| 打卡图片上限 | 社区帖最多 3 图 | 打卡可存多图；同步社区时取前 3 张，避免破坏社区限制 |
| 数据库 | 只有用户/会话等表 | 新增打卡表，不改旧表；启动时 `CREATE TABLE IF NOT EXISTS` |
| APP 版本 | 0.1.2 / build 3 | 地图版本升为 0.2.0 / build 4，并重新打包 |

### C. 尚未实现需新增

| 能力 | 新增内容 |
|---|---|
| 中国省级地图 | 内置省级 GeoJSON、SVG 投影、省份路径、点击/缩放/平移 |
| 数据驱动着色 | 按省份聚合真实菜品菜系/味型计数；有筛选时只高亮对应分类；无数据省份中性色 |
| 城市坐标 | 城市表（省会 + 有菜品归属的城市）、经纬度、省份归属 |
| 菜品—城市映射 | 独立编辑映射，带来源说明；无法确认的菜不显示 |
| 三级缩放 | 全国（省份）/ 区域（城市点与聚合）/ 城市（菜品缩略卡） |
| 城市美食面板 | 城市信息、菜系数、味型数、代表菜、打卡数、全部菜品入口 |
| 聚合与碰撞避让 | 低缩放城市聚合；高缩放菜品卡按屏幕矩形碰撞避让 |
| 地图搜索 | 省/市/菜系/味型/菜品/我的打卡；结果可定位或跳详情 |
| 附近美食 | 用户明确授权后定位最近城市；拒绝时手动选城市 |
| 打卡数据 | `checkins`、`checkin_photos` 表；创建/编辑/删除/隐私/查询 |
| 打卡编辑器 | 照片上传、菜品关联、城市/地点、GPS/手动、口味标签、隐私、发布预览 |
| 社区同步 | 生成「美食打卡」帖子、双向链接、幂等创建、失败重试、编辑同步、删除选择 |
| 我的美食足迹 | 真实统计、个人地图、日记筛选、记录管理与隐私切换 |

### D. 数据不足需补充或明确降级

| 缺口 | 影响 | 处理 |
|---|---|---|
| 87 道菜无城市字段 | 不能自动生成城市坐标 | 新增人工核对的菜品—城市映射；实际 81 道可归属，6 道不上图并明示 |
| 部分省无站内菜品 | 全国地图会出现中性色省份 | 不伪造菜品；用中性色 + “暂无站内代表菜”说明 |
| 无官方审图号 | 正式上架存在地图合规风险 | 开发阶段使用公开 GeoJSON 并记录来源；上架前必须替换为有审图号的标准地图 |
| 无逆地理编码 | 无法把 GPS 变成街道地址 | 只计算最近城市；地点名由用户填写；不伪造地址 |
| 无地图瓦片服务 | 不能显示卫星/街道底图 | 使用矢量行政区划地图，不冒充底图服务 |
| 无打卡种子数据 | 公开地图初始无打卡点 | 不造打卡；空状态引导用户发布，公开数据从真实用户产生 |
| 无城市级菜品热度 | 不能做“热门餐厅” | 只按站内菜品与真实打卡数展示，不编造餐厅/评分 |

## 三、接口与数据结构设计（实施前锁定）

### 1. 只增不改的共享后端接口

```text
GET    /api/map/catalog
GET    /api/map/cities/:id
GET    /api/map/checkins?cityId=&userId=&bbox=&limit=
GET    /api/map/checkins/:id
POST   /api/map/checkins
PATCH  /api/map/checkins/:id
DELETE /api/map/checkins/:id?post=delete|keep
POST   /api/map/checkins/:id/sync
GET    /api/map/footprints
```

- 所有写接口要求登录 + 同源校验（原生无 Origin 时按现有 `sameOrigin` 规则放行）。
- 公开读接口不要求登录；私有打卡仅本人可读。
- 旧接口不修改返回结构；社区只追加可选字段。

### 2. 打卡表

```sql
checkins(
  id, user_id, client_id, dish_id, city_id, province_id,
  location_label, latitude, longitude, location_accuracy, location_source,
  location_precision, visibility, content, taste_tags,
  post_id, created_at, updated_at, deleted_at
)
checkin_photos(id, checkin_id, url, sort_order, created_at)
```

- `client_id` 做幂等键：同一用户重复提交同一 `clientId` 返回同一条记录。
- `visibility`：`public` / `private`；**最终实现默认 `public`**，用户可在提交前改为私密。默认公开时只公开到城市级。
- `location_precision`：`city` / `exact`；**默认 `city`**；选 `exact` 必须在前端二次确认；私密记录不进入公开地图和公开足迹。
- 删除打卡不自动删除帖子：由用户选择 `post=delete` 或 `post=keep`。

### 3. 社区追加字段

帖子可选追加：

```text
checkinId, cityId, cityName, locationLabel, locationPrecision
```

旧帖子没有这些字段时，详情页与卡片按原逻辑渲染，不受影响。

## 四、五阶段实施计划

### 阶段 1：地图底座与六入口导航

- 六入口导航、`/map` 路由、原生返回根、六列 CSS。
- 省级 GeoJSON、SVG 地图、省份点击、双指/滚轮缩放、拖拽平移、复位。
- 八菜系/八味型筛选、图例、真实数据驱动省份着色。
- 省份无数据/菜品无城市时的诚实说明。
- 验收：底部顺序正确；中国地图可缩放平移；切换菜系/味型颜色变化；不出现静态图片。

### 阶段 2：城市、三级缩放、菜品卡、详情跳转

- 城市坐标表与菜品—城市映射。
- 全国/区域/城市三级缩放；城市点、聚合、城市面板。
- 城市菜品缩略卡、碰撞避让、真实 dish.id 跳转 `/dishes/:id`。
- 返回地图保留中心、缩放、筛选、选中城市。
- 验收：城市点可点；城市面板有真实菜；菜品卡点击进入正确详情；返回不重置。

### 阶段 3：打卡

- 打卡表/接口/权限/隐私。
- 编辑器：照片上传、菜品、城市、GPS/手动、地点、口味、隐私、预览。
- 地图个人打卡标记与打卡详情页；编辑/删除。
- 验收：真实落库；刷新后仍存在；私有记录不泄露；照片失败不显示成功。

### 阶段 4：社区同步

- 「美食打卡」帖子、双向链接、幂等、失败重试、编辑同步、删除选择。
- 社区列表/详情展示位置与打卡入口；点赞/评论/收藏/个人内容复用。
- 验收：一次打卡最多一条帖子；重复点击不重复建帖；同步失败保留打卡并可重试。

### 阶段 5：我的美食足迹

- 「我的」入口、真实统计、个人地图、日记筛选、记录管理/隐私。
- 验收：统计与打卡记录一致；筛选真实生效；隐私切换后公开地图同步变化。

## 五、风险与边界

1. 地图数据合规是上架前阻塞项，不是本次代码能替代的审图流程。
2. 菜品城市归属属于编辑判断，必须在代码与页面中标明来源和不确定性；绝不能把菜系默认省份当成菜品城市。
3. 社区是 JSON 存储，打卡是 SQLite；两者通过 `checkinId` / `postId` 关联，必须处理“帖子删除但打卡保留”的半关联状态。
4. 原生定位需要用户授权；拒绝、超时、精度差都要有手动路径。
5. 网页端零修改是硬约束；后端只允许新增接口/可选字段，完成后必须跑网页回归并检查 `git diff -- src public index.html vite.config.js`。

## 六、实施后校正（2026-12-01）

- 菜品归属最终为 **81 / 87**，未上图 6 道：清蒸鱼、红烧肉、番茄炒蛋、蛋黄酥、叫花鸡、蒜蓉豆苗。
- 打卡默认调整为 **公开 + 城市级模糊位置**；只有用户二次确认才保存/公开精确坐标；私密记录仅本人可见，也不进入公开地图/足迹。
- 实测发现并修复了地图投影的纵向比例错误（经度用“度”、墨卡托纵坐标用弧度，导致全国地图被压成几像素的一条横线）；修复后省份轮廓、城市点、菜品卡与标签位置均按真实经纬度分布。
- 省名标签增加按屏幕矩形的贪心避让：全国视角只显示能放下的省名，省份轮廓与 `aria-label` 仍完整可点；横屏同样验证无重叠。
- 阶段完成情况、真实测试证据、已知问题见 `docs/ANDROID-APP-TEST-REPORT.md`；接口与迁移见 `docs/ANDROID-APP-FOOD-MAP-API.md`。