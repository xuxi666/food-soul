/**
 * 地图首次启动定位。
 *
 * 只在前台请求一次真实设备位置（WGS84），交给现有 /map/reverse 解析真实省市区；
 * 不读取 IP、不伪造城市，也不安装 watchPosition。结果只在当前 APP 进程的
 * sessionStorage 中复用，因此切换底部导航不会反复请求或抢回视图。
 *
 * 权限被拒绝/定位失败时只记录一次失败，不阻断 APP 或地图；用户仍可点地图里的
 * 定位按钮重试，或用手动城市选择。
 */
import { getCurrentPosition, reverseGeocode } from './location.js';

const RESULT_KEY = 'foodsoul.map.auto-location.v1';
const ATTEMPT_KEY = 'foodsoul.map.auto-location.attempted.v1';
export const AUTO_LOCATION_EVENT = 'foodsoul:auto-location';

let pending = null;

function readStorage(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* 隐私模式禁用 sessionStorage 时只影响复用，不阻断本次定位 */
  }
}

function readResult() {
  const raw = readStorage(RESULT_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    return value;
  } catch {
    return null;
  }
}

function remember(result) {
  writeStorage(RESULT_KEY, JSON.stringify(result));
  window.dispatchEvent(new CustomEvent(AUTO_LOCATION_EVENT, { detail: result }));
  return result;
}

/** 已完成的启动定位结果；失败结果也保留，用于地图给出一次提示。 */
export function getAutoLocationState() {
  return readResult();
}

/**
 * 首次进入 APP 时调用。同一 WebView 进程内只会真正请求一次；
 * 如果本次已经请求过（成功或失败），后续页面直接读取缓存。
 */
export function ensureAutoLocation() {
  if (pending) return pending;
  const cached = readResult();
  if (cached) return Promise.resolve(cached);
  if (readStorage(ATTEMPT_KEY) === '1') return Promise.resolve(null);
  writeStorage(ATTEMPT_KEY, '1');

  pending = (async () => {
    let result;
    try {
      const position = await getCurrentPosition();
      let address = null;
      let addressError = '';
      try {
        address = await reverseGeocode(position.latitude, position.longitude);
      } catch (error) {
        // 坐标已经拿到；省市区解析失败时不能让用户误以为定位失败，
        // 但也不能编一个省份，地图会在真实坐标附近给省级视角兜底。
        addressError = String(error?.message || '地址解析失败');
      }
      result = {
        ...position,
        latitude: Number(position.latitude),
        longitude: Number(position.longitude),
        province: address?.province || '',
        city: address?.city || '',
        district: address?.district || '',
        street: address?.street || '',
        cityAdcode: address?.cityAdcode || '',
        districtAdcode: address?.districtAdcode || '',
        addressError,
        at: Date.now()
      };
    } catch (error) {
      result = {
        error: String(error?.message || '定位失败'),
        code: String(error?.code || ''),
        at: Date.now()
      };
    }
    return remember(result);
  })();

  return pending.finally(() => {
    pending = null;
  });
}