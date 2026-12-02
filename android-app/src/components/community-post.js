import { CUISINE_BY_ID, TASTE_BY_ID } from '../data/taxonomy.js';
import { isPostFavorite } from '../lib/store.js';
import { avatar, formatTime, html, icon, image, openSheet, raw } from '../lib/ui.js';

/** 帖子图片既可能是 images[]，也可能是旧数据的单张 image。 */
export function postImages(post) {
  const list = Array.isArray(post?.images) && post.images.length ? post.images : post?.image ? [post.image] : [];
  return [...new Set(list.filter((src) => typeof src === 'string' && src.trim()))];
}

export function postCommentCount(post) {
  return Array.isArray(post?.comments) ? post.comments.length : Number(post?.commentCount) || 0;
}

export function postTags(post) {
  const tags = [];
  const add = (label) => {
    const value = String(label || '').trim();
    if (value && !tags.includes(value)) tags.push(value);
  };
  add(post.kind);
  if (post.recipe) add('菜谱分享');
  add(CUISINE_BY_ID[post.cuisineId]?.name);
  add(TASTE_BY_ID[post.tasteId]?.name);
  add(post.cityName);
  return tags;
}

function genderMark(gender) {
  const value = String(gender || '').trim().toLowerCase();
  if (['male', 'm', '男'].includes(value)) return { symbol: '♂', label: '男' };
  if (['female', 'f', '女'].includes(value)) return { symbol: '♀', label: '女' };
  return null;
}

function authorIntro(author) {
  return String(author?.signature || author?.bio || author?.intro || author?.description || '').trim();
}

function postContent(post) {
  return String(post?.content || '').replace(/\r\n?/g, '\n').trim();
}

/**
 * 网格内最多展示三张图，第 4 张起把剩余数量叠在第三张上；
 * 详情页则展示全部图片。所有卡片图片都由外层固定高度裁切。
 */
export function postImageGrid(post, { detail = false } = {}) {
  const images = postImages(post);
  if (!images.length) return raw('');
  const shown = detail ? images : images.slice(0, 3);
  const extra = images.length - shown.length;
  const columns = Math.min(shown.length, 3);
  return html`
    <div class="post-media-grid post-media-grid--${columns}${detail ? ' post-media-grid--detail' : ''}">
      ${shown.map((src, index) => html`
        <button class="post-media-grid__item" type="button" data-post-image-index="${index}" aria-label="查看第 ${index + 1} 张图片">
          ${image(src, `${post.title || '帖子'} 图片 ${index + 1}`, { name: post.title || '帖子图片', className: 'post-media-grid__img' })}
          ${index === 2 && extra > 0 ? html`<span class="post-media-grid__more" aria-label="还有 ${extra} 张图片">+${extra}</span>` : ''}
        </button>
      `)}
    </div>
  `;
}

/** 复用 APP 已有底部弹层作为帖子图片查看器，不引入新的图片库。 */
export function openPostGallery(post, startIndex = 0) {
  const images = postImages(post);
  if (!images.length) return;
  const safeIndex = Math.min(Math.max(Number(startIndex) || 0, 0), images.length - 1);
  openSheet({
    title: post.title || '帖子图片',
    sub: `${post.author?.name || '食客'} · ${images.length} 张`,
    wide: true,
    content: html`
      <div class="post-image-viewer">
        ${images.map((src, index) => html`
          <figure class="post-image-viewer__item" data-viewer-item="${index}">
            ${image(src, `${post.title || '帖子'} 图片 ${index + 1}`, {
              name: post.title || '帖子图片',
              className: 'post-image-viewer__img',
              eager: index === safeIndex
            })}
            <figcaption>${index + 1} / ${images.length}</figcaption>
          </figure>
        `)}
      </div>
    `,
    onMount(body) {
      requestAnimationFrame(() => {
        body.querySelector(`[data-viewer-item="${safeIndex}"]`)?.scrollIntoView({ block: 'start' });
      });
    }
  });
}

/**
 * 点赞按钮内容集中生成，卡片初始渲染和乐观更新共用，
 * 避免切换图标后丢失数量节点或粒子层。
 */
export function likeButtonContent(liked, likes) {
  const count = Math.max(0, Number(likes) || 0);
  return html`
    <span class="community-card__like-heart">
      ${icon(liked ? 'heartFill' : 'heart')}
      <span class="community-card__like-particles" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    </span>
    <span data-like-count>${count}</span>
  `.toString();
}

/**
 * 统一尺寸的广场卡片：头部、三行摘要、固定图片区、两行标签、底部操作
 * 都由广场网格的固定行高控制，不因正文或图片数量改变卡片高度。
 */
export function communityPostCard(post, { currentUserId = '' } = {}) {
  if (!post?.id) return raw('');
  const author = post.author || {};
  const comments = postCommentCount(post);
  const likes = Number(post.likes) || 0;
  const liked = Boolean(currentUserId && Array.isArray(post.likedBy) && post.likedBy.includes(currentUserId));
  const favorited = isPostFavorite(post.id);
  const content = postContent(post);
  const title = String(post.title || '').trim();
  const images = postImages(post);
  const tags = postTags(post);
  const mark = genderMark(author.gender);
  const intro = authorIntro(author);
  const href = `/community/${encodeURIComponent(post.id)}`;
  const cover = images[0] || '';
  const isCheckin = Boolean(post.checkinId || post.cityName || post.kind === '美食打卡');
  const place = [post.cityName, post.locationLabel].map((item) => String(item || '').trim()).filter(Boolean).join(' · ');
  const showTitle = Boolean(title && !content.startsWith(title));
  const emptyText = content ? '' : title ? '' : '仅图片记录';

  return html`
    <article class="community-card" data-community-card data-post-id="${post.id}" data-card-href="${href}" aria-label="查看帖子">
      <a class="community-card__head" href="${href}" data-nav aria-label="查看 ${author.name || '食客'} 的帖子">
        ${avatar(author.name || '食客', 'sm', author.avatar)}
        <div class="community-card__who">
          <div class="community-card__name-row">
            <strong class="community-card__name">${author.name || '食客'}</strong>
            ${mark ? html`<span class="community-card__gender" aria-label="${mark.label}">${mark.symbol}</span>` : ''}
          </div>
          ${intro ? html`<span class="community-card__intro">${intro}</span>` : ''}
        </div>
      </a>

      <a class="community-card__body" href="${href}" data-nav>
        <p class="community-card__text" data-post-text>${showTitle ? html`<strong class="community-card__inline-title">${title}</strong>${content ? ' ' : ''}` : ''}${content || emptyText}</p>
      </a>

      <div class="community-card__media${images.length ? '' : ' is-empty'}">
        ${images.length
          ? postImageGrid(post)
          : html`<div class="community-card__empty">${icon('image')}<span>纯文字记录</span></div>`}
        ${isCheckin && place
          ? post.checkinId
            ? html`<a class="community-card__place" href="/checkins/${encodeURIComponent(post.checkinId)}" data-nav title="${place}">
                ${icon('mapPin')}<span>${place}</span>
              </a>`
            : html`<span class="community-card__place" title="${place}">${icon('mapPin')}<span>${place}</span></span>`
          : ''}
        ${post.dishId
          ? html`<a class="community-card__dish" href="/dishes/${encodeURIComponent(post.dishId)}" data-nav aria-label="查看关联菜品">
              ${icon('utensils')}
            </a>`
          : ''}
      </div>

      <div class="community-card__tags" aria-label="帖子标签">
        ${tags.map((tag) => html`<span class="community-card__tag">#${tag}</span>`)}
      </div>

      <footer class="community-card__foot">
        <div class="community-card__meta">
          <a class="community-card__comments" href="${href}" data-nav aria-label="查看评论">
            ${icon('chat')}<span>${comments}</span>
          </a>
          <time class="community-card__time">${formatTime(post.createdAt)}</time>
        </div>
        <div class="community-card__actions">
          <button class="community-card__fav${favorited ? ' is-on' : ''}" type="button"
            data-post-fav="${post.id}"
            data-post-title="${title}"
            data-post-excerpt="${content.slice(0, 120)}"
            data-post-image="${cover}"
            data-post-author="${author.name || '食客'}"
            data-post-created="${post.createdAt || Date.now()}"
            aria-pressed="${favorited ? 'true' : 'false'}" aria-label="${favorited ? '取消收藏' : '收藏'}" title="收藏">
            ${icon(favorited ? 'heartFill' : 'heart')}
            <span class="community-card__fav-label">${favorited ? '已收藏' : '收藏'}</span>
          </button>
          <button class="community-card__like${liked ? ' is-on' : ''}" type="button" data-like
            data-post-id="${post.id}" aria-pressed="${liked ? 'true' : 'false'}" aria-label="${liked ? '取消点赞' : '点赞'}" title="${liked ? '取消点赞' : '点赞'}">
            ${raw(likeButtonContent(liked, likes))}
          </button>
        </div>
      </footer>
    </article>
  `;
}