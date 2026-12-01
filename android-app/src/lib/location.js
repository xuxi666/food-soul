/**
 * 单次前台定位。用于「附近美食」与打卡位置，不做后台追踪。
 * 原生走 @capacitor/geolocation；浏览器开发态走 navigator.geolocation。
 */
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { sameAdminName } from './geo.js';
import { api } from './api.js';

function normalizeError(error) {
  const rawCode = Number(error?.code);
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  if (rawCode === 1 || /denied|permission/i.test(text)) {
    const err = new Error('定位权限未开启，可手动选择城市');
    err.code = 'PERMISSION_DENIED';
    return err;
  }
  if (rawCode === 3 || /timeout|超时/i.test(text)) {
    const err = new Error('定位超时，请到开阔处重试或手动选择城市');
    err.code = 'TIMEOUT';
    return err;
  }
  if (rawCode === 2 || /unavailable|位置不可用/i.test(text)) {
    const err = new Error('暂时无法获取位置，可手动选择城市');
    err.code = 'UNAVAILABLE';
    return err;
  }
  const err = new Error('暂时无法获取位置，可手动选择城市');
  err.code = 'UNAVAILABLE';
  return err;
}

export async function getCurrentPosition({ timeout = 15_000 } = {}) {
  if (Capacitor.isNativePlatform()) {
    try {
      const permission = await Geolocation.requestPermissions();
      if (permission.location !== 'granted' && permission.coarseLocation !== 'granted') {
        const err = new Error('定位权限未开启，可手动选择城市');
        err.code = 'PERMISSION_DENIED';
        throw err;
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: true,
        timeout,
        maximumAge: 0
      });
      return {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: pos.timestamp
      };
    } catch (error) {
      throw normalizeError(error);
    }
  }
  if (!navigator.geolocation) {
    const err = new Error('当前环境不支持定位，请手动选择城市');
    err.code = 'UNAVAILABLE';
    throw err;
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          timestamp: pos.timestamp
        }),
      (error) => reject(normalizeError(error)),
      { enableHighAccuracy: true, timeout, maximumAge: 0 }
    );
  });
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