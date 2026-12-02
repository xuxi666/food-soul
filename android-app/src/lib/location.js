/**
 * 单次前台定位。用于「附近美食」与打卡位置，不做后台追踪。
 * 原生走 @capacitor/geolocation；浏览器开发态走 navigator.geolocation。
 */
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { sameAdminName } from './geo.js';
import { api } from './api.js';

const DEFAULT_TIMEOUT = 12_000;
const COARSE_TIMEOUT = 15_000;
const DEFAULT_MAX_AGE = 30_000;
const COARSE_MAX_AGE = 5 * 60_000;

const ERROR_MESSAGES = {
  PERMISSION_DENIED: '定位权限未开启，请在系统设置中允许定位，或手动选择城市',
  LOCATION_DISABLED: '系统定位服务未开启，请打开手机定位后重试，或手动选择城市',
  TIMEOUT: '定位未完成，已尝试网络定位；可点定位按钮重试或手动选择城市',
  UNAVAILABLE: '暂时无法获取位置，可到开阔处重试或手动选择城市'
};

function locationError(code, cause) {
  const err = new Error(ERROR_MESSAGES[code] || ERROR_MESSAGES.UNAVAILABLE);
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

/**
 * Capacitor 原生定位错误码形如 OS-PLUG-GLOC-0010，不能按浏览器数字 code 判断。
 * 这里同时兼容插件字符串错误码和 Web navigator.geolocation 的数字错误码。
 */
export function normalizeLocationError(error) {
  const rawCode = String(error?.code ?? '').trim();
  const pluginCode = Number(/OS-PLUG-GLOC-(\d+)/i.exec(rawCode)?.[1] || 0);
  const text = `${rawCode} ${error?.message ?? ''}`;

  if (pluginCode === 3) return locationError('PERMISSION_DENIED', error);
  if (pluginCode === 7 || pluginCode === 9 || pluginCode === 16) {
    return locationError('LOCATION_DISABLED', error);
  }
  if (pluginCode === 10 || pluginCode === 11) return locationError('TIMEOUT', error);

  if (rawCode === '1' || /denied|permission/i.test(text)) {
    return locationError('PERMISSION_DENIED', error);
  }
  if (rawCode === '3' || /timeout|timed out|in time|超时/i.test(text)) {
    return locationError('TIMEOUT', error);
  }
  if (/not enabled|disabled|location services|定位服务.*(关闭|未开)/i.test(text)) {
    return locationError('LOCATION_DISABLED', error);
  }
  if (rawCode === '2' || pluginCode === 2 || /unavailable|位置不可用/i.test(text)) {
    return locationError('UNAVAILABLE', error);
  }
  return locationError('UNAVAILABLE', error);
}

function readPosition(pos) {
  const latitude = Number(pos?.coords?.latitude);
  const longitude = Number(pos?.coords?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw locationError('UNAVAILABLE');
  }
  return {
    latitude,
    longitude,
    accuracy: Number(pos?.coords?.accuracy),
    timestamp: pos?.timestamp
  };
}

function canFallback(error) {
  return error?.code === 'TIMEOUT' || error?.code === 'UNAVAILABLE';
}

/**
 * 先尝试高精度，超时/不可用时再尝试网络定位。
 * Android 室内或冷启动时 GPS 经常在 12 秒内拿不到首点，直接判失败会误报；
 * 第二次使用低精度并接受 5 分钟内的缓存位置，通常能立即返回可用坐标。
 */
async function withCoarseFallback(invoke, attempts) {
  let firstError = null;
  for (let index = 0; index < attempts.length; index += 1) {
    try {
      return await invoke(attempts[index]);
    } catch (rawError) {
      const error = normalizeLocationError(rawError);
      if (!firstError) {
        firstError = error;
        if (!canFallback(error)) throw error;
        continue;
      }
      if (!canFallback(error)) throw error;
      // 两次都失败时优先保留“超时”，它比泛化的“不可用”更有指导意义。
      throw firstError.code === 'TIMEOUT' ? firstError : error;
    }
  }
  throw firstError || locationError('UNAVAILABLE');
}

export async function getCurrentPosition({
  timeout = DEFAULT_TIMEOUT,
  maximumAge = DEFAULT_MAX_AGE
} = {}) {
  const attempts = [
    { enableHighAccuracy: true, timeout, maximumAge },
    {
      enableHighAccuracy: false,
      timeout: Math.max(timeout, COARSE_TIMEOUT),
      maximumAge: Math.max(maximumAge, COARSE_MAX_AGE)
    }
  ];

  if (Capacitor.isNativePlatform()) {
    let permission;
    try {
      permission = await Geolocation.requestPermissions();
    } catch (error) {
      throw normalizeLocationError(error);
    }
    const fineGranted = permission.location === 'granted';
    const coarseGranted = permission.coarseLocation === 'granted';
    if (!fineGranted && !coarseGranted) {
      throw locationError('PERMISSION_DENIED');
    }
    // Android 12+ 允许用户只给“大致位置”。这时再请求高精度会被系统直接拒绝，
    // 不应把这种情况误报成定位失败；直接从网络定位开始。
    return withCoarseFallback(
      (options) => Geolocation.getCurrentPosition(options).then(readPosition),
      fineGranted ? attempts : attempts.slice(1)
    );
  }

  if (!navigator.geolocation) {
    throw locationError('UNAVAILABLE');
  }
  return withCoarseFallback(
    (options) =>
      new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve(readPosition(pos)),
          (error) => reject(error),
          options
        );
      }),
    attempts
  );
}

/**
 * 逆地理编码：把设备 WGS84 经纬度解析成省、市、区县、街道。
 * 服务端代理查询并缓存；不会用 IP 或“最近城市”冒充定位结果。
 */
export async function reverseGeocode(latitude, longitude) {
  const data = await api.map.reverse(latitude, longitude);
  return {
    ...data,
    province: data.province || '',
    city: data.city || '',
    district: data.district || '',
    street: data.street || '',
    cityAdcode: data.cityAdcode || '',
    districtAdcode: data.districtAdcode || ''
  };
}

export function findCatalogCity(cities, address) {
  if (!Array.isArray(cities) || !address) return null;
  const byCode = address.cityAdcode
    ? cities.find((city) => city.adcode && String(city.adcode) === String(address.cityAdcode))
    : null;
  if (byCode) return byCode;
  return cities.find((city) => sameAdminName(city.name, address.city)) || null;
}

/** 城市中心之间的球面距离（km）。只用于“最近城市”，不用于精确导航。 */
export function distanceKm(a, b) {
  if (!a || !b) return Infinity;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const lat1 = a.latitude * rad;
  const lat2 = b.latitude * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function nearestCity(cities, latitude, longitude) {
  let best = null;
  let bestDistance = Infinity;
  for (const city of cities || []) {
    if (!Array.isArray(city.coord)) continue;
    const d = distanceKm(
      { latitude, longitude },
      { latitude: city.coord[1], longitude: city.coord[0] }
    );
    if (d < bestDistance) {
      bestDistance = d;
      best = city;
    }
  }
  return best ? { city: best, distance: bestDistance } : null;
}

export function formatDistance(km) {
  if (!Number.isFinite(km)) return '';
  if (km < 1) return '不到 1 km';
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

export function formatAccuracy(meters) {
  if (!Number.isFinite(meters)) return '';
  if (meters < 100) return `约 ${Math.round(meters)} 米`;
  return `约 ${(meters / 1000).toFixed(1)} 公里`;
}