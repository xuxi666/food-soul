import fs from 'node:fs';
import path from 'node:path';
import {
  MAP_META,
  STRICT_COVERAGE,
  STRICT_REPRESENTATIVES
} from './food-map.mjs';

const COVERAGE_FILE = path.join(process.cwd(), 'server/data/city-dish-coverage.json');
let cached = null;

export function loadCoverage() {
  if (cached) return cached;
  cached = JSON.parse(fs.readFileSync(COVERAGE_FILE, 'utf8'));
  return cached;
}

const strictDishByCity = new Map();
for (const dish of STRICT_REPRESENTATIVES.dishes) {
  const list = strictDishByCity.get(dish.cityId) || [];
  list.push(dish);
  strictDishByCity.set(dish.cityId, list);
}

function strictProvinceSummary(data) {
  const byProvince = {};
  for (const city of data.cities) {
    const current = byProvince[city.provinceAdcode] || {
      provinceAdcode: city.provinceAdcode,
      provinceName: city.provinceName,
      total: 0,
      filled: 0,
      blank: 0
    };
    current.total += 1;
    if (city.status === 'covered' && city.coverageKind === 'city') current.filled += 1;
    else current.blank += 1;
    byProvince[city.provinceAdcode] = current;
  }
  return Object.values(byProvince).sort((a, b) => a.provinceAdcode.localeCompare(b.provinceAdcode));
}

export function coverageSummary() {
  const data = loadCoverage();
  return {
    meta: MAP_META.coverageMeta,
    stats: STRICT_COVERAGE,
    byProvince: strictProvinceSummary(data),
    legacyExtras: STRICT_REPRESENTATIVES.stats.legacyExtras,
    rejected: STRICT_REPRESENTATIVES.rejected
  };
}

export function listCoverageCities({ province = '', status = '', kind = '', limit = 100, offset = 0 } = {}) {
  const data = loadCoverage();
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const filtered = data.cities
    .map((city) => {
      const cityId = city.legacyCityId || `c${city.adcode}`;
      const strictDishes = strictDishByCity.get(cityId) || [];
      const filled = city.status === 'covered' && city.coverageKind === 'city' && strictDishes.length > 0;
      return {
        adcode: city.adcode,
        name: city.name,
        level: city.level,
        provinceAdcode: city.provinceAdcode,
        provinceName: city.provinceName,
        center: city.center,
        legacyCityId: city.legacyCityId,
        status: filled ? 'filled' : 'blank',
        coverageKind: filled ? 'city' : 'none',
        dishCount: strictDishes.length,
        dishes: strictDishes.map((dish) => ({
          dishId: dish.dishId,
          name: dish.name,
          markerId: dish.markerId
        })),
        pendingReason: filled
          ? ''
          : '暂无可核实本城专属代表菜；不使用所属地级市/省份 fallback 填充。'
      };
    })
    .filter((city) => {
      if (province && city.provinceAdcode !== String(province) && city.provinceName !== province) return false;
      if (status && city.status !== status) return false;
      if (kind && city.coverageKind !== kind) return false;
      return true;
    });
  return {
    total: filtered.length,
    limit: safeLimit,
    offset: safeOffset,
    items: filtered.slice(safeOffset, safeOffset + safeLimit)
  };
}

export function findCoverageCity(adcode) {
  const data = loadCoverage();
  const city = data.cities.find((entry) => entry.adcode === String(adcode));
  if (!city) return null;
  const cityId = city.legacyCityId || `c${city.adcode}`;
  const strictDishes = strictDishByCity.get(cityId) || [];
  const filled = city.status === 'covered' && city.coverageKind === 'city' && strictDishes.length > 0;
  return {
    ...city,
    status: filled ? 'filled' : 'blank',
    coverageKind: filled ? 'city' : 'none',
    dishes: strictDishes.map((dish) => ({
      dishId: dish.dishId,
      name: dish.name,
      markerId: dish.markerId
    })),
    pendingReason: filled
      ? ''
      : '暂无可核实本城专属代表菜；不使用所属地级市/省份 fallback 填充。'
  };
}