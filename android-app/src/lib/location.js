/**
 * 单次前台定位。用于「附近美食」与打卡位置，不做后台追踪。
 * Android 原生走系统 LocationManager（不依赖 Google Play 服务）；
 * 浏览器开发态走 navigator.geolocation。
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { sameAdminName } from './geo.js';
import { api } from './api.js';

const NativeGeolocation = registerPlugin('NativeGeolocation');

const DEFAULT_TIMEOUT = 12_000;
const COARSE_TIMEOUT = 15_000;
const DEFAULT_MAX_AGE = 30_000;
const COARSE_MAX_AGE = 5 * 60_000;
// 最后一次兜底：只读系统缓存位置，绝不再等 GPS。是否使用由页面明确询问用户。
const CACHED_MAX_AGE = 7 * 24 * 60 * 60_000;
const CACHED_RECENT_MAX_AGE = 24 * 60 * 60_000;
const CACHED_TIMEOUT = 1_500;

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
  const ageMs = Number(pos?.ageMs);
  return {
    latitude,
    longitude,
    accuracy: Number(pos?.coords?.accuracy),
    timestamp: pos?.timestamp,
    ageMs: Number.isFinite(ageMs) ? ageMs : null,
    // 原生插件在返回系统缓存位置时会标记 stale；网页端没有这个标记。
    stale: Boolean(pos?.stale)
  };
}

function canFallback(error) {
  return error?.code === 'TIMEOUT' || error?.code === 'UNAVAILABLE';
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * APP 从后台被拉起、息屏后刚点亮时，WebView 可能已经执行 JS，但 Activity
 * 还没真正回到前台。Android 14+ 对前台定位有更严格的判定，过早请求会
 * 直接抛 UNAVAILABLE；先等页面可见再取位置，避免把“还没准备好”误报成定位失败。
 */
async function waitForVisible(timeout = 4000) {
  if (typeof document === 'undefined' || document.visibilityState === 'visible') return;
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      document.removeEventListener('visibilitychange', onChange);
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if (document.visibilityState === 'visible') finish();
    };
    const timer = setTimeout(finish, timeout);
    document.addEventListener('visibilitychange', onChange);
  });
}

/**
 * 部分 Android WebView 在 Activity 暂停时仍报告 visibilityState=visible；
 * 以前台状态为准再确认一次，避免从通知栏/后台唤起瞬间请求定位被系统拒绝。
 */
async function waitForActive(timeout = 4000) {
  if (!Capacitor.isNativePlatform()) return;
  try {
    const state = await App.getState();
    if (state?.isActive) return;
  } catch {
    return;
  }
  await new Promise((resolve) => {
    let settled = false;
    let handle = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (handle) {
        handle.then((listener) => listener?.remove()).catch(() => {});
      }
      resolve();
    };
    const timer = setTimeout(finish, timeout);
    handle = App.addListener('appStateChange', (state) => {
      if (state?.isActive) finish();
    }).catch(() => null);
  });
}

/**
 * 原生调用一次 UNAVAILABLE 时不要立刻判失败：部分机型在刚唤醒、定位服务
 * 刚初始化时会瞬时返回“暂时无法获取位置”，稍等后重试通常就能拿到首点。
 * 只重试 UNAVAILABLE；权限拒绝、定位关闭和超时都直接交给上层处理。
 */
async function nativePosition(options) {
  try {
    return readPosition(await NativeGeolocation.getCurrentPosition(options));
  } catch (rawError) {
    const error = normalizeLocationError(rawError);
    if (error.code !== 'UNAVAILABLE') throw error;
    await wait(900);
    return readPosition(await NativeGeolocation.getCurrentPosition(options));
  }
}

/**
 * 先尝试高精度，超时/不可用时再尝试网络定位。
 * Android 室内或冷启动时 GPS 经常在 12 秒内拿不到首点，直接判失败会误报；
 * 第二次使用低精度并接受 5 分钟内的缓存位置，通常能立即返回可用坐标。
 */
async function withCoarseFallback(invoke, attempts) {
  let firstTimeout = null;
  let lastError = null;
  for (let index = 0; index < attempts.length; index += 1) {
    try {
      return await invoke(attempts[index]);
    } catch (rawError) {
      const error = normalizeLocationError(rawError);
      lastError = error;
      if (error.code === 'TIMEOUT' && !firstTimeout) firstTimeout = error;
      if (!canFallback(error)) throw error;
      // 还有下一次尝试就继续。以前的实现固定两次后直接抛错，导致新加的
      // “读取系统缓存位置”第三步永远不会执行。
      if (index === attempts.length - 1) {
        throw firstTimeout || error;
      }
    }
  }
  throw firstTimeout || lastError || locationError('UNAVAILABLE');
}

let activePositionRequest = null;

/**
 * 同一时间只允许一个原生定位请求。原生插件为了防悬挂会“新请求取消旧请求”，
 * 如果启动定位和用户主动定位重叠，两边会互相取消并快速报失败；这里合并成
 * 同一个 Promise，谁先发起谁的超时参数生效，但所有调用方共享结果。
 */
export function getCurrentPosition(options = {}) {
  if (activePositionRequest) return activePositionRequest;
  const request = requestCurrentPosition(options);
  activePositionRequest = request;
  const clear = () => {
    if (activePositionRequest === request) activePositionRequest = null;
  };
  request.then(clear, clear);
  return request;
}

async function requestCurrentPosition({
  timeout = DEFAULT_TIMEOUT,
  maximumAge = DEFAULT_MAX_AGE
} = {}) {
  const attempts = [
    { enableHighAccuracy: true, timeout, maximumAge },
    {
      // 先快速看一眼 24 小时内的系统缓存；有就立即交给界面确认，
      // 不再让用户为了一个已知的旧位置再等 15 秒网络定位。
      enableHighAccuracy: false,
      timeout: CACHED_TIMEOUT,
      maximumAge: CACHED_RECENT_MAX_AGE
    },
    {
      enableHighAccuracy: false,
      timeout: Math.max(timeout, COARSE_TIMEOUT),
      maximumAge: Math.max(maximumAge, COARSE_MAX_AGE)
    },
    {
      // 最后兜底：室内/地下等完全没有新定位时，7 天内的 last known 也能用，
      // 但界面必须提示“上次位置”，不能冒充实时定位。
      enableHighAccuracy: false,
      timeout: CACHED_TIMEOUT,
      maximumAge: CACHED_MAX_AGE
    }
  ];

  if (Capacitor.isNativePlatform()) {
    await waitForActive();
    await waitForVisible();
    let permission;
    try {
      permission = await NativeGeolocation.requestPermissions();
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
      (options) => nativePosition(options),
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

/** 给“上次定位”提示用，避免把很久以前的坐标说成刚刚定位。 */
export function formatLocationAge(ageMs) {
  const value = Number(ageMs);
  if (!Number.isFinite(value) || value < 0) return '时间未知';
  if (value < 60_000) return '刚刚';
  if (value < 60 * 60_000) return `${Math.round(value / 60_000)} 分钟前`;
  if (value < 24 * 60 * 60_000) return `${Math.round(value / (60 * 60_000))} 小时前`;
  return `${Math.round(value / (24 * 60 * 60_000))} 天前`;
}