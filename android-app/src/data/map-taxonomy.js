/**
 * 地图专用视觉分类。名称/ID 复用 APP taxonomy；
 * 颜色按「美食地图」设计稿固定，不跟着普通页面强调色变化。
 */
export const MAP_CUISINE_COLORS = {
  chuan: '#C64B3D',
  lu: '#B88B43',
  yue: '#4F947B',
  su: '#6588B5',
  zhe: '#6E9B91',
  min: '#B77A9C',
  xiang: '#D47B45',
  hui: '#8A79A9'
};

export const MAP_TASTE_COLORS = {
  mala: '#B94132',
  xiangla: '#D47B45',
  suanla: '#C98A3F',
  qingxian: '#5E9C86',
  xianxian: '#6588B5',
  xiantian: '#B77A9C',
  jiangxiang: '#8A6A45',
  chunhou: '#8A79A9'
};

export const MAP_NEUTRAL = '#EEE7DA';
export const MAP_NEUTRAL_DEEP = '#E2D8C7';
export const MAP_BRAND = '#B94132';
export const MAP_GOLD = '#B89A63';

export function colorForCategory(mode, id) {
  const table = mode === 'taste' ? MAP_TASTE_COLORS : MAP_CUISINE_COLORS;
  return table[id] || MAP_GOLD;
}