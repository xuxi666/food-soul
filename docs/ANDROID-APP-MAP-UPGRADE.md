# 食有灵 Android APP · 美食地图定位与交互升级

更新日期：2026-12-01
APP 版本：0.3.7（versionCode 12）
范围：只改 `android-app/` 与新增的后端地图接口；网页 `src/`、`public/`、`index.html`、`vite.config.js` 未改动。

## 1. 原来的问题与根因

### 1.1 沧州被识别成天津

旧版定位不是用设备 GPS 的行政区划结果，而是：

1. 取设备 WGS-84 坐标；
2. 在站内 **49 个城市中心点**里找直线距离最近的城市；
3. 站内城市表没有沧州，天津离得比其它站内城市近，于是显示天津。

这不是 IP 定位，也不是 GPS 坏，而是**缺少行政区划反查 + 城市表不完整**。沧州市区到天津市区约 100 km，最近点法在边界和空白城市上必然出错。

修复方式：

- 设备 GPS 坐标（WGS-84）先请求服务端逆地理；
- 逆地理返回省、市、区县、街道及 adcode；
- 用 adcode 优先匹配站内城市，名称只做兜底；
- 本地行政区 bbox 做防跨省校验；
- 沧州加入站内城市表（无已确认菜品，仍可定位/打卡）；
- 距离最近城市只保留为“附近推荐”，不再作为定位结果。

### 1.2 地图只有省界

旧实现是自绘 SVG 省级轮廓，不是可缩放地图：

- 没有地级市边界、区县边界、道路；
- 没有连续缩放；
- 卡片用屏幕坐标估算，容易和真实地理点错位；
- 菜品标记没有按真实城市坐标做聚合。

## 2. 新方案

### 2.1 渲染引擎

`android-app/src/lib/map-engine.js` 使用 **Leaflet 1.9.4**（0.3.6 起已移除 markercluster）：

- 底图：高德栅格瓦片（GCJ-02），`webrd0{1-4}.is.autonavi.com`，当前未配置正式 key，仅内测；
- 行政区：阿里云 DataV.GeoAtlas 省/地级市/区县 GeoJSON；
- 省界、地级市边界按缩放级别分层加载；
- 支持拖动、双指缩放、双击缩放、滚轮缩放、惯性、连续小数缩放；
- 城市/菜品/打卡/定位分为独立图层，视野变化时只重建必要图层；
- 城市与菜品图片标记使用 `loading="lazy"`；
- 缩放级别：`national < 5.4`、`regional 5.4–8.4`、`city 8.4–14`、`street >= 14`。

### 2.2 坐标系统

| 来源 | 坐标系 | 处理 |
|---|---|---|
| 设备 GPS（Capacitor Geolocation） | WGS-84 | 原样用于定位与精确打卡 |
| 站内打卡精确坐标 | WGS-84 | 数据库原样保留 |
| 高德底图 / DataV 行政区 | GCJ-02 | 显示坐标 |
| BigDataCloud 逆地理 | 输入 WGS-84 | 返回行政区名称 |

APP 内 `wgs84ToGcj02()` 把 GPS 坐标转换为 GCJ-02 后放到地图；打卡接口返回 `mapLat/mapLng`（GCJ-02），原始 `latitude/longitude` 不变。避免“地图上偏移几百米”的常见问题。

### 2.3 逆地理接口

新增：

```text
GET /api/map/reverse?lat=38.3045&lng=116.8387
```

返回：

```json
{
  "ok": true,
  "province": "河北省",
  "city": "沧州市",
  "district": "运河区",
  "street": "西环中街街道",
  "provinceAdcode": "130000",
  "cityAdcode": "130900",
  "districtAdcode": "130903",
  "coordinateSystem": "WGS84",
  "source": "BigDataCloud · GeoNames/OpenStreetMap",
  "degraded": false
}
```

- 服务端代理 BigDataCloud，APP 不直接暴露第三方请求；
- 5.5 s 超时、内存缓存（最多 600 条）；
- 用本地 `server/data/china-city-index.json` 的 393 个地级行政区 bbox 做防跨省校验；
- 服务不可用时只允许“单城市 bbox 兜底”，并在 APP 明确提示手动选择；
- 北京/天津/上海/重庆作为直辖市处理，`cityAdcode` 使用省级 adcode。

新增区县代理：

```text
GET /api/map/districts?adcode=130900
```

从 DataV 拉取 `{adcode}_full.json`，服务端缓存；APP 内置北京、天津、上海、重庆、沧州、廊坊的区县文件作离线兜底。

### 2.4 真实数据，不伪造

- 菜品仍来自现有数据库/图册：87 道，81 道有可靠城市归属，6 道通用菜不上图（清蒸鱼、红烧肉、番茄炒蛋、蛋黄酥、叫花鸡、蒜蓉豆苗）。
- 菜品位置是**城市/地区中心锚点**，页面明确写“地域代表菜品 · 不是餐厅坐标”；没有真实餐厅数据时不伪装餐馆。
- 沧州没有已确认归属的站内菜品，因此地图上没有假沧州菜；定位后显示位置卡、可手动选沧州、可打卡。
- 城市表新增沧州（`adcode=130900`），当前 50 城 / 81 道可定位菜。

### 2.5 交互

- 全国：省界、城市聚合、菜系/味型筛选、按分类着色、代表城市与数量；
- 省级（≥5.55；窄屏 ≥5.7）：不再用城市白条/图片聚合，直接显示独立菜品图卡；同城默认 3 张，6.4 级以上 4 张，7.2 级以上 9 张，8.4 级以上全部；当前视野内按城市分配，空间不足时用 `+N 道` 圆形徽标收口；
- 城市：菜品图片圆角卡（白边/阴影）按屏幕网格分散，同一城市多张卡不共享容器、不互相遮挡；点击单菜弹出预览卡，再进入现有菜品详情；
- 街区：区县边界、街道标签、底图道路/路名；无餐厅数据时只展示“地域代表菜品”；
- 定位：设备 GPS → 逆地理 → 地图移动到真实坐标 → 独立蓝色位置点/精度圈；沧州等无菜城市只显示位置卡；
- 权限拒绝/定位失败：明确提示，地图保持可浏览，并打开“省 → 市 → 区县”手动选择；
- 状态恢复：`sessionStorage` 记录中心点、缩放、筛选和选中城市，从菜品详情返回时恢复位置/缩放/筛选；
- 选中菜品有品牌色描边；卡片尺寸有上限；图片懒加载。

### 2.6 省级·城市视角独立菜品图卡（0.3.2）

截图对应的缩放约 **6.27（省级 · 城市视角）**。旧实现把同城菜品挂在同一个 markercluster 里，省级先显示白色城市条，要到 7.4 级才散开；这次把“白条/多图同框”去掉：

- **起始层级**：`dishMinZoom()` 按地图可视宽度返回 5.55（≥360px）或 5.7（窄屏），不再用固定 7.4；到这一级城市聚合层立即让位给菜品图卡层；
- **独立图卡**：每个菜品一个 `L.marker` + `L.divIcon`，46px 图片、白边、圆角、柔和阴影，各自悬浮，绝不放在同一个横向白条容器里；
- **屏幕避让**：同城菜共用城市坐标，不能用改经纬度“散开”。改为在 `layoutDishMarkers()` 里把城市锚点投影到屏幕，按 58×72px 碰撞矩形尝试 3×3 网格/环形候选偏移；偏移只写在 `--dish-dx/--dish-dy` CSS 变量上，`marker` 的真实经纬度、点击 id、详情路由都不变；
- **按缩放渐进**：5.55–6.4 每城 3 张、6.4–7.2 每城 4 张、7.2–8.4 每城 9 张、8.4+ 全部；另有全屏总量上限，防止低倍视图铺满；
- **空间不足**：某城图卡放不下且剩余 ≥2 张时，显示一个 `+N 道` 小圆徽标；点击打开“还有 N 道菜”列表，再选单菜。徽标不是多图白条；
- **图片路径**：原生包 `https://localhost` 读不到 `/dishes`，现在用 `mediaUrl()` 指向 API 域名，并通过现有 `data-fs-native`/CapacitorHttp 桥接加载；网页端仍走相对路径；
- **选中态**：点击图卡后品牌朱砂色描边 + 轻微放大；预览弹层仍复用 `openDishPreview`，点击“查看菜品详情”进入 `/dishes/:id`；
- **跟随地图**：`move/zoom/resize` 触发 `scheduleDishLayout()`，拖动/缩放结束后重新投影与避让；图卡外层的 Leaflet 位置始终由真实城市坐标驱动。

验收记录（模拟器 1080×2400，地图 stage 约 391×617）：

| 场景 | 结果 |
|---|---|
| 河北/济南附近，z=6.27 | 5 张独立图卡（济南 3、德州 1、淄博 1）+ `+4 道` 徽标；`overlaps=[]`，无城市白条 |
| 成都，z=11 | 6 张独立川菜图卡，全部图片加载成功，`overlaps=[]`；同城卡片在成都锚点周围网格分散 |
| 成都，z=6.27 | 3 张成都图卡 + 3 张重庆图卡 + 成都 `+3 道` 徽标；点徽标打开“成都 · 还有 3 道菜”列表 |
| 河北，z=5.4 | 菜品层隐藏（0 张图卡），城市聚合/城市图片小卡显示，符合全国/省级过渡 |
| 点击麻婆豆腐 | 预览弹层标题“麻婆豆腐”，详情按钮进入 `/dishes/mapo-tofu`；选中图卡 `border-color: rgb(185,65,50)` |
| 拖拽 0.08° 后 | 图卡锚点随地图平移，仍以真实城市投影为基准，偏移量不被写入菜品数据 |

截图：

- `docs/screenshots/app-dish-hebei-z627.png`
- `docs/screenshots/app-dish-east-z627.png`
- `docs/screenshots/app-dish-chengdu-z11.png`
- `docs/screenshots/app-dish-chengdu-z627.png`
- `docs/screenshots/app-dish-preview-chengdu.png`
- `docs/screenshots/app-dish-zoomout-54.png`

## 3. API 与数据库

### 新增接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/map/reverse` | WGS-84 → 省/市/区县/街道/adcode |
| GET | `/api/map/districts` | 区县 GeoJSON 代理与缓存 |

### 修改

- `server/map-api.mjs`：注册两个路由；打卡的 `mapLat/mapLng` 转为 GCJ-02，并加 `mapCoordSystem: "GCJ-02"`；原始 WGS 坐标不变。
- `server/food-map.mjs`：城市表加沧州（0 菜，带说明）；`cityPublic()` 增加 `adcode`/`note`；地图 meta 补充底图、逆地理、坐标说明。
- 未新增数据库表、未改现有表结构；不覆盖 `data/foodsoul.db`、`data/community.json`、`data/comments.json`。

## 4. 数据文件

- `android-app/public/map/china-cities.json`：393 个地级行政区边界（约 3.19 MB，构建时打进 APP）。
- `server/data/china-city-index.json`：393 个行政区的 adcode、名称、中心点、bbox（服务端防跨省校验）。
- `android-app/public/map/districts/*.json`：北京、天津、上海、重庆、沧州、廊坊区县离线兜底。
- `scripts/build-map-geo.mjs`：可复现生成脚本（访问 DataV，需网络）。

数据来源与限制：

- 底图：高德栅格瓦片，当前没有正式 key/授权，不能宣称已获商用授权；正式上架必须换成有授权的底图服务。
- 行政区：DataV.GeoAtlas，公开 GeoJSON 未附审图号，不是测绘级标准地图；正式上架需替换有审图号的标准地图并合规审核。
- 逆地理：BigDataCloud（GeoNames/OpenStreetMap），无需 key；需评估其可用性、隐私与商用条款，必要时换高德/腾讯 Web 服务并配置服务端 key。

## 5. 改动文件

新增：

- `android-app/src/lib/geo.js`
- `android-app/src/lib/map-engine.js`（整体替换）
- `server/geo.mjs`
- `server/data/china-city-index.json`
- `android-app/public/map/china-cities.json`
- `android-app/public/map/districts/*.json`
- `scripts/build-map-geo.mjs`
- `docs/ANDROID-APP-MAP-UPGRADE.md`

修改：

- `android-app/src/lib/api.js`
- `android-app/src/lib/location.js`
- `android-app/src/pages/map.js`
- `android-app/src/pages/checkin.js`
- `android-app/src/styles/map.css`
- `android-app/src/config.js`（0.3.2 / build 7）
- `android-app/package.json` / `package-lock.json`（Leaflet）
- `android-app/android/app/build.gradle`（versionCode 7 / 0.3.2）
- `server/map-api.mjs`
- `server/food-map.mjs`

未改动：网页 `src/`、`public/`、`index.html`、`vite.config.js`。

## 6. 测试记录

### 后端

```bash
curl "http://127.0.0.1:5199/api/map/reverse?lat=38.3045&lng=116.8387"
# 河北省 / 沧州市 / 运河区 / 西环中街街道；provinceAdcode=130000，cityAdcode=130900

curl "http://127.0.0.1:5199/api/map/reverse?lat=39.0842&lng=117.2008"
# 天津市 / 河西区；provinceAdcode=120000，cityAdcode=120000

curl "http://127.0.0.1:5199/api/map/districts?adcode=130900"
# 16 个区县要素
```

### 浏览器（Vite）

- 全国：34 省界、393 地级市边界、省标签、城市聚合正常；
- 河北 → 湘西：城市边界/区县边界 8 个、街道层级缩放 14 正常；
- 成都：6 道菜聚合，点开显示 6 道地域代表菜；
- 菜品详情返回：`/map` 恢复成都、zoom 11、选中城市；
- 沧州 GPS：卡片显示“河北省 · 沧州市 · 运河区 · 西环中街街道”，蓝色位置点 1 个；
- 天津 GPS：显示“天津市 · 河西区”；
- 拒绝权限：明确失败提示 + 省/市/区县选择器，地图仍可拖动。

### 真机与模拟器

设备与安装：

- 真机 `YX8PPF6LINPVPFAE`（PEYM00，Android），`adb install -r app-debug.apk` 覆盖安装，保留用户数据；
- 模拟器 `emulator-5554`（`foodsoul_test`），用于可复现的天津坐标测试；
- APK：`versionCode=7`、`versionName=0.3.2`。

实际结果：

| 场景 | 结果 |
|---|---|
| 真机 GPS（约 `38.38, 117.30`） | 逆地理为 **河北省 · 沧州市 · 黄骅市 · 骅西街道**，不是天津；精度约 20 m；蓝色位置点 1 个；zoom 13 |
| 模拟器天津（`adb emu geo fix 117.2008 39.0842`） | **天津市 · 河西区**；精度约 5 m；位置点 1 个；zoom 13 |
| 真机拒绝定位权限 | 不伪造位置点；显示“定位失败，请手动选择省、市、区县”；自动打开省/市/区县选择器；地图仍可浏览 |
| 手动选择 河北省 → 沧州市 → 运河区 | 卡片“河北省 · 沧州市 · 运河区”；无 GPS 圆点；16 个区县边界；fitBounds 到运河区（zoom 11.6） |
| 沧州城市面板 | 明确显示“0 道可定位菜品 · 0 条公开打卡”和“沧州暂无已确认城市归属的站内菜品”；没有伪造菜品标记 |
| 成都菜品聚合 | 1 个聚合、6 道菜、3 张图片全部加载；点开“成都 · 6 道地域代表菜” |
| 菜品详情返回 | 返回 `/map`，恢复成都、zoom 11、选中城市、川菜筛选 |
| 川菜筛选 + 返回 | 筛选按钮仍为“川菜”，sessionStorage 与地图视图一致 |
| 拖动（zoom 11） | 手指上滑后地图中心南移，zoom 保持 11；惯性由 Leaflet `inertia: true` 接管 |
| 双击（zoom 11） | 双击后 zoom 11 → 11.5；修复了高 zoom 下双击落点误触省级面、整张图跳回省级的问题 |
| 横屏（866×364） | 左侧筛选栏 226 px，地图 stage 520×281；中心与 zoom 保持，无溢出 |
| 打卡页使用当前位置 | 城市自动选中“沧州 · 河北”；定位框显示“已获取本次位置，按城市展示” |

真机系统限制了 `adb shell pm grant`，定位权限通过系统弹窗手动允许；没有使用 IP 定位。

截图（`docs/screenshots/`）：

- `app-national.png`、`app-province-hebei.png`、`app-city-cangzhou.png`、`app-street-cangzhou.png`
- `app-city-chengdu.png`、`app-filter-restored.png`、`app-return-restored.png`
- `app-cangzhou-located.png`（真机沧州 GPS）、`emulator-tianjin-located.png`（模拟器天津）
- `app-permission-denied.png`、`app-manual-cangzhou.png`、`app-cangzhou-city-panel.png`
- `app-landscape.png`（横屏）

### 生产部署与发布

- 后端接口已部署到 `http://115.29.162.117`（提交 `aaef070`），生产环境实测：
  - 沧州 WGS → 河北省/沧州市/运河区/西环中街街道；
  - 天津 WGS → 天津市/河西区；
  - 沧州区县接口 16 个要素。
- 生产逆地理第一次出现超时，原因是服务器 Node `fetch` 走不通 BigDataCloud 的 IPv6 路径；已改为强制 IPv4 的 `https.get`，部署后恢复。
- APP 0.3.2 已通过 `scripts/publish-app.mjs --upload` 发布：`/api/app/version` 返回 `versionCode=7`、`versionName=0.3.2`，APK `/api/app/download` 可下载；文件 `data/app-release/food-soul-0.3.2.apk`，6,572,390 B，SHA-256 `4965e7a9a34918ea18ca203518c30dd6019b40d8c556baafb5fc221129dd9a7b`。

## 7. 已知未完成/风险

1. **底图授权**：高德瓦片未配置正式 key，只能内测；这是上架前必须解决的合规项。
2. **标准地图审图号**：DataV 边界不是正式标准地图，不能直接用于公开发布。
3. **逆地理依赖**：BigDataCloud 是第三方公共服务，存在限流/不可用风险；失败时会降级并提示手动选择，但正式产品应换有 SLA 的服务。
4. **沧州继续留空**：沧州没有已确认的城市专属菜品；0.3.4 起不再用河北区域菜硬填，城市可以定位/打卡，但不会出现假沧州菜。
5. **餐厅级位置**：目前没有真实餐厅 POI 数据，街区层只显示地域代表菜品，不伪装餐馆。
6. **生产发布已完成**：后端 337 城覆盖数据与 APP 0.3.3（versionCode 8）均已上线；后续如只更新 APP 而回滚后端，会失去覆盖目录，APP 会回退到旧城市表并缺少 314 条区域代表关联。
7. **截图可读性**：截图已保存；本次已用多模态读图核对独立卡片、无共享白条，最终视觉验收仍建议人工打开确认。

## 8. 0.3.5 城市专属菜口径修正（2026-12-01）

- 覆盖口径从“50 城/81 菜”扩展到 **337 个直辖市/地级行政区**；县级市 393 个留在底表，下一阶段处理。
- **删除同省区域菜批量回填**：不再把一道菜复制到全省所有城市。只有能明确对应本城市的城市专属菜才计入 `covered`。
- 当前 **41 城**有城市专属代表菜（98 条城市—菜品关联），**296 城**没有可靠来源，按规则留空 `pending`，不硬填。
- 地图国家视角保留省份/城市覆盖；省级视角只为有菜的城市生成独立图片卡；空城市仍可定位、查看城市信息、打卡，但不显示菜品卡。
- 新增 18 条城市锚点映射（如保定—驴肉火烧、大同—刀削面、呼伦贝尔—手把肉、黔东南—酸汤鱼、红河—过桥米线、塔城—大盘鸡）；`placeNote` 明确写“城市锚点/代表之一”，不宣称唯一发源地。
- 生产接口：`/api/map/catalog` 返回 342 城（337 目标 + 5 个历史/特别行政区）、102 条已上图菜品；`/api/map/coverage` 返回 `covered=41`、`pending=296`、`coveredRegional=0`。
- APP **0.3.5 / versionCode 10** 已构建并上传；APK `data/app-release/food-soul-0.3.5.apk`，6,545,767 B，SHA-256 `f79ebc60fd67ec4cf9bf332f73fed6cb804e162dd65e9b8d7244a60cc0646d06`。
- 详细覆盖台账、分省统计、字段与验收命令见 [NATIONAL-CITY-COVERAGE.md](./NATIONAL-CITY-COVERAGE.md)。

## 9. 取消菜品聚合与自动位移（2026-12-01）

- 删除 `leaflet.markercluster` 城市聚合，地图不再出现「几城」圆形标记。
- 删除菜品预算、视野内隐藏、`+N 道` 溢出标记、环形避让和 `--dish-dx/--dish-dy` 屏幕偏移。
- 每道菜按 `/api/map/catalog` 的 `coord`（当前为城市中心 `coordSource=city-center`）直接创建独立 `L.marker`；缩放、拖动只由 Leaflet 原生投影重新定位。
- 同坐标菜品自然重叠；点击最上层图片后，预览面板会列出「同一坐标还有 N 道菜」，可继续切换，不改地图标记位置。
- 城市点击改由市界图层承担，不再用带「X 道」缩略图的城市聚合标记。
- 验收：102 个菜品标记在 z3.2–15 全部存在且坐标无偏移，聚合节点 0，拖动后经纬度不变。
- APP **0.3.6 / versionCode 11** 已构建并上传；APK `data/app-release/food-soul-0.3.6.apk`，6,532,151 B，SHA-256 `e1e19fe3600c3f7fa87f9939086ad9775e09bb8df75d231396e865747133cc55`。
- 截图：`docs/screenshots/app-dish-337-national.png`、`docs/screenshots/app-dish-337-z627-hebei.png`。

## 10. 用户打卡照片上地图（2026-12-01，0.3.7）

### 10.1 规则

- 打卡保存后，公开打卡的每张照片都成为**独立浮动地图标记**；一张打卡有 N 张照片就有 N 个 marker，不使用共享容器，也不合并成一张拼图。
- 标记位置只来自该打卡保存的坐标；**绝不从照片内容、文件名或 EXIF 推断地点**。
- 精确位置（`locationPrecision=exact`）使用保存的 WGS-84 坐标转 GCJ-02；没有精确坐标时使用城市中心（同样转 GCJ-02），标记角标明确写「大致位置」。
- 同一坐标的多张照片自然重叠，**不为避让而移动任何 marker**；点击最上层照片后，预览里列出同一坐标的其它照片，点选切换。
- 打卡标记与城市代表菜是两个独立图层，视觉上以「用户打卡 / 大致位置」角标和不同数据字段区分。
- 地图筛选「全部 / 城市代表菜 / 用户打卡」只切换图层可见性，不修改任何坐标或堆叠关系。

### 10.2 位置与隐私

- 打卡位置优先级：用户在地图上手动选点 / 用户编辑后的设备定位 > 城市级坐标；设备定位只是建议，不自动当作门店位置。
- 精确位置公开前必须再次确认；默认 GPS 结果按城市级展示。没有精确位置时明确写城市级「大致位置」。
- 地图选点：`android-app/src/lib/map-picker.js` 显示高德 GCJ-02 底图，用户必须真实点击地图才能确认；点击点由 GCJ-02 转回 WGS-84 保存。
- 选点后自动匹配站内城市并填写区县/街道，但用户可清空；切回「只记录到城市」时自动清空自动填充的街道标签，避免城市级打卡意外泄露街区。
- 打卡照片在上传前通过 canvas 重新编码，**强制移除 EXIF（含 GPS）**；小图也不走原图直传。解码失败时宁可让该照片上传失败，也不回退到带 EXIF 的原图。
- 私密打卡仍保留在个人足迹，但公开地图不显示 marker；作者直接打开 `?checkin=` 链接也只回到城市面板，不定位私密坐标。
- 关联社区帖子被删除后，公开地图立即隐藏该打卡；打卡本身和个人足迹不被删除。

### 10.3 社区同步

- 打卡可选择是否同步社区；同步帖子引用同一个 `checkinId` 和同一组照片，不创建第二份打卡或第二组照片。
- 地图 marker → 打卡详情 → 关联社区帖子；社区帖子 → `?checkin=` → 地图定位；两向路由已打通。
- 删除打卡可同时删除关联帖子；打卡改为私密时要求同时隐藏关联帖子；删除帖子后地图 marker 下线。创建接口用 `clientId` 幂等，重复提交返回同一条打卡，不重复照片/帖子。

### 10.4 验收记录

- 102 个城市代表菜 marker 不变；用户打卡 marker 独立创建，固定 46×46 图片、白边、圆角、阴影，外框 54×54。
- 本地点图：选择上海城区后城市自动变为 `shanghai`，保存 WGS 坐标，地图 marker 出现在 GCJ 对应位置。
- UI 全流程：登录 → 选城市/菜品 → 上传照片（带 GPS EXIF 测试图）→ 地图选点 → 发布 → 精确公开确认 → 详情页 → `?checkin=` 地图预览；上传文件 EXIF/GPS 为空。
- API 全流程：创建公开打卡返回 `mapLat/mapLng`、照片 1 张、社区帖子；相同 `clientId` 第二次返回 `deduplicated=true` 且 ID 相同；改私密 + `hidePost` 后公开列表消失；删除打卡后列表消失。
- 本地点图种子数据验证：3 个打卡 marker（2 张精确 + 1 张城市级）、私密/已删帖打卡不出现、筛选切换图层、同坐标列表可切换、帖子 → 地图定位 zoom 13。
- 截图：`docs/screenshots/app-map-checkin-markers.png`（北京王府井，打卡照片重叠与角标）。

### 10.5 发布

- APP **0.3.7 / versionCode 12** 已构建：`data/app-release/food-soul-0.3.7.apk`，6,541,045 B，SHA-256 `c43c9d4f105f541cd4da4ad19de350ab72bafdc600c8ec28c64b226d48920bd6`。
- 本次未改动生产数据；上线前仍需完成底图授权、标准地图审图号与生产后端部署验证。