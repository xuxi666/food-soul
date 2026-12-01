# 食有灵 0.4.0 地图升级交付报告

- 交付日期：2026-12-01
- APP 版本：`0.4.0` / `versionCode 15` / `APP_BUILD 15`
- APK：`android-app/android/app/build/outputs/apk/debug/app-debug.apk`
- APK 大小：`6,542,726` 字节
- APK SHA-256：`C51CAB20B12D631E6F15FCD17DCF24CF0E2153F7ACD247DD02BFDBC2BC3C2907`
- 线上 API：`http://115.29.162.117`
- 线上后端版本：`4376533 feat(map): 732城覆盖、每省一张与区域参考标注`
- 测试设备：`PEYM00`，Android 13，1080×2400，串口 `YX8PPF6LINPVPFAE`
- 说明：本次仍为 debug APK，可直接安装验证；未发布到线上更新器。

## 1. 本次到底改了什么

| 目标 | 实现 |
| --- | --- |
| 真地图、非静态图/列表 | Leaflet + 高德 GCJ-02 栅格底图；连续缩放、拖拽、双指、双击、惯性；城市/区县/街道边界渐进加载 |
| 全国层级 | 33 个省级代表图（含港澳）全部挂载，允许自然重叠，不聚合、不偏移、不删数据；全国层级收起图下文字，避免 33 个标题把画面糊满 |
| 省级/区域层级 | 每个城市一张代表图；当前视野内按真实坐标显示，不再为了“好看”自动挪位 |
| 城市/街区层级 | 当前视野全部菜品/打卡记录；同坐标自然重叠，图卡容器固定 64×64，图片 `object-fit:cover`，不因原图比例变形 |
| 城市覆盖 | 全国 732 个城市级单位全部进入台账；44 城有城市专属菜，688 城使用所属地级市/省代表菜并明确标注“区域参考”，0 城无图 |
| 同坐标选择 | 菜品/打卡按同城“大致位置”或同精确坐标合并；详情内横向滑动切换，不移动地图标记。沧州实测：1 道菜 + 3 条公开打卡可在同一面板互切 |
| 打卡图层 | 城市/街区层级按公开打卡坐标显示；全国/省级默认隐藏；城市级打卡明确“大致位置”，精确打卡明确“用户确认的精确位置” |
| 逆地理 | 新增市级边界多边形复核；沧州/天津 bbox 相交时不再被“多候选就保留错误结果”放过 |
| 数据真实性 | 区域参考菜不冒充本城专属；详情显示“所属地级市/省份代表菜 · 区域参考”；缺图/非法坐标 0 |

## 2. 全国城市覆盖结果

来自 `server/data/city-dish-coverage.json` 与线上 `/api/map/catalog`：

```text
total=732
covered=44
regional=688
pending=0
displayable=732
coverageRate=6.01%
displayableRate=100.00%
coveredCitySpecific=44
coveredRegional=688
dishAssociations=789
missingImage=0
invalidCoord=0
```

- **44 城专属**：北京、天津、保定、大同、呼伦贝尔、沈阳、延边州、哈尔滨、上海、南京、苏州、扬州、杭州、宁波、合肥、黄山、福州、厦门、南昌、济南、青岛、淄博、德州、郑州、武汉、长沙、湘潭、永州、湘西州、广州、桂林、重庆、成都、黔东南州、红河州、拉萨、西安、兰州、西宁、银川、塔城地区、文昌、香港、澳门。
- **688 城区域参考**：县级市优先用所属地级市代表菜，地级市/直辖市优先用所属省份代表菜；`coverageKind=prefecture|province`，`status=regional`，`pendingReason` 明确本城专属菜待补。
- **不能说的话**：这不是“732 城都找到了自己的专属发源菜”。区域参考只解决“地图上每城有图可看”，不等于城市专属覆盖完成。

完整分省表见 [`docs/NATIONAL-CITY-COVERAGE.md`](NATIONAL-CITY-COVERAGE.md)。

## 3. 真机验证结果

验证方式：安装 0.4.0 APK 到 `PEYM00`，通过 WebView 远程调试读取真实 DOM 并截取设备屏幕，不走桌面模拟器伪装。

### 3.1 全国/省/市/街四级

| 层级 | 测试视野 | 菜品图卡 | 打卡图卡 | 结论 |
| --- | --- | ---: | ---: | --- |
| 全国 | `fitHome`，zoom 3.2 | **33** | 0 | 33 个省级代表全部挂载，允许重叠 |
| 省级 | 河北附近，zoom 7.2 | **23** | 0 | 按城市代表铺开，区域参考有明确标签 |
| 城市 | 沧州，zoom 12.2 | **1** | **3** | 菜品与 3 条公开打卡同屏；打卡不自动错开 |
| 街区 | 沧州交通学院附近，zoom 15.5 | 0 | **3** | 城市级打卡仍按城市中心显示，并标注“大致位置” |

### 3.2 同坐标混合选择（沧州真实数据）

点开沧州菜品图卡，面板实际文本：

```text
驴肉火烧
沧州 · 区域参考
所属省份代表菜 · 区域参考
所属省份「河北省」代表菜，仅作区域参考；本城专属代表菜待核，不作为本城唯一发源地。
同一位置还有 3 条公开打卡；标记保持原位，左右滑动或点击切换：
波喔博
波喔博 · 重庆火锅
波喔博 · 蜜汁叉烧
```

点第一条打卡后，面板显示作者、时间、大致位置、正文、关联帖子按钮，并反向列出同位置菜品：

```text
用户打卡
波喔博 · 2 小时前
大致位置 · 城市级（不是门店坐标）
沧州 · 沧州交通学院第一食堂临榆炸鸡腿
好吃
这条打卡没有公开精确坐标，地图只显示到城市中心。
同一位置还有 2 张打卡照片。标记保持原位、不自动错开，左右滑动或点击切换。
同一位置还有 1 道城市代表菜；图片标记保持原位，点选查看：
驴肉火烧
```

这解决了“同一坐标只显示一条/上层图卡把下层打卡完全挡住”的问题；标记本身仍不移动。

### 3.3 县级市搜索

真机搜索“文昌”：

```text
城市：文昌 | 海南 · 1 道菜 | 查看城市
菜品：文昌鸡 | 海口/三亚/…/文昌/万宁/东方 | 菜品详情
```

县级市可搜索、可进入城市；文昌鸡覆盖海南多城，但每城 `markerId` 不同，不会互相覆盖；文昌详情写明区域参考/产地说明。

### 3.4 逆地理边界

线上实测：

| 坐标（WGS84） | 返回 |
| --- | --- |
| `38.3045, 116.8387` | 河北省 · 沧州市 · 运河区 · 西环中街街道，`cityAdcode=130900` |
| `38.56, 117.0` | 沧州市，`130900` |
| `38.75, 117.2` | 天津市，`120000` |
| `39.1, 117.2` | 天津市，`120000` |

实现：逆地理返回后，用 `server/data/china-city-polygons.json` 做 point-in-polygon 复核；不再只看 bbox，也不再因为“候选城市不止一个”就放过错误结果。

### 3.5 全量城市接口

对线上 `/api/map/catalog` 返回的 **735 个可搜索城市**逐个请求 `/api/map/cities/:id`：

```text
cities=735
badCount=0
```

### 3.6 真机性能与请求

在 `PEYM00` 真实 WebView 中重新加载并进入地图：

```text
页面 reload 到 idle：约 2.5 s
进入地图到出现可交互图卡：约 0.8 s
街区视野 DOM 节点：626（含地图/面板；整页 3,236）
5 次全国↔省↔市↔街切换：124–397 ms，平均约 225 ms
JS heap used：约 75 MB
```

- 5 次层级切换过程中，`/api/map/*` **新增请求 0 次**；目录只加载一次，缩放只更新图层。
- 该轮采样的菜品/打卡图片 `is-image-failed=0`，图片 `naturalWidth/naturalHeight` 均大于 0。
- 全国初始 `fitHome` 为 33 张；把地图中心移到东部并保持 zoom 4 时只剩视野内 24 张，这是正常视口裁剪，不是删数据。
- 以上是短时采样，不等于长时间内存泄漏或低端机 FPS 认证；正式上架前仍建议在 2–3 台低端机上做 30 分钟连续缩放测试。

### 3.7 打卡与社区双同步（隔离测试）

使用独立端口 `5199` + 独立 SQLite 文件与独立社区目录，不触碰生产打卡/社区数据；临时账号完成 **22/22** 项检查：

| 检查 | 结果 |
| --- | --- |
| 公开打卡创建并同步社区 | 201，帖子 `kind=美食打卡`、`checkinId` 正确 |
| 同 `clientId` 重复创建 | 200，`deduplicated=true`，不重复建帖 |
| 编辑打卡正文 | 200，社区帖子正文同步更新 |
| 改私密但未确认隐藏帖子 | 409 `linked_post_requires_hide` |
| 确认 `hidePost` 后改私密 | 200；公开地图不再返回，社区不再显示 |
| 删除未选帖子处理方式 | 400 |
| `post=keep` 删除打卡 | 200，打卡详情 404 |
| 先保存、后手动同步社区 | 201，帖子回链正确 |
| 再次手动同步 | 200，`already=true` |
| 私密打卡创建时同步 | 400，拒绝 |

结论：打卡写入、编辑、隐私、删除、社区帖子同步的既有链路可用；本次地图只读公开打卡，不会把私密记录带上公开地图。

### 3.8 线上目录

```text
dishTotal=109
mappedDishTotal=103
mappedRelationTotal=791
mappedCityTotal=734
unmappedDishTotal=6
coverage.total=732
coverage.covered=44
coverage.regional=688
coverage.pending=0
coverage.displayable=732
publicCheckinTotal=3
```

## 4. 数据与数据库迁移

### 4.1 数据库

**没有新增或修改数据库表，不需要 SQL 迁移。**

- 打卡表 `checkins` / `checkin_photos` 结构与 0.3.9 相同，沿用 `server/checkin-store.mjs` 幂等建表。
- 社区仍是 `data/community.json`；打卡与帖子通过 `checkinId/postId` 关联。
- 菜品、城市、覆盖台账仍是代码/JSON 数据，不写数据库。

### 4.2 数据文件

- `server/data/city-dish-coverage.json`：从 337 目标扩展到 **732** 城市；44 covered、688 regional、0 pending。
- `server/data/china-city-polygons.json`：新增市级边界多边形，仅用于逆地理复核；约 3.0 MB，懒加载，不进入首屏。
- `server/food-map.mjs`：新增唯一 `markerId`（`dishId@cityId`）；区域参考的 `coverageScope/coverageKind/coverageNote` 来自台账，不再硬编码 `city`。
- `server/geo.mjs`：逆地理 polygon guard；保留原 WGS84→GCJ-02 与 BigDataCloud 兜底。
- `scripts/build-city-coverage.mjs`：区域参考回退生成；`scope=all-city-level-units`。
- `scripts/check-city-coverage.mjs`：严格检查改为 732，区分 `covered/regional/pending`；当前严格通过，只警告 688 城为区域参考。

### 4.3 生产部署

```text
版本 4376533
构建 ✓
重启 ✓
健康检查 200
GitHub 已同步
线上地址 http://115.29.162.117/
```

## 5. 测试与验收命令

```bash
node scripts/build-city-coverage.mjs
node scripts/check-city-coverage.mjs --strict
node --check server/geo.mjs
node --check server/food-map.mjs
node --check server/map-api.mjs
```

严格检查当前结果：

```text
total=732
covered=44
regional=688
pending=0
displayable=732
coverageRate=6.01%
displayableRate=100.00%
errors=[]
```

隔离打卡测试启动方式（临时目录/临时库，不碰生产）：

```powershell
$env:PORT='5199'
$env:DB_PATH='.tmp/checkin-test.db'
node server/index.mjs
# 另一个终端
node .tmp/checkin-api-test.mjs
```

真机验证脚本（本地临时文件，不随仓库交付）：

- `.tmp/device-national.mjs`：全国 33 图
- `.tmp/device-shots.mjs`：全国/省/市/街四级截图
- `.tmp/device-mixed2.mjs`：沧州菜品+3 打卡同坐标切换
- `.tmp/all-cities.mjs`：735 城详情接口
- `.tmp/device-search2.mjs`：文昌县级市搜索
- `.tmp/checkin-api-test.mjs`：隔离打卡/社区/隐私 22 项
- `.tmp/perf-device.mjs`、`.tmp/network-device2.mjs`：真机性能与请求采样

## 6. 变更文件

### 服务端 / 数据 / 脚本

- `server/geo.mjs`
- `server/food-map.mjs`
- `server/data/city-dish-coverage.json`
- `server/data/china-city-polygons.json`（新增）
- `scripts/build-city-coverage.mjs`
- `scripts/check-city-coverage.mjs`

### Android

- `android-app/src/lib/map-engine.js`
- `android-app/src/pages/map.js`
- `android-app/src/styles/map.css`
- `android-app/src/config.js`
- `android-app/package.json`
- `android-app/android/app/build.gradle`
- `android-app/android/app/build/outputs/apk/debug/app-debug.apk`（构建产物，未提交 Git）

### 文档 / 截图

- `docs/NATIONAL-CITY-COVERAGE.md`
- `docs/ANDROID-APP-FOOD-MAP-API.md`
- `docs/MAP-UPGRADE-0.4.0-REPORT.md`（本文件）
- 真机截图：
  - `docs/device-0.4.0-national.png`
  - `docs/device-0.4.0-province-hebei.png`
  - `docs/device-0.4.0-city-cangzhou.png`
  - `docs/device-0.4.0-dish-mixed.png`
  - `docs/device-0.4.0-checkin-detail.png`
  - `docs/device-0.4.0-search-wenchang.png`

**未改**：网页画册、书签、登录、图鉴、社区、AI 推荐、AI 厨房、路由和全局 CSS。网页端 `npm run build` 已随生产部署通过。

## 7. 已知限制与未完成项

1. **688 城只是区域参考**，不是城市专属发源菜；后续仍需逐城核实，把 `regional` 转为 `covered`。
2. **全国 33 张图会自然重叠**：这是“每省一张 + 不动坐标”的必然结果；放大后即可区分。没有做聚合、自动避让或坐标改写。
3. **高德底图仍为内测接入，DataV GeoJSON 无审图号**；正式上架前必须替换为有审图号标准地图并取得底图授权。
4. **台湾未进入底表**：没有可靠城市/菜品数据，不伪造。
5. **图片版权**：区域菜图片来自公开图片搜索，商用前需逐张确认授权。
6. **打卡 API 回归**：已在隔离库完成 22 项写入/编辑/隐私/删除/社区同步测试；没有对生产打卡做增删改，线上只读验证了公开打卡上图与同坐标切换。
7. **APK 是 debug 包**，未走正式签名和线上更新器；正式发布需另行签名并走 `publish-app.mjs`。