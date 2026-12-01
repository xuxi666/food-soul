import { CUISINES, QUICK_STARTS, TASTES } from '../data/taxonomy.js';
import { html, icon, pageHeader } from '../lib/ui.js';

export default {
  title: '发现 · 食有灵',
  tab: 'discover',
  mount(root) {
    root.innerHTML = html`
      ${pageHeader({ title: '发现', sub: '从菜系、味型与场景进入', back: false, actions: html`<a class="icon-button" href="/search" data-nav aria-label="搜索">${icon('search')}</a>` })}
      <section class="discover-hero">
        <div>
          <span class="eyebrow">Atlas & Flavor</span>
          <h1>中国菜，不止<br /><em>一张菜单。</em></h1>
          <p>按地域看脾气，按味道找共鸣。也可以让场景替你决定这一顿。</p>
        </div>
        <a class="discover-search" href="/search" data-nav>
          ${icon('search')}
          <span>搜菜名、食材、菜系</span>
          <kbd>检索</kbd>
        </a>
      </section>

      <section class="section">
        <div class="section-title">
          <div><h2>按菜系</h2><p>八大菜系，各有各的火候</p></div>
          <a href="/atlas" data-nav>全部 ${icon('chevronRight')}</a>
        </div>
        <div class="cuisine-grid">
          ${CUISINES.map(
            (item, index) => html`
              <a class="cuisine-card" href="/cuisines/${item.id}" data-nav style="--accent:${item.accent}">
                <span class="cuisine-card__top"><em>${String(index + 1).padStart(2, '0')}</em><span>${item.region}</span></span>
                <span class="cuisine-card__seal">${item.name.slice(0, 1)}</span>
                <strong>${item.name}</strong>
                <small>${item.en}</small>
                <p>${item.tagline}</p>
              </a>
            `
          )}
        </div>
      </section>

      <section class="section">
        <div class="section-title">
          <div><h2>按味型</h2><p>舌头比地图更先认出故乡</p></div>
        </div>
        <div class="taste-list taste-list--all">
          ${TASTES.map(
            (taste) => html`
              <a class="taste-row" href="/tastes/${taste.id}" data-nav>
                <span class="taste-row__dot" style="--c:${taste.color}"></span>
                <span class="taste-row__body"><strong>${taste.name}</strong><em>${taste.notes.join(' · ')}</em></span>
                <span class="taste-row__desc">${taste.desc.slice(0, 22)}</span>
                ${icon('chevronRight')}
              </a>
            `
          )}
        </div>
      </section>

      <section class="section">
        <div class="section-title"><div><h2>按此刻</h2><p>不想选的时候，让场景替你选</p></div></div>
        <div class="scene-grid">
          ${QUICK_STARTS.map(
            (item) => html`
              <a class="scene-card" href="/recommend?quick=${item.id}" data-nav>
                <span>${item.kicker}</span>
                <strong>${item.title}</strong>
                <em>${item.desc}</em>
                ${icon('arrowUp')}
              </a>
            `
          )}
        </div>
      </section>

      <section class="section">
        <div class="section-title"><div><h2>换一种看法</h2><p>菜谱、视频与食材</p></div></div>
        <div class="entry-grid entry-grid--three">
          <a class="entry-card" href="/recipe" data-nav><span class="entry-card__icon">${icon('book')}</span><strong>菜谱</strong><em>结构化步骤与来源</em><span class="entry-card__arrow">${icon('arrowRight')}</span></a>
          <a class="entry-card" href="/videos" data-nav><span class="entry-card__icon">${icon('video')}</span><strong>做菜视频</strong><em>按菜名检索真实视频</em><span class="entry-card__arrow">${icon('arrowRight')}</span></a>
          <a class="entry-card" href="/kitchen" data-nav><span class="entry-card__icon">${icon('leaf')}</span><strong>食材</strong><em>从手边食材反推菜</em><span class="entry-card__arrow">${icon('arrowRight')}</span></a>
        </div>
      </section>

      <p class="page-footnote">图鉴内容来自站内菜品库；AI 检索菜品会标注「AI 补全」。</p>
    `;
  }
};