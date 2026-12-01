import fs from 'node:fs';
import path from 'node:path';

const COVERAGE_FILE = path.join(process.cwd(), 'server/data/city-dish-coverage.json');
let cached = null;

export function loadCoverage() {
  if (cached) return cached;
  cached = JSON.parse(fs.readFileSync(COVERAGE_FILE, 'utf8'));
  return cached;
}

export function coverageSummary() {
  const data = loadCoverage();
  return {
    meta: data.meta,
    stats: data.stats,
    byProvince: data.byProvince,
    legacyExtras: data.legacyExtras
  };
}

export function listCoverageCities({ province = '', status = '', kind = '', limit = 100, offset = 0 } = {}) {
  const data = loadCoverage();
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  const filtered = data.cities.filter((city) => {
    if (province && city.provinceAdcode !== String(province) && city.provinceName !== province) return false;
    if (status && city.status !== status) return false;
    if (kind && city.coverageKind !== kind) return false;
    return true;
  });
  return {
    total: filtered.length,
    limit: safeLimit,
    offset: safeOffset,
    items: filtered.slice(safeOffset, safeOffset + safeLimit).map((city) => ({
      adcode: city.adcode,
      name: city.name,
      level: city.level,
      provinceAdcode: city.provinceAdcode,
      provinceName: city.provinceName,
      center: city.center,
      legacyCityId: city.legacyCityId,
      status: city.status,
      coverageKind: city.coverageKind,
      dishCount: city.dishes.length,
      dishes: city.dishes,
      pendingReason: city.pendingReason
    }))
  };
}

export function findCoverageCity(adcode) {
  const data = loadCoverage();
  return data.cities.find((city) => city.adcode === String(adcode)) || null;
}