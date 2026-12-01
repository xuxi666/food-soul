/**
 * 地图地理工具：WGS84 → GCJ-02，以及离线城市索引辅助的逆地理编码。
 *
 * 定位原始坐标来自设备 GPS，是 WGS84；高德/腾讯底图与 DataV 行政区划使用 GCJ-02。
 * 只在「地图显示」和「GCJ 底图叠加」时转换，数据库仍保存设备原始 WGS84。
 */
import fs from 'node:fs';
import https from 'node:https';

const CHINA_CITY_INDEX = JSON.parse(
  fs.readFileSync(new URL('./data/china-city-index.json', import.meta.url), 'utf8')
);

// 逆地理服务的市级结果在沧州/天津等边界会串市；本地 bbox 索引只能证明“在附近”，
// 不能证明“在行政区内”。这里懒加载市级边界多边形，仅在服务结果与本地候选不一致时
// 做一次 point-in-polygon 复核，避免把沧州写成天津。文件按需读取，不进入首屏。
let cityPolygonFeatures = null;
let cityPolygonIndex = null;

function buildPolygonIndex() {
  if (cityPolygonIndex) return cityPolygonIndex;
  const file = JSON.parse(
    fs.readFileSync(new URL('./data/china-city-polygons.json', import.meta.url), 'utf8')
  );
  cityPolygonFeatures = Array.isArray(file.features) ? file.features : [];
  cityPolygonIndex = [];
  for (const feature of cityPolygonFeatures) {
    const props = feature.properties || {};
    const bbox = geometryBbox(feature.geometry);
    if (!bbox) continue;
    cityPolygonIndex.push({
      adcode: String(props.adcode || ''),
      name: props.name || '',
      provinceAdcode: String(props.provinceAdcode || ''),
      provinceName: props.provinceName || '',
      bbox,
      geometry: feature.geometry
    });
  }
  return cityPolygonIndex;
}

function geometryBbox(geometry) {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  const add = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      minLng = Math.min(minLng, coords[0]);
      minLat = Math.min(minLat, coords[1]);
      maxLng = Math.max(maxLng, coords[0]);
      maxLat = Math.max(maxLat, coords[1]);
      return;
    }
    for (const child of coords) add(child);
  };
  add(geometry?.coordinates);
  if (!Number.isFinite(minLng)) return null;
  return [minLng, minLat, maxLng, maxLat];
}

function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygonGeometry(lng, lat, geometry) {
  if (!geometry) return false;
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];
  for (const polygon of polygons) {
    if (!polygon?.[0] || !pointInRing(lng, lat, polygon[0])) continue;
    // 内环是洞；落在洞里就不属于该行政区。
    if (polygon.slice(1).some((hole) => pointInRing(lng, lat, hole))) continue;
    return true;
  }
  return false;
}

function cityPolygonAt(lng, lat) {
  const index = buildPolygonIndex();
  let best = null;
  for (const city of index) {
    if (!inside(city.bbox, lng, lat)) continue;
    if (!pointInPolygonGeometry(lng, lat, city.geometry)) continue;
    if (!best || area(city.bbox) < area(best.bbox)) best = city;
  }
  return best;
}

const A = 6378245.0;
const EE = 0.00669342162296594323;

function outOfChina(lng, lat) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
  return ret;
}

export function wgs84ToGcj02(lng, lat) {
  const x = Number(lng);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { lng: NaN, lat: NaN };
  if (outOfChina(x, y)) return { lng: x, lat: y };
  let dLat = transformLat(x - 105.0, y - 35.0);
  let dLng = transformLng(x - 105.0, y - 35.0);
  const radLat = (y / 180.0) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * Math.PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return { lng: x + dLng, lat: y + dLat };
}

export function outOfChinaBounds(lng, lat) {
  return outOfChina(Number(lng), Number(lat));
}

function normalizeName(value) {
  return String(value || '')
    .replace(/[\s·]/g, '')
    .replace(/(特别行政区|维吾尔自治区|壮族自治区|回族自治区|自治区|自治州|自治县|省|市|地区|盟|区|县)$/g, '');
}

function inside(box, lng, lat) {
  return lng >= box[0] && lat >= box[1] && lng <= box[2] && lat <= box[3];
}

function area(box) {
  return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
}

export function cityCandidates(lng, lat) {
  return CHINA_CITY_INDEX.filter((city) => inside(city.bbox, Number(lng), Number(lat))).sort(
    (a, b) => area(a.bbox) - area(b.bbox)
  );
}

function compactCode(value) {
  return String(value || '').replace(/\s+/g, '');
}

function adcodeFrom(value, fallback = '') {
  const code = compactCode(value);
  return /^\d{6}$/.test(code) ? code : fallback;
}

function readAddress(payload) {
  const admin = payload?.localityInfo?.administrative || [];
  const at = (level) => admin.find((item) => Number(item?.adminLevel) === level)?.name || '';
  const province = at(4) || payload?.principalSubdivision || '';
  const city = at(5) || payload?.city || '';
  const district = at(6) || payload?.locality || '';
  const street =
    [...admin]
      .reverse()
      .find((item) => Number(item?.adminLevel) >= 8 && /(街道|镇|乡|苏木)$/.test(String(item?.name || '')))?.name || '';

  const cityAdmin = [...admin].reverse().find((item) => Number(item?.adminLevel) === 5);
  const districtAdmin = [...admin].reverse().find((item) => Number(item?.adminLevel) === 6);
  const provinceAdmin = [...admin].find((item) => Number(item?.adminLevel) === 4);
  const streetAdmin = [...admin].reverse().find((item) => Number(item?.adminLevel) >= 8);

  let cityAdcode = adcodeFrom(cityAdmin?.chinaAdminCode);
  const districtAdcode = adcodeFrom(districtAdmin?.chinaAdminCode);
  const municipalities = {
    北京市: '110000',
    天津市: '120000',
    上海市: '310000',
    重庆市: '500000'
  };
  if (municipalities[province] || municipalities[city]) {
    cityAdcode = municipalities[province] || municipalities[city];
  }
  if (!cityAdcode && districtAdcode) cityAdcode = `${districtAdcode.slice(0, 4)}00`;
  if (!cityAdcode && /^\d{6}$/.test(String(payload?.city || ''))) cityAdcode = String(payload.city);
  let provinceAdcode = adcodeFrom(
    provinceAdmin?.chinaAdminCode,
    cityAdcode ? `${cityAdcode.slice(0, 2)}0000` : ''
  );
  if (!provinceAdcode && cityAdcode) provinceAdcode = `${cityAdcode.slice(0, 2)}0000`;

  return {
    province,
    city,
    district,
    street,
    provinceAdcode,
    cityAdcode,
    districtAdcode,
    streetAdcode: adcodeFrom(streetAdmin?.chinaAdminCode)
  };
}

function displayName(address) {
  const parts = [address.province, address.city, address.district, address.street].filter(Boolean);
  return [...new Set(parts)].join(' · ');
}

const cache = new Map();
const CACHE_MAX = 600;

function remember(key, value) {
  if (cache.size >= CACHE_MAX) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, value);
}

function guardCity(address, lng, lat) {
  const candidates = cityCandidates(lng, lat);
  if (!candidates.length) return { address, candidates: 0, overridden: false };
  const matched = candidates.find(
    (city) =>
      normalizeName(city.name) === normalizeName(address.city) ||
      (address.cityAdcode && String(city.adcode) === String(address.cityAdcode))
  );
  if (matched) return { address, candidates: candidates.length, overridden: false };

  // 先用真实多边形复核，而不是只看 bbox。这样沧州/天津这种 bbox 相交的边界点
  // 不会被“多个候选就保留错误结果”放过。
  const polygonCity = cityPolygonAt(lng, lat);
  if (polygonCity) {
    const sameName =
      normalizeName(polygonCity.name) === normalizeName(address.city) ||
      normalizeName(polygonCity.name) === normalizeName(address.district);
    const sameAdcode =
      address.cityAdcode && String(polygonCity.adcode) === String(address.cityAdcode);
    // 县级点可能只落在所属地级市多边形里；4 位前缀相同视为同一父级，不强行降级。
    const sameParentPrefix =
      address.cityAdcode &&
      String(polygonCity.adcode).slice(0, 4) === String(address.cityAdcode).slice(0, 4);
    if (!sameName && !sameAdcode && !sameParentPrefix) {
      return {
        address: {
          ...address,
          province: polygonCity.provinceName || address.province,
          city: polygonCity.name,
          provinceAdcode: polygonCity.provinceAdcode || address.provinceAdcode,
          cityAdcode: polygonCity.adcode,
          district: '',
          districtAdcode: '',
          street: '',
          streetAdcode: ''
        },
        candidates: candidates.length,
        overridden: true
      };
    }
  }

  // 没有多边形命中时退回 bbox 逻辑：只有一个候选才纠正，多候选不猜。
  if (candidates.length === 1) {
    const fixed = candidates[0];
    return {
      address: {
        ...address,
        province: fixed.provinceName || address.province,
        city: fixed.name,
        provinceAdcode: fixed.provinceAdcode || address.provinceAdcode,
        cityAdcode: fixed.adcode,
        district: '',
        districtAdcode: '',
        street: '',
        streetAdcode: ''
      },
      candidates: 1,
      overridden: true
    };
  }
  return { address, candidates: candidates.length, overridden: false };
}

/**
 * 强制 IPv4 的 JSON 请求。
 * 生产服务器到 BigDataCloud 的 IPv6 路径会挂起，Node fetch 的 happy-eyeballs
 * 在部分网络下仍会选中不可用地址；显式 family=4 与 curl 的行为一致。
 */
function fetchJsonIPv4(url, timeoutMs = 5500) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        family: 4,
        timeout: timeoutMs,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'FoodSoul-Android-Map/0.3 (reverse geocoding)'
        }
      },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`逆地理服务 HTTP ${res.statusCode}`));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 512 * 1024) req.destroy(new Error('逆地理响应过大'));
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('逆地理响应不是合法 JSON'));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('逆地理服务超时')));
    req.on('error', reject);
  });
}

export async function reverseGeocode(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    const err = new Error('经纬度不合法');
    err.status = 400;
    throw err;
  }
  if (outOfChina(lng, lat)) {
    const err = new Error('当前位置不在中国大陆地图范围内');
    err.status = 400;
    throw err;
  }

  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const cached = cache.get(key);
  if (cached) return { ...cached, cached: true };

  const url = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lng));
  url.searchParams.set('localityLanguage', 'zh-Hans');

  try {
    const payload = await fetchJsonIPv4(url, 5500);
    if (payload?.countryCode && payload.countryCode !== 'CN') {
      const err = new Error('当前位置不在中国大陆');
      err.status = 400;
      throw err;
    }
    const raw = readAddress(payload);
    if (!raw.city && !raw.province) throw new Error('逆地理服务没有返回行政区');
    const guarded = guardCity(raw, lng, lat);
    const result = {
      ok: true,
      ...guarded.address,
      displayName: displayName(guarded.address),
      source: 'BigDataCloud · GeoNames/OpenStreetMap',
      coordinateSystem: 'WGS84',
      degraded: false,
      guard: guarded.overridden ? 'local-city-boundary' : 'none',
      candidates: guarded.candidates
    };
    remember(key, result);
    return result;
  } catch (error) {
    const candidates = cityCandidates(lng, lat);
    if (candidates.length === 1) {
      const city = candidates[0];
      const fallback = {
        ok: true,
        province: city.provinceName,
        city: city.name,
        district: '',
        street: '',
        provinceAdcode: city.provinceAdcode,
        cityAdcode: city.adcode,
        districtAdcode: '',
        streetAdcode: '',
        displayName: [city.provinceName, city.name].filter(Boolean).join(' · '),
        source: '本地市级行政区索引',
        coordinateSystem: 'WGS84',
        degraded: true,
        guard: 'local-city-boundary',
        candidates: 1,
        warning: '逆地理服务暂不可用，只识别到城市；区县和街道请手动补充'
      };
      remember(key, fallback);
      return fallback;
    }
    const err = new Error('暂时无法解析当前位置，请手动选择省、市、区县');
    err.status = 502;
    err.cause = error;
    throw err;
  }
}

export const CHINA_CITIES = CHINA_CITY_INDEX;