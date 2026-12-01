# 全国城市代表菜覆盖（严格唯一归属）

最后更新：2026-12-01

## 结论

| 口径 | 数量 | 说明 |
| --- | ---: | --- |
| 目标城市 | 732 | 4 个直辖市 + 333 个地级行政区 + 393 个县级市 + 港澳 2 个特别行政区 |
| 有本城唯一代表菜 | **44** | 只接受 `status=covered` 且 `coverageKind=city` |
| 没有可靠本城数据、保持空白 | **688** | 不再用所属地级市/省份 fallback 填充 |
| 城市代表关系 | **103** | 每道菜只出现一次 |
| 唯一菜品 | **103** | 去重后进入地图的菜品 |
| 历史县级/特别锚点 | 2 | 绩溪、顺德；不计入 732 覆盖率 |
| 普通菜品图鉴 | 109 | 全部保留；未被地图去重删除 |

> 这是严格模式：**没有可靠本城来源就留白**。完整 44 城名单和 688 个空白城市名单见 [STRICT-CITY-REPRESENTATIVES.md](./STRICT-CITY-REPRESENTATIVES.md)。

## 去重规则

1. 地图只接收 `status=covered` 且 `coverageKind=city` 的本城专属记录；`regional` / `prefecture` / `province` 不再作为任何城市的代表菜。
2. 用 `dishId + NFKC 归一化菜名 + app aliases` 做全国唯一性校验；同名、别名、全半角/空格/标点不同写法都算同一道菜。
3. 每个菜品身份只保留一个最有可靠依据的城市归属；同一道菜不能因关联多个城市而重复展示。
4. 城市没有可靠本城记录时保持空白，不借用其他城市菜品，也不虚构发源地。
5. 去重只影响地图代表展示；图鉴、详情、搜索、分类仍保留全部 109 道菜。

### 去重前 / 后

| 指标 | 去重前 | 严格模式 |
| --- | ---: | ---: |
| 地图城市关联条目 | 789 | **103** |
| 被移除的区域 fallback 关联 | — | **686** |
| 目标城市可展示代表菜 | 732（含区域参考） | **44** |
| 目标城市空白 | 0 | **688** |
| 重复菜品身份冲突 | 0（严格候选内部） | **0** |

## 地图展示

- 全国、省级、城市、街道四个层级都保留同一批严格代表菜；缩放只改变视觉堆叠和视野，不删除记录。
- 屏幕上相近的图卡会叠成一叠，并以图片上的数量徽标提示；点击后展开该视觉堆叠中的菜品/打卡选择面板。
- 视觉偏移只作用于图片容器的 CSS transform，原始 `LatLng`、数据库坐标和图鉴坐标不变；放大后按原始坐标恢复。
- 街道层级不再做视觉偏移；同一坐标的多条记录保持重叠，通过数量徽标和选择面板访问。
- 城市级代表菜的坐标仍是城市中心，详情明确写“城市代表菜 / 不是餐厅坐标”，不伪装成街道精度。

## API

- `GET /api/map/catalog`：`meta.coverage` 现在包含 `total=732`、`filled=44`、`blank=688`、`regional=0`、`uniqueDishTotal=103`、`representativeRelations=103`、`legacyExtras=2`。
- `GET /api/map/coverage`：`stats` 使用同一严格口径；`GET /api/map/coverage?include=cities&status=blank` 返回空白城市及 `pendingReason`。
- `GET /api/map/coverage?include=cities&status=filled` 返回有本城代表菜的城市。
- 旧的 `status=covered|regional|pending` 查询不再匹配，请改用 `filled|blank`。

## 校验

```bash
node scripts/check-city-representatives.mjs
node scripts/report-city-representatives.mjs
```

校验会检查：

- 同一 `dishId` 是否出现多次；
- NFKC 菜名 + aliases 是否跨城市冲突；
- 每条地图记录的 `coord` 是否仍等于原城市锚点；
- `filled + blank = 732`、代表关系数、唯一菜品数；
- 进入地图的 `coverageKind` 是否全部为 `city`。

## 数据与限制

- 覆盖台账：`server/data/city-dish-coverage.json`（保留 732 条原始台账，作为来源记录；地图读取时严格过滤）。
- 城市底表：`server/data/china-city-universe.json`。
- 空白的 688 城不是“没有美食”，而是当前没有通过可靠来源核实的本城专属代表菜；后续应逐城补证，不应重新用 fallback 填满。
- 部分图片来自公开图片搜索；商用前需逐张确认授权。
- 高德栅格瓦片目前为内测接入，DataV GeoJSON 未附审图号；正式上架前必须替换为正式授权、有审图号的标准底图。
- 台湾当前缺少可靠底表和菜品数据，不伪造。