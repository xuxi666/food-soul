import { postCard } from '../components/post-card.js';
import { dishRow } from '../components/dish-card.js';
import { api } from '../lib/api.js';
import { openAuthSheet } from '../components/auth.js';
import { clearHistory, currentUser, listFavorites, listHistory, listInteractions, listPostFavorites, toggleFavorite, togglePostFavorite } from '../lib/store.js';
import { emptyState, formatDate, html, icon, openConfirm, pageHeader, qs, skeletonCards, toast } from '../lib/ui.js';

const TITLES = {
  favorites: { title: '我的收藏', sub: '菜品与帖子分开保存，只在这台设备' },
  history: { title: '浏览历史', sub: '最近看过的菜，只在本机' },
  content: { title: '我的内容', sub: '账号发布的帖子、菜谱与本机互动' }
};

const CONTENT_VIEWS = {
  posts: { title: '我的帖子', sub: '来自当前账号的真实社区内容' },
  recipes: { title: '我的菜谱', sub: '从 AI厨房分享出去的原创菜谱' },
  interactions: { title: '互动记录', sub: '本机记录的点赞、收藏与评论动作' }
};

const INTERACTION_LABEL = {
  like: '点赞',
  comment: '评论',
  reply: '回复',
  favorite: '收藏'
};

export default {
  title: '',
  tab: 'profile',
  mount(root, ctx) {
    const kind = ctx.path.includes('/favorites') ? 'favorites' : ctx.path.includes('/history') ? 'history' : 'content';
    const view = Object.prototype.hasOwnProperty.call(CONTENT_VIEWS, ctx.query.view) ? ctx.query.view : 'posts';
    const meta = kind === 'content' ? CONTENT_VIEWS[view] : TITLES[kind];
    const state = { loading: kind === 'content', error: '', posts: [], recipes: [] };
    document.title = `${meta.title} · 食有灵`;

    const paintFavorites = () => {
      const favorites = listFavorites();
      const postFavorites = listPostFavorites();
      root.innerHTML = html`
        ${pageHeader({ title: meta.title, sub: meta.sub, back: true })}
        ${favorites.length || postFavorites.length
          ? html`
              <section class="section">
                <div class="section-title"><div><h2>菜品 <span class="section-count">${favorites.length}</span></h2><p>在本机保存的菜品</p></div>${favorites.length ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear-dishes>清空</button>` : ''}</div>
                ${favorites.length
                  ? html`<div class="dish-rows">${favorites.map((dish) => html`<div class="dish-row-wrap">${dishRow(dish)}<button class="icon-button" type="button" data-remove-dish="${dish.id}" aria-label="取消收藏">${icon('heartFill')}</button></div>`)}</div>`
                  : html`<p class="page-footnote">还没有收藏菜品。在菜品详情点一下爱心就会留在这里。</p>`}
              </section>
              <section class="section">
                <div class="section-title"><div><h2>帖子 <span class="section-count">${postFavorites.length}</span></h2><p>社区里收藏的讨论与菜谱</p></div>${postFavorites.length ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear-posts>清空</button>` : ''}</div>
                ${postFavorites.length
                  ? html`<div class="content-list">${postFavorites.map(
                      (post) => html`
                        <a class="content-row" href="/community/${encodeURIComponent(post.id)}" data-nav>
                          <span class="content-row__mark">${icon('heartFill')}</span>
                          <span class="content-row__body"><strong>${post.title || '一条帖子'}</strong><em>${post.author || '食客'} · ${formatDate(post.savedAt)}</em><p>${post.excerpt || ''}</p></span>
                          ${icon('chevronRight')}
                        </a>
                      `
                    )}</div>`
                  : html`<p class="page-footnote">还没有收藏帖子。打开一条帖子，点「收藏」即可。</p>`}
              </section>
              <p class="page-footnote">收藏只保存在这台设备的 localStorage；清除 APP 数据会一并消失。账号云同步需要后端新增收藏接口。</p>
            `
          : emptyState({
              iconName: 'heart',
              title: '还没有收藏',
              text: '菜品和帖子都可以分别收藏，内容只留在这台设备上。',
              action: html`<a class="btn btn--primary btn--sm" href="/atlas" data-nav>去逛图鉴</a>`
            })}
      `;

      qs('[data-clear-dishes]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '清空本机菜品收藏', message: '只影响这台设备，不会改动账号或服务器数据。', confirmText: '清空', danger: true });
        if (!ok) return;
        listFavorites().forEach((dish) => toggleFavorite(dish));
        toast('已清空菜品收藏', 'ok');
        paintFavorites();
      });
      qs('[data-clear-posts]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '清空本机帖子收藏', message: '只影响这台设备，不会改动账号或服务器数据。', confirmText: '清空', danger: true });
        if (!ok) return;
        listPostFavorites().forEach((post) => togglePostFavorite(post));
        toast('已清空帖子收藏', 'ok');
        paintFavorites();
      });
      root.querySelectorAll('[data-remove-dish]').forEach((button) => {
        button.addEventListener('click', () => {
          const hit = listFavorites().find((x) => x.id === button.dataset.removeDish);
          if (hit) toggleFavorite(hit);
          paintFavorites();
        });
      });
    };

    const paintHistory = () => {
      const history = listHistory();
      root.innerHTML = html`
        ${pageHeader({ title: meta.title, sub: meta.sub, back: true })}
        ${history.length
          ? html`
            <div class="list-toolbar"><span>最近 ${history.length} 条</span><button class="btn btn--ghost btn--sm" type="button" data-clear>清空</button></div>
            <div class="history-list">
              ${history.map(
                (item) => html`
                  <a class="history-row" href="/dishes/${encodeURIComponent(item.id)}" data-nav>
                    <span class="history-row__dot">${icon('clock')}</span>
                    <span class="history-row__body"><strong>${item.name || '未命名菜品'}</strong><em>${item.cuisine || ''}${item.signature ? ` · ${item.signature}` : ''}</em></span>
                    <span class="history-row__time">${formatDate(item.visitedAt)}</span>
                  </a>
                `
              )}
            </div>
            <p class="page-footnote">历史只存在本机，最多保留 60 条；APP 不会把它上传到服务器。</p>
          `
          : emptyState({ iconName: 'clock', title: '还没有浏览记录', text: '打开任意菜品详情后，这里会自动记录。', action: html`<a class="btn btn--primary btn--sm" href="/discover" data-nav>去发现菜品</a>` })}
      `;
      qs('[data-clear]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '清空浏览历史', message: '只影响这台设备，不会改动账号或服务器数据。', confirmText: '清空', danger: true });
        if (!ok) return;
        clearHistory();
        toast('已清空', 'ok');
        paintHistory();
      });
    };

    const paintContent = () => {
      const user = currentUser();
      const interactions = listInteractions();
      const currentPosts = view === 'recipes' ? state.recipes : state.posts;
      root.innerHTML = html`
        ${pageHeader({ title: meta.title, sub: meta.sub, back: true, actions: user ? html`<a class="icon-button" href="/community/new" data-nav aria-label="发布">${icon('plus')}</a>` : '' })}
        ${!user
          ? html`<div class="state-block"><div class="state-block__icon">${icon('lock')}</div><h3>登录后查看我的内容</h3><p>帖子与菜谱都来自当前账号；游客不会看到任何人的私有数据。</p><button class="btn btn--primary btn--sm" type="button" data-login>登录 / 注册</button></div>`
          : html`
            <div class="segmented content-tabs">
              <a class="segmented__btn ${view === 'posts' ? 'is-on' : ''}" href="/profile/content?view=posts" data-nav>帖子 ${state.posts.length || ''}</a>
              <a class="segmented__btn ${view === 'recipes' ? 'is-on' : ''}" href="/profile/content?view=recipes" data-nav>菜谱 ${state.recipes.length || ''}</a>
              <a class="segmented__btn ${view === 'interactions' ? 'is-on' : ''}" href="/profile/content?view=interactions" data-nav>互动 ${interactions.length || ''}</a>
            </div>
            ${view === 'interactions'
              ? html`
                ${interactions.length
                  ? html`<div class="content-list">${interactions.map(
                      (item) => html`
                        <a class="content-row" href="/community/${encodeURIComponent(item.id)}" data-nav>
                          <span class="content-row__mark">${icon(item.type === 'favorite' ? 'heartFill' : item.type === 'like' ? 'heart' : 'chat')}</span>
                          <span class="content-row__body"><strong>${item.title || '一条互动'}</strong><em>${INTERACTION_LABEL[item.type] || '互动'} · ${formatDate(item.at)}</em><p>${item.label || ''}</p></span>
                          ${icon('chevronRight')}
                        </a>
                      `
                    )}</div>`
                  : emptyState({ iconName: 'chat', title: '还没有本机互动记录', text: '在帖子里点赞、收藏或评论后，这里会留下记录；它只存在这台设备。', action: html`<a class="btn btn--primary btn--sm" href="/community" data-nav>去社区</a>` })}
                <p class="page-footnote">本机互动记录从本版本开始记录，历史操作不会补录，也不冒充服务器消息中心。</p>
              `
              : state.loading
                ? skeletonCards(3)
                : state.error
                  ? html`<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>内容没有加载出来</h3><p>${state.error}</p><button class="btn btn--ghost btn--sm" type="button" data-retry>再试一次</button></div>`
                  : currentPosts.length
                    ? view === 'recipes'
                      ? html`<div class="content-list">${currentPosts.map(
                          (post) => html`
                            <a class="content-row content-row--recipe" href="/community/${encodeURIComponent(post.id)}" data-nav>
                              <span class="content-row__mark">${icon('book')}</span>
                              <span class="content-row__body"><strong>${post.recipe?.title || post.title || 'AI 原创菜'}</strong><em>${post.recipe?.cuisine || 'AI厨房'} · ${(post.recipe?.ingredients || []).length} 种食材 · ${(post.recipe?.steps || []).length} 步</em><p>${post.recipe?.intro || String(post.content || '').slice(0, 80)}</p></span>
                              ${icon('chevronRight')}
                            </a>
                          `
                        )}</div>`
                      : html`<div class="community-feed">${currentPosts.map((post) => postCard(post))}</div><p class="page-footnote">只列出当前账号发布的内容；删除或审核状态以社区详情为准。</p>`
                    : emptyState({
                        iconName: view === 'recipes' ? 'book' : 'edit',
                        title: view === 'recipes' ? '还没有分享过菜谱' : '还没有发过帖子',
                        text: view === 'recipes' ? '在 AI厨房生成一道菜，点「分享到社区」并发布，这里就会出现。' : '去社区写下这一顿，或先看看别人在讨论什么。',
                        action: html`<a class="btn btn--primary btn--sm" href="${view === 'recipes' ? '/kitchen' : '/community/new'}" data-nav>${view === 'recipes' ? '去 AI厨房' : '写一条'}</a>`
                      })}
          `}
      `;

      qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录后即可查看自己的帖子与菜谱。' }));
      qs('[data-retry]', root)?.addEventListener('click', () => loadContent());
    };

    async function loadContent() {
      const user = currentUser();
      state.loading = true;
      state.error = '';
      paintContent();
      if (!user) {
        state.loading = false;
        return;
      }
      try {
        const items = [];
        let page = 1;
        let hasMore = true;
        while (hasMore && page <= 12) {
          const res = await api.posts.list({ authorId: user.id, page, pageSize: 12 });
          items.push(...(res.items || []));
          hasMore = Boolean(res.hasMore);
          page += 1;
        }
        const seen = new Set();
        state.posts = items.filter((post) => {
          if (!post?.id || seen.has(post.id)) return false;
          seen.add(post.id);
          return true;
        });
        state.recipes = state.posts.filter((post) => post.recipe);
      } catch (error) {
        state.error = error.message || '我的内容加载失败';
      } finally {
        state.loading = false;
        paintContent();
      }
    }

    if (kind === 'favorites') {
      paintFavorites();
      return {
        onAuth() {
          paintFavorites();
        }
      };
    }
    if (kind === 'history') {
      paintHistory();
      return;
    }
    loadContent();
    return {
      onAuth() {
        loadContent();
      }
    };
  }
};