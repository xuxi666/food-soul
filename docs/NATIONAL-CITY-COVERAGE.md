# 食有灵 · 全国城市代表菜覆盖台账（第二阶段）

> 核心口径：地图优先展示能明确对应到本城市的城市专属菜；没有本城专属来源时，允许使用所属地级市/所属省份代表菜作为**明确标注的区域参考**，但绝不算作本城专属，也不虚构发源地。

## 1. 本阶段范围

| 口径 | 数量 | 说明 |
| --- | ---: | --- |
| 全国城市底表 | 732 | DataV 行政区划目录 |
| 4 个直辖市 | 4 | 北京、天津、上海、重庆 |
| 333 个地级行政区 | 333 | 地级市、地区、盟、自治州 |
| 393 个县级市 | 393 | 省直辖县级市、县级市 |
| 香港、澳门 | 2 | `level=special`，单独进入台账 |
| **本阶段目标** | **732** | 全部城市级单位进入台账 |
| 台湾 | — | 当前底表和可靠菜品数据均缺失，不伪造 |

覆盖台账：`server/data/city-dish-coverage.json`  
城市底表：`server/data/china-city-universe.json`  
底表元数据：`server/data/china-city-universe.meta.json`

## 2. 当前结果（必须如实阅读）

| 指标 | 数值 |
| --- | ---: |
| 台账城市 | 732 |
| 有城市专属代表菜 `status=covered` | **44（6.01%）** |
| 使用所属地级市/省代表菜 `status=regional` | **688** |
| 完全无来源 `status=pending` | **0** |
| 地图可展示 `displayable` | **732 / 732（100%）** |
| 菜品关联条目 | 789 |
| 缺图 | 0 |
| 坐标非法 | 0 |

**这不是“732 座城市都找到了自己的专属发源菜”。**

- 44 座城市有可核实的城市专属菜，详情标注“城市代表菜”。
- 688 座城市没有本城专属来源，地图显示所属地级市或所属省份的代表菜，详情明确标注“所属地级市/省份代表菜 · 区域参考”，并在 `pendingReason` 写明本城专属菜待补。
- 区域参考菜不是随机分配：县级市优先用所属地级市的代表菜，地级市/直辖市优先用所属省份的代表菜；仍保留真实菜品、真实图片和真实城市锚点。

### 44 座有城市专属代表菜的城市

北京、天津、保定、大同、呼伦贝尔、沈阳、延边州、哈尔滨、上海、南京、苏州、扬州、杭州、宁波、合肥、黄山、福州、厦门、南昌、济南、青岛、淄博、德州、郑州、武汉、长沙、湘潭、永州、湘西州、广州、桂林、重庆、成都、黔东南州、红河州、拉萨、西安、兰州、西宁、银川、塔城地区、文昌、香港、澳门。

其中文昌鸡以文昌市为城市锚点，但海南多地共有，`placeNote` 已写明不宣称唯一发源地。

## 3. 分省覆盖

| 省份 | 城市数 | 城市专属 | 区域参考 | 待补 |
| --- | ---: | ---: | ---: | ---: |
| 北京市 | 1 | 1 | 0 | 0 |
| 天津市 | 1 | 1 | 0 | 0 |
| 河北省 | 32 | 1 | 31 | 0 |
| 山西省 | 22 | 1 | 21 | 0 |
| 内蒙古自治区 | 23 | 1 | 22 | 0 |
| 辽宁省 | 30 | 1 | 29 | 0 |
| 吉林省 | 29 | 1 | 28 | 0 |
| 黑龙江省 | 34 | 1 | 33 | 0 |
| 上海市 | 1 | 1 | 0 | 0 |
| 江苏省 | 34 | 3 | 31 | 0 |
| 浙江省 | 31 | 2 | 29 | 0 |
| 安徽省 | 25 | 2 | 23 | 0 |
| 福建省 | 20 | 2 | 18 | 0 |
| 江西省 | 23 | 1 | 22 | 0 |
| 山东省 | 42 | 4 | 38 | 0 |
| 河南省 | 38 | 1 | 37 | 0 |
| 湖北省 | 39 | 1 | 38 | 0 |
| 湖南省 | 33 | 4 | 29 | 0 |
| 广东省 | 41 | 1 | 40 | 0 |
| 广西壮族自治区 | 24 | 1 | 23 | 0 |
| 海南省 | 9 | 1 | 8 | 0 |
| 重庆市 | 1 | 1 | 0 | 0 |
| 四川省 | 40 | 1 | 39 | 0 |
| 贵州省 | 19 | 1 | 18 | 0 |
| 云南省 | 34 | 1 | 33 | 0 |
| 西藏自治区 | 7 | 1 | 6 | 0 |
| 陕西省 | 17 | 1 | 16 | 0 |
| 甘肃省 | 19 | 1 | 18 | 0 |
| 青海省 | 13 | 1 | 12 | 0 |
| 宁夏回族自治区 | 7 | 1 | 6 | 0 |
| 新疆维吾尔自治区 | 41 | 1 | 40 | 0 |
| 香港特别行政区 | 1 | 1 | 0 | 0 |
| 澳门特别行政区 | 1 | 1 | 0 | 0 |
| **合计** | **732** | **44** | **688** | **0** |

## 4. 台账字段

每个城市记录包含：

```json
{
  "adcode": "654201",
  "name": "塔城市",
  "level": "county-city",
  "provinceAdcode": "650000",
  "provinceName": "新疆维吾尔自治区",
  "parentAdcode": "654200",
  "parentName": "塔城地区",
  "center": [82.983988, 46.746281],
  "status": "regional",
  "coverageKind": "prefecture",
  "dishes": [
    {
      "dishId": "xinjiang-dapanji",
      "name": "新疆大盘鸡",
      "scope": "prefecture",
      "image": "/dishes/xinjiang-dapanji.jpg",
      "source": {
        "type": "regional-fallback",
        "fallbackFromAdcode": "654200",
        "fallbackFromName": "塔城地区",
        "placeNote": "所属地级市「塔城地区」代表菜，仅作区域参考；本城专属代表菜待核，不作为本城唯一发源地。"
      }
    }
  ],
  "pendingReason": "所属地级市「塔城地区」代表菜，仅作区域参考……覆盖台账将本城标为待补，不把区域代表菜算作本城专属。"
}
```

状态含义：

- `status=covered`：至少一道可核实的城市专属菜，`coverageKind=city`。
- `status=regional`：没有本城专属菜，用所属地级市（`coverageKind=prefecture`）或所属省份（`coverageKind=province`）代表菜作为区域参考。
- `status=pending`：连区域参考都没有，`dishes=[]`、`coverageKind=none`。
- `center` 是 GCJ-02 城市中心，仅用于地图锚点；不是餐厅坐标，不是用户 GPS。
- 区域参考菜只改变“展示来源”，不修改城市坐标、不复制出假菜、不伪造发源地。

## 5. 地图与 API 接入

### 地图

`android-app/src/lib/map-engine.js` 从 `/api/map/catalog` 接收全部 735 个可搜索城市（732 台账城市 + 历史城市/特别行政区补充）：

- **全国视角**：33 个省级代表各一张图，允许自然重叠，不聚合、不偏移、不删除；图下文字收起，点击图片看详情，放大后按真实坐标重新铺开。
- **省级视角**：每个城市一张城市代表图；区域参考图会被明确标注，不冒充本城专属。
- **城市/街区视角**：当前视野内全部记录按真实经纬度显示；城市代表菜仍在城市中心，不伪造餐厅坐标。
- **同坐标**：多张图卡自然重叠；点开后用横向滑动列表切换，列表只切换详情，不移动地图标记。
- **用户打卡**：全国/省级隐藏，城市/街区按打卡真实坐标显示；城市级打卡标“大致位置”，精确打卡标“用户确认的精确位置”。

### API

- `GET /api/map/catalog`：完整地图目录；`meta.coverage` 包含 732/44/688 统计，`meta.mappedRelationTotal` 为图片关联条目数。
- `GET /api/map/coverage`：覆盖汇总（meta、stats、byProvince、legacyExtras）。
- `GET /api/map/coverage?include=cities&status=regional&limit=50`：查看使用区域参考的城市。
- `GET /api/map/coverage?include=cities&kind=city&limit=50`：查看有城市专属菜的城市。
- `GET /api/map/reverse?lat=&lng=`：WGS84 逆地理；返回河北省沧州市时使用 `cityAdcode=130900`，不落天津市。

## 6. 验收命令

```bash
node scripts/build-city-coverage.mjs
node scripts/check-city-coverage.mjs --strict
```

当前严格检查结果：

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
errors=[]
```

严格模式只会对 `pending>0` 失败；`regional` 会打印警告，提醒它不是城市专属覆盖。

## 7. 已知风险与下一阶段

1. **44 城专属覆盖仍然很低**：688 城只是“有区域参考图可看”，不是“找到了本城专属发源菜”。后续应优先按地级市/县级市逐个核实，把 `regional` 转成 `covered`。
2. **区域参考不是权威结论**：所属地级市/省代表菜只用于地图可读性；详情页必须保留“区域参考”标签，不能宣传为某城唯一发源地。
3. **图片版权**：部分区域菜图片来自公开图片搜索，`server/data/regional-dish-sources.json` 保留 URL 和页面标题；商用前逐张确认授权，必要时替换为自有拍摄或授权图库。
4. **底图授权**：高德栅格瓦片当前为内测接入，DataV GeoJSON 未附审图号；正式上架前必须替换有审图号标准地图并取得底图授权。
5. **台湾缺失**：底表无台湾城市，不能为了“全国 100%”虚构城市或菜品；应在后续接入权威行政区划与菜品来源后补。
6. **县级市精度**：县级市使用城市中心坐标，仅代表城市锚点；没有真实门店坐标就不假装街区级。

## 8. 相关文件

- `server/data/china-city-universe.json`：732 条城市底表
- `server/data/city-dish-coverage.json`：732 条覆盖台账
- `server/data/regional-dish-sources.json`：新增菜品图片来源
- `src/data/regional-dishes.js`：新增菜品元数据
- `server/food-map.mjs`：目录、城市、菜品、覆盖统计、`markerId`
- `server/map-coverage.mjs`：覆盖查询模块
- `server/map-api.mjs`：`/api/map/coverage`
- `scripts/build-city-coverage.mjs`：台账生成（含区域参考回退）
- `scripts/check-city-coverage.mjs`：台账验收
- `android-app/src/lib/map-engine.js`：渐进式图卡、唯一 markerId、同坐标不挪动
- `android-app/src/pages/map.js`：覆盖说明、区域参考标签、横向滑动详情