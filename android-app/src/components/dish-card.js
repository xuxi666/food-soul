import { CUISINE_BY_ID, TASTE_BY_ID } from '../data/taxonomy.js';
import { isFavorite } from '../lib/store.js';
import { html, icon, image, minutes, raw, truncate } from '../lib/ui.js';

/**
 * 通用菜品卡。数据必须来自 /api/dishes，不生成虚构菜品。
 */
export function dishCard(dish, { compact = false, showFavorite = true } = {}) {
  if (!dish?.id) return raw('');
  const cuisine = CUISINE_BY_ID[dish.cuisine];
  const tastes = (dish.tastes || []).map((id) => TASTE_BY_ID[id]?.name || id).filter(Boolean).slice(0, 2);
  const mins = minutes(dish);
  const fav = isFavorite(dish.id);
  return html`
    <article class="dish-card ${compact ? 'dish-card--compact' : ''}">
      <a class="dish-card__media" href="/dishes/${encodeURIComponent(dish.id)}" data-nav aria-label="查看 ${dish.name}">
        ${image(dish.image, dish.alt || dish.name, { name: dish.name, className: 'dish-card__img' })}
        <span class="dish-card__shade"></span>
        ${tastes.length ? html`<span class="dish-card__tags">${tastes.map((x) => html`<i>${x}</i>`)}</span>` : ''}
        ${dish.aiGenerated ? html`<span class="dish-card__ai">AI 补全</span>` : ''}
      </a>
      ${showFavorite
        ? html`<button class="dish-card__fav ${fav ? 'is-on' : ''}" type="button" data-fav="${dish.id}" aria-label="${fav ? '取消收藏' : '收藏'} ${dish.name}" aria-pressed="${fav}">
            ${icon(fav ? 'heartFill' : 'heart')}
          </button>`
        : ''}
      <div class="dish-card__body">
        <div class="dish-card__head">
          <h3><a href="/dishes/${encodeURIComponent(dish.id)}" data-nav>${dish.name}</a></h3>
          <span>${cuisine?.name || ''}</span>
        </div>
        <p class="dish-card__line">${truncate(dish.intro || dish.oneLiner || '', compact ? 52 : 76)}</p>
        <div class="dish-card__meta">
          ${dish.signature ? html`<span>${truncate(dish.signature, 18)}</span>` : ''}
          ${mins ? html`<span>${icon('clock')}${mins} 分钟</span>` : ''}
        </div>
      </div>
    </article>
  `;
}

export function dishRow(dish) {
  if (!dish?.id) return raw('');
  return html`
    <a class="dish-row" href="/dishes/${encodeURIComponent(dish.id)}" data-nav>
      ${image(dish.image, dish.alt || dish.name, { name: dish.name, className: 'dish-row__img' })}
      <span class="dish-row__body">
        <strong>${dish.name}</strong>
        <span>${dish.oneLiner || dish.intro || ''}</span>
        <em>${CUISINE_BY_ID[dish.cuisine]?.name || ''}${dish.signature ? ` · ${dish.signature}` : ''}</em>
      </span>
      ${icon('chevronRight')}
    </a>
  `;
}