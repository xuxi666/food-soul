/**
 * 生成全国城市覆盖台账。
 *
 * 口径（第一阶段）：
 * - 4 个直辖市 + 333 个地级行政区（地级市、地区、盟、自治州）= 337
 * - 393 个县级市只进入全国城市底表，不进入第一阶段的“已覆盖”分母
 * - 香港、澳门、台湾不混入 337 口径，单列为 legacy/special
 *
 * 数据原则：
 * - 只有站内已存在、能明确对应到城市/地域的菜品才计入 covered
 * - 没有可靠城市专属菜品的城市写入 pending，不用随机菜名或网图凑覆盖
 */
import fs from 'node:fs';
import path from 'node:path';
import { CITIES, DISH_PLACES } from '../server/food-map.mjs';
import { DISHES } from '../src/data/dishes.js';

const ROOT = process.cwd();
const UNIVERSE_FILE = path.join(ROOT, 'server/data/china-city-universe.json');
const OUTPUT_FILE = path.join(ROOT, 'server/data/city-dish-coverage.json');
const DISH_ASSET_ROOT = path.join(ROOT, 'public');

const LEGACY_ADCODE = {
  beijing: '110000',
  tianjin: '120000',
  shijiazhuang: '130100',
  cangzhou: '130900',
  taiyuan: '140100',
  huhehaote: '150100',
  shenyang: '210100',
  changchun: '220100',
  haerbin: '230100',
  shanghai: '310000',
  nanjing: '320100',
  suzhou: '320500',
  yangzhou: '321000',
  hangzhou: '330100',
  ningbo: '330200',
  shaoxing: '330600',
  hefei: '340100',
  huangshan: '341000',
  jixi: '341824',
  fuzhou: '350100',
  xiamen: '350200',
  nanchang: '360100',
  jinan: '370100',
  qingdao: '370200',
  zibo: '370300',
  dezhou: '371400',
  zhengzhou: '410100',
  wuhan: '420100',
  changsha: '430100',
  xiangtan: '430300',
  yongzhou: '431100',
  xiangxi: '433100',
  guangzhou: '440100',
  foshan: '440600',
  shunde: '440606',
  nanning: '450100',
  haikou: '460100',
  chongqing: '500000',
  chengdu: '510100',
  guiyang: '520100',
  kunming: '530100',
  lasa: '540100',
  xian: '610100',
  lanzhou: '620100',
  xining: '630100',
  yinchuan: '640100',
  wulumuqi: '650100',
  taipei: '710000',
  xianggang: '810000',
  aomen: '820000'
};

const REGIONAL_SOURCES_FILE = path.join(ROOT, 'server/data/regional-dish-sources.json');
const regionalSources = fs.existsSync(REGIONAL_SOURCES_FILE)
  ? JSON.parse(fs.readFileSync(REGIONAL_SOURCES_FILE, 'utf8'))
  : [];
const regionalSourceById = new Map(regionalSources.map((item) => [item.id, item]));

const universe = JSON.parse(fs.readFileSync(UNIVERSE_FILE, 'utf8'));
const universeByAdcode = new Map(universe.map((city) => [city.adcode, city]));
const dishById = new Map(DISHES.map((dish) => [dish.id, dish]));
const legacyToAdcode = new Map();
const adcodeToLegacy = new Map();
for (const city of CITIES) {
  const adcode = city.adcode || LEGACY_ADCODE[city.id] || '';
  if (!adcode) continue;
  legacyToAdcode.set(city.id, adcode);
  adcodeToLegacy.set(adcode, city);
}

const dishByAdcode = new Map();
for (const [dishId, place] of Object.entries(DISH_PLACES)) {
  const adcode = legacyToAdcode.get(place.cityId);
  if (!adcode) continue;
  if (!dishByAdcode.has(adcode)) dishByAdcode.set(adcode, []);
  dishByAdcode.get(adcode).push({ dishId, place });
}

// 第二阶段：4 个直辖市 + 333 个地级行政区 + 393 个县级市 + 港澳两个特别行政区。
// 县级市只有在有本城专属菜时才标 covered；否则只允许使用“所属地级市/省代表菜”
// 作为明确标注的 regional fallback，绝不算作本城专属，也不伪造发源地。
const target = universe;

function imageExists(image) {
  if (!image || !image.startsWith('/')) return false;
  return fs.existsSync(path.join(DISH_ASSET_ROOT, image.replace(/^\//, '')));
}

function dishEntry(dishId, place) {
  const dish = dishById.get(dishId);
  const regionalSource = regionalSourceById.get(dishId);
  return {
    dishId,
    name: dish?.name || dishId,
    nameEn: dish?.nameEn || '',
    intro: dish?.intro || '',
    image: dish?.image || '',
    imageExists: imageExists(dish?.image || ''),
    cuisine: dish?.cuisine || '',
    scope: 'city',
    confidence: 'high',
    source: regionalSource
      ? {
          type: 'public-image-search',
          ref: regionalSource.sourceImage || '',
          title: regionalSource.sourceTitle || '',
          placeNote: place?.placeNote || '',
          note: '城市代表菜图片来自公开图片搜索，正式商用前需复核版权与菜品一致性'
        }
      : {
          type: 'in-repo-dish-atlas',
          ref: 'src/data/dishes.js',
          placeNote: place?.placeNote || ''
        },
    reviewStatus: regionalSource ? 'city-place-review' : 'existing'
  };
}

// 先收集“本城专属菜”。只有这里的条目才算 covered。
const citySpecificByAdcode = new Map();
for (const city of target) {
  const mapped = dishByAdcode.get(city.adcode) || [];
  const dishes = mapped
    .map(({ dishId, place }) => dishEntry(dishId, place))
    .filter((entry) => entry.imageExists);
  if (dishes.length) citySpecificByAdcode.set(city.adcode, dishes);
}

// 每个省挑一个菜品最完整的城市作为“省代表菜”来源；只在城市没有本城专属菜、
// 也没有可用的所属地级市代表菜时使用，并明确标注为 region fallback。
const provinceRepByProvince = new Map();
for (const [adcode, dishes] of citySpecificByAdcode) {
  const city = universeByAdcode.get(adcode);
  if (!city) continue;
  const current = provinceRepByProvince.get(city.provinceAdcode);
  if (!current || dishes.length > current.dishes.length) {
    provinceRepByProvince.set(city.provinceAdcode, { adcode, dishes, city });
  }
}

function regionalFallback(city, source, scope) {
  if (!source?.dishes?.length) return null;
  const picked = source.dishes[0];
  const scopeLabel =
    scope === 'prefecture'
      ? `所属地级市「${source.city.name}」`
      : `所属省份「${source.city.provinceName}」`;
  const note = `${scopeLabel}代表菜，仅作区域参考；本城专属代表菜待核，不作为本城唯一发源地。`;
  return {
    ...picked,
    scope,
    confidence: 'regional-fallback',
    reviewStatus: 'regional-fallback-pending',
    source: {
      ...(picked.source || {}),
      type: 'regional-fallback',
      fallbackFromAdcode: source.city.adcode,
      fallbackFromName: source.city.name,
      placeNote: note
    },
    placeNote: note
  };
}

const cities = target.map((city) => {
  const legacy = adcodeToLegacy.get(city.adcode);
  const specific = citySpecificByAdcode.get(city.adcode) || [];
  const parent = city.parentAdcode && city.parentAdcode !== city.adcode
    ? universeByAdcode.get(city.parentAdcode)
    : null;
  const parentSource =
    parent && parent.level === 'prefecture'
      ? { adcode: parent.adcode, city: parent, dishes: citySpecificByAdcode.get(parent.adcode) || [] }
      : null;
  const provinceSource = provinceRepByProvince.get(city.provinceAdcode);
  const fallback =
    specific.length > 0
      ? null
      : regionalFallback(city, parentSource, 'prefecture') ||
        regionalFallback(city, provinceSource, 'province');
  const dishes = specific.length ? specific : fallback ? [fallback] : [];
  const status = specific.length ? 'covered' : fallback ? 'regional' : 'pending';
  const coverageKind = specific.length ? 'city' : fallback ? fallback.scope : 'none';
  let pendingReason = '';
  if (status === 'regional') {
    pendingReason = `${fallback.placeNote} 覆盖台账将本城标为待补，不把区域代表菜算作本城专属。`;
  } else if (status === 'pending') {
    pendingReason = '暂无可核实的城市专属代表菜，也没有可用的所属地级市/省代表菜；按规则留空，不伪造。';
  }
  return {
    adcode: city.adcode,
    name: city.name,
    level: city.level,
    provinceAdcode: city.provinceAdcode,
    provinceName: city.provinceName,
    parentAdcode: city.parentAdcode,
    parentName: city.parentName,
    center: city.center,
    legacyCityId: legacy?.id || '',
    status,
    coverageKind,
    dishes,
    pendingReason
  };
});

const covered = cities.filter((city) => city.status === 'covered');
const regional = cities.filter((city) => city.status === 'regional');
const pending = cities.filter((city) => city.status === 'pending');
const coveredCity = cities.filter((city) => city.coverageKind === 'city').length;
const coveredRegion = cities.filter((city) => city.status === 'regional').length;
const byProvinceMap = new Map();
for (const city of cities) {
  if (!byProvinceMap.has(city.provinceAdcode)) {
    byProvinceMap.set(city.provinceAdcode, {
      provinceAdcode: city.provinceAdcode,
      provinceName: city.provinceName,
      total: 0,
      covered: 0,
      regional: 0,
      pending: 0
    });
  }
  const row = byProvinceMap.get(city.provinceAdcode);
  row.total += 1;
  if (city.status === 'covered') row.covered += 1;
  else if (city.status === 'regional') row.regional += 1;
  else row.pending += 1;
}
const byProvince = [...byProvinceMap.values()]
  .map((row) => ({
    ...row,
    displayable: row.covered + row.regional,
    coverageRate: row.total ? Number((row.covered / row.total).toFixed(4)) : 0,
    displayableRate: row.total ? Number(((row.covered + row.regional) / row.total).toFixed(4)) : 0
  }))
  .sort((a, b) => a.provinceAdcode.localeCompare(b.provinceAdcode));

const legacyExtras = CITIES.filter((city) => {
  const adcode = LEGACY_ADCODE[city.id];
  return adcode && !target.some((targetCity) => targetCity.adcode === adcode);
}).map((city) => ({
  cityId: city.id,
  name: city.name,
  adcode: LEGACY_ADCODE[city.id],
  status: dishByAdcode.has(LEGACY_ADCODE[city.id]) ? 'covered-extra' : 'extra-outside-scope',
  note: '历史城市/县级单位/特别行政区，不计入 337 地级口径'
}));

const report = {
  meta: {
    version: 2,
    generatedAt: new Date().toISOString(),
    scope: 'all-city-level-units',
    phaseLabel: '第二阶段：4 个直辖市 + 333 个地级行政区 + 393 个县级市 + 港澳 2 个特别行政区',
    targetCount: cities.length,
    universeCount: universe.length,
    universeLevels: Object.fromEntries(
      ['municipality', 'prefecture', 'county-city', 'special'].map((level) => [
        level,
        universe.filter((city) => city.level === level).length
      ])
    ),
    coordinateSystem: 'GCJ-02',
    geoSource: '阿里云 DataV.GeoAtlas 行政区划边界与中心点',
    dishSource: '站内菜品图鉴 src/data/dishes.js + server/food-map.mjs 城市归属',
    coverageRule:
      'status=covered 只计入能明确对应到本城市的城市专属菜 scope=city；没有本城专属菜时，允许使用所属地级市或所属省份代表菜作为 regional fallback，但单独标记、绝不冒充本城专属；完全没有可靠来源时留空 pending。',
    disclaimer:
      'displayable 表示地图可展示（含 regional fallback），不等于每城都有本城专属发源菜。coveredCitySpecific 才是城市专属覆盖数；区域代表不宣称唯一发源地。'
  },
  stats: {
    total: cities.length,
    covered: covered.length,
    regional: regional.length,
    pending: pending.length,
    displayable: covered.length + regional.length,
    coverageRate: Number((covered.length / cities.length).toFixed(4)),
    displayableRate: Number(((covered.length + regional.length) / cities.length).toFixed(4)),
    coveredCitySpecific: coveredCity,
    coveredRegional: coveredRegion,
    missingCities: pending.length,
    dishAssociations: cities.reduce((sum, city) => sum + city.dishes.length, 0),
    pendingReview: 0,
    missingImage: cities.reduce(
      (sum, city) => sum + city.dishes.filter((dish) => !dish.imageExists).length,
      0
    ),
    invalidCoord: cities.filter(
      (city) =>
        !Array.isArray(city.center) ||
        city.center.length !== 2 ||
        !Number.isFinite(city.center[0]) ||
        !Number.isFinite(city.center[1]) ||
        Math.abs(city.center[0]) > 180 ||
        Math.abs(city.center[1]) > 90
    ).length
  },
  byProvince,
  cities,
  legacyExtras
};

fs.writeFileSync(OUTPUT_FILE, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(
  JSON.stringify(
    {
      output: path.relative(ROOT, OUTPUT_FILE),
      total: report.stats.total,
      covered: report.stats.covered,
      regional: report.stats.regional,
      pending: report.stats.pending,
      displayable: report.stats.displayable,
      coverageRate: report.stats.coverageRate,
      displayableRate: report.stats.displayableRate,
      dishAssociations: report.stats.dishAssociations,
      byProvince: report.byProvince.map(
        (p) => `${p.provinceName} 专属${p.covered} 区域${p.regional} 待补${p.pending}/${p.total}`
      )
    },
    null,
    2
  )
);