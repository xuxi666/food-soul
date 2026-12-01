/**
 * 全国城市覆盖台账验收检查。
 *
 * 用法：
 *   node scripts/check-city-coverage.mjs          # 打印缺口，不阻断（允许阶段交付）
 *   node scripts/check-city-coverage.mjs --strict # 有 pending/图片/坐标问题即失败
 */
import fs from 'node:fs';
import path from 'node:path';
import { DISHES } from '../src/data/dishes.js';

const ROOT = process.cwd();
const COVERAGE_FILE = path.join(ROOT, 'server/data/city-dish-coverage.json');
const UNIVERSE_FILE = path.join(ROOT, 'server/data/china-city-universe.json');
const PUBLIC_ROOT = path.join(ROOT, 'public');
const strict = process.argv.includes('--strict');

const errors = [];
const warnings = [];
const coverage = JSON.parse(fs.readFileSync(COVERAGE_FILE, 'utf8'));
const universe = JSON.parse(fs.readFileSync(UNIVERSE_FILE, 'utf8'));
const dishIds = new Set(DISHES.map((dish) => dish.id));

function fail(message) {
  errors.push(message);
}
function warn(message) {
  warnings.push(message);
}
function isCoord(center) {
  return (
    Array.isArray(center) &&
    center.length === 2 &&
    Number.isFinite(center[0]) &&
    Number.isFinite(center[1]) &&
    Math.abs(center[0]) <= 180 &&
    Math.abs(center[1]) <= 90
  );
}

// 第二阶段口径：4 直辖市 + 333 地级 + 393 县级市 + 港澳 2 特别行政区。
const targetUniverse = universe;
if (coverage.meta?.targetCount !== targetUniverse.length) {
  fail(`meta.targetCount 应为 ${targetUniverse.length}，实际 ${coverage.meta?.targetCount}`);
}
if (coverage.cities?.length !== targetUniverse.length) {
  fail(`cities 数量应为 ${targetUniverse.length}，实际 ${coverage.cities?.length}`);
}

const adcodes = new Set();
const universeAdcodes = new Set(universe.map((city) => city.adcode));
for (const city of coverage.cities || []) {
  if (!/^\d{6}$/.test(city.adcode || '')) fail(`${city.name} 的 adcode 非法：${city.adcode}`);
  if (adcodes.has(city.adcode)) fail(`adcode 重复：${city.adcode}`);
  adcodes.add(city.adcode);
  if (!universeAdcodes.has(city.adcode)) fail(`${city.name}(${city.adcode}) 不在全国底表`);
  if (!isCoord(city.center)) fail(`${city.name} 城市中心坐标非法`);
  if (!['covered', 'regional', 'pending'].includes(city.status)) {
    fail(`${city.name} status 非法：${city.status}`);
  }
  if (city.status === 'covered' && !city.dishes?.length) fail(`${city.name} 标记 covered 但没有菜品`);
  if (city.status === 'regional' && !city.dishes?.length) fail(`${city.name} 标记 regional 但没有区域代表菜`);
  if (city.status === 'regional' && !['prefecture', 'province'].includes(city.coverageKind)) {
    fail(`${city.name} regional 但来源类型=${city.coverageKind}`);
  }
  if (city.status === 'pending' && city.dishes?.length) fail(`${city.name} 标记 pending 但有菜品`);
  if (city.status === 'pending' && city.coverageKind !== 'none') {
    fail(`${city.name} pending 但 coverageKind=${city.coverageKind}`);
  }
  if (city.status === 'pending' && !city.pendingReason) fail(`${city.name} pending 缺少 pendingReason`);
  if (city.status === 'regional' && !city.pendingReason) {
    fail(`${city.name} regional 缺少“本城专属待补”的 pendingReason`);
  }
  for (const dish of city.dishes || []) {
    if (!dishIds.has(dish.dishId)) fail(`${city.name} 引用了不存在的菜品 ${dish.dishId}`);
    if (!dish.image) fail(`${city.name}/${dish.dishId} 缺少图片字段`);
    if (!dish.imageExists) fail(`${city.name}/${dish.dishId} 图片文件不可用：${dish.image}`);
    if (dish.image) {
      const asset = path.join(PUBLIC_ROOT, String(dish.image).replace(/^\//, ''));
      if (!fs.existsSync(asset)) fail(`${city.name}/${dish.dishId} 图片不存在：${asset}`);
    }
    if (!dish.source?.ref) fail(`${city.name}/${dish.dishId} 缺少来源`);
    if (!dish.reviewStatus) fail(`${city.name}/${dish.dishId} 缺少审核状态`);
  }
}

const universeTarget = new Set(targetUniverse.map((city) => city.adcode));
for (const adcode of universeTarget) {
  if (!adcodes.has(adcode)) fail(`全国城市底表缺失：${adcode}`);
}
if (adcodes.size !== universeTarget.size) fail('覆盖台账与全国城市底表 adcode 集合不一致');

const covered = coverage.cities.filter((city) => city.status === 'covered');
const regional = coverage.cities.filter((city) => city.status === 'regional');
const pending = coverage.cities.filter((city) => city.status === 'pending');
const stats = coverage.stats || {};
const expected = {
  total: coverage.cities.length,
  covered: covered.length,
  regional: regional.length,
  pending: pending.length,
  displayable: covered.length + regional.length,
  coveredCitySpecific: covered.filter((city) => city.coverageKind === 'city').length,
  coveredRegional: regional.length,
  dishAssociations: coverage.cities.reduce((sum, city) => sum + (city.dishes?.length || 0), 0),
  missingCities: pending.length,
  pendingReview: 0,
  missingImage: coverage.cities.reduce(
    (sum, city) => sum + (city.dishes || []).filter((dish) => !dish.imageExists).length,
    0
  ),
  invalidCoord: coverage.cities.filter((city) => !isCoord(city.center)).length
};
for (const key of Object.keys(expected)) {
  if (stats[key] !== expected[key]) fail(`stats.${key} 不一致：台账 ${stats[key]}，实算 ${expected[key]}`);
}
if (stats.coverageRate !== Number((covered.length / coverage.cities.length).toFixed(4))) {
  fail('stats.coverageRate 与实算不一致');
}
if (stats.displayableRate !== Number(((covered.length + regional.length) / coverage.cities.length).toFixed(4))) {
  fail('stats.displayableRate 与实算不一致');
}

const provinceTotals = new Map();
for (const city of coverage.cities) {
  const row = provinceTotals.get(city.provinceName) || { total: 0, covered: 0, regional: 0, pending: 0 };
  row.total += 1;
  if (city.status === 'covered') row.covered += 1;
  else if (city.status === 'regional') row.regional += 1;
  else row.pending += 1;
  provinceTotals.set(city.provinceName, row);
}
if (coverage.byProvince.length !== provinceTotals.size) {
  fail(`byProvince 省份数不一致：${coverage.byProvince.length} vs ${provinceTotals.size}`);
}
for (const row of coverage.byProvince) {
  const actual = provinceTotals.get(row.provinceName);
  if (!actual) fail(`byProvince 多出省份：${row.provinceName}`);
  else if (
    row.total !== actual.total ||
    row.covered !== actual.covered ||
    row.regional !== actual.regional ||
    row.pending !== actual.pending
  ) {
    fail(`byProvince ${row.provinceName} 统计不一致`);
  }
}

const missingByProvince = coverage.byProvince
  .filter((row) => row.pending > 0)
  .map((row) => `${row.provinceName} ${row.pending}`);

console.log(
  JSON.stringify(
    {
      strict,
      total: stats.total,
      covered: stats.covered,
      regional: stats.regional,
      pending: stats.pending,
      displayable: stats.displayable,
      coverageRate: `${(stats.coverageRate * 100).toFixed(2)}%`,
      displayableRate: `${(stats.displayableRate * 100).toFixed(2)}%`,
      coveredCitySpecific: stats.coveredCitySpecific,
      coveredRegional: stats.coveredRegional,
      missingCities: stats.missingCities,
      dishAssociations: stats.dishAssociations,
      missingByProvince,
      errors,
      warnings
    },
    null,
    2
  )
);

if (errors.length) process.exitCode = 1;
else if (strict && pending.length) {
  console.error(`\n严格模式：仍有 ${pending.length} 个城市连区域代表菜都没有。`);
  process.exitCode = 1;
} else if (strict && regional.length) {
  console.warn(
    `\n严格模式：${regional.length} 个城市使用所属地级市/省代表菜，已明确标注为区域参考，不算本城专属。`
  );
}