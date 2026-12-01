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

const targetUniverse = universe.filter(
  (city) => city.level === 'municipality' || city.level === 'prefecture'
);
if (coverage.meta?.targetCount !== 337) fail('meta.targetCount 必须是 337');
if (coverage.cities?.length !== 337) fail(`cities 数量应为 337，实际 ${coverage.cities?.length}`);
if (targetUniverse.length !== 337) fail(`底表 337 口径应为 337，实际 ${targetUniverse.length}`);

const adcodes = new Set();
const universeAdcodes = new Set(universe.map((city) => city.adcode));
for (const city of coverage.cities || []) {
  if (!/^\d{6}$/.test(city.adcode || '')) fail(`${city.name} 的 adcode 非法：${city.adcode}`);
  if (adcodes.has(city.adcode)) fail(`adcode 重复：${city.adcode}`);
  adcodes.add(city.adcode);
  if (!universeAdcodes.has(city.adcode)) fail(`${city.name}(${city.adcode}) 不在全国底表`);
  if (!isCoord(city.center)) fail(`${city.name} 城市中心坐标非法`);
  if (!['covered', 'pending'].includes(city.status)) fail(`${city.name} status 非法：${city.status}`);
  if (city.status === 'covered' && !city.dishes?.length) fail(`${city.name} 标记 covered 但没有菜品`);
  if (city.status === 'pending' && city.dishes?.length) fail(`${city.name} 标记 pending 但有菜品`);
  if (city.coverageKind === 'region') fail(`${city.name} 仍在使用区域代表菜回填`);
  if (city.status === 'pending' && city.coverageKind !== 'none') {
    fail(`${city.name} pending 但 coverageKind=${city.coverageKind}`);
  }
  if (city.status === 'pending' && !city.pendingReason) fail(`${city.name} pending 缺少 pendingReason`);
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
  if (!adcodes.has(adcode)) fail(`337 口径城市缺失：${adcode}`);
}
if (adcodes.size !== universeTarget.size) fail('覆盖台账与 337 底表 adcode 集合不一致');

const covered = coverage.cities.filter((city) => city.status === 'covered');
const pending = coverage.cities.filter((city) => city.status === 'pending');
const stats = coverage.stats || {};
const expected = {
  total: coverage.cities.length,
  covered: covered.length,
  pending: pending.length,
  coveredCitySpecific: covered.filter((city) => city.coverageKind === 'city').length,
  coveredRegional: covered.filter((city) => city.coverageKind === 'region').length,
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

const provinceTotals = new Map();
for (const city of coverage.cities) {
  const row = provinceTotals.get(city.provinceName) || { total: 0, covered: 0 };
  row.total += 1;
  if (city.status === 'covered') row.covered += 1;
  provinceTotals.set(city.provinceName, row);
}
if (coverage.byProvince.length !== provinceTotals.size) {
  fail(`byProvince 省份数不一致：${coverage.byProvince.length} vs ${provinceTotals.size}`);
}
for (const row of coverage.byProvince) {
  const actual = provinceTotals.get(row.provinceName);
  if (!actual) fail(`byProvince 多出省份：${row.provinceName}`);
  else if (row.total !== actual.total || row.covered !== actual.covered) {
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
      pending: stats.pending,
      coverageRate: `${(stats.coverageRate * 100).toFixed(2)}%`,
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
  console.error(`\n严格模式：仍有 ${pending.length} 个地级城市没有已核实菜品。`);
  process.exitCode = 1;
}