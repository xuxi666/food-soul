/**
 * 菜品身份归一化。
 *
 * 代表菜去重不能只比较 dishId，也不能只比较 display name：
 * 同名异写、别名、全半角/空格/标点差异都可能让同一道菜被重复认领。
 * 这里把菜名与 app 已有的 aliases 做 NFKC + 去空白/标点归一化，
 * 只用于“是否可能是同一道菜”的校验，不写回菜品数据，也不改图鉴。
 */
export function normalizeDishName(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u00a0·•\-—–_/\\()（）【】\[\]「」『』,，.。:：;；'"“”‘’]/g, '');
}

export function dishIdentityKeys(dish) {
  const names = [dish?.name, ...(Array.isArray(dish?.aliases) ? dish.aliases : [])];
  return [...new Set(names.map(normalizeDishName).filter(Boolean))];
}