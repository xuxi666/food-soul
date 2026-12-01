import fs from 'node:fs';
import path from 'node:path';
import { STRICT_COVERAGE, STRICT_REPRESENTATIVES, mapCatalog } from '../server/food-map.mjs';

const coverage = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'server/data/city-dish-coverage.json'), 'utf8')
);
const catalog = mapCatalog();
const dishByCity = new Map();
for (const dish of catalog.dishes) {
  const list = dishByCity.get(dish.cityId) || [];
  list.push(dish);
  dishByCity.set(dish.cityId, list);
}
const targetCityIds = new Set(
  coverage.cities.map((entry) => entry.legacyCityId || `c${entry.adcode}`)
);
const entries = coverage.cities.slice().sort((a, b) => {
  const province = String(a.provinceAdcode).localeCompare(String(b.provinceAdcode));
  return province || String(a.adcode).localeCompare(String(b.adcode));
});

const filled = [];
const blankByProvince = new Map();
for (const entry of entries) {
  const cityId = entry.legacyCityId || `c${entry.adcode}`;
  const dishes = dishByCity.get(cityId) || [];
  if (dishes.length) {
    filled.push({ ...entry, cityId, dishes });
  } else {
    const key = `${entry.provinceAdcode}|${entry.provinceName}`;
    const group = blankByProvince.get(key) || { provinceName: entry.provinceName, cities: [] };
    group.cities.push(entry.name);
    blankByProvince.set(key, group);
  }
}

const extras = catalog.dishes.filter((dish) => !targetCityIds.has(dish.cityId));
const lines = [];
lines.push('# 严格城市代表菜清单（732 城口径）');
lines.push('');
lines.push(`生成时间：2026-12-01`);
lines.push('');
lines.push('## 结论');
lines.push('');
lines.push(`- 目标城市：${STRICT_COVERAGE.total}`);
lines.push(`- 有本城唯一代表菜：${STRICT_COVERAGE.filled} 城`);
lines.push(`- 没有可靠本城数据、保持空白：${STRICT_COVERAGE.blank} 城`);
lines.push(`- 城市代表关系：${STRICT_COVERAGE.representativeRelations} 条`);
lines.push(`- 去重后唯一菜品：${STRICT_COVERAGE.uniqueDishTotal} 道`);
lines.push(`- 历史县级/特别锚点（不计入 732）：${STRICT_COVERAGE.legacyExtras} 个`);
lines.push(`- 严格候选身份冲突：${STRICT_COVERAGE.duplicateDishConflicts}`);
lines.push('');
lines.push('> 去重前地图有 789 条城市关联、103 道唯一菜；其中 688 个目标城市使用所属地级市/省份 fallback，产生了同一道菜跨城市重复出现。严格模式移除了 686 条 fallback 关联，只保留本城专属记录；菜品图鉴的 109 道菜全部保留，没有被删除。');
lines.push('');
lines.push('## 去重规则');
lines.push('');
lines.push('1. 只接受 `status=covered` 且 `coverageKind=city` 的城市专属记录；所属地级市/省份代表菜不再冒充本城代表菜。');
lines.push('2. 以 `dishId + NFKC 归一化菜名 + app aliases` 做全国唯一性分组；同一道菜（含同名异写、别名）只能有一个城市归属。');
lines.push('3. 每条代表记录必须有图、有城市锚点；城市锚点仍使用原城市中心坐标。');
lines.push('4. 没有通过校验的城市保持空白，不借用其他城市菜品，不虚构发源地。');
lines.push('5. 普通菜品图鉴、详情、搜索、分类完整保留；去重只影响地图代表展示，不删图鉴。');
lines.push('');
lines.push('## 44 个有本城代表菜的目标城市');
lines.push('');
lines.push('| 省份 | 城市 | 代表菜 |');
lines.push('| --- | --- | --- |');
for (const item of filled) {
  lines.push(`| ${item.provinceName} | ${item.name} | ${item.dishes.map((dish) => dish.name).join('、')} |`);
}
lines.push('');
lines.push('## 688 个空白目标城市（无可靠本城数据）');
lines.push('');
lines.push('这些城市不是“没有美食”，而是当前没有通过可靠来源核实的本城专属代表菜；严格模式选择留白，不用区域 fallback 填充。');
lines.push('');
for (const group of blankByProvince.values()) {
  lines.push(`- **${group.provinceName}**（${group.cities.length}）：${group.cities.join('、')}`);
}
lines.push('');
if (extras.length) {
  lines.push('## 732 口径之外保留的历史锚点');
  lines.push('');
  lines.push('这些是旧地图/旧链接使用的明确城市或县级锚点，仍保留，不计入 732 目标城市覆盖率：');
  lines.push('');
  for (const dish of extras) {
    lines.push(`- ${dish.name} → ${dish.cityName}（${dish.dishId}）`);
  }
  lines.push('');
}
fs.writeFileSync(path.join(process.cwd(), 'docs/STRICT-CITY-REPRESENTATIVES.md'), `${lines.join('\n')}\n`);
console.log(
  JSON.stringify(
    {
      filled: filled.length,
      blank: [...blankByProvince.values()].reduce((sum, group) => sum + group.cities.length, 0),
      extras: extras.length,
      file: 'docs/STRICT-CITY-REPRESENTATIVES.md'
    },
    null,
    2
  )
);