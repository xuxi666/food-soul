import { openExternal } from '../config.js';
import { api } from '../lib/api.js';
import { html, icon, image, pageHeader, qs, skeletonCards, toast } from '../lib/ui.js';

function videoCard(item) {
  return html`
    <article class="video-card">
      <a class="video-card__cover" href="${item.url}" target="_blank" rel="noopener noreferrer" data-external="${item.url}">
        ${item.cover ? image(item.cover, item.title || '视频封面', { name: item.title || '视频' }) : html`<span class="video-card__fallback">${icon('play')}</span>`}
        ${item.duration ? html`<span class="video-card__duration">${item.duration}</span>` : ''}
        <span class="video-card__play">${icon('play')}</span>
      </a>
      <div class="video-card__body">
        <strong>${item.title || '未命名视频'}</strong>
        <span>${item.author || ''}${item.platform ? ` · ${item.platform}` : ''}</span>
        <a class="link-inline" href="${item.url}" target="_blank" rel="noopener noreferrer" data-external="${item.url}">在站外打开 ${icon('arrowUpRight')}</a>
      </div>
    </article>
  `;
}

export default {
  title: '做菜视频 · 食有灵',
  tab: 'discover',
  async mount(root, ctx) {
    const state = { q: ctx.query.q || '', dish: null, data: null, loading: false, error: '' };

    root.innerHTML = html`
      ${pageHeader({ title: '做菜视频', sub: '站外视频检索，不搬运内容', back: true })}
      <section class="video-hero">
        <span class="eyebrow">WATCH & COOK</span>
        <h1>先看一遍，<br /><em>再动手。</em></h1>
        <p>只检索美食相关视频，结果跳转到原平台播放。没有结果时会说明原因，不用假卡片凑数。</p>
      </section>
      <form class="video-search" data-video-form>
        <div class="atlas-search">${icon('search')}<input class="input" type="search" name="q" value="${state.q}" placeholder="搜菜名、食材或做法，例如：红烧肉" /></div>
        <button class="btn btn--primary" type="submit">搜索</button>
      </form>
      <div data-video-result></div>
    `;

    const result = qs('[data-video-result]', root);

    async function run() {
      if (!state.q && !ctx.params.dishId) {
        result.innerHTML = html`<div class="state-block"><div class="state-block__icon">${icon('video')}</div><h3>想看哪道菜？</h3><p>输入菜名、食材或烹饪方法。视频来自公开平台检索，APP 只展示标题与跳转链接。</p></div>`.toString();
        return;
      }
      if (state.loading) return;
      state.loading = true;
      state.error = '';
      result.innerHTML = skeletonCards(2).toString();
      try {
        if (ctx.params.dishId) {
          if (!state.dish) state.dish = (await api.dish(ctx.params.dishId))?.dish;
          state.data = await api.dishVideos({
            dishId: state.dish?.id,
            dishName: state.dish?.name,
            englishName: state.dish?.nameEn,
            aliases: (state.dish?.aliases || []).join(','),
            cuisineType: state.dish?.cuisine,
            mainIngredients: (state.dish?.ingredients || []).join(','),
            cookingMethods: (state.dish?.techniques || []).join(',')
          });
        } else {
          state.data = await api.videos(state.q, 9);
        }
        paint();
      } catch (error) {
        state.error = error.message || '视频检索失败';
        paint();
      } finally {
        state.loading = false;
      }
    }

    function paint() {
      if (state.error) {
        result.innerHTML = html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>视频没有检索出来</h3><p>${state.error}</p><button class="btn btn--ghost btn--sm" type="button" data-retry>再试一次</button></div>`.toString();
        qs('[data-retry]', result)?.addEventListener('click', run);
        return;
      }
      const data = state.data || {};
      const items = Array.isArray(data.results) ? data.results : [];
      const entries = Array.isArray(data.entries) ? data.entries : [];
      result.innerHTML = html`
        ${data.note ? html`<div class="notice ${items.length ? 'notice--soft' : 'notice--warn'}">${icon(items.length ? 'info' : 'alert')}<span>${data.note}</span></div>` : ''}
        ${items.length
          ? html`<div class="section-title"><div><h2>${state.dish ? `${state.dish.name} · 相关视频` : `“${data.query || state.q}” 的结果`}</h2><p>来自 ${[...new Set(items.map((x) => x.platform).filter(Boolean))].join(' / ') || '公开平台'}</p></div></div>
              <div class="video-grid">${items.map((item) => videoCard(item))}</div>`
          : html`<div class="state-block"><div class="state-block__icon">${icon('video')}</div><h3>暂时没有合适的视频</h3><p>${data.status === 'empty' ? '平台没有返回美食相关内容。换个菜名或食材再试。' : '检索没有返回可展示的结果；可以换一个更具体的菜名。'}</p></div>`}
        ${entries.length ? html`<div class="video-entries"><h3>也可以直接在平台搜索</h3><div class="chip-row">${entries.map((entry) => html`<a class="chip" href="${entry.url}" target="_blank" rel="noopener noreferrer" data-external="${entry.url}">${entry.label || entry.platform} ${icon('arrowUpRight')}</a>`)}</div></div>` : ''}
        <p class="page-footnote">视频版权归原作者与平台所有。APP 不下载、不转存、不绕过平台风控。</p>
      `.toString();
      result.querySelectorAll('[data-external]').forEach((link) => {
        link.addEventListener('click', (event) => {
          // 让 <a target=_blank> 在浏览器里正常工作；原生 WebView 里显式交给系统。
          if (window.Capacitor?.isNativePlatform?.()) {
            event.preventDefault();
            openExternal(link.dataset.external);
          }
        });
      });
    }

    qs('[data-video-form]', root).addEventListener('submit', (event) => {
      event.preventDefault();
      const q = qs('input[name="q"]', root).value.trim();
      if (!q) return toast('先输入要搜的内容', 'warn');
      state.q = q;
      state.dish = null;
      ctx.params.dishId = '';
      run();
    });

    await run();
  }
};