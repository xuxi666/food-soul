import { openAuthSheet } from '../components/auth.js';
import { openPostGallery, postImageGrid } from '../components/community-post.js';
import { CUISINE_BY_ID, TASTE_BY_ID } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { currentUser, isPostFavorite, recordInteraction } from '../lib/store.js';
import { avatar, formatTime, html, icon, openSheet, pageHeader, qs, toast } from '../lib/ui.js';

function commentHtml(comment, replies = []) {
  return html`
    <article class="post-comment" data-comment="${comment.id}">
      <header>${avatar(comment.author?.name || '食客', 'sm', comment.author?.avatar)}<div><strong>${comment.author?.name || '食客'}</strong><span>${formatTime(comment.createdAt)}${comment.isAI ? ' · AI' : ''}</span></div></header>
      <p>${comment.content}</p>
      <footer><button type="button" data-reply="${comment.id}">${icon('chat')} 回复</button>${replies.length ? html`<span>${replies.length} 条回复</span>` : ''}</footer>
      ${replies.length ? html`<div class="post-comment__replies">${replies.map((reply) => html`<div class="post-comment post-comment--reply"><header>${avatar(reply.author?.name || '食客', 'xs', reply.author?.avatar)}<div><strong>${reply.author?.name || '食客'}</strong><span>${formatTime(reply.createdAt)}</span></div></header><p>${reply.content}</p></div>`)}</div>` : ''}
    </article>
  `;
}

export default {
  title: '',
  tab: 'map',
  async mount(root, ctx) {
    const state = { post: null, loading: true, error: '', replyTo: null, busy: false };
    root.innerHTML = html`
      ${pageHeader({ title: '帖子', back: true })}
      <div class="skeleton skeleton--media"></div>
      <div class="skeleton skeleton--text"><div class="skeleton-line"></div><div class="skeleton-line"></div></div>
    `;

    async function load() {
      state.loading = true;
      try {
        state.post = await api.posts.find(ctx.params.id);
      } catch (error) {
        state.error = error.message || '帖子加载失败';
      } finally {
        state.loading = false;
        paint();
      }
    }

    function paint() {
      if (state.loading) return;
      if (state.error) {
        root.innerHTML = html`${pageHeader({ title: '帖子', back: true })}<div class="state-block state-block--error"><div class="state-block__icon">${icon('alert')}</div><h3>帖子没有打开</h3><p>${state.error}</p><button class="btn btn--ghost btn--sm" type="button" data-retry>再试一次</button></div>`;
        qs('[data-retry]', root)?.addEventListener('click', load);
        return;
      }
      if (!state.post) {
        root.innerHTML = html`${pageHeader({ title: '帖子', back: true })}<div class="state-block"><div class="state-block__icon">${icon('search')}</div><h3>帖子不存在或已删除</h3><a class="btn btn--primary btn--sm" href="/community" data-nav>回到广场</a></div>`;
        return;
      }
      const post = state.post;
      const comments = Array.isArray(post.comments) ? post.comments : [];
      const roots = comments.filter((c) => !c.parentId);
      const repliesOf = (id) => comments.filter((c) => c.parentId === id);
      const user = currentUser();
      const liked = user && Array.isArray(post.likedBy) ? post.likedBy.includes(user.id) : false;
      const remember = (type, label) => recordInteraction({ id: post.id, title: post.title || String(post.content || '').slice(0, 40), type, label });
      if (ctx.isCurrent?.() !== false) document.title = `${post.title || post.content?.slice(0, 16) || '帖子'} · 食有灵`;

      root.innerHTML = html`
        ${pageHeader({ title: '食客帖子', sub: post.kind || '讨论', back: true })}
        <article class="post-detail">
          <header class="post-detail__head">
            ${avatar(post.author?.name || '食客', 'md', post.author?.avatar)}
            <div><strong>${post.author?.name || '食客'}</strong><span>${formatTime(post.createdAt)}${post.kind ? ` · ${post.kind}` : ''}</span></div>
            <button class="icon-button" type="button" data-report aria-label="举报">${icon('alert')}</button>
          </header>
          ${post.title ? html`<h1 class="post-detail__title">${post.title}</h1>` : ''}
          <p class="post-detail__text">${post.content}</p>
          ${postImageGrid(post, { detail: true })}
          ${post.checkinId || post.cityName
            ? html`<div class="post-detail__checkin">
                <span class="post-detail__checkin-icon">${icon('mapPin')}</span>
                <div>
                  <strong>${post.cityName || '美食打卡'}</strong>
                  <small>${post.locationLabel || '城市级位置'}${post.locationPrecision === 'exact' ? ' · 精确位置' : ''}</small>
                </div>
                ${post.checkinId ? html`<a class="chip" href="/checkins/${encodeURIComponent(post.checkinId)}" data-nav>查看打卡 ${icon('chevronRight')}</a>` : ''}
                ${post.checkinId
                  ? html`<a class="chip" href="/map?checkin=${encodeURIComponent(post.checkinId)}" data-nav>${icon('mapPin')} 地图位置</a>`
                  : post.cityId
                    ? html`<a class="chip" href="/map?city=${encodeURIComponent(post.cityId)}" data-nav>${icon('globe')} 地图</a>`
                    : ''}
              </div>`
            : ''}
          ${post.dishId || post.cuisineId || post.tasteId
            ? html`<div class="post-detail__links">
                ${post.dishId ? html`<a class="chip" href="/dishes/${encodeURIComponent(post.dishId)}" data-nav>${icon('utensils')} 查看关联菜品</a>` : ''}
                ${post.cuisineId ? html`<a class="chip" href="/cuisines/${post.cuisineId}" data-nav>${icon('mapPin')} ${CUISINE_BY_ID[post.cuisineId]?.name || '菜系'}</a>` : ''}
                ${post.tasteId ? html`<a class="chip" href="/tastes/${post.tasteId}" data-nav>${icon('leaf')} ${TASTE_BY_ID[post.tasteId]?.name || '味型'}</a>` : ''}
              </div>`
            : ''}
          ${post.recipe
            ? html`<section class="post-detail__recipe">
                <span class="eyebrow">RECIPE</span>
                <h3>${post.recipe.title || post.recipe.dish_name || '附带菜谱'}</h3>
                <p>${post.recipe.intro || ''}</p>
                <div class="post-detail__recipe-meta">
                  ${post.recipe.cuisine ? html`<span>${icon('mapPin')} ${post.recipe.cuisine}</span>` : ''}
                  ${post.recipe.minutes ? html`<span>${icon('clock')} 约 ${post.recipe.minutes} 分钟</span>` : ''}
                  ${post.recipe.difficulty ? html`<span>${icon('flame')} ${post.recipe.difficulty === 'easy' ? '简单' : post.recipe.difficulty === 'hard' ? '进阶' : '中等'}</span>` : ''}
                </div>
                ${(post.recipe.ingredients || []).length
                  ? html`<h4>食材</h4><ul class="post-recipe-ingredients">${post.recipe.ingredients.map((item) => html`<li><span>${item.name}</span><b>${item.amount ? `${item.amount}${item.unit || ''}` : ''}</b></li>`)}</ul>`
                  : ''}
                <h4>步骤</h4>
                <ol class="post-recipe-steps">${(post.recipe.steps || []).map((step) => html`<li><span>${step.action || step.title || step.description || ''}</span>${step.minutes ? html`<em>${step.minutes} 分钟</em>` : ''}</li>`)}</ol>
              </section>`
            : ''}
          <footer class="post-detail__actions">
            <button type="button" data-like class="${liked ? 'is-on' : ''}" aria-pressed="${liked ? 'true' : 'false'}" aria-label="${liked ? '取消点赞' : '点赞'}">${icon(liked ? 'heartFill' : 'heart')} ${Number(post.likes) || 0}</button>
            <button type="button" data-post-fav="${post.id}" data-post-title="${post.title || ''}" data-post-excerpt="${String(post.content || '').slice(0, 120)}" data-post-image="${post.image || post.images?.[0] || ''}" data-post-author="${post.author?.name || '食客'}" data-post-created="${post.createdAt || Date.now()}" class="${isPostFavorite(post.id) ? 'is-on' : ''}" aria-pressed="${isPostFavorite(post.id) ? 'true' : 'false'}" aria-label="${isPostFavorite(post.id) ? '取消收藏' : '收藏'}">${icon(isPostFavorite(post.id) ? 'heartFill' : 'heart')} ${isPostFavorite(post.id) ? '已收藏' : '收藏'}</button>
            <span>${icon('chat')} ${comments.length} 条讨论</span>
            ${post.dishId ? html`<button type="button" data-ai-reply>${icon('sparkles')} 让菜品 AI 回一句</button>` : ''}
          </footer>
        </article>

        <section class="post-comments">
          <div class="section-title"><div><h2>讨论 <span class="section-count">${comments.length}</span></h2><p>只在真实帖子里出现的内容</p></div></div>
          <form class="comment-form" data-post-comment-form>
            ${state.replyTo ? html`<div class="comment-form__reply">正在回复一条评论 <button type="button" data-cancel-reply>取消</button></div>` : ''}
            <textarea class="textarea" name="content" rows="3" maxlength="300" placeholder="${user ? '说点什么…' : '登录后参与讨论'}" ${user ? '' : 'disabled'}></textarea>
            <div class="comment-form__foot"><span>最多 300 字</span><button class="btn btn--primary btn--sm" type="submit" ${user ? '' : 'disabled'}>发表</button></div>
          </form>
          <div class="post-comment-list">
            ${roots.length
              ? roots.map((comment) => commentHtml(comment, repliesOf(comment.id)))
              : html`<div class="comment-empty">${icon('chat')}<span>还没有讨论，说第一句。</span></div>`}
          </div>
        </section>
      `;

      root.querySelectorAll('[data-post-image-index]').forEach((button) => {
        button.addEventListener('click', () => openPostGallery(post, Number(button.dataset.postImageIndex) || 0));
      });

      qs('[data-like]', root)?.addEventListener('click', async (event) => {
        const user = currentUser();
        if (!user) {
          openAuthSheet({ message: '登录后即可点赞。' });
          return;
        }
        if (post._likePending) return;
        const button = event.currentTarget;
        const wasLiked = Boolean(user.id && Array.isArray(post.likedBy) && post.likedBy.includes(user.id));
        const beforeLikes = Math.max(0, Number(post.likes) || 0);
        const beforeLikedBy = Array.isArray(post.likedBy) ? [...post.likedBy] : [];
        const nextLiked = !wasLiked;
        const nextLikes = Math.max(0, beforeLikes + (nextLiked ? 1 : -1));
        const paint = (liked, likes) => {
          button.classList.toggle('is-on', liked);
          button.setAttribute('aria-pressed', liked ? 'true' : 'false');
          button.setAttribute('aria-label', liked ? '取消点赞' : '点赞');
          button.innerHTML = `${icon(liked ? 'heartFill' : 'heart')} ${likes}`;
        };
        post._likePending = true;
        post.likes = nextLikes;
        post.likedBy = nextLiked ? [...beforeLikedBy, user.id] : beforeLikedBy.filter((id) => id !== user.id);
        button.classList.remove('is-bump');
        void button.offsetWidth;
        button.classList.add('is-bump');
        button.setAttribute('aria-busy', 'true');
        paint(nextLiked, nextLikes);
        window.setTimeout(() => button.classList.remove('is-bump'), 460);
        try {
          const res = await api.posts.like(post.id);
          const serverLiked = typeof res?.liked === 'boolean' ? res.liked : nextLiked;
          const serverLikes = Number.isFinite(Number(res?.likes)) ? Math.max(0, Number(res.likes)) : nextLikes;
          post.likes = serverLikes;
          post.likedBy = serverLiked
            ? [...new Set([...beforeLikedBy, user.id])]
            : beforeLikedBy.filter((id) => id !== user.id);
          paint(serverLiked, serverLikes);
          if (serverLiked) remember('like', '点赞了这条帖子');
          // 广场页可能被路由缓存；把详情页已成功的服务端状态同步回卡片。
          window.dispatchEvent(new CustomEvent('foodsoul:post-like', {
            detail: { id: post.id, liked: serverLiked, likes: serverLikes }
          }));
        } catch (error) {
          post.likes = beforeLikes;
          post.likedBy = beforeLikedBy;
          paint(wasLiked, beforeLikes);
          toast(error.message || '点赞失败', 'err');
        } finally {
          post._likePending = false;
          button.setAttribute('aria-busy', 'false');
        }
      });

      qs('[data-report]', root)?.addEventListener('click', () => {
        openSheet({
          title: '举报这条内容',
          sub: '提交后由管理员审核处理，处理结果会保存在后台记录里',
          content: html`
            <form class="form" data-report-form>
              <label class="field">
                <span class="field__label">举报类型</span>
                <select class="select" data-report-reason aria-label="举报类型">
                  <option value="垃圾广告">垃圾广告</option>
                  <option value="色情低俗">色情低俗</option>
                  <option value="辱骂攻击">辱骂攻击</option>
                  <option value="虚假信息">虚假信息</option>
                  <option value="其他">其他</option>
                </select>
              </label>
              <label class="field">
                <span class="field__label">补充说明 <span class="field__hint">可选，最多 200 字</span></span>
                <textarea class="textarea" data-report-note maxlength="200" rows="3" placeholder="可以补充具体情况，方便管理员判断"></textarea>
              </label>
              <p class="page-footnote">同一内容在待处理期间不能重复举报；管理员处理后可在后台追溯。</p>
              <div class="sheet-actions">
                <button class="btn btn--danger btn--wide" type="submit" data-report-submit>提交举报</button>
              </div>
            </form>
          `,
          onMount(body, close) {
            const form = qs('[data-report-form]', body);
            const submit = qs('[data-report-submit]', body);
            form?.addEventListener('submit', async (event) => {
              event.preventDefault();
              if (!submit || submit.disabled) return;
              submit.disabled = true;
              submit.textContent = '提交中…';
              try {
                const reason = qs('[data-report-reason]', body)?.value || '其他';
                const note = qs('[data-report-note]', body)?.value.trim() || '';
                const res = await api.posts.report(post.id, { reason, note, source: 'app' });
                toast(res.message || '已提交举报，管理员会尽快处理', 'ok');
                close();
              } catch (error) {
                toast(error.message || '举报失败，请稍后重试', 'err');
                submit.disabled = false;
                submit.textContent = '提交举报';
              }
            });
          }
        });
      });

      qs('[data-ai-reply]', root)?.addEventListener('click', async (event) => {
        if (!currentUser()) {
          openAuthSheet({ message: '登录后才能召唤菜品 AI 回复。' });
          return;
        }
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const res = await api.posts.aiReply(post.id, { dishId: post.dishId, parentId: state.replyTo || undefined });
          toast('AI 已回复', 'ok');
          if (res.comment) {
            post.comments = [...(post.comments || []), res.comment];
            state.replyTo = null;
            paint();
          }
        } catch (error) {
          toast(error.message || 'AI 没有回复', 'err');
          button.disabled = false;
        }
      });

      qs('[data-post-comment-form]', root)?.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!currentUser()) {
          openAuthSheet({ message: '登录后即可评论。' });
          return;
        }
        const textarea = event.currentTarget.querySelector('textarea');
        const content = String(textarea.value || '').trim();
        if (!content) {
          toast('先写点什么', 'err');
          return;
        }
        if (state.busy) return;
        state.busy = true;
        try {
          const res = await api.posts.comment(post.id, { content, parentId: state.replyTo || undefined });
          remember(state.replyTo ? 'reply' : 'comment', content.slice(0, 80));
          post.comments = [...(post.comments || []), res.comment];
          state.replyTo = null;
          toast('已发表', 'ok');
          paint();
        } catch (error) {
          toast(error.message || '评论失败', 'err');
        } finally {
          state.busy = false;
        }
      });

      root.querySelectorAll('[data-reply]').forEach((button) => {
        button.addEventListener('click', () => {
          if (!currentUser()) {
            openAuthSheet({ message: '登录后即可回复。' });
            return;
          }
          state.replyTo = button.dataset.reply;
          paint();
          qs('[data-post-comment-form] textarea', root)?.focus();
        });
      });
      qs('[data-cancel-reply]', root)?.addEventListener('click', () => {
        state.replyTo = null;
        paint();
      });
    }

    await load();
  }
};