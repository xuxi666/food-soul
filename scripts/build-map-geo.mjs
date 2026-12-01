import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const provincePath = path.join(root, 'android-app/public/map/china-provinces.json');
const provinces = JSON.parse(await fs.readFile(provincePath, 'utf8'));
const skip = new Set(['100000_JD']);
const targets = provinces.features
  .filter((f) => f?.properties?.adcode && !skip.has(String(f.properties.adcode)))
  .map((f) => ({ adcode: String(f.properties.adcode), name: f.properties.name, feature: f }));
const municipalities = new Set(['110000', '120000', '310000', '500000']);
const results = [];
const districts = [];
let done = 0;
async function get(adcode) {
  const url = `https://geo.datav.aliyun.com/areas_v3/bound/${adcode}_full.json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`${adcode} HTTP ${res.status}`);
  return res.json();
}
async function worker(item) {
  const { adcode, name, feature } = item;
  try {
    if (municipalities.has(adcode)) {
      results.push({ ...feature, properties: { ...feature.properties, adcode, name, provinceAdcode: adcode, provinceName: name, level: 'city' } });
      const j = await get(adcode);
      districts.push({ adcode, name, data: j });
    } else {
      const j = await get(adcode);
      for (const f of j.features || []) {
        if (!f?.properties?.name || !f?.properties?.adcode) continue;
        results.push({ ...f, properties: { ...f.properties, provinceAdcode: adcode, provinceName: name, level: 'city' } });
      }
    }
    done += 1;
    console.log(`${done}/${targets.length} ${adcode} ${name}`);
  } catch (err) {
    console.error(`FAIL ${adcode} ${name}: ${err.message}`);
  }
}
const queue = targets.slice();
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) await worker(queue.shift());
}));

function roundGeometry(g) {
  const fix = (v) => Number(v.toFixed(5));
  const walk = (node) => Array.isArray(node) ? node.map(walk) : fix(node);
  return { ...g, coordinates: walk(g.coordinates) };
}
const out = { type: 'FeatureCollection', features: results.map((f) => ({ type: 'Feature', properties: f.properties, geometry: roundGeometry(f.geometry) })) };
out.features.sort((a, b) => String(a.properties.adcode).localeCompare(String(b.properties.adcode)));
await fs.mkdir(path.join(root, 'android-app/public/map'), { recursive: true });
await fs.writeFile(path.join(root, 'android-app/public/map/china-cities.json'), JSON.stringify(out));
const box = (f) => {
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  const visit = (node) => {
    if (typeof node?.[0] === 'number') { minLng = Math.min(minLng, node[0]); maxLng = Math.max(maxLng, node[0]); minLat = Math.min(minLat, node[1]); maxLat = Math.max(maxLat, node[1]); return; }
    if (Array.isArray(node)) node.forEach(visit);
  };
  visit(f.geometry.coordinates);
  return { minLng, maxLng, minLat, maxLat };
};
const index = out.features.map((f) => {
  const b = box(f);
  return { adcode: String(f.properties.adcode), name: f.properties.name, provinceAdcode: String(f.properties.provinceAdcode || ''), provinceName: f.properties.provinceName || '', center: f.properties.center || null, bbox: [b.minLng, b.minLat, b.maxLng, b.maxLat] };
});
await fs.mkdir(path.join(root, 'server/data'), { recursive: true });
await fs.writeFile(path.join(root, 'server/data/china-city-index.json'), JSON.stringify(index));
await fs.mkdir(path.join(root, 'android-app/public/map/districts'), { recursive: true });
for (const d of districts) {
  await fs.writeFile(path.join(root, `android-app/public/map/districts/${d.adcode}.json`), JSON.stringify(d.data));
  console.log(`districts ${d.adcode} ${d.name}: ${d.data.features?.length || 0}`);
}
console.log(`cities=${out.features.length} bytes=${JSON.stringify(out).length} index=${index.length}`);
