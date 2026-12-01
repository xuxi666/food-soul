# 食有灵 FOOD SOUL Android APP — 测试记录

> 日期：2026-12-01  
> 被测代码：`android-app/` + `server/`（后端已部署到生产；写路径验收仍使用本地隔离后端）
> 测试方式：Vite 开发服务器 + Chrome DevTools 移动端仿真；Android 15（API 35）模拟器 + 真实 WebView；OPPO PEYM00（Android 13 / API 33）真机 + 真实 WebView；Android Studio Gradle 构建
>
> 重要限制：只验证了 Debug 包；没有 Android 16、Android 6–12 设备，没有发布签名；写路径使用本地隔离后端，未写入生产账号与生产内容。更新接口与清单已发布到生产（`ba51dee`，健康检查 200）。应用内更新已在 Android 15 模拟器完成真实 0.1.1→0.1.2 升级；系统安装确认仍需用户点击，不是静默安装，也不是 APP 未运行时的系统推送。
>
> 最终包：`android-app/android/app/build/outputs/apk/debug/app-debug.apk`，4,197,398 字节，SHA-256 `AD6D518F98273F8173009D7DCB9773F1562E5AE3354690F8F797E15CD8C19387`，`versionCode 3 / versionName 0.1.2`。

## 0. 五栏导航专项回归（2026-12-01）

### 0.1 构建与隔离

| 项目 | 结果 |
| --- | --- |
| APP `npm run build` | 通过，43 个模块；CSS 95.42 kB，主 JS 62.00 kB |
| `node --check` | `server/api.mjs`、`server/db.mjs`、`server/community.mjs`、APP 路由/页面脚本全部通过 |
| `npx cap sync android` | 通过，已复制 `dist` 与 Capacitor 配置 |
| `gradlew assembleDebug` | 通过（Gradle 8.11.1 / JDK 21 / compileSdk 35） |
| 网页端隔离 | `git diff -- src public index.html vite.config.js` 为空 |
| 新 APK | 4,197,398 字节；SHA-256 `AD6D518F98273F8173009D7DCB9773F1562E5AE3354690F8F797E15CD8C19387`；`versionCode 3 / versionName 0.1.2` |

### 0.2 浏览器移动端验收（360×748 / 764×360）

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 五个入口顺序与文案 | 通过 | DOM 依次为 `首页 / AI推荐 / AI厨房 / 社区 / 我的`，均为按钮，无额外一级 Tab |
| 五栏等宽与无溢出 | 通过 | 360px 下每项 68.79px；`scrollWidth === innerWidth`；文字单行不截断 |
| 图标在上、文字在下 | 通过 | 360px 下 `.nav-item` flex 列、gap 4px、10px 文字、22px 图标 |
| 激活色 | 通过 | 活动项 `rgb(185,65,50)`，非活动项 `rgb(179,169,155)` |
| 横屏适配 | 通过 | 764×360 下底栏宽 640、居中等宽 5 栏、高 58px，无横向溢出 |
| 首页映射 | 通过 | 品牌/今日一味/AI推荐/图鉴/八大菜系/口味/热门菜品/社区精选均存在，链接指向真实路由 |
| AI推荐映射 | 通过 | `/recommend`；真实 `POST /api/recommendations/generate` 200，随后 5 次 `/api/recommendations/image`；结果卡、详情弹层、历史、继续推荐可用 |
| AI厨房映射 | 通过 | `/kitchen`；功能条 5 项跳转、食材详情、Epicure 状态、菜谱生成、营养分析、分享社区全部可用 |
| 社区映射 | 通过 | `/community`；推荐/最新/热门/讨论最多切换、卡片信息流、自动加载、详情返回保留筛选 |
| 我的映射 | 通过 | `/profile`；游客登录态、登录后昵称/邮箱、收藏/历史/帖子/菜谱/互动/模型/设置/通知/关于、管理员条件显示 |
| 二级页归属 | 通过 | `/discover` 显示“探索”、首页 Tab 激活、有返回；`/community/:id` 社区 Tab 激活；`/settings` 我的 Tab 激活 |
| 滚动与筛选保持 | 通过 | 社区滚动到 3040px、加载 16 条后切到我的再切回，滚动 3025px、16 条仍在，排序仍为原选择 |
| 自动加载 | 通过 | 滚动触底 8 → 16 → 24 条，无重复卡片，元信息显示 27 条 |
| 控制台 | 基本通过 | 仅 1 条缺失种子菜品图 `/dishes/generated/ai-f6fd907a04.jpg` 404，图片回退占位正常；无 JS 运行时错误 |

### 0.3 业务功能验收

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| AI厨房真实生成 | 通过 | Epicure 显示“已连接 · 13 个工具可用 · 4641 ms”；选鱿鱼+玉米后生成“玉米炒鱿”，含 11 种食材、4 步、风味依据、模型 `glm-4-flash`、约 23 秒 |
| 营养分析 | 通过（带边界提示） | 373 千卡/份、蛋白质 39.9g、脂肪 12.5g、碳水 26.5g；明确显示“数据不完整”“缺少 3 项数据”“未匹配食材：红椒” |
| 菜谱分享社区 | 通过 | 点击“分享到社区”进入 `/community/new?share=kitchen`，标题/正文/食材/步骤预填；发布后帖子详情显示完整菜谱；草稿发布成功后清空 |
| 帖子收藏与互动 | 通过 | 详情收藏后按钮变“已收藏”，个人页收藏出现该帖子；点赞、收藏进入互动记录，显示“点赞/收藏 · 日期” |
| 我的内容真实过滤 | 通过 | 本地隔离库测试账号按 `authorId` 拉取，初始 0 条；发布 1 条后显示“帖子 1 / 菜谱 1”；服务端默认列表仍为 27 条，证明是增量过滤 |
| 昵称编辑 | 通过 | `PATCH /api/auth/profile` 将“导航测试”改为“导航测试改”，本地 auth 与页面标题同步更新；只改昵称时头像保持不变 |
| 头像上传 | 通过 | 浏览器移动端选择 1200×800 PNG，客户端裁成 512×512 JPEG 后 `POST /api/upload`，再 `PATCH /api/auth/profile`；弹层关闭，我的页头像实际解码 512×512 |
| 头像持久化 | 通过 | 重新加载 `/profile` 后 `/api/auth/me` 与头像 `<img>` 仍为同一 `/uploads/…jpg`；登录响应也返回头像 |
| 历史内容头像 | 通过 | 改头像后 `GET /api/posts?authorId=` 中历史帖子作者快照同步为新头像，帖子详情正常显示，作者名仍保留发布时快照 |
| 头像边界 | 通过 | 恢复首字头像后 `<img>` 移除并回到首字；任意外链 `https://evil.example/x.jpg` 被 400 拒绝；未登录上传返回 401 |
| 原生头像渲染 | 通过 | Android 15 模拟器 WebView 中注入本地测试用户态：我的页头像 64×64、无横向溢出；HTTP 头像经 CapacitorHttp 桥接后实际解码 800×533 |
| 设置页 | 通过 | AI 模型、通知未开放、关于、清空浏览历史/搜索记录均可进入或执行 |
| 游客限制 | 通过 | 未登录 `/profile/content` 显示登录/注册空态，不展示任何人的私有内容 |

### 0.4 真机安装

- 当轮 APK 已通过 `adb install -r` 安装到 OPPO PEYM00（Android 13 / API 33）与 Android 15（API 35）模拟器，`lastUpdateTime=2026-12-01 13:46:05`，`versionName=0.1.0`；本轮最终包为 `0.1.2`，0.1.1→0.1.2 的应用内升级证据见 0.5。
- WebView 调试目标已建立：`https://localhost/`，标题 `食有灵 FOOD SOUL`，五栏导航与我的页在原生 WebView 中渲染正常；证明原生启动与新资源加载成功。
- 本次安装后设备处于安全锁屏，无法在不输入锁屏密码的情况下重复截图/点击验收；因此本轮不声称已完成真机五栏视觉复测。五栏布局、横竖屏、返回键与安全区仍沿用上一轮真机验收基线，新增页面以浏览器移动端仿真为准。

### 0.5 应用内更新验收（Android 15 模拟器）

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 更新清单接口 | 通过 | 生产 `GET /api/app/version` 返回 `ok:true`、`versionCode:3`、`versionName:0.1.2`、4,197,398 字节、SHA-256 `ad6d518f…`；无清单时返回 `{ok:false}` |
| APK 下载接口 | 通过 | `GET /api/app/download` 返回 200、`application/vnd.android.package-archive`、`Content-Length 4197398`；下载文件 SHA-256 与清单一致；`HEAD` 同样返回 200 |
| 自动检查与弹层 | 通过 | 设备安装 0.1.1 后启动，2.6 秒后出现“发现新版本”，显示 `v0.1.1 → v0.1.2`、三条更新说明、约 4.0 MB 和“立即更新/稍后” |
| 未知来源权限 | 通过 | 首次点“立即更新”返回 `INSTALL_PERMISSION`，原生打开系统“Install unknown apps”页；允许后 `appops ... REQUEST_INSTALL_PACKAGES: allow` |
| 下载与校验 | 通过 | 允许权限后重试，按钮显示“正在下载…”；下载完成由原生校验 SHA-256，随后 `FileProvider` 以 `content://com.foodsoul.app.fileprovider/...` 拉起系统安装器 |
| 系统安装器 | 通过 | 系统弹窗标题“食有灵 FOOD SOUL”，正文“Do you want to update this app?”，按钮 `Cancel / Update`；点击 Update 后显示“App installed.” |
| 升级结果 | 通过 | `dumpsys package com.foodsoul.app`：`versionCode=3`、`versionName=0.1.2`；打开 APP 后不再出现 0.1.2 更新弹层 |
| 手动检查 | 通过 | 设置页“检查更新 v0.1.2”可点击，提示“已是最新版本 v0.1.2”；关于页同步显示 v0.1.2 |
| 提示去重 | 通过 | 自动提示后本机记录 `updatePrompted=3`；同一版本再次启动不重复弹层，手动检查仍可用 |

### 0.6 本轮未覆盖

1. 安全锁屏解除后的真机五栏视觉复测、横竖屏与系统返回键复测。
2. 生产后端账号的昵称更新、`authorId` 过滤与菜谱分享写入。
3. 安全锁屏解除后的原生头像选择器与真实登录上传复测；本轮头像写入链路由浏览器移动端仿真与本地 API 验证，原生端验证了头像渲染与 HTTP 图片桥接。
4. 生产后端账号的头像上传与历史内容头像刷新。
5. Android 16、Android 6–12 与发布签名包。
6. 强制更新（`force:true`）、APP 未运行时的系统级推送通知、HTTPS 正式域名下的更新链路。

## 1. 构建与包信息

| 项目 | 结果 |
| --- | --- |
| APP 前端 `npm run build` | 通过，41 个模块；`dist/assets/index-*.js` 59.03 kB、`index-*.css` 86.26 kB |
| Capacitor `npx cap sync android` | 通过；复制 `dist` 到 `android/app/src/main/assets/public` |
| Android `gradlew assembleDebug` | 通过（Gradle 8.11.1 / JDK 21 / compileSdk 35） |
| 关键依赖 | Capacitor 7.6.11、`@capacitor/app` 7.1.2、Vite 5.4.21；自定义 `AppUpdater` 原生插件 |
| APK | `android-app/android/app/build/outputs/apk/debug/app-debug.apk` |
| 包名 / 版本 | `com.foodsoul.app` / versionCode 3 / versionName 0.1.2 |
| 应用名 / 启动 Activity | `食有灵 FOOD SOUL` / `com.foodsoul.app.MainActivity` |
| 最低 / 目标 SDK | 23 / 35 |
| 签名 | Android Debug 证书，`C=US, O=Android, CN=Android Debug`；SHA-256 `47baa62b7b54cb66d7e1357a82f600c2c3d0a9d196ca95cc78a51dfd57f3db23` |
| 大小 / SHA-256 | 4,197,398 字节 / `AD6D518F98273F8173009D7DCB9773F1562E5AE3354690F8F797E15CD8C19387` |
| 资源检查 | APK 内含自适应/圆形/各密度启动图标、横竖屏 splash、`assets/public/index.html` 与绝对 `/assets` 产物 |
| 网页端根构建 `npm run build` | 通过（85 模块）；`git diff -- src/ public/ index.html vite.config.js` 为空 |

## 2. Android 模拟器与真机原生验收

模拟器环境：Pixel 6 AVD `foodsoul_test`，Android 15 / API 35，1080×2400、420 dpi（CSS 2.625x），System WebView 124.0.6367.219。安装方式 `adb install -r`，通过 `adb forward` 连接 WebView DevTools 检查 DOM、视口与真实页面状态。

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 安装、冷启动 | 通过 | `Success`；启动进入 `/`，标题“食有灵 FOOD SOUL”，无崩溃/白屏 |
| 正式 API 数据 | 通过 | 首页显示 87 道菜、8 大菜系、20 条食客记录；与 `/api/health` 一致 |
| 五栏底部导航 | 通过 | 首页 / 发现 / AI 推荐 / 厨房 / 我的均可达，当前 Tab 高亮正确 |
| 竖屏尺寸 | 通过 | WebView 412×842 CSS px；`scrollWidth === clientWidth === 412`；底栏底边 842，位于系统导航条上方 |
| 横屏 | 通过 | 866×364 CSS px；`scrollWidth === clientWidth === 866`；底栏 640 宽居中，底边 364，无横向溢出 |
| 深路径重载 `/discover` | 通过 | 地址栏强制 `location.href` 后完整渲染发现页，资源来自 `/assets/...` |
| 深路径重载 `/community/new` | 通过 | 完整渲染发布表单、图片入口、底部导航，不再只显示空壳 |
| 系统返回键：详情/发布页 | 通过 | 从 `/community/new` 返回 `/`，页面保持前台 |
| 系统返回键：一级 Tab | 通过 | 从 `/discover` 返回 `/`，不是直接退出 |
| 系统返回键：首页 | 通过 | 回桌面；`mCurrentFocus` 为 NexusLauncher，APP 进入后台 |
| 旋转后页面状态 | 通过 | 旋转为横屏再回竖屏，当前路由和 DOM 保持；不重建 Activity 的假设已在模拟器成立 |
| 安全区 | 通过 | `adjustMarginsForEdgeToEdge:auto` 后顶部 49px 状态栏、底部 24px 导航条由原生让出；CSS 安全区为 0，不再重复留白 |
| 品牌图标 / splash | 通过（资源级） | APK 内含自定义红/米色“食”图标各密度与横竖屏 splash；未用视觉模型做像素级审美验收 |
| 崩溃 | 未发现 | 冷启动、路由、返回、旋转过程未见崩溃或白屏；未逐条审查 WebView 控制台日志 |

### 2.1 原生会话与写路径（本地隔离后端）

为避免污染生产用户和社区数据，使用独立临时 SQLite、`127.0.0.1:5191` 测试后端，测试 APK 仅把 `VITE_API_BASE_URL` 指向 `http://10.0.2.2:5191`；前端代码与最终包一致，仅 API 地址不同。测试账号只存在于临时库，未提交，也未注册生产账号。

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 原生注册/登录 | 通过 | 登录后 `foodsoul.android.v1.auth` 为用户 `APP 测试`，`role:admin`；会话 token 长度 45 |
| 原生 Cookie 桥接 | 通过 | 直接 `CapacitorHttp` GET `/api/auth/me` 并带 `Cookie: fs_session=...`，返回 200 与同一用户 |
| 登录后页面即时刷新 | 通过 | “我的”从 GUEST 变为 ADMIN，无需刷新路由；退出后即时回 GUEST |
| 原生发帖 | 通过 | `POST /api/posts` 201；跳转 `/community/4e6bba85-b832-456b-9f82-31d0519a2d35`，正文与作者正确 |
| 原生评论 | 通过 | 帖子详情评论提交后显示“1 条讨论”，评论作者 `APP 测试` |
| 游客/失效会话清理 | 通过 | 切回正式 API 后旧本地 token 被清除（`session` 为 `""`），页面回到“登录”，不再显示过期身份 |
| 图片上传 | 部分通过 | 浏览器上传接口 201 并写入帖子；本地测试服务器 `public/uploads` 与临时 cwd 不一致，图片 URL 在该环境 404，原生图片展示未确认 |

### 2.2 设备验证中发现并修复的问题

| 问题 | 修复 | 回归 |
| --- | --- | --- |
| 登录成功页面不刷新 | `router.js` 合并 `mount()` 返回的 `onAuth/onShow/onLeave` 并写入 DOM 缓存 | 原生登录、退出即时更新 |
| 深路径刷新白屏 | Vite `base` 改为 `/`，Capacitor 本地服务器按绝对 `/assets` 解析 | `/discover`、`/community/new` 重载正常 |
| 返回键直接退出 | 引入 `@capacitor/app`，注册 `backButton`：弹层→一级 Tab→首页→退出 | 发布页→首页、发现→首页、首页→桌面 |
| 底栏被系统导航条遮挡 | `android.adjustMarginsForEdgeToEdge: "auto"` | 视口 412×842，底栏底边 842 |
| 游客响应残留死令牌 | `refreshAuth()` 在 `user:null` 或 401 时清 token 与账号缓存；网络错误保留缓存 | 正式 API 下旧 token 被清除 |
| 真机 HTTP 图片被 Mixed Content 拦截 | 真机页面是 `https://localhost`，WebView 拒绝加载 `http://115.29.162.117/dishes/*.jpg`；菜图全部落到“图片暂不可用” | `lib/ui.js` 增加原生图片桥接：对 `http://` 图片用 `CapacitorHttp` 取二进制转 data URL，浏览器端保持直连 | 首页、菜品详情、图鉴滚动、社区列表、帖子详情图片实际解码；logcat 无 Mixed Content |
| Capacitor 调试日志暴露会话 Cookie | logcat 的 `CapacitorHttp` 请求参数可见 `fs_session` | `android.loggingBehavior: "none"` | 重装后 logcat 不再出现该 token；账号态和图片仍正常 |

### 2.3 真机（OPPO PEYM00 / Android 13）

环境：OPPO PEYM00，Android 13 / API 33，1080×2400、480 dpi（CSS 3x），System WebView 157.0.8103.50；USB 调试连接，`adb install -r` 覆盖安装后保留原应用数据。真机已登录一个正式账号（管理员角色），本轮只做只读操作，没有发帖、评论、上传或修改任何生产数据。

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 安装包一致性 | 通过 | `adb pull` 出的 base.apk 与本地最终 APK 大小、SHA-256 完全一致 |
| 覆盖安装、冷启动 | 通过 | 安装 `Success`；冷启动进入 `/`，Application 进程与 `MainActivity` 正常 |
| 登录态持久化 | 通过 | 覆盖安装和 `force-stop` 后重启，账号仍为已登录管理员，无需重新登录 |
| 竖屏视口 | 通过 | 360×748 CSS px，`scrollWidth === clientWidth === 360`，底栏底边 748，位于系统手势条上方 |
| 横屏 | 通过 | 764×308 CSS px，`scrollWidth === clientWidth === 764`，底栏 640 宽居中、底边 308，无横向溢出；恢复竖屏正常 |
| 系统返回键 | 通过 | 帖子详情→社区；发现（一级 Tab）→首页，不直接退出 |
| 深路径重载 | 通过 | 强制 `location.href='/discover'` 后完整渲染发现页，标题与数据正确 |
| 正式数据 | 通过 | 首页 87 道菜、8 大菜系、20 条食客记录；社区 19 条内容；菜品详情、帖子 3 条讨论均来自正式 API |
| 个人中心 / 管理台 | 通过（只读） | “我的”显示管理员、本机收藏与历史；管理台概览 7 用户、93 菜品、AI `glm-4-flash`、Epicure 可用 |
| 图片显示 | 通过（修复后） | 首页 hero 1024px、麻婆豆腐主图 1024px、图鉴滚动后陆续解码（一次观测 18 张）、社区与帖子图片正常；无“图片暂不可用”占位 |
| 混合内容 | 通过（修复后） | 修复前 logcat 明确报 `Mixed Content ... blocked`；修复后清空日志复测无 Mixed Content、无 `net::ERR` |
| 敏感日志 | 通过（修复后） | 修复前 logcat 可见会话 token；设置 `loggingBehavior:none` 并重装后不再出现 |
| 视频 / 背景音乐移除 | 通过 | 发现页只剩菜谱、食材两个入口；菜品详情只剩对话、菜谱两个按钮；全页无 `<audio>`、无 `#music-root`、无 `/videos` 链接；`/videos` 直达显示 404；首页、菜品、关于页均不再出现“视频/音乐”文案 |
| 生产写路径 | **未测** | 未在真机执行发帖、评论、图片上传、AI 生成或管理员写入，避免污染正式数据 |

真机图片桥接实现：`image()` 在原生端对 HTTP 图片先放透明占位，`installNativeImageLoader()` 用 `IntersectionObserver` 在接近视口时通过 `CapacitorHttp` 取图，转成 data URL 后写入 `src`；内存 LRU 上限 48 张。浏览器端 `IS_NATIVE` 为 false，不启用这条路径，图片仍按原 URL 直连。

说明：本次只砍 APP 侧的视频与背景音乐；网页端 `src/book/video-panel.js`、`src/components/music.js` 及其交互未改，仍按网页原样保留。

## 3. 浏览器仿真巡检

仿真参数：Chrome DevTools MCP，`359x800x2,mobile,touch`（主竖屏）、`844x390x2,mobile,touch,landscape`、`390x844x2`。

| 页面 / 场景 | 结果 | 证据 |
| --- | --- | --- |
| 22 条 APP 路由直达 | 通过 | 标题正确、无 `.route-error`、无加载占位、无横向溢出 |
| `/no-such-page` | 通过 | 标题“页面不存在 · 食有灵”，错误页正常 |
| 首页 `/` | 通过 | 品牌、AI 卡、精选、探索、社区区块渲染 |
| 发现 `/discover` | 通过 | 菜系、口味、快捷入口 |
| 图鉴 `/atlas` | 通过 | “全部”实测 93 张卡片，八大菜系 87 道 + 6 道 AI 菜，去重正常 |
| 菜系/口味详情 | 通过 | 川菜等分类标题、菜品卡、分页正常 |
| 菜品详情 `/dishes/mapo-tofu` | 通过 | 主图、标签、做法、营养入口、收藏按钮，`aria-pressed` 可切换 |
| 评论渲染 | 通过 | 菜品与帖子评论为真实 DOM，无转义后的 `<article>` 文本 |
| 搜索 `/search` | 通过 | 关键词、结果、空态、错误态 |
| AI 推荐 `/recommend` | 通过 | 无线索时提示先选条件；真实生成一次 5 张卡片；难度中文映射；结果卡可“问 AI”/“生成菜谱” |
| AI 对话（菜品） | 通过 | 真实 SSE，元信息、增量、完成、错误分支持久化 |
| AI 对话（推荐菜） | 通过 | `mode: 'ai_dish'` + 完整推荐上下文；实测“香辣蟹”回答正常，无伪造 dishId |
| 结构化菜谱 `/recipe?dishId=mapo-tofu` | 通过 | 图鉴来源、6 步、食材/调味、替换、安全提醒、营养分析（312 千卡/份） |
| 食材厨房 `/kitchen` | 部分通过 | Epicure 状态 13 工具；选鸡肉/花椒/酱油后真实搭配分数返回；中文强度标签 |
| 厨房 AI 创作 | **失败（超时）** | 等待约 120 秒后接口超时；已把 `timeout` 映射成中文可操作提示，不能标记为成功 |
| 社区 `/community` | 通过 | 列表、排序、帖子卡、图片 |
| 帖子详情 | 通过 | 正文、作者、评论、点赞/举报入口 |
| 发布页未登录 | 通过 | 登录拦截，不伪造发布成功 |
| 个人中心 `/profile` | 通过 | 游客态、登录入口、AI 设置/本机收藏/历史/内容/通知/关于/管理入口 |
| 本机收藏 / 历史 | 通过 | 收藏 1 道后列表出现；浏览后历史 1 条；均为本机存储，非账号同步 |
| AI 设置未登录 | 通过 | 登录墙 |
| 通知 `/notifications` | 通过（空态） | 明确说明没有服务端通知，不伪造消息 |
| 关于 `/about` | 通过 | 版本、技术说明、非法律文本声明；已去掉视频与音乐来源说明 |
| 管理 `/admin` 未登录 | 通过 | 权限拦截；未用管理员账号验证内部操作 |

响应式：359×800 全路由 `scrollWidth === clientWidth === 359`；844×390 横屏关键路由无横向溢出，底栏 640 居中；390×844 正常。页面切换保留表单与滚动位置；同一路径 DOM 缓存 24 个。

## 4. 网页端回归

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| 源码隔离 | 通过 | `git diff -- src/ public/ index.html vite.config.js` 为空；本阶段只改 `android-app/` 与文档 |
| 根构建 | 通过 | `npm run build` 85 模块；唯一警告是既有 CSS minify `Unterminated string token`，未新增错误 |
| 画册封面开合 | 通过 | 本地 5180 服务器，点击封面从 `bk-book--closed` 进入 `--opening` 再到 `--reading`，两页纸显示 |
| 翻页 | 通过 | 点击 `›` 后右侧内容从“序”切到“八大菜系”，页数仍为 2 |
| 目录书签 | 通过 | 点击“目录”出现章节层，7 章、章节页码与书签说明正常 |
| 合上 | 通过 | 点击“合上”回到 `bk-book--closed`，封面恢复 |
| 控制台 | 通过 | 仅 1 条表单缺少 id/name 的既有提示，无 JS 错误 |

说明：网页端本轮没有逐页点击全部画册交互；由于网页源码零改动，既有浏览器测试矩阵仍有效，本轮补做封面/翻页/目录/合上冒烟。

## 5. 真实服务调用

| 服务 | 结果 |
| --- | --- |
| `/api/health` | 线上返回 `ok:true`、`auth:true`、`ai:"user-config"`；最终 APK 首页同步显示 87 道/20 帖 |
| `/api/dishes` | 图鉴 93 道；单菜详情正常 |
| `/api/recommendations/generate` | 真实 AI 生成，5 张卡；消耗一次生产 AI 额度 |
| `/api/chat`（dish / ai_dish） | 浏览器真实 SSE，回答正常；ai_dish 使用推荐上下文 |
| `/api/recipe/lookup` | 图鉴来源命中，返回可执行菜谱 |
| `/api/nutrition/analyze` | 返回数据库估算，标注“缺少 3 项数据” |
| `/api/epicure/status` | 已连接，13 个工具 |
| `/api/epicure/analyze` | 真实搭配分数 0.13/0.11/0.38 |
| `/api/epicure/create` | **120 秒超时**，未生成菜品 |
| 本地隔离后端写入 | 注册/登录/发帖/评论通过（浏览器 + 原生各一次）；未写生产 |

## 6. 未验证 / 未完成

1. Android 16（API 36）、Android 6–12 设备；真机只覆盖 OPPO Android 13，模拟器覆盖 API 35。
2. 发布签名、HTTPS、关闭明文流量；当前是 Debug 证书 + HTTP/80。
3. 生产账号发帖、评论、图片上传、AI 生成及管理员写入；真机只读，测试写路径只写本地隔离库。
4. 原生 AI 对话用真实模型账号的完整往返；原生 `CapacitorHttp` 不支持真流式，只能整段返回后解析。
5. 原生图片上传后的静态图展示；本地测试环境 404，原因是测试服务器 cwd 与 `public/uploads` 不一致，不能判定 APP 代码失败或通过。
6. 厨房 AI 创作成功路径（本轮 120 秒超时）。
7. 通知权限、系统分享；视频与背景音乐已按产品要求移除，不再属于待验证功能。
8. 管理员各分区真实写入；真机只验证了管理台概览和权限，不验证删除/封禁/配置修改。
9. 图片桥接的内存缓存不落盘，冷启动后需重新请求已浏览图片；弱网/大图下的耗时尚未量化。
10. 网页端全量自动化回归（本轮补做封面/翻页/目录/合上冒烟）。

## 7. 结论

APP 已具备独立前端、独立 Android 工程、品牌资源和可安装的 Debug APK；按产品要求移除了做菜视频功能与背景音乐；核心内容浏览、图鉴、搜索、菜品详情、推荐、对话、菜谱、营养和 Epicure 风味分析具备真实调用链；Android 15 模拟器完成启动、导航、深路径、返回键、旋转、安全区和原生 Cookie/发帖/评论验证；OPPO Android 13 真机完成安装、真实账号只读浏览、竖横屏、返回键和图片显示验证，并在真机上发现并修复了 HTTP 图片 Mixed Content 与会话 Cookie 日志暴露问题。

但“完整可发布”尚不成立：生产写路径未验收，原生 AI 未复测，图片上传展示有环境缺口，厨房 AI 创作超时，HTTPS 与发布签名未接入，Android 16 和 Android 6–12 未覆盖。上述缺口不能以“界面已完成”代替。