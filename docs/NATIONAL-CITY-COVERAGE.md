# 食有灵 · 全国城市代表菜覆盖台账（第一阶段）

> 核心口径：美食地图不是只展示中国著名美食城市，而是让全国每一座城市都能在地图上找到自己的代表菜；但“有关联”和“有城市专属发源地”必须分开标注。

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
| 已有关联菜品 | **337 / 337（100%）** |
| 城市专属菜 `scope=city` | **23** |
| 同省区域代表菜 `scope=region` | **314** |
| 菜品关联条目 | 394 |
| 缺图 | 0 |
| 坐标非法 | 0 |
| 区域来源待版权/人工复核 | 314 |

**这不是“337 座城市都找到了独有发源菜”。**  
其中 23 座城市使用已有图鉴中能明确对应城市/地域的菜；其余 314 座城市使用同省区域代表菜，并在数据与 UI 中标记为「区域代表菜 · 同省共享」，不冒充城市专属发源地。这是原始需求允许的降级口径，但不能把 314 条区域关联宣传成 314 道城市专属名菜。

### 城市专属（23 城）

北京、天津、上海、南京、苏州、扬州、杭州、宁波、合肥、黄山、福州、厦门、济南、青岛、淄博、德州、长沙、湘潭、永州、湘西州、广州、重庆、成都。

### 省级区域代表菜（22 道新增/复用）

北京烤鸭、天津煎饼馃子、驴肉火烧、刀削面、手把肉、老边饺子、延吉冷面、锅包肉、南昌拌粉、河南烩面、热干面、桂林米粉、文昌鸡、酸汤鱼、过桥米线、糌粑、肉夹馍、兰州牛肉面、酿皮、手抓羊肉、新疆大盘鸡、葡式蛋挞。

其中 22 道新增菜品已写入 `src/data/regional-dishes.js`，图片在 `public/dishes/`，图片搜索来源记录在 `server/data/regional-dish-sources.json`。新增菜品进入图鉴与地图详情，但覆盖台账仍按 `scope` 区分城市专属/区域共享。

## 3. 分省覆盖

| 省份 | 目标 | 城市专属 | 区域代表 |
| --- | ---: | ---: | ---: |
| 北京市 | 1 | 1 | 0 |
| 天津市 | 1 | 1 | 0 |
| 河北省 | 11 | 0 | 11 |
| 山西省 | 11 | 0 | 11 |
| 内蒙古自治区 | 12 | 0 | 12 |
| 辽宁省 | 14 | 0 | 14 |
| 吉林省 | 9 | 0 | 9 |
| 黑龙江省 | 13 | 0 | 13 |
| 上海市 | 1 | 1 | 0 |
| 江苏省 | 13 | 3 | 10 |
| 浙江省 | 11 | 2 | 9 |
| 安徽省 | 16 | 2 | 14 |
| 福建省 | 9 | 2 | 7 |
| 江西省 | 11 | 0 | 11 |
| 山东省 | 16 | 4 | 12 |
| 河南省 | 17 | 0 | 17 |
| 湖北省 | 13 | 0 | 13 |
| 湖南省 | 14 | 4 | 10 |
| 广东省 | 21 | 1 | 20 |
| 广西壮族自治区 | 14 | 0 | 14 |
| 海南省 | 4 | 0 | 4 |
| 重庆市 | 1 | 1 | 0 |
| 四川省 | 21 | 1 | 20 |
| 贵州省 | 9 | 0 | 9 |
| 云南省 | 16 | 0 | 16 |
| 西藏自治区 | 7 | 0 | 7 |
| 陕西省 | 10 | 0 | 10 |
| 甘肃省 | 14 | 0 | 14 |
| 青海省 | 8 | 0 | 8 |
| 宁夏回族自治区 | 5 | 0 | 5 |
| 新疆维吾尔自治区 | 14 | 0 | 14 |
| **合计** | **337** | **23** | **314** |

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
  "status": "covered",
  "coverageKind": "region",
  "dishes": [
    {
      "dishId": "hebei-lvrou",
      "name": "驴肉火烧",
      "image": "/dishes/hebei-lvrou.jpg",
      "imageExists": true,
      "scope": "region",
      "confidence": "medium",
      "source": { "type": "public-image-search", "ref": "https://img0.baidu.com/...", "title": "..." },
      "reviewStatus": "regional-source",
      "appliesToNote": "只代表该省/区域饮食特色，不宣称是该城市唯一发源地。"
    }
  ],
  "pendingReason": ""
}
```

- `scope=city`：有明确城市归属的菜；`confidence=high`。
- `scope=region`：同省区域代表菜；`confidence=medium`，`reviewStatus=regional-source`，正式商用前需复核版权与菜品一致性。
- `center` 是 GCJ-02 城市中心，仅用于地图锚点；不是餐厅坐标、不是用户 GPS。
- `status` 当前全部为 `covered`；没有任何城市用假坐标、假菜名填充。

## 5. 地图与 API 接入

### 地图

`android-app/src/lib/map-engine.js` 现在从 `/api/map/catalog` 接收全部 337 个地级市（另加历史城市/特别行政区），每个城市至少一条菜品关联：

- 每个城市使用自己的 `coord` 生成独立图片卡，不再把城市堆到省会；
- 同城多菜仍按轮转分配第 1/2/3 张，避免只显示省会；
- 省级视角预算：`>=6.4` 每城 4 张、总计 64；`>=7.2` 每城 6 张、总计 84；`>=8.4` 每城 9 张、总计 96；
- `region` 菜品在预览弹层标记「区域代表菜 · 同省共享」，详情按钮使用真实 `dishId`；
- 城市面板/打卡/定位/筛选逻辑保持不变。

### API

- `GET /api/map/catalog`：完整地图目录，`meta.coverage` 包含 337 覆盖统计。
- `GET /api/map/coverage`：覆盖汇总（meta、stats、byProvince、legacyExtras）。
- `GET /api/map/coverage?include=cities&kind=region&limit=50`：按覆盖类型/省份分页查看城市。

## 6. 验收命令

```bash
node scripts/build-city-coverage.mjs
node scripts/check-city-coverage.mjs
```

严格模式会阻断有 `pending` 或图片/坐标/统计不一致的台账：

```bash
node scripts/check-city-coverage.mjs --strict
```

当前检查结果：`total=337, covered=337, pending=0, coverageRate=100%, missingImage=0, invalidCoord=0`，且 394 条关联全部有图片与来源字段。

## 7. 已知风险与下一阶段

1. **区域代表不等于城市专属**：314 座城市的“代表菜”是同省共享，不能用于“某菜发源于某市”的表述。
2. **图片版权**：新增 22 张图来自公开图片搜索，`server/data/regional-dish-sources.json` 保留图片 URL 与页面标题；商用前需逐张确认授权，必要时替换为自有拍摄或授权图库。
3. **底图授权**：DataV GeoJSON 未附审图号，高德栅格瓦片当前为内测接入；正式上架前必须替换有审图号标准地图并取得底图授权。
4. **县级市 393 个尚未覆盖**：已保留在底表，下一阶段按同一台账结构扩展。
5. **区域菜分布**：例如驴肉火烧覆盖河北 11 市、老边饺子覆盖辽宁 14 市，这是“省级代表”策略，不是每市都有独有发源菜。若产品必须“一城一独有菜”，需要继续做城市级资料采集与人工审核，不能靠代码自动生成。
6. **来源与审核**：当前 `pendingReview=314` 表示区域来源待版权/一致性复核；在完成复核前，不应对外宣称“全国城市代表菜已全部权威认证”。

## 8. 相关文件

- `server/data/china-city-universe.json`：732 条城市底表
- `server/data/city-dish-coverage.json`：337 条覆盖台账
- `server/data/regional-dish-sources.json`：22 道新增区域菜图片来源
- `src/data/regional-dishes.js`：22 道新增区域菜元数据
- `server/food-map.mjs`：目录、城市、菜品、覆盖统计
- `server/map-coverage.mjs`：覆盖查询模块
- `server/map-api.mjs`：`/api/map/coverage`
- `scripts/build-city-coverage.mjs`：台账生成
- `scripts/check-city-coverage.mjs`：台账验收
- `android-app/src/lib/map-engine.js`：337 城图片卡布局
- `android-app/src/pages/map.js`：区域代表标记与详情链接