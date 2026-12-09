import { api } from './api.js';

/** 菜名只在同一道菜内比较；括号补充、空白和常见标点不参与匹配。 */
export function normalizeDishName(value) {
  return String(value || '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[\s\u3000·・,，。.!！?？、:：;；'"“”‘’\-—_]/g, '')
    .slice(0, 30);
}

export function sameDishName(a, b) {
  const left = normalizeDishName(a);
  const right = normalizeDishName(b);
  return Boolean(left && right && left === right);
}

function imageResult(url, { source = '', match = '', status = 'success', reason = '' } = {}) {
  return {
    url: String(url || ''),
    source: String(source || ''),
    match: String(match || ''),
    status: String(status || 'success'),
    reason: String(reason || '')
  };
}

/**
 * 只接受能证明属于当前菜名的现成图片：
 * - /api/recipe 返回的 matchedDish 必须是同一菜名；
 * - 服务端补图只接受 strict（标题命中菜名）的结果。
 */
export function imageFromRecipeData(data, dishName = '') {
  const name = String(dishName || data?.recipe?.dish_name || data?.dish_name || '');
  const direct = data?.image;
  if (direct && typeof direct === 'object') {
    const match = String(direct.match || '');
    const url = String(direct.url || '');
    if (url && (match === 'strict' || match === 'local_exact' || !match)) {
      return imageResult(url, {
        source: direct.source || direct.imageSource || 'recipe',
        match,
        status: 'success'
      });
    }
  }
  const matched = data?.matchedDish;
  if (matched?.image && sameDishName(matched.name, name)) {
    return imageResult(matched.image, {
      source: 'library',
      match: 'library_exact',
      status: 'success'
    });
  }
  return null;
}

/** 调用现有公开图片检索接口；失败返回 missing/error，不抛出到菜谱正文。 */
export async function fetchDishImage({ name, ingredients = [], flavor = [], description = '', signal } = {}) {
  const dishName = String(name || '').trim().slice(0, 40);
  if (!dishName) return imageResult('', { status: 'missing', reason: 'dish_name_required' });
  try {
    const res = await api.recommendations.image(
      {
        name: dishName,
        ingredients: (Array.isArray(ingredients) ? ingredients : []).map((x) => String(x || '')).filter(Boolean).slice(0, 12),
        flavor: (Array.isArray(flavor) ? flavor : []).map((x) => String(x || '')).filter(Boolean).slice(0, 6),
        description: String(description || '').slice(0, 240)
      },
      { signal }
    );
    const url = String(res?.imageUrl || res?.image || '');
    if (!url) {
      return imageResult('', {
        status: res?.imageStatus === 'error' ? 'error' : 'missing',
        reason: res?.reason || res?.imageStatus || 'image_not_found'
      });
    }
    return imageResult(url, {
      source: res?.imageSource || 'search',
      match: res?.match || '',
      status: 'success'
    });
  } catch (error) {
    if (error?.name === 'AbortError' || error?.code === 'aborted') throw error;
    return imageResult('', {
      status: 'error',
      reason: String(error?.message || 'image_request_failed').slice(0, 120)
    });
  }
}

/**
 * 菜谱成品图解析顺序：
 *   1. 用户原本就有的准确匹配图（推荐卡、历史记录）；
 *   2. 图鉴/菜谱接口返回的同名菜品图；
 *   3. 复用现有公开图片检索。
 * 只有菜名一致时才复用旧图，避免换菜后串图。
 */
export async function loadRecipeImage({
  name,
  data = null,
  fallbackUrl = '',
  fallbackName = '',
  ingredients = [],
  flavor = [],
  description = '',
  signal,
  force = false
} = {}) {
  if (!force) {
    const existing = imageFromRecipeData(data, name);
    if (existing) return existing;
    if (fallbackUrl && (!fallbackName || sameDishName(fallbackName, name))) {
      return imageResult(fallbackUrl, { source: 'existing', match: 'existing', status: 'success' });
    }
  }
  return fetchDishImage({ name, ingredients, flavor, description, signal });
}