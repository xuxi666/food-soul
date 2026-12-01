import { dishRow } from '../components/dish-card.js';
import { clearHistory, currentUser, listFavorites, listHistory, toggleFavorite } from '../lib/store.js';
import { emptyState, formatDate, html, icon, openConfirm, pageHeader, qs, toast } from '../lib/ui.js';

const TITLES = {
  favorites: { title: '本机收藏', sub: '存在这台设备，不随账号同步' },
  history: { title: '浏览历史', sub: '最近看过的菜，只在本机' },
  content: { title: '我的内容', sub: '账号内容仍在共用的社区与菜品评论里' }
};

export default {
  title: '',
  tab: 'profile',
  mount(root, ctx) {
    const kind = ctx.path.includes('/favorites') ? 'favorites' : ctx.path.includes('/history') ? 'history' : 'content';
    const meta = TITLES[kind];
    document.title = `${meta.title} · 食有灵`;

    const paint = () => {
      const favorites = listFavorites();
      const history = listHistory();
      const user = currentUser();
      root.innerHTML = html`
        ${pageHeader({ title: meta.title, sub: meta.sub, back: true })}
        ${kind === 'content'
          ? html`
            <div class="state-block">
              <div class="state-block__icon">${icon('info')}</div>
              <h3>这里不伪造“我的内容”列表</h3>
              <p>后端目前没有“按账号聚合发帖与评论”的接口，APP 不会在本地拼一份看似完整的假列表。你的帖子仍在社区里，评论仍在对应菜品下。</p>
              <div class="state-block__actions">
                <a class="btn btn--primary btn--sm" href="/community" data-nav>去社区看帖子</a>
                ${user ? html`<a class="btn btn--ghost btn--sm" href="/community/new" data-nav>发布新内容</a>` : html`<button class="btn btn--ghost btn--sm" type="button" data-go-profile>先登录</button>`}
              </div>
            </div>
            <section class="section">
              <div class="section-title"><div><h2>为什么不做</h2><p>把边界讲清楚，比做一个空壳更有用</p></div></div>
              <div class="explain-list">
                <div><strong>发帖</strong><p>帖子列表接口不按作者筛选，只能翻页后在前端过滤，数据一多就会漏。</p></div>
                <div><strong>评论</strong><p>菜品评论按菜品查询，没有“我的评论”索引。</p></div>
                <div><strong>收藏与历史</strong><p>后端没有对应表，APP 先做本机能力，并在界面标明“未同步”。</p></div>
              </div>
            </section>
          `
          : kind === 'favorites'
            ? html`
              ${favorites.length
                ? html`
                  <div class="list-toolbar"><span>${favorites.length} 道菜</span><button class="btn btn--ghost btn--sm" type="button" data-clear>清空</button></div>
                  <div class="dish-rows">${favorites.map((dish) => html`<div class="dish-row-wrap">${dishRow(dish)}<button class="icon-button" type="button" data-remove="${dish.id}" aria-label="取消收藏">${icon('heartFill')}</button></div>`)}</div>
                  <p class="page-footnote">收藏只保存在这台设备的 localStorage；清除 APP 数据会一并消失。账号云同步需要后端新增收藏接口。</p>
                `
                : emptyState({ iconName: 'heart', title: '还没有收藏', text: '在菜品详情点一下爱心，就会留在这台设备上。', action: html`<a class="btn btn--primary btn--sm" href="/atlas" data-nav>去逛图鉴</a>` })}
            `
            : html`
              ${history.length
                ? html`
                  <div class="list-toolbar"><span>最近 ${history.length} 条</span><button class="btn btn--ghost btn--sm" type="button" data-clear>清空</button></div>
                  <div class="history-list">
                    ${history.map(
                      (item) => html`
                        <a class="history-row" href="/dishes/${encodeURIComponent(item.id)}" data-nav>
                          <span class="history-row__dot">${icon('clock')}</span>
                          <span class="history-row__body"><strong>${item.name || '未命名菜品'}</strong><em>${item.cuisine || ''}${item.signature ? ` · ${item.signature}` : ''}</em></span>
                          <span class="history-row__time">${formatDate(item.viewedAt)}</span>
                        </a>
                      `
                    )}
                  </div>
                  <p class="page-footnote">历史只存在本机，最多保留 60 条；APP 不会把它上传到服务器。</p>
                `
                : emptyState({ iconName: 'clock', title: '还没有浏览记录', text: '打开任意菜品详情后，这里会自动记录。', action: html`<a class="btn btn--primary btn--sm" href="/discover" data-nav>去发现菜品</a>` })}
            `}
      `;

      qs('[data-clear]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({
          title: kind === 'favorites' ? '清空本机收藏' : '清空浏览历史',
          message: '只影响这台设备，不会改动账号或服务器数据。',
          confirmText: '清空',
          danger: true
        });
        if (!ok) return;
        if (kind === 'favorites') {
          favorites.forEach((dish) => toggleFavorite(dish));
        } else {
          clearHistory();
        }
        toast('已清空', 'ok');
        paint();
      });
      root.querySelectorAll('[data-remove]').forEach((button) => {
        button.addEventListener('click', () => {
          const hit = listFavorites().find((x) => x.id === button.dataset.remove);
          if (hit) toggleFavorite(hit);
          paint();
        });
      });
    };

    paint();
  }
};