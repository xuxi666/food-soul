# 食有灵 · 全国城市代表菜覆盖台账（第一阶段）

> 核心口径：美食地图不是只展示中国著名美食城市，而是尽量让每座城市找到可核实的代表菜；但**没有可靠城市专属来源的城市必须留空，不用同省区域菜硬填**。

## 1. 本阶段范围

| 口径 | 数量 | 说明 |
| --- | ---: | --- |
| 全国城市底表 | 732 | DataV 行政区划目录 |
| 4 个直辖市 | 4 | 北京、天津、上海、重庆 |
| 333 个地级行政区 | 333 | 地级市、地区、盟、自治州 |
| **第一阶段目标** | **337** | 4 + 333，全部进入覆盖台账 |
| 县级市 | 393 | 已进底表，下一阶段再做逐城菜品覆盖 |
| 香港、澳门 | 2 | 底表单列 `special`，不混入 337 分母 |
| 台湾 | — | 本阶段无可靠城市菜品数据，不伪造 |

覆盖台账：`server/data/city-dish-coverage.json`  
城市底表：`server/data/china-city-universe.json`  
底表元数据：`server/data/china-city-universe.meta.json`

## 2. 当前结果（必须如实阅读）

| 指标 | 数值 |
| --- | ---: |
| 337 目标城市 | 337 |
| 有城市专属代表菜 | **41 / 337（12.17%）** |
| 城市专属菜 `scope=city` | **41** |
| 没有可靠城市专属菜、留空 `pending` | **296** |
| 区域代表菜回填 `scope=region` | **0** |
| 菜品关联条目 | 98 |
| 缺图 | 0 |
| 坐标非法 | 0 |

**这不是“337 座城市都找到了自己的代表菜”。**  
当前只保留能明确对应到本城市的城市专属菜；296 座城市没有可靠来源，按规则留空。地图上这些城市仍然可以定位、查看城市信息、打卡，但**不会为了填满而复制同省其他城市的菜**。

### 已有城市专属代表菜的 41 城

北京、天津、保定、大同、呼伦贝尔、沈阳、延边州、哈尔滨、上海、南京、苏州、扬州、杭州、宁波、合肥、黄山、福州、厦门、南昌、济南、青岛、淄博、德州、郑州、武汉、长沙、湘潭、永州、湘西州、广州、桂林、重庆、成都、黔东南州、红河州、拉萨、西安、兰州、西宁、银川、塔城地区。

这些菜里，一部分是站内图鉴原有菜品，一部分是这次新增的区域菜；但每道菜只锚定一个城市，不再按省批量复制。

## 3. 分省覆盖

| 省份 | 目标 | 有城市专属菜 | 留空 |
| --- | ---: | ---: | ---: |
| 北京市 | 1 | 1 | 0 |
| 天津市 | 1 | 1 | 0 |
| 河北省 | 11 | 1 | 10 |
| 山西省 | 11 | 1 | 10 |
| 内蒙古自治区 | 12 | 1 | 11 |
| 辽宁省 | 14 | 1 | 13 |
| 吉林省 | 9 | 1 | 8 |
| 黑龙江省 | 13 | 1 | 12 |
| 上海市 | 1 | 1 | 0 |
| 江苏省 | 13 | 3 | 10 |
| 浙江省 | 11 | 2 | 9 |
| 安徽省 | 16 | 2 | 14 |
| 福建省 | 9 | 2 | 7 |
| 江西省 | 11 | 1 | 10 |
| 山东省 | 16 | 4 | 12 |
| 河南省 | 17 | 1 | 16 |
| 湖北省 | 13 | 1 | 12 |
| 湖南省 | 14 | 4 | 10 |
| 广东省 | 21 | 1 | 20 |
| 广西壮族自治区 | 14 | 1 | 13 |
| 海南省 | 4 | 0 | 4 |
| 重庆市 | 1 | 1 | 0 |
| 四川省 | 21 | 1 | 20 |
| 贵州省 | 9 | 1 | 8 |
| 云南省 | 16 | 1 | 15 |
| 西藏自治区 | 7 | 1 | 6 |
| 陕西省 | 10 | 1 | 9 |
| 甘肃省 | 14 | 1 | 13 |
| 青海省 | 8 | 1 | 7 |
| 宁夏回族自治区 | 5 | 1 | 4 |
| 新疆维吾尔自治区 | 14 | 1 | 13 |
| **合计** | **337** | **41** | **296** |

## 4. 台账字段

每个城市记录：

```json
{
  "adcode": "130100",
  "name": "石家庄市",
  "level": "prefecture",
  "provinceAdcode": "130000",
  "provinceName": "河北省",
  "parentAdcode": "130000",
  "parentName": "河北省",
  "center": [114.502461, 38.045474],
  "legacyCityId": "shijiazhuang",
  "status": "pending",
  "coverageKind": "none",
  "dishes": [],
  "pendingReason": "暂无可核实的城市专属代表菜；按规则留空，不用同省区域菜硬填。"
}
```

有菜的城市示例（保定）：

```json
{
  "status": "covered",
  "coverageKind": "city",
  "dishes": [
    {
      "dishId": "hebei-lvrou",
      "name": "驴肉火烧",
      "scope": "city",
      "source": {
        "type": "public-image-search",
        "ref": "https://img1.baidu.com/...",
        "placeNote": "保定、河间一带的驴肉火烧代表；以保定市为城市锚点，不宣称唯一发源地"
      }
    }
  ]
}
```

- `status=covered`：至少有一道可核实的城市专属菜。
- `status=pending`：没有可靠城市专属来源，`dishes=[]`，`coverageKind=none`。
- `center` 是 GCJ-02 城市中心，仅用于地图锚点；不是餐厅坐标、不是用户 GPS。
- 没有假坐标、假菜名、区域菜复制回填。

## 5. 地图与 API 接入

### 地图

`android-app/src/lib/map-engine.js` 从 `/api/map/catalog` 接收全部 337 个地级市（另加历史城市/特别行政区）：

- 有菜的城市按自己的 `coord` 生成独立图片卡；
- 没有菜的城市不生成菜品卡，但城市边界、城市面板、定位、打卡仍然可用；
- 城市专属菜 `scope=city`，详情按钮使用真实 `dishId`；
- 同城多菜继续轮转与屏幕避让；不再出现“一个省十几张同菜图卡”；
- 数据说明明确显示“有城市专属代表菜 41 / 337，296 城暂空”。

### API

- `GET /api/map/catalog`：完整地图目录，`meta.coverage` 包含 41/296 统计。
- `GET /api/map/coverage`：覆盖汇总（meta、stats、byProvince、legacyExtras）。
- `GET /api/map/coverage?include=cities&status=pending&limit=50`：查看待补城市。
- `GET /api/map/coverage?include=cities&kind=city&limit=50`：查看已有城市专属菜的城市。

## 6. 验收命令

```bash
node scripts/build-city-coverage.mjs
node scripts/check-city-coverage.mjs
```

当前非严格检查结果：

```text
total=337
covered=41
pending=296
coverageRate=12.17%
coveredCitySpecific=41
coveredRegional=0
dishAssociations=98
missingImage=0
invalidCoord=0
errors=[]
```

严格模式会因 296 个 `pending` 失败，这是预期结果：

```bash
node scripts/check-city-coverage.mjs --strict
```

## 7. 已知风险与下一阶段

1. **296 城仍未覆盖**：不是“全部完成”，而是按“没有代表菜就空着”的规则留下的真实缺口。
2. **41 城也不是全部经过权威认证**：部分菜的“城市锚点”是编辑判断，例如驴肉火烧锚定保定、刀削面锚定大同、手抓肉锚定呼伦贝尔；`placeNote` 已写明不宣称唯一发源地。
3. **图片版权**：新增区域菜图片来自公开图片搜索，`server/data/regional-dish-sources.json` 保留图片 URL 与页面标题；商用前需逐张确认授权，必要时替换为自有拍摄或授权图库。
4. **底图授权**：DataV GeoJSON 未附审图号，高德栅格瓦片当前为内测接入；正式上架前必须替换有审图号标准地图并取得底图授权。
5. **县级市 393 个尚未覆盖**：已保留在底表，下一阶段按同一台账结构扩展。
6. **来源与审核**：`pendingReason` 不是装饰字段，它明确告诉后续编辑“这里没有菜，不要用区域菜补”。

## 8. 相关文件

- `server/data/china-city-universe.json`：732 条城市底表
- `server/data/city-dish-coverage.json`：337 条覆盖台账
- `server/data/regional-dish-sources.json`：新增菜品图片来源
- `src/data/regional-dishes.js`：新增菜品元数据
- `server/food-map.mjs`：目录、城市、菜品、覆盖统计
- `server/map-coverage.mjs`：覆盖查询模块
- `server/map-api.mjs`：`/api/map/coverage`
- `scripts/build-city-coverage.mjs`：台账生成
- `scripts/check-city-coverage.mjs`：台账验收
- `android-app/src/lib/map-engine.js`：城市图片卡布局
- `android-app/src/pages/map.js`：覆盖说明与详情链接