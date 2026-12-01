#!/usr/bin/env node
/**
 * 生成 APP 内置的中国省级行政区 GeoJSON。
 *
 * 数据源：阿里云 DataV.GeoAtlas（仅用于开发阶段的行政区划边界研究）。
 * 注意：该公开数据不附带可用于正式出版/上架的审图号。正式发布前必须由
 * 运营方替换为有审图号的标准地图，并完成地图合规审核。
 *
 * 用法：node scripts/build-map-geojson.mjs [tolerance]
 */
import fs from 'node:fs';
import path from 'node:path';

const SOURCE = 'https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json';
const OUT = path.join(process.cwd(), 'android-app', 'public', 'map', 'china-provinces.json');
const tolerance = Number(process.argv[2] || 0.012);
if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 0.5) {
  console.error('tolerance 必须在 0–0.5 度之间');
  process.exit(1);
}

function ringArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(sum / 2);
}

/** Douglas–Peucker，仅用于减少移动端路径点数；保留首尾与封闭环。 */
function simplify(points, tol, depth = 0) {
  if (points.length <= 3 || depth > 24) return points;
  const first = points[0];
  const last = points[points.length - 1];
  const dx = last[0] - first[0];
  const dy = last[1] - first[1];
  const denom = Math.hypot(dx, dy);
  let maxDist = -1;
  let index = -1;
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const dist = denom
      ? Math.abs(dy * p[0] - dx * p[1] + last[0] * first[1] - last[1] * first[0]) / denom
      : Math.hypot(p[0] - first[0], p[1] - first[1]);
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist <= tol || index <= 0) return [first, last];
  const left = simplify(points.slice(0, index + 1), tol, depth + 1);
  const right = simplify(points.slice(index), tol, depth + 1);
  return left.slice(0, -1).concat(right);
}

function simplifyRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return ring;
  const open = ring.slice(0, -1);
  if (open.length <= 4) return ring;
  const simplified = simplify(open, tolerance);
  if (simplified.length < 3) return ring;
  const first = simplified[0];
  const last = simplified[simplified.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) simplified.push([first[0], first[1]]);
  return simplified;
}

function simplifyGeometry(geometry) {
  if (!geometry) return geometry;
  if (geometry.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geometry.coordinates.map(simplifyRing) };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((polygon) => polygon.map(simplifyRing))
    };
  }
  return geometry;
}

function round(value, digits = 5) {
  return Number(Number(value).toFixed(digits));
}

function roundRing(ring) {
  return ring.map(([lon, lat]) => [round(lon), round(lat)]);
}

function roundGeometry(geometry) {
  if (geometry?.type === 'Polygon') {
    return { type: 'Polygon', coordinates: geometry.coordinates.map(roundRing) };
  }
  if (geometry?.type === 'MultiPolygon') {
    return {
      type: 'MultiPolygon',
      coordinates: geometry.coordinates.map((polygon) => polygon.map(roundRing))
    };
  }
  return geometry;
}

const res = await fetch(SOURCE, { headers: { 'user-agent': 'food-soul-app map data builder' } });
if (!res.ok) throw new Error(`下载地图失败：HTTP ${res.status}`);
const original = await res.json();
if (!Array.isArray(original.features)) throw new Error('地图数据不是 FeatureCollection');

const features = original.features
  .filter((feature) => {
    const name = String(feature?.properties?.name || '');
    // 保留省级行政区与南海诸岛附属线；去掉无名称且无几何的占位。
    return Boolean(name) || feature?.properties?.adcode === '100000_JD';
  })
  .map((feature) => {
    const p = feature.properties || {};
    const name = String(p.name || '').trim();
    return {
      type: 'Feature',
      properties: {
        adcode: String(p.adcode || ''),
        name,
        shortName: name
          .replace(/维吾尔自治区$/, '')
          .replace(/壮族自治区$/, '')
          .replace(/回族自治区$/, '')
          .replace(/自治区$/, '')
          .replace(/特别行政区$/, '')
          .replace(/省$/, '')
          .replace(/市$/, ''),
        center: Array.isArray(p.center) ? p.center.map((x) => round(x, 4)) : null,
        centroid: Array.isArray(p.centroid) ? p.centroid.map((x) => round(x, 4)) : null
      },
      geometry: roundGeometry(simplifyGeometry(feature.geometry))
    };
  });

const output = {
  type: 'FeatureCollection',
  meta: {
    source: SOURCE,
    sourceName: '阿里云 DataV.GeoAtlas 行政区划边界',
    fetchedAt: new Date().toISOString(),
    tolerance,
    featureCount: features.length,
    licenseNote:
      '开发阶段公开数据，未附正式审图号。正式上架前必须替换为有审图号的标准地图并完成合规审核。',
    warning: '本文件只用于 APP 内部矢量绘制，不作为官方地图出版或边界认定依据。'
  },
  features
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(output));
const bytes = fs.statSync(OUT).size;
const points = features.reduce((sum, f) => {
  const g = f.geometry;
  if (g?.type === 'Polygon') return sum + g.coordinates.reduce((n, r) => n + r.length, 0);
  if (g?.type === 'MultiPolygon') return sum + g.coordinates.reduce((n, p) => n + p.reduce((m, r) => m + r.length, 0), 0);
  return sum;
}, 0);
console.log(`✓ ${OUT}`);
console.log(`  ${features.length} features · ${points} points · ${(bytes / 1024).toFixed(1)} KB · tolerance ${tolerance}`);