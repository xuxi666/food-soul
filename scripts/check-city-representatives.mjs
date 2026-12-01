/**
 * 严格城市代表菜校验。
 *
 * 目标不是“把 732 城填满”，而是确认：
 * 1. 每个城市代表菜只属于一个城市；
 * 2. 同一道菜即使换了 dishId/写法/别名，也不能在城市间重复；
 * 3. 进入地图的坐标仍是原始城市锚点，没有因为堆叠或缩放被改写；
 * 4. 没有可靠本城来源的城市保持空白，而不是用区域 fallback 补齐。
 */
import fs from 'node:fs';
import path from 'node:path';
import { MAP_META, STRICT_COVERAGE, STRICT_REPRESENTATIVES, mapCatalog, CITIES } from '../server/food-map.mjs';
import { dishIdentityKeys } from '../server/dish-identity.mjs';

const coverage = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'server/data/city-dish-coverage.json'), 'utf8')
);
const catalog = mapCatalog();
const cityById = new Map(CITIES.map((city) => [city.id, city]));
const errors = [];
const warnings = [];

const dishIdCounts = new Map();
const canonicalOwners = new Map();
for (const dish of catalog.dishes) {
  dishIdCounts.set(dish.dishId, (dishIdCounts.get(dish.dishId) || 0) + 1);
  if (dish.coverageKind !== 'city') {
    errors.push(`${dish.dishId} coverageKind=${dish.coverageKind}，不是城市专属`);
  }
  if (!Array.isArray(dish.coord) || dish.coord.length < 2) {
    errors.push(`${dish.dishId} 缺少坐标`);
    continue;
  }
  const city = cityById.get(dish.cityId);
  if (!city || !Array.isArray(city.coord)) {
    errors.push(`${dish.dishId} 城市锚点不存在：${dish.cityId}`);
    continue;
  }
  if (Number(dish.coord[0]) !== Number(city.coord[0]) || Number(dish.coord[1]) !== Number(city.coord[1])) {
    errors.push(`${dish.dishId} 坐标被改动：${dish.coord} != ${city.coord}`);
  }
  for (const key of dishIdentityKeys(dish)) {
    const owners = canonicalOwners.get(key) || new Set();
    owners.add(dish.dishId);
    canonicalOwners.set(key, owners);
  }
}

for (const [dishId, count] of dishIdCounts) {
  if (count > 1) errors.push(`${dishId} 出现 ${count} 次`);
}
for (const [key, owners] of canonicalOwners) {
  if (owners.size > 1) errors.push(`菜名/别名身份冲突「${key}」：${[...owners].join(', ')}`);
}

const cityDishCounts = new Map();
for (const dish of catalog.dishes) {
  cityDishCounts.set(dish.cityId, (cityDishCounts.get(dish.cityId) || 0) + 1);
}
const filledCityIds = new Set(cityDishCounts.keys());
const blankTargetCities = coverage.cities.filter((entry) => {
  const cityId = entry.legacyCityId || `c${entry.adcode}`;
  return !filledCityIds.has(cityId);
});

if (catalog.dishes.length !== STRICT_COVERAGE.representativeRelations) {
  errors.push(`代表关系数不一致：${catalog.dishes.length} != ${STRICT_COVERAGE.representativeRelations}`);
}
if (filledCityIds.size !== STRICT_COVERAGE.representableCityTotal) {
  errors.push(`代表城市数不一致：${filledCityIds.size} != ${STRICT_COVERAGE.representableCityTotal}`);
}
if (blankTargetCities.length !== STRICT_COVERAGE.blank) {
  errors.push(`空白城市数不一致：${blankTargetCities.length} != ${STRICT_COVERAGE.blank}`);
}
if (STRICT_COVERAGE.blank !== 688) warnings.push(`空白城市数为 ${STRICT_COVERAGE.blank}，请核对数据版本`);
if (STRICT_REPRESENTATIVES.rejected.length !== 0) {
  warnings.push(`严格去重拒绝 ${STRICT_REPRESENTATIVES.rejected.length} 条候选`);
}

const result = {
  ok: errors.length === 0,
  stats: STRICT_COVERAGE,
  dishCount: catalog.dishes.length,
  filledCityCount: filledCityIds.size,
  blankTargetCities: blankTargetCities.length,
  duplicateDishIds: [...dishIdCounts].filter(([, count]) => count > 1).map(([id]) => id),
  canonicalCollisionCount: [...canonicalOwners.values()].filter((owners) => owners.size > 1).length,
  errors,
  warnings,
  meta: {
    mappingRule: MAP_META.mappingRule,
    representativeRule: MAP_META.representativeRule
  }
};
console.log(JSON.stringify(result, null, 2));
if (!result.ok) process.exit(1);