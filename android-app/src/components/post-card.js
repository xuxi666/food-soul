import { CUISINE_BY_ID, TASTE_BY_ID } from '../data/taxonomy.js';
import { html, avatar, formatTime, icon, image, raw, truncate } from '../lib/ui.js';

export function postCard(post, { compact = false } = {}) {
  if (!post?.id) return raw('');
  const images = (Array.isArray(post.images) && post.images.length ? post.images : post.image ? [post.image] : []).slice(0, 3);
  const commentCount = Array.isArray(post.comments) ? post.comments.length : Number(post.commentCount) || 0;
  return html`
    <article class="post-card ${compact ? 'post-card--compact' : ''}">
      <a class="post-card__main" href="/community/${encodeURIComponent(post.id)}" data-nav>
        <header class="post-card__head">
          ${avatar(post.author?.name || '食客', 'sm', post.author?.avatar)}
          <div class="post-card__who">
            <strong>${post.author?.name || '食客'}</strong>
            <span>${formatTime(post.createdAt)}${post.kind ? ` · ${post.kind}` : ''}</span>
          </div>
          ${post.kind ? html`<span class="tag tag--brand">${post.kind}</span>` : ''}
        </header>
        ${post.title ? html`<h3 class="post-card__title">${post.title}</h3>` : ''}
        <p class="post-card__text">${truncate(post.content || '', compact ? 80 : 150)}</p>
        ${images.length
          ? html`<div class="post-card__images post-card__images--${images.length}">
              ${images.map((src, index) => image(src, `${post.title || '帖子'} 图片 ${index + 1}`, { name: post.title || '帖子图片', className: 'post-card__img' }))}
            </div>`
          : ''}
        ${post.recipe ? html`<span class="post-card__recipe">${icon('book')} 附带菜谱</span>` : ''}
        ${post.cityName || post.checkinId
          ? html`<div class="post-card__place">
              ${icon('mapPin')} ${post.cityName || '美食打卡'}${post.locationLabel ? ` · ${post.locationLabel}` : ''}${post.checkinId ? ' · 打卡同步' : ''}
            </div>`
          : ''}
        ${post.dishId || post.cuisineId || post.tasteId
          ? html`<div class="post-card__link">
              ${icon('mapPin')}
              ${post.dishId ? `关联菜品 ${post.dishId}` : CUISINE_BY_ID[post.cuisineId]?.name || TASTE_BY_ID[post.tasteId]?.name || '关联内容'}
            </div>`
          : ''}
      </a>
      <footer class="post-card__foot">
        <span>${icon('heart')} ${Number(post.likes) || 0}</span>
        <span>${icon('chat')} ${commentCount}</span>
        <a href="/community/${encodeURIComponent(post.id)}" data-nav>参与讨论 ${icon('chevronRight')}</a>
      </footer>
    </article>
  `;
}