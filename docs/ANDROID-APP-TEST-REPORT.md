# 食有灵 FOOD SOUL Android APP — 测试记录

> 日期：2026-12-01  
> 被测代码：`android-app/`（未部署到生产）  
> 测试方式：Vite 开发服务器 + Chrome DevTools 移动端仿真；Android Studio Gradle 构建  
> 重要限制：**没有可用模拟器或真机连接**，APK 未做安装/启动/原生 Cookie 的运行时验证。

## 1. 构建结果

| 项目 | 结果 |
| --- | --- |
| APP 前端 `npm run build` | 通过，40 个模块，产物写入 `android-app/dist/` |
| Capacitor `npx cap sync android` | 通过，复制 `dist` 到 `android/app/src/main/assets/public` |
| Android `gradlew assembleDebug` | 通过（Gradle 8.11.1 / JDK 21 / compileSdk 35） |
| APK | `android-app/android/app/build/outputs/apk/debug/app-debug.apk` |
| 包名 / 版本 | `com.foodsoul.app` / versionCode 1 / versionName 0.1.0 |
| 最低 / 目标 SDK | 23 / 35 |
| 签名 | Android Debug 证书，CN=Android Debug |
| 大小 / SHA-256 | 4,466,553 字节 / `90BC8B6AAD7835DE01A8F8B5573959549F4260E90CFE437E3AE397D6CEB81619` |
| 网页端根构建 `npm run build` | 通过（85 模块）；工作区未修改网页源码 |

## 2. 浏览器仿真巡检

仿真参数：Chrome DevTools MCP，`359x800x2,mobile,touch`（主竖屏）、`844x390x2,mobile,touch,landscape`、`390x844x2`。

| 页面 / 场景 | 结果 | 证据 |
| --- | --- | --- |
| 23 条 APP 路由直达 | 通过 | 标题正确、无 `.route-error`、无加载占位、无横向溢出 |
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
| 关于 `/about` | 通过 | 版本、技术说明、非法律文本声明 |
| 视频 `/videos` | 界面通过 | 搜索表单与空态/错误态；未验证有结果的外部检索 |
| 管理 `/admin` 未登录 | 通过 | 权限拦截；未用管理员账号验证内部操作 |

## 3. 响应式与状态

- 359×800：23 条路由 `documentElement.scrollWidth === clientWidth === 359`。
- 844×390 横屏：关键 10 条路由无横向溢出；底部导航宽度 640、居中。
- 390×844：布局正常，无溢出。
- 页面切换保留表单与滚动位置；同一路径 DOM 缓存 24 个。
- 旋转后的状态保留依赖 WebView 不重建 Activity；**未在真机验证**，这是当前最大缺口。

## 4. 真实服务调用

| 服务 | 结果 |
| --- | --- |
| `/api/health` | 线上返回 `ok:true`、`auth:true`、`ai:"user-config"` |
| `/api/dishes` | 图鉴 93 道；单菜详情正常 |
| `/api/recommendations/generate` | 真实 AI 生成，5 张卡；消耗一次生产 AI 额度 |
| `/api/chat`（dish / ai_dish） | 真实 SSE，回答正常；ai_dish 使用推荐上下文 |
| `/api/recipe/lookup` | 图鉴来源命中，返回可执行菜谱 |
| `/api/nutrition/analyze` | 返回数据库估算，标注“缺少 3 项数据” |
| `/api/epicure/status` | 已连接，13 个工具 |
| `/api/epicure/analyze` | 真实搭配分数 0.13/0.11/0.38 |
| `/api/epicure/create` | **120 秒超时**，未生成菜品 |

## 5. 未验证 / 未完成

1. APK 安装、冷启动、启动图、品牌图标在实际设备上的显示。
2. 原生 `CapacitorHttp` 的 Cookie 往返、登录态、发帖、上传、评论写入。
3. 用户注册/登录（未注册生产账号，避免污染线上用户表）。
4. 厨房 AI 创作成功路径（本次超时）。
5. 视频真实结果、音频后台播放、通知权限、系统分享。
6. 管理员各分区的真实读写（没有管理员测试账号）。
7. 网页端浏览器交互回归（只验证了网页构建通过，未逐页点测画册开合/翻页/书签）。

## 6. 结论

APP 的独立前端、Android 工程、品牌资源和 Debug APK 已产出；内容浏览、图鉴、搜索、菜品详情、推荐、对话、菜谱、营养和 Epicure 风味分析具备真实调用链。  
但“完整可发布”尚不成立：写路径未做生产验收，厨房 AI 创作本次超时，APK 未上设备，HTTPS 未接入。上述缺口不能以“界面已完成”代替。