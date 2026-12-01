# 食有灵 FOOD SOUL — Android APP 功能迁移审计

> 审计时间：2026-12-01  
> 审计基线：网页端 `f6ae0fc`（线上功能代码 `3da9444`）  
> 审计范围：`src/`、`server/`、`public/`、`data/`、根构建配置、实际 API 行为  
> 结论：网页端是「画册外壳 + 站内视图 + Node API」；APP 不复用画册交互，独立实现移动端页面，复用 `/api/`、账号、内容和 AI/Epicure 服务。  
> 交付快照（2026-12-01）：APP 前端、Android 工程与 Debug APK 已生成；浏览器端 22 条路由完成竖屏/横屏巡检；APK 已在 **Android 15（API 35）Pixel 6 模拟器**和 **OPPO PEYM00（Android 13 / API 33）真机**安装，跑通原生启动、五栏导航、深路径重载、系统返回键、横竖屏、真实账号只读浏览和本地隔离后端写路径（生产写未验收）。按产品要求，APP 已移除全部做菜视频功能与背景音乐；本轮新增 **APP 内检查更新、下载 APK、校验 SHA-256 并拉起系统安装器**，最终包 `versionName 0.1.2`。详细证据见 [`ANDROID-APP-TEST-REPORT.md`](./ANDROID-APP-TEST-REPORT.md)。

## 0. 五栏导航重构交付（2026-12-01）

本轮把 Android APP 底部导航固定为五个等宽入口，顺序与文案严格为：

`首页` ｜ `AI推荐` ｜ `AI厨房` ｜ `社区` ｜ `我的`

- 每个入口对应真实模块：首页 `/`、AI推荐 `/recommend`、AI厨房 `/kitchen`、社区 `/community`、我的 `/profile`。
- 五个入口均为图标在上、文字在下；当前项使用品牌朱砂色，非当前项为浅灰棕；无额外 Tab、无 AI 特殊凸起、无活动小圆点。
- 内容区底部留出导航高度与安全区；竖屏 360×748、横屏 764×360 均无横向溢出，横屏五栏仍等宽。
- 删除原「发现」一级入口，但 `/discover` 仍作为首页二级页可达；`/atlas`、`/cuisines/:id`、`/tastes/:id`、`/dishes/:id`、`/search` 归首页，`/community/*` 归社区，未删除任何既有业务页。
- 页面按 URL 缓存 DOM 与滚动位置；切换 Tab 恢复上次路径、筛选、表单和滚动；二级页返回其上级或对应 Tab；原生返回键优先关弹层，Tab 根回首页，首页才退出 APP。
- 首页补齐品牌/今日一味/AI 推荐/图鉴/八大菜系/口味/热门菜品/社区精选入口；所有卡片指向真实路由。
- AI推荐保留真实 `/api/recommendations/generate` 调用，新增结果配图异步补全、菜品详情弹层、继续推荐与本机历史；后端无图时显示“暂无配图”，不伪造图片。
- AI厨房保留 Epicure 食材库/风味图谱/配方设计/AI 菜谱/营养分析真实链路；新增顶部功能跳转、食材详情、菜谱分享到社区草稿、生成后营养分析；`toShareRecipe` 映射后端 `cleanRecipe` 需要的字段。
- 社区新增推荐/最新/热门（保留既有讨论最多）排序、卡片信息流、滚动自动加载、帖子收藏、点赞/评论/回复本机互动记录；推荐排序按点赞与讨论量加时间衰减。
- 我的新增收藏/历史/帖子/菜谱/互动记录/模型/设置/通知/关于入口；帖子与菜谱通过 `GET /api/posts?authorId=` 拉取当前账号真实内容；游客只看到登录/注册，不展示私有数据；管理员入口仅管理员可见。
- 新增 `PATCH /api/auth/profile`，可更新昵称（1–20 字）与头像；邮箱/密码仍由原账号体系管理。头像上传复用登录后的 `POST /api/upload`，客户端先裁成 512×512 JPEG，再保存 `/uploads/<uuid>.jpg`。
- 服务端新增 `authorId` 过滤是增量能力，默认 `/api/posts` 行为不变；网页端 `src/`、`public/`、`index.html`、`vite.config.js` 零改动。

### 0.1 用户头像上传（2026-12-01）

- 数据层：`users` 表新增 `avatar TEXT NOT NULL DEFAULT ''`，旧库启动时自动 `ALTER TABLE`；`findSessionUser`、登录响应与 `/api/auth/me` 都会返回头像，刷新后不丢。
- 写入链路：`POST /api/upload` 校验登录、图片 MIME、文件头与 3MB 上限；`PATCH /api/auth/profile` 只接受 `/uploads/<uuid>.(jpg|jpeg|png|webp|gif)`，拒绝任意外链。
- 展示链路：我的页头像、编辑资料弹层、社区卡片、帖子详情、评论/回复、菜品评论、评论输入框都读取作者头像；加载失败回退昵称首字，不再显示菜品占位图。原生端 HTTP 头像同样走 CapacitorHttp 图片桥接。
- 历史内容：改头像时同步更新社区帖子、帖子评论与菜品评论中的作者快照，避免同一用户新旧头像混用；昵称仍保留发布时快照。
- APP 交互：点击我的页头像或“编辑资料”打开弹层；选图后自动居中裁成正方形、压缩上传，成功即保存并关闭弹层；已有头像可“恢复首字头像”。

### 0.2 应用内更新（2026-12-01）

- 服务端新增公开只读接口：`GET /api/app/version` 返回版本名、版本号、是否强制、更新说明和 APK 大小/SHA-256；`GET /api/app/download` 流式返回 APK，支持 `Range` 与 `HEAD`。清单与安装包放在 `data/app-release.json`、`data/app-release/`，不进入网页静态目录，也不改网页端代码。
- APP 新增 `src/lib/updater.js`：启动后静默检查一次，设置页提供“检查更新”手动入口；比较原生 `App.getInfo().build` 与清单 `versionCode`，发现新版本才弹层。用户点“立即更新”后由原生插件下载、校验并打开系统安装器；同一版本自动提示一次，手动检查不受限制。
- Android 新增 `AppUpdaterPlugin`：下载到应用缓存目录，校验 SHA-256 后通过 `FileProvider` 交给系统安装器；Android 8+ 未授权时返回 `INSTALL_PERMISSION` 并打开“安装未知应用”设置。新增 `REQUEST_INSTALL_PACKAGES` 权限，不尝试静默安装。
- 发布工具：`npm run publish:app -- --notes "..."` 生成清单并可 `--upload` 同步到生产；服务端每次请求读取清单，上传新 APK/清单后无需重启 Node。
- 边界：这是“打开 APP 后检查 + 引导安装”，不是系统级推送通知；APP 未运行时的通知需要 FCM/厂商推送，当前未接入。Debug 签名升级要求新旧 APK 使用同一签名；正式分发应改用发布签名和 HTTPS。

## 1. 审计结论

- 网页端入口是 `index.html` → `src/main.js` → `src/book/index.js`；站内页面由 `src/router.js` 和 `src/book/chapters.js` 管理，不能直接作为 APP 路由复用。
- 业务数据主要来自 `server/api.mjs`、`server/community.mjs`、`server/epicure-*.mjs`、`server/recommendations.mjs`；`server/videos.mjs` 仅服务网页端，APP 已不调用。
- 网页端很多交互是画册专属（封面、开合、书签、左右纸页、流体转场）；APP 明确不复用，改为五栏底部导航和卡片页面。
- 网页端并未实现提示词中列出的全部个人中心能力：**收藏、浏览历史、我的菜谱/帖子/评论、消息通知、全局搜索、个人介绍编辑、用户协议/隐私政策页面目前没有对应服务端接口或页面**。APP 已用本地存储实现收藏与历史，并新增搜索、通知空态、关于页和头像上传；但“收藏/历史双端账号同步”仍无接口，不能标记为已完成。
- 网页端写接口普遍有 `sameOrigin()` 校验，登录还依赖 HttpOnly Cookie。APP 已用 Capacitor 原生 HTTP 桥接手动携带 `fs_session` Cookie，开发环境另有 Vite 代理剥离 `Origin/Referer`；这解决了联调，但也意味着原生请求不带 `Origin` 会被服务端视为同源，正式发布前应评估更严格的来源校验方案。
- Android SDK、Gradle、build-tools 已安装（`E:\Android\Sdk`，Gradle 8.11.1，JDK 21）；Android 15（API 35）Pixel 6 模拟器和 OPPO PEYM00（Android 13 / API 33）真机均已完成 APK 安装与原生运行时验证。仍是 Debug 签名，未做 Android 16、Android 6–12 和发布签名验证；生产写路径仍未验收。

### 1.1 当前实现状态（与上面的审计基线区分）

| 阶段 | 状态 | 证据 / 限制 |
| --- | --- | --- |
| 项目审计与隔离架构 | 完成 | 独立 `android-app/`、Vite 配置、路由、设计 Token、组件、Android 工程；未改网页 `src/`、`index.html`、根构建配置 |
| 设计系统 | 完成 | 东方美学 Token、响应式竖/横屏、五栏底部导航、页面缓存与旋转状态保留 |
| 内容系统 | 基本完成 | 首页/发现/图鉴/菜系/口味/菜品/搜索/关于；图鉴“全部”实测 93 道（八大菜系 + 6 道 AI 菜）；原生包连正式 API 显示 87 道、20 条食客记录；视频与背景音乐已按产品要求从 APP 移除 |
| AI / 厨房 | 基本完成 | 推荐真实生成、菜品对话真实 SSE、AI 推荐菜 `ai_dish` 对话、Epicure 食材搭配真实返回；图鉴菜谱与营养分析真实完成一次，厨房 AI 创作一次 120 秒超时并显示中文错误。原生端 AI 对话未用可用模型账号复测 |
| 社区 / 用户 | 浏览器与原生写路径均已本地验收；生产写未验收 | 本地隔离后端测试账号完成注册、登录、退出、发帖、评论；浏览器 DEV 与 Android 原生 `CapacitorHttp` 各跑通一次。头像上传、资料持久化与历史作者快照刷新已在浏览器移动端验收；未注册生产账号、未写入生产内容 |
| Android 原生体验 | 已在模拟器与真机验收 | Android 15（API 35）Pixel 6 AVD：安装、冷启动、五栏导航、深路径重载、系统返回键、横竖屏、安全区、原生 Cookie 会话、发帖/评论均通过。OPPO PEYM00（Android 13 / API 33）：安装包哈希一致、真实账号登录态保持、360×748 竖屏、764×308 横屏、系统返回、深路径、首页/图鉴/菜品/社区/帖子/管理只读页面通过；原生 HTTP 图片桥接后图片正常显示。品牌图标/splash 已替换；`versionName 0.1.2`；Debug 证书；应用内更新在 Android 15 模拟器完成 0.1.1→0.1.2 真实升级 |
| 双端回归 | 通过 | 网页源码零改动（`git diff -- src/ index.html vite.config.js` 为空）；网页根构建通过；网页画册封面开合、翻页、目录、合上已回归；APP 浏览器 22 路由 + 原生模拟器/真机巡检通过 |
| Debug APK | 已生成；最终包在模拟器完成应用内升级 | `android-app/android/app/build/outputs/apk/debug/app-debug.apk`，4,197,398 字节，SHA-256 `AD6D518F98273F8173009D7DCB9773F1562E5AE3354690F8F797E15CD8C19387`，`versionCode 3 / versionName 0.1.2` |

### 1.2 设备验证中发现并修复的问题

| 问题 | 现象 | 修复 | 回归 |
| --- | --- | --- | --- |
| 页面 `mount()` 返回的生命周期被忽略 | 登录/注册成功后“我的”仍显示 GUEST，必须刷新路由 | `router.js` 合并 `mount()` 返回的 `onAuth/onShow/onLeave` 并写入 DOM 缓存 | 浏览器与原生登录、退出后页面即时更新 |
| 深路径重载白屏 | 在 `/community/new` 等路径刷新/进程重建后只显示品牌壳，`/community/assets/...` 404 | Vite `base` 从 `./` 改为 `/`，Capacitor 本地服务器按绝对 `/assets` 加载 | 原生 `location.href='/discover'`、`/community/new` 重载均正常 |
| 系统返回键直接退出 APP | Android 返回键未经过页面路由，停在 `/discover` 也直接回桌面 | 增加 `@capacitor/app`，注册 `backButton`：弹层先关、一级 Tab 回首页、首页才退出、详情页走路由历史 | 模拟器返回键：详情→首页、发现→首页、首页→桌面 |
| 底栏被系统导航条遮挡 | Edge-to-edge 下 412×915 视口底栏延伸到 915，导航条从 890 开始 | Capacitor `android.adjustMarginsForEdgeToEdge: "auto"`，WebView 收缩为 412×842 | 原生底栏底边 842，系统导航条不再覆盖；横屏无横向溢出 |
| 游客响应残留旧会话令牌 | `/api/auth/me` 对游客返回 200+`user:null`，本机仍保存失效 `fs_session` | `refreshAuth()` 在 `user` 为空时清理 token 与账号缓存；401 同样清理，纯网络错误保留缓存 | 换回正式 API 后旧本地 token 被清除，页面回到“登录” |
| 真机 HTTP 图片被 Mixed Content 拦截 | 页面在 `https://localhost`，`http://115.29.162.117/dishes/*.jpg` 全部被 WebView 拦截，菜图显示“图片暂不可用” | `lib/ui.js` 增加原生图片桥接：HTTP 图片经 `CapacitorHttp` 取二进制并转 data URL；浏览器仍直连原图 | 真机首页、菜品详情、图鉴滚动、社区列表、帖子详情图片均实际解码；logcat 无 Mixed Content |
| Capacitor 调试日志暴露会话 Cookie | 真机 logcat 的 `CapacitorHttp` 请求参数包含 `fs_session` | `android.loggingBehavior: "none"` | 重新安装后 logcat 不再出现 `fs_session`；图片与账号态仍正常 |

## 2. 网页端路由与 APP 路由映射

| 网页端路由 | 网页端模块 | APP 路由 | APP 一级导航 | 说明 |
| --- | --- | --- | --- | --- |
| `/` | 画册封面 + 序言 + 目录 | `/` | 首页 | 不复用画册；改为首页 |
| `/catalog` | 画册目录 | `/discover` | 发现 | 改为发现入口页 |
| `/dishes` | 美食图鉴 | `/atlas` | 发现 | 两列/多列卡片 |
| `/cuisines/:id` | 菜系详情 | `/cuisines/:id` | 发现 | 独立移动页 |
| `/tastes/:id` | 口味详情 | `/tastes/:id` | 发现 | 独立移动页 |
| `/dishes/:id` | 菜品详情 | `/dishes/:id` | 发现 | 大图 + 操作区 |
| `/recommendations` | AI 寻味推荐 | `/recommend` | AI 推荐 | 独立表单和结果 |
| `/chat/:dishId` | 菜品人格对话 | `/chat/:dishId` | AI 推荐 | 保留流式响应 |
| `/chat/:category` | 菜系/口味 AI | `/chat?kind=...` | AI 推荐 | 分类上下文 |
| `/recipe` | 结构化菜谱 | `/recipe` | 厨房 | 菜谱生成 |
| `/kitchen` | 食材厨房 | `/kitchen` | 厨房 | 四个子入口 |
| `/community` | 美食社区 | `/community` | 首页/发现入口 | 双列瀑布流 |
| `/admin` | 管理后台 | `/admin` | 我的 | 仅管理员可见 |
| `/videos` | 已删除的旧视频页 | 无 | — | APP 已移除视频功能，旧地址显示 404 |
| 无 | 无全局搜索页 | `/search` | 全局 | APP 新增，基于现有数据 |

## 3. 完整功能映射表（审计基线）

> 下表“状态/测试”保留审计当时的判断，用于追溯迁移范围，不代表当前实现状态；当前状态以 1.1 节为准。  
> 状态说明：`待迁移` = 审计时尚未实现；`网页专属` = 按需求不迁移；`网页端缺失` = 网页端没有对应功能，不能声称继承。

| # | 网页端功能 | 源码 / 入口 | 后端 API | 原有业务逻辑 | APP 页面 | 迁移方式 | 状态 | 测试 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 画册封面、开合、翻页、书签、左右纸页、流体转场 | `src/book/index.js`、`book.css`、`bookmarks.js`、`transition.js` | 无 | 画册专属交互与状态机 | 不迁移 | 保留网页端原样；APP 使用新导航和卡片 | 网页专属 | 网页回归验证 |
| 2 | 首页综合入口 | `src/book/foodwall.js`、`pages.js` | `/api/health`、`/api/posts`、`/api/dishes` | 展示入口、精选和社区 | `/` | 全新移动首页：品牌栏、欢迎语、AI 卡、精选、探索、社区 | 待迁移 | APP 首页测试 |
| 3 | 全站目录 | `src/book/catalog.js` | 无 | 章节索引 | `/discover` | 改为发现入口 + 分类 | 待迁移 | 导航测试 |
| 4 | 美食图鉴 | `src/views/dishes.js`、`src/lib/catalog.js` | `GET /api/dishes`、`POST /api/dishes/search` | 本地优先分页、去重、图片校验、外部检索兜底 | `/atlas` | 两列卡片、筛选抽屉、加载更多、去重 | 待迁移 | 分页/筛选/去重 |
| 5 | 菜系详情 | `src/views/cuisine.js`、`views/category.js` | `GET /api/dishes?kind=cuisine&id=` | 菜系介绍、代表菜、分页 | `/cuisines/:id` | 独立详情页、横屏增列 | 待迁移 | 八大菜系 |
| 6 | 口味详情 | `src/views/taste.js`、`views/category.js` | `GET /api/dishes?kind=taste&id=` | 口味介绍、代表菜、分页 | `/tastes/:id` | 独立详情页、去重 | 待迁移 | 八种口味 |
| 7 | 菜品详情 | `src/views/dish-detail.js`、`book/dish-page.js` | `GET /api/dishes/:id` | 主图、标签、介绍、知识、做法、相关菜 | `/dishes/:id` | 大图 + 分区 + 底部操作 | 待迁移 | 字段完整性 |
| 8 | 菜品评论 | `src/components/comments.js` | `GET/POST /api/comments`、like/report/delete | 登录后才能发/赞/举报 | `/dishes/:id` | 详情页评论模块 | 待迁移 | 登录/评论 |
| 9 | 营养信息 | `src/components/nutrition-card.js`、`lib/nutrition.js` | `POST /api/nutrition/analyze` | 按菜名/食材分析，缓存 | 详情/菜谱/厨房 | 真实接口，失败显示原因 | 待迁移 | 营养卡 |
| 10 | 做菜视频 | `src/book/video-panel.js` | `GET /api/videos/search`、`GET /api/videos/dish` | 真实搜索、相关性清洗、分页 | 无 | 不迁移：产品要求 APP 不做视频 | 已砍掉 | — |
| 11 | AI 寻味推荐 | `src/views/recommendations.js` | `POST /api/recommendations/generate/refresh/feedback`、`/image` | 心情/口味/预算/场景/补充；LLM 独立构思；历史 | `/recommend` | 新表单 + 结果卡 + 换一批 + 历史 | 待迁移 | 真实生成/失败态 |
| 12 | AI 美食对话 | `src/views/chat.js`、`book/chat-panel.js` | `POST /api/chat`（SSE）、`/api/greeting`、`/api/suggest` | 流式、上下文、建议问题、错误处理 | `/chat/:dishId?` | 原生移动聊天 UI；保留 SSE | 待迁移 | 流式/上下文 |
| 13 | 用户级 AI 配置 | `src/components/account.js` | `GET/POST/DELETE /api/ai/config`、`/api/ai/test`、`/api/ai/models` | 用户自己的模型配置，服务端加密 | `/profile/ai` | APP 设置页，管理员另设 | 待迁移 | 保存/测试 |
| 14 | 结构化菜谱 | `src/views/recipe.js` | `POST /api/recipe/lookup`、`POST /api/recipe` | 图鉴/检索/模型知识降级；营养/Epicure | `/recipe` | 表单 + 结果 + 营养 | 待迁移 | 生成/降级 |
| 15 | 食材厨房 | `src/views/kitchen.js` | `/api/epicure/*` | Epicure 状态、食材、配方、图谱 | `/kitchen` | 四入口移动页 | 待迁移 | 服务异常处理 |
| 16 | 风味图谱 | `src/components/flavour-graph.js` | `POST /api/epicure/network` | 真实 neighbors/相似度，禁止静态编造 | `/kitchen/graph` | 竖屏上下、横屏左右；SVG 图谱 | 待迁移 | 真实节点/错误态 |
| 17 | 食材库 | `src/views/kitchen.js` | `GET /api/epicure/ingredients`、`/starters` | 分类、搜索、选择 | `/kitchen/ingredients` | 两列卡片 + 底部抽屉 | 待迁移 | 搜索/分页 |
| 18 | 配方设计 | `src/views/kitchen.js` | `POST /api/epicure/autoadd/create/analyze/pair` | 选食材、风味分析、AI 菜品建议 | `/kitchen/recipe` | 选料抽屉 + 结果 | 待迁移 | 生成 |
| 19 | AI 生成菜谱（厨房） | `src/views/kitchen.js` | `POST /api/epicure/create` | 真实 Epicure 分析 + LLM JSON 校验 | `/kitchen/recipe` | 同接口，移动结果页 | 待迁移 | 结果/失败 |
| 20 | 分享菜谱到社区 | `src/views/kitchen.js` | `POST /api/upload`、`POST /api/posts` | 图片、菜谱关联、帖子 | `/community/new` | 预填并保留草稿 | 待迁移 | 发布关联 |
| 21 | 社区首页 | `src/views/community.js` | `GET /api/posts` | latest/hot/discussed、分页 | `/community` | 双列瀑布流 + 排序 | 待迁移 | 排序/分页 |
| 22 | 帖子详情 | `src/views/community.js` | `GET/POST /api/posts/:id/comments`、like/report | 评论、点赞、举报、AI 回复 | `/community/:id` | 详情页 + 评论 | 待迁移 | 读写 |
| 23 | 发布帖子 | `src/views/community.js` | `POST /api/posts`、`POST /api/upload` | 登录、图片压缩、关联菜品 | `/community/new` | Android 相册/文件选择 + 上传 | 待迁移 | 上传/发布 |
| 24 | 帖子管理 | `src/views/community.js` | `DELETE /api/posts/:id`、admin routes | 作者删除、管理员隐藏/恢复 | 社区详情/后台 | 按权限显示 | 待迁移 | 权限 |
| 25 | 登录/注册/退出/会话 | `src/components/account.js` | `/api/auth/register/login/logout/me` | HttpOnly Cookie、角色同步 | `/profile` | 登录弹层 + 会话恢复 | 待迁移 | 双端账号互通 |
| 26 | 个人中心 | `src/components/account.js` | `/api/auth/me` | 头像/昵称、AI 配置、管理员入口 | `/profile` | 资料、设置、管理员入口 | 待迁移 | 角色 |
| 27 | 管理员概览/健康 | `src/views/admin.js` | `GET /api/admin/overview`、`service-health` | 服务状态、审计摘要 | `/admin` | 管理员专属卡片 | 待迁移 | 管理员 |
| 28 | 管理员帖子 | `src/views/admin.js` | `GET/POST/DELETE /api/admin/posts` | 搜索、隐藏、恢复、编辑 | `/admin/posts` | 列表 + 操作 | 待迁移 | 权限 |
| 29 | 管理员菜品图片 | `src/views/admin.js` | `GET/POST/DELETE /api/admin/dishes`、upload | 图片覆盖/重置 | `/admin/dishes` | 列表 + 上传 | 待迁移 | 图片 |
| 30 | 管理员举报 | `src/views/admin.js` | `GET/POST /api/admin/reports` | 举报处理 | `/admin/reports` | 列表 + 处理 | 待迁移 | 举报 |
| 31 | 管理员内置 AI | `src/views/admin.js` | `/api/admin/site-ai/*` | 站点模型配置/测试/启停 | `/admin/ai` | 管理员设置 | 待迁移 | 密钥不落前端 |
| 32 | 管理员审计 | `src/views/admin.js` | `GET /api/admin/audit` | 操作日志 | `/admin/audit` | 只读列表 | 待迁移 | 日志 |
| 33 | 背景音乐 | `src/components/music.js`、`data/music.js` | 静态 `/music/*.mp3` | 单例 Audio、偏好、随机轮播 | 无 | 不迁移：产品要求 APP 不做背景音乐 | 已砍掉 | — |
| 34 | 全站搜索 | 无 | 无 | 网页端只有图鉴当前列表过滤，没有全局搜索 API | `/search` | APP 新增：聚合图鉴/菜系/口味/社区/食材 | 网页端缺失 | 本地+接口 |
| 35 | 收藏 | 无 | 无 | 没有服务端收藏表和接口 | `/profile/favorites` | 先做本地收藏，账号同步需补接口 | 网页端缺失 | 同步待定 |
| 36 | 浏览历史 | 无 | 无 | 只有导航历史，不是用户内容历史 | `/profile/history` | 本地历史；账号同步需补接口 | 网页端缺失 | 同步待定 |
| 37 | 我的菜谱/帖子/评论 | 无 | 仅按 dishId 查评论，无“我的”聚合接口 | 不能从现有 API 直接取 | `/profile/content` | 先做本地/空态，补接口后完善 | 网页端缺失 | 待定 |
| 38 | 消息通知 | 无 | 无 | 没有通知表/接口 | `/notifications` | 空态 + 说明，不伪造消息 | 网页端缺失 | 待定 |
| 39 | 用户协议/隐私政策 | 无独立页 | 无 | 只在 README/SECURITY 有说明 | `/about` | 独立静态说明页，标注非法律文本 | 网页端缺失 | 文案审核 |
| 40 | 小精灵（吉祥物） | `src/components/mascot.js` | `POST /api/chat`（mascot） | 悬浮聊天入口 | 首页快捷入口 | 保留为 AI 对话入口 | 待迁移 | 对话 |

## 4. API 清单（APP 适配层使用）

| 领域 | 接口 | 方法 | 说明 |
| --- | --- | --- | --- |
| 健康 | `/api/health` | GET | 图鉴/社区/生成菜统计 |
| 菜品 | `/api/dishes` | GET | `kind/id/offset/limit/excludeIds`，本地分页 |
| 菜品 | `/api/dishes/:id` | GET | 单菜详情 |
| 菜品 | `/api/dishes/search` | POST | AI 联网补菜，需模型配置，可能 503 |
| 账号 | `/api/auth/register|login|logout|me` | POST/GET | HttpOnly Cookie |
| AI 配置 | `/api/ai/config|test|models` | GET/POST/DELETE | 用户级配置 |
| 欢迎语 | `/api/greeting` | GET | 菜品/菜系/口味 |
| 对话 | `/api/chat` | POST | SSE：meta/delta/done/error |
| 建议 | `/api/suggest` | POST | 对话延伸问题 |
| 推荐 | `/api/recommendations/generate|refresh|feedback|image` | POST/GET | 真实 LLM 推荐与配图 |
| 菜谱 | `/api/recipe/lookup`、`/api/recipe` | POST | 结构化菜谱/降级 |
| 营养 | `/api/nutrition/analyze`、`/status` | POST/GET | 统一营养分析 |
| Epicure | `/api/epicure/status|tools|starters|ingredients|network|autoadd|analyze|create|pair` | GET/POST | 真实外部服务，失败必须显式 |
| 社区 | `/api/posts`、`/api/posts/:id/like|comments|report|ai-reply` | GET/POST/DELETE | 登录/游客身份 |
| 评论 | `/api/comments`、`/api/comments/:id/like|report|ai-reply` | GET/POST/DELETE | 菜品评论 |
| 上传 | `/api/upload` | POST | 仅登录，dataURL，最大 4MB |
| 资产 | `/api/assets/overrides` | GET | 管理员图片覆盖 |
| 管理 | `/api/admin/*` | 多种 | 仅 role=admin |

## 5. APP 独立架构

```text
android-app/
├── index.html
├── package.json
├── vite.config.js
├── capacitor.config.json
├── src/
│   ├── main.js
│   ├── app.js
│   ├── router.js
│   ├── config.js
│   ├── data/taxonomy.js
│   ├── lib/api.js
│   ├── lib/ui.js
│   ├── lib/store.js
│   ├── components/
│   ├── pages/
│   └── styles/
└── android/                 # Capacitor 生成后
```

隔离原则：

- 不修改 `src/`、`public/`、`index.html`、根 `vite.config.js`。
- APP 有独立 `index.html`、Vite 配置、路由、CSS Token、组件和资源目录。
- APP 只调用现有 `/api/`；后端原则上不改。确实要改时先做网页端调用分析和回归。
- APP 的 `API_BASE` 与构建配置独立，不把密钥写入源码或 APK。
- 网页端继续 `npm run dev` / `npm run build`；APP 用 `android-app` 内独立命令。

## 6. 集成阻塞与风险

1. **生产写路径未验收**：注册、登录、发帖、评论已在**本地隔离后端**（独立临时 SQLite）用测试账号跑通，浏览器 DEV 与 Android 原生 `CapacitorHttp` 各一次；本次没有注册生产账号，也没有向生产社区写入内容。因此可以声称“原生会话桥接可用”，不能声称“生产账号写入已验收”。
2. **原生 SSE 不是真流式**：`CapacitorHttp` 不能边收边读，APP 的原生聊天会等完整响应后再按 SSE 格式解析；浏览器端仍是逐段流式。UI 不能宣称原生端“实时逐字输出”；原生 AI 对话也尚未用可用模型账号复测。
3. **HTTPS 与明文流量**：线上目前只有 HTTP/80。Debug 包保留 `usesCleartextTraffic="true"` 和 `server.cleartext true` 以便联调；正式包必须切 HTTPS、关闭明文，并把 `API_BASE` 改为 HTTPS。
4. **设备覆盖仍不完整**：已在 Android 15（API 35）模拟器和 OPPO PEYM00（Android 13 / API 33）真机验证；没有 Android 16、Android 6–12 设备，没有弱网/后台保活/音频后台播放验证；Debug 证书不能上架。Android 16 会忽略 `windowOptOutEdgeToEdgeEnforcement` 类方案，当前使用 Capacitor `adjustMarginsForEdgeToEdge:auto`，仍需在 API 36 复测。
5. **图片上传只完成接口层验证**：浏览器上传返回 200 并写入帖子；因本地测试服务器的 `public/uploads` 与临时 cwd 不一致，图片静态 URL 在该测试环境 404，不能据此判定原生图片展示已完成。生产路径需用同 cwd 部署复测。
6. **网页端缺失/本地替代**：收藏、历史目前是本机 `localStorage`；消息通知是空态；我的内容依赖现有社区接口，没有“我的”聚合接口；用户资料编辑、协议页没有服务端能力。不能标记为完整继承。
7. **后台管理**：APP 只做管理员可见的受控入口；所有权限仍由服务端 `requireAdmin` 判定，不能把管理员凭据打进 APK。管理员分区真实读写未验收。
8. **HTTP 图片桥接的代价**：为绕过 `https://localhost` 对 HTTP 图片的 Mixed Content 拦截，原生端用 `CapacitorHttp` 取图转 data URL，内存缓存上限 48 张、不落盘；冷启动后会重新请求已浏览图片，流量和耗时高于普通浏览器缓存。正式切 HTTPS 后应改回直连。
9. **生产已部署更新接口**：本轮已把 `GET /api/app/version` 与 `GET /api/app/download` 部署到生产（`ba51dee`，健康检查 200），并上传 `data/app-release.json` 与 0.1.2 APK；没有改数据库和网页端代码。生产仍是 HTTP，正式分发前应切 HTTPS。
10. **更新包签名**：Android 只接受同签名覆盖安装。当前是 Debug 证书，换机器/换证书会导致“应用未安装”；正式发布必须固定发布 keystore，并保证每次更新使用同一签名。
11. **不是系统推送**：当前只在 APP 启动或用户手动点“检查更新”时提示；APP 未运行时的通知需要 FCM 或国内厂商推送，未接入。系统安装器仍需用户确认，不能静默安装。

## 7. 验收口径

- “完成”必须同时具备：APP 页面可达、真实 API 调用、错误态、网页端未改动、网页端构建通过、对应测试记录。
- 只有界面没有真实数据/接口的，标记为“界面完成，功能未完成”。
- Epicure、推荐、菜谱等依赖外部服务的，必须记录服务不可用时的真实错误，不得返回伪造结果。
- 最终交付必须如实写明 Debug APK 是否生成及实际路径；未生成时说明具体阻塞。