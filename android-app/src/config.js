/**
 * APP 运行配置。
 *
 * - 浏览器开发：走 Vite 代理，API_BASE 为空。
 * - 原生包：必须使用绝对地址；正式发布前把 VITE_API_BASE_URL 换成 HTTPS 正式域名。
 * - 绝不在这里写任何模型密钥、管理员邮箱或数据库信息。
 */
const capacitor = typeof window !== 'undefined' ? window.Capacitor : null;
const protocol = typeof location !== 'undefined' ? location.protocol : '';
export const IS_NATIVE = Boolean(
  capacitor?.isNativePlatform?.() || protocol === 'capacitor:' || protocol === 'ionic:'
);

const envBase = String(import.meta.env.VITE_API_BASE_URL || '').trim();
const nativeFallback = 'http://115.29.162.117';

export const API_BASE = (
  envBase || (IS_NATIVE ? nativeFallback : '')
).replace(/\/+$/, '');

export const IS_DEV = Boolean(import.meta.env.DEV);
export const APP_NAME = '食有灵 FOOD SOUL';
export const APP_VERSION = '0.9.8';
export const APP_BUILD = 55;
export const API_TIMEOUT = 45_000;
export const AI_TIMEOUT = 120_000;

/** 把服务端返回的 /dishes/x.jpg 之类的相对地址变成可加载地址 */
export function mediaUrl(path) {
  const value = String(path || '').trim();
  if (!value) return '';
  if (/^(https?:|data:|blob:|file:)/i.test(value)) return value;
  if (value.startsWith('//')) return `https:${value}`;
  return `${API_BASE}${value.startsWith('/') ? '' : '/'}${value}`;
}

export function apiUrl(path) {
  const value = String(path || '');
  if (/^https?:/i.test(value)) return value;
  return `${API_BASE}${value.startsWith('/') ? '' : '/'}${value}`;
}

export function openExternal(url) {
  const value = String(url || '').trim();
  if (!value) return;
  try {
    window.open(value, '_blank', 'noopener,noreferrer');
  } catch {
    location.href = value;
  }
}
