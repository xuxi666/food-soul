import { CUISINES } from '../data/taxonomy.js';
import { api } from './api.js';

/**
 * 读取「数字画册」的完整菜品集合。
 *
 * 图鉴首屏的「全部」就是按八大菜系逐个取站内菜品再按 id 去重；
 * 首页搜索复用同一条读取路径，保证搜索结果与数字画册完全一致。
 * 这里不使用 Promise.allSettled：搜索必须在八页都成功后才算完整，
 * 否则会把「只读到一半」误判成「画册里没有这道菜」。
 */
export async function loadAtlasDishes() {
  const pages = await Promise.all(
    CUISINES.map((cuisine) => api.dishes({ kind: 'cuisine', id: cuisine.id, limit: 120 }))
  );
  const seen = new Set();
  const items = [];
  pages.forEach((page) => {
    (Array.isArray(page?.items) ? page.items : []).forEach((dish) => {
      if (!dish?.id || !dish?.name || seen.has(dish.id)) return;
      seen.add(dish.id);
      items.push(dish);
    });
  });
  return items;
}