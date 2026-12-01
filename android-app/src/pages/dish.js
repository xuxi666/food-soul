import { createDishComments } from '../components/comments.js';
import { dishCard } from '../components/dish-card.js';
import { mountNutrition, nutritionPayload } from '../components/nutrition.js';
import { CUISINE_BY_ID, TASTE_BY_ID } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { isFavorite, recordHistory, toggleFavorite } from '../lib/store.js';
import {
  difficultyLabel,
  esc,
  formatDate,
  html,
  icon,
  image,
  minutes,
  money,
  notice,
  pageHeader,
  qs,
  shareText,
  toast
} from '../lib/ui.js';

function textOf(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(textOf).filter(Boolean).join('\n');
  if (typeof value === 'object') return value.text || value.content || value.note || value.desc || value.summary || '';
  return String(value);
}

function ingredientLine(item) {
  if (!item) return '';
  if (typeof item === 'string') return item;
  const name = item.name || item.cn || item.ingredient || '';
  const amount = [item.amount, item.unit].filter(Boolean).join('');
  return `${name}${amount ? ` · ${amount}` : ''}`;
}

export default {
  title: '',
  tab: 'discover',
  async mount(root, ctx) {
    root.innerHTML = html`
      ${pageHeader({ title: '菜品', back: true })}
      <div class="dish-detail-loading">
        <div class="skeleton skeleton--media"></div>
        <div class="skeleton skeleton--text"><div class="skeleton-line"></div><div class="skeleton-line is-short"></div></div>
      </div>
    `;
    try {
      const res = await api.dish(ctx.params.id);
      const dish = res.dish;
      if (!dish) throw new Error('菜品不存在');
      if (ctx.isCurrent?.() !== false) document.title = `${dish.name} · 食有灵`;
      recordHistory({
        path: `/dishes/${dish.id}`,
        name: dish.name,
        image: dish.image || '',
        type: 'dish',
        subtitle: CUISINE_BY_ID[dish.cuisine]?.name || ''
      });
      const cuisine = CUISINE_BY_ID[dish.cuisine];
      const tastes = (dish.tastes || []).map((id) => TASTE_BY_ID[id]).filter(Boolean);
      const fav = isFavorite(dish.id);
      const mins = minutes(dish);
      const ingredients = (dish.ingredients || []).map(ingredientLine).filter(Boolean);
      const techniques = (dish.techniques || []).map(textOf).filter(Boolean);
      const texture = textOf(dish.texture);
      const history = textOf(dish.history);
      const knowledge = textOf(dish.knowledge);
      const personality = textOf(dish.personality);

      root.innerHTML = html`
        ${pageHeader({
          title: dish.name,
          sub: dish.nameEn || cuisine?.en || '中国菜',
          back: true,
          actions: html`
            <button class="icon-button ${fav ? 'is-on' : ''}" type="button" data-detail-fav aria-label="${fav ? '取消收藏' : '收藏'}" aria-pressed="${fav}">${icon(fav ? 'heartFill' : 'heart')}</button>
            <button class="icon-button" type="button" data-detail-share aria-label="分享">${icon('share')}</button>
          `
        })}
        <article class="dish-detail">
          <div class="dish-detail__media">
            ${image(dish.image, dish.alt || dish.name, { name: dish.name, eager: true })}
            <div class="dish-detail__veil"></div>
            <div class="dish-detail__stamp">
              <span>${cuisine?.name || '中国菜'}</span>
              <strong>${dish.name.slice(0, 1)}</strong>
            </div>
            <div class="dish-detail__title">
              <span class="eyebrow">${cuisine?.region || dish.nameEn || '中国味道'}</span>
              <h1>${dish.name}</h1>
              ${dish.nameEn ? html`<p>${dish.nameEn}</p>` : ''}
              <div class="dish-detail__tags">
                ${dish.aiGenerated ? html`<span class="tag tag--gold">AI 补全</span>` : ''}
                ${tastes.map((taste) => html`<span class="tag">${taste.name}</span>`)}
                ${dish.signature ? html`<span class="tag tag--brand">${dish.signature}</span>` : ''}
              </div>
            </div>
          </div>

          <div class="dish-detail__intro">
            <p>${dish.intro || dish.oneLiner || '这道菜的介绍还在整理中。'}</p>
            <div class="dish-facts">
              ${mins ? html`<span><small>用时</small><b>${mins} 分钟</b></span>` : ''}
              ${dish.difficulty ? html`<span><small>难度</small><b>${difficultyLabel(dish.difficulty)}</b></span>` : ''}
              ${dish.servings ? html`<span><small>份量</small><b>${dish.servings} 人份</b></span>` : ''}
              ${money(dish.price) ? html`<span><small>参考</small><b>${money(dish.price)}</b></span>` : ''}
            </div>
          </div>

          <div class="dish-actions">
            <a class="btn btn--primary btn--sm" href="/chat/${encodeURIComponent(dish.id)}" data-nav>${icon('chat')} 和这道菜聊聊</a>
            <a class="btn btn--ghost btn--sm" href="/recipe?dishId=${encodeURIComponent(dish.id)}&name=${encodeURIComponent(dish.name)}" data-nav>${icon('book')} 看菜谱</a>
            <a class="btn btn--ghost btn--sm" href="/videos/${encodeURIComponent(dish.id)}" data-nav>${icon('video')} 视频</a>
          </div>

          ${dish.oneLiner && dish.intro ? html`<p class="dish-oneliner">「${dish.oneLiner}」</p>` : ''}

          ${tastes.length || texture || techniques.length
            ? html`<section class="detail-section">
                <div class="section-title"><div><h2>风味结构</h2><p>它为什么是这个味道</p></div></div>
                <div class="flavor-grid">
                  ${tastes.map((taste) => html`<div class="flavor-card" style="--c:${taste.color}"><strong>${taste.name}</strong><span>${taste.notes.join(' · ')}</span><p>${taste.desc}</p></div>`)}
                  ${texture ? html`<div class="flavor-card"><strong>口感</strong><span>${texture}</span></div>` : ''}
                  ${techniques.length ? html`<div class="flavor-card"><strong>技法</strong><span>${techniques.join(' · ')}</span></div>` : ''}
                </div>
              </section>`
            : ''}

          ${ingredients.length
            ? html`<section class="detail-section">
                <div class="section-title"><div><h2>食材</h2><p>${dish.servings ? `按 ${dish.servings} 人份记录` : '站内记录'}</p></div></div>
                <ul class="ingredient-list">
                  ${ingredients.map((line, index) => html`<li><span>${String(index + 1).padStart(2, '0')}</span><b>${line}</b></li>`)}
                </ul>
              </section>`
            : ''}

          ${history || knowledge || personality
            ? html`<section class="detail-section detail-section--paper">
                <div class="section-title"><div><h2>这道菜的来处</h2><p>文化、知识与一点性格</p></div></div>
                ${personality ? html`<blockquote class="dish-quote">${personality}</blockquote>` : ''}
                ${history ? html`<div class="prose"><h3>来历</h3><p>${history}</p></div>` : ''}
                ${knowledge ? html`<div class="prose"><h3>知道多一点</h3><p>${knowledge}</p></div>` : ''}
              </section>`
            : ''}

          <section class="detail-section">
            <div class="section-title"><div><h2>营养估算</h2><p>来自站内食物成分库</p></div></div>
            <div data-nutrition></div>
          </section>

          <section class="detail-section" data-related></section>
          <div data-comments></div>
          <p class="dish-credit">${dish.credit ? `资料与图片：${esc(dish.credit)} · ` : ''}${dish.aiGenerated ? '本菜由 AI 联网检索并验证，已写入站内菜品库。' : '内容来自食有灵站内菜品库。'}</p>
        </article>
      `;

      const favButton = qs('[data-detail-fav]', root);
      favButton?.addEventListener('click', () => {
        const on = toggleFavorite(dish);
        favButton.classList.toggle('is-on', on);
        favButton.setAttribute('aria-pressed', String(on));
        favButton.setAttribute('aria-label', on ? '取消收藏' : '收藏');
        favButton.innerHTML = icon(on ? 'heartFill' : 'heart').toString();
        toast(on ? '已加入本机收藏' : '已取消收藏', 'ok', 1800);
      });
      qs('[data-detail-share]', root)?.addEventListener('click', () =>
        shareText({ title: `${dish.name} · 食有灵`, text: dish.oneLiner || dish.intro || '', url: location.href })
      );

      mountNutrition(qs('[data-nutrition]', root), nutritionPayload({
        name: dish.name,
        ingredients: dish.ingredients || [],
        servings: dish.servings || 2,
        sourceModule: 'dish-detail'
      }), { buttonLabel: '分析这道菜的营养' });

      // 相关菜品：同菜系、排除自己；失败不阻塞详情
      api
        .dishes({ kind: 'cuisine', id: dish.cuisine, limit: 6 })
        .then((related) => {
          const items = (related.items || []).filter((x) => x.id !== dish.id).slice(0, 4);
          const host = qs('[data-related]', root);
          if (!host || !items.length) return;
          host.innerHTML = html`
            <div class="section-title"><div><h2>同一菜系</h2><p>再认识几道${cuisine?.name || '同类'}菜</p></div><a href="/cuisines/${dish.cuisine}" data-nav>全部 ${icon('chevronRight')}</a></div>
            <div class="dish-grid">${items.map((x) => dishCard(x))}</div>
          `.toString();
        })
        .catch(() => {});

      const comments = createDishComments(dish.id);
      qs('[data-comments]', root)?.append(comments);

      // 相关视频按需加载，失败静默（不伪造视频）
      api
        .dishVideos({
          dishId: dish.id,
          dishName: dish.name,
          englishName: dish.nameEn,
          aliases: dish.aliases,
          cuisineType: cuisine?.name,
          flavorType: tastes.map((x) => x.name).join(','),
          mainIngredients: ingredients.slice(0, 6).join(','),
          cookingMethods: techniques.join(','),
          limit: 3
        })
        .then((videos) => {
          const list = videos?.items || videos?.videos || [];
          if (!list.length) return;
          const host = qs('[data-related]', root);
          if (!host) return;
          host.insertAdjacentHTML('beforeend', html`
            <div class="section-title"><div><h2>看看别人怎么做</h2><p>来自公开视频检索</p></div><a href="/videos/${encodeURIComponent(dish.id)}" data-nav>更多 ${icon('chevronRight')}</a></div>
            <div class="video-rail">${list.slice(0, 3).map((video) => html`
              <a class="video-mini" href="${video.url || video.link || '#'}" target="_blank" rel="noopener noreferrer">
                <span class="video-mini__thumb">${image(video.thumbnail || video.cover || video.image, video.title || '做菜视频', { name: dish.name })}<i>${icon('play')}</i></span>
                <strong>${video.title || '做菜视频'}</strong>
                <em>${video.author || video.site || ''}</em>
              </a>`)}
            </div>
          `.toString());
        })
        .catch(() => {});
    } catch (error) {
      root.innerHTML = html`
        ${pageHeader({ title: '菜品', back: true })}
        <div class="state-block"><div class="state-block__icon">${icon('alert')}</div><h3>这道菜没有打开</h3><p>${error.message || '菜品不存在或网络异常。'}</p><a class="btn btn--primary" href="/atlas" data-nav>回到图鉴</a></div>
      `;
    }
  }
};