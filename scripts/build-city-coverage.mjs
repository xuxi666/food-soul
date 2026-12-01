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

const target = universe.filter(
  (city) => city.level === 'municipality' || city.level === 'prefecture'
);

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

const cities = target.map((city) => {
  const legacy = adcodeToLegacy.get(city.adcode);
  const mapped = dishByAdcode.get(city.adcode) || [];
  const dishes = mapped
    .map(({ dishId, place }) => dishEntry(dishId, place))
    .filter((entry) => entry.imageExists);
  const covered = dishes.length > 0;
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
    status: covered ? 'covered' : 'pending',
    coverageKind: covered ? 'city' : 'none',
    dishes,
    pendingReason: covered ? '' : '暂无可核实的城市专属代表菜；按规则留空，不用同省区域菜硬填。'
  };
});

const covered = cities.filter((city) => city.status === 'covered');
const pending = cities.filter((city) => city.status === 'pending');
const coveredCity = cities.filter((city) => city.coverageKind === 'city').length;
const coveredRegion = cities.filter((city) => city.coverageKind === 'region').length;
const byProvinceMap = new Map();
for (const city of cities) {
  if (!byProvinceMap.has(city.provinceAdcode)) {
    byProvinceMap.set(city.provinceAdcode, {
      provinceAdcode: city.provinceAdcode,
      provinceName: city.provinceName,
      total: 0,
      covered: 0,
      pending: 0
    });
  }
  const row = byProvinceMap.get(city.provinceAdcode);
  row.total += 1;
  if (city.status === 'covered') row.covered += 1;
  else row.pending += 1;
}
const byProvince = [...byProvinceMap.values()]
  .map((row) => ({ ...row, coverageRate: row.total ? Number((row.covered / row.total).toFixed(4)) : 0 }))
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
    version: 1,
    generatedAt: new Date().toISOString(),
    scope: 'prefecture-level-and-municipalities',
    phaseLabel: '第一阶段：337 个直辖市/地级行政区；393 个县级市下一阶段',
    targetCount: 337,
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
      '只计入能明确对应到本城市的城市专属菜 scope=city；没有可靠城市专属来源的城市留空 pending，不使用同省区域代表菜硬填。',
    disclaimer:
      '本文件是覆盖台账，不是“337 城全部有独有发源菜”的证明；pending 城市表示当前没有可核实的城市专属代表菜。'
  },
  stats: {
    total: cities.length,
    covered: covered.length,
    pending: pending.length,
    coverageRate: Number((covered.length / cities.length).toFixed(4)),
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
      pending: report.stats.pending,
      coverageRate: report.stats.coverageRate,
      dishAssociations: report.stats.dishAssociations,
      byProvince: report.byProvince.map((p) => `${p.provinceName} ${p.covered}/${p.total}`)
    },
    null,
    2
  )
);