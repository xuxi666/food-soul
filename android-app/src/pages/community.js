import { openAuthSheet } from '../components/auth.js';
import { communityPostCard, likeButtonContent, openPostGallery } from '../components/community-post.js';
import { POST_SORTS } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { navigate } from '../router.js';
import { currentUser, isPostFavorite, recordInteraction } from '../lib/store.js';
import { html, icon, pageHeader, qs, skeletonCards, toast } from '../lib/ui.js';

const PAGE_SIZE = 8;

export default {
  title: '食客社区 · 食有灵',
  tab: 'community',
  async mount(root, ctx) {
    const sort = POST_SORTS.some((item) => item.id === ctx.query.sort) ? ctx.query.sort : 'recommended';
    const state = {
      sort,
      items: [],
      page: 1,
      total: 0,
      hasMore: true,
      loading: true,
      loadingMore: false,
      loaded: false,
      error: '',
      moreError: '',
      userId: currentUser()?.id || ''
    };
    let seq = 0;
    let observer = null;

    function sortRecommended(items) {
      return [...items].sort((a, b) => {
        const score = (x) => (Number(x.likes) || 0) * 2 + (Array.isArray(x.comments) ? x.comments.length : Number(x.commentCount) || 0) * 3;
        return score(b) - score(a) || Number(b.createdAt) - Number(a.createdAt);
      });
    }

    root.classList.add('community-page');
    root.innerHTML = html`
      ${pageHeader({ title: '食客社区', sub: '真实账号的生活记录', back: false })}
      <div class="community-toolbar" aria-label="社区排序">
        <div class="segmented segmented--sm community-sort">
          ${POST_SORTS.map((item) => html`<button class="segmented__btn ${state.sort === item.id ? 'is-on' : ''}" type="button" data-sort="${item.id}">${item.label}</button>`)}
        </div>
        <span class="community-toolbar__meta" data-community-meta></span>
      </div>
      <div class="community-feed community-feed--stream" data-community-feed>${skeletonCards(4)}</div>
      <div class="community-sentinel" data-community-sentinel aria-hidden="true"></div>
      <div class="community-stream__status" data-community-more role="status" aria-live="polite"></div>
      <a class="community-publish" href="/community/new" data-nav aria-label="发布帖子">
        ${icon('plus')}<span>发布</span>
      </a>
    `;

    const feed = qs('[data-community-feed]', root);
    const more = qs('[data-community-more]', root);
    const sentinel = qs('[data-community-sentinel]', root);
    let fitTimer = 0;

    /**
     * 标签区域只保留两行。DOM 中保留全部标签，只在布局完成后隐藏溢出项，
     * 这样旋转屏幕/改变列数时可以重新测量，而不是永久丢掉数据。
     */
    function fitCardTags(scope = feed) {
      scope.querySelectorAll('.community-card__tags').forEach((box) => {
        const tags = [...box.querySelectorAll('.community-card__tag')];
        if (!tags.length) return;
        tags.forEach((tag) => { tag.hidden = false; });
        const firstTop = tags[0].offsetTop;
        const lineHeight = parseFloat(getComputedStyle(tags[0]).lineHeight) || 12;
        for (let index = tags.length - 1; index > 0; index -= 1) {
          if (tags[index].offsetTop - firstTop >= lineHeight * 2 - 1) tags[index].hidden = true;
        }
      });
    }

    function scheduleFit() {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => fitCardTags(feed), 120);
    }

    function syncCardFavorites() {
      root.querySelectorAll('[data-post-fav]').forEach((button) => {
        const on = isPostFavorite(button.dataset.postFav);
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-pressed', String(on));
        button.setAttribute('aria-label', on ? '取消收藏' : '收藏');
        button.innerHTML = `${icon(on ? 'heartFill' : 'heart')}<span class="community-card__fav-label">${on ? '已收藏' : '收藏'}</span>`;
      });
    }

    /** 把点赞状态同时写回数据和所有同帖按钮，避免只改一个 DOM 节点。 */
    function setPostLikeState(post, liked, likes, user) {
      post.likes = Math.max(0, Number(likes) || 0);
      const ids = new Set(Array.isArray(post.likedBy) ? post.likedBy : []);
      if (user?.id) {
        if (liked) ids.add(user.id);
        else ids.delete(user.id);
      }
      post.likedBy = [...ids];
    }

    function renderLikeButton(button, liked, likes) {
      button.classList.toggle('is-on', liked);
      button.setAttribute('aria-pressed', String(liked));
      button.setAttribute('aria-label', liked ? '取消点赞' : '点赞');
      button.title = liked ? '取消点赞' : '点赞';
      button.innerHTML = likeButtonContent(liked, likes);
    }

    function updateLikeButtons(postId, liked, likes) {
      feed.querySelectorAll('[data-like]').forEach((button) => {
        if (button.dataset.postId !== postId) return;
        renderLikeButton(button, liked, likes);
      });
    }

    function playLikeFeedback(button, liked) {
      if (!button?.isConnected) return;
      button.classList.remove('is-bump', 'is-settle');
      // 强制一次布局，让连续点赞/取消时动画也能重新开始。
      void button.offsetWidth;
      button.classList.add(liked ? 'is-bump' : 'is-settle');
      clearTimeout(button._likeAnimTimer);
      button._likeAnimTimer = setTimeout(() => {
        button.classList.remove('is-bump', 'is-settle');
      }, liked ? 560 : 260);
    }

    function markLikePending(postId, pending) {
      feed.querySelectorAll('[data-like]').forEach((button) => {
        if (button.dataset.postId !== postId) return;
        button.classList.toggle('is-pending', pending);
        button.setAttribute('aria-busy', String(pending));
      });
    }

    /** 详情页点赞成功后广播，保证返回社区时卡片状态同步。 */
    function onExternalLike(event) {
      const detail = event.detail || {};
      const post = state.items.find((item) => item.id === detail.id);
      if (!post || post._likePending) return;
      const liked = Boolean(detail.liked);
      const likes = Number.isFinite(Number(detail.likes)) ? Math.max(0, Number(detail.likes)) : Number(post.likes) || 0;
      setPostLikeState(post, liked, likes, currentUser());
      updateLikeButtons(post.id, liked, likes);
    }
    window.addEventListener('foodsoul:post-like', onExternalLike);

    function paintFeed() {
      qs('[data-community-meta]', root).textContent = state.total ? `${state.total} 条记录` : '';

      if (!state.loaded && state.loading) {
        feed.innerHTML = skeletonCards(4).toString();
        paintStatus();
        return;
      }

      if (state.error && !state.items.length) {
        feed.innerHTML = html`<div class="state-block state-block--error">
          <div class="state-block__icon">${icon('alert')}</div>
          <h3>社区没有加载出来</h3>
          <p>${state.error}</p>
          <button class="btn btn--ghost btn--sm" type="button" data-retry>再试一次</button>
        </div>`.toString();
        feed.querySelector('[data-retry]')?.addEventListener('click', () => load(true));
        paintStatus();
        return;
      }

      if (!state.items.length) {
        feed.innerHTML = html`<div class="state-block">
          <div class="state-block__icon">${icon('chat')}</div>
          <h3>还没有内容</h3>
          <p>成为第一个在这张桌子上说话的人。</p>
          <a class="btn btn--primary btn--sm" href="/community/new" data-nav>去发布</a>
        </div>`.toString();
        paintStatus();
        return;
      }

      feed.innerHTML = html`${state.items.map((post) => communityPostCard(post, { currentUserId: currentUser()?.id || '' }))}`.toString();
      fitCardTags(feed);
      requestAnimationFrame(() => fitCardTags(feed));
      paintStatus();
    }

    function paintStatus() {
      if (state.loadingMore) {
        more.innerHTML = html`<div class="community-stream__loading"><span class="community-stream__spinner" aria-hidden="true"></span>正在加载更多…</div>`.toString();
      } else if (state.moreError) {
        more.innerHTML = html`<div class="community-stream__error">
          <span>${state.moreError}</span>
          <button type="button" data-more-retry>重试</button>
        </div>`.toString();
      } else if (state.loaded && state.items.length && !state.hasMore) {
        more.innerHTML = html`<p class="community-stream__end">没有更多了 · 已看到全部记录</p>`.toString();
      } else {
        more.innerHTML = '';
      }
      more.querySelector('[data-more-retry]')?.addEventListener('click', () => {
        state.moreError = '';
        load(false);
      });
    }

    function scheduleAutoLoad() {
      requestAnimationFrame(() => {
        if (!state.hasMore || state.loading || state.loadingMore) return;
        if (!sentinel?.isConnected) return;
        if (sentinel.getBoundingClientRect().top < window.innerHeight + 360) load(false);
      });
    }

    async function load(reset = true) {
      if (!reset && (state.loading || state.loadingMore || !state.hasMore || state.error || state.moreError)) return;
      const my = ++seq;

      if (reset) {
        state.page = 1;
        state.total = 0;
        state.hasMore = true;
        state.error = '';
        state.moreError = '';
        state.loading = true;
        state.loadingMore = false;
        state.loaded = false;
        state.items = [];
        paintFeed();
      } else {
        state.loadingMore = true;
        state.moreError = '';
        paintStatus();
      }

      try {
        const apiSort = state.sort === 'recommended' ? 'latest' : state.sort;
        const res = await api.posts.list({ sort: apiSort, page: state.page, pageSize: PAGE_SIZE });
        if (my !== seq) return;

        const incoming = Array.isArray(res.items) ? res.items : [];
        const seen = new Set(state.items.map((post) => post.id));
        const fresh = [];
        for (const post of incoming) {
          if (!post?.id || seen.has(post.id)) continue;
          seen.add(post.id);
          fresh.push(post);
        }
        const merged = reset ? fresh : [...state.items, ...fresh];
        state.items = state.sort === 'recommended' && reset ? sortRecommended(merged) : merged;

        const total = Number(res.total);
        state.total = Number.isFinite(total) && total >= 0 ? total : state.items.length;
        const hasMoreFlag = typeof res.hasMore === 'boolean' ? res.hasMore : incoming.length >= PAGE_SIZE;
        state.hasMore = hasMoreFlag && state.items.length < state.total;
        // 同一页全是重复数据时停止请求，避免停在底部反复拉同一页。
        if (!reset && !fresh.length && incoming.length) state.hasMore = false;
        state.page += 1;
      } catch (error) {
        if (my !== seq) return;
        if (reset) state.error = error.message || '社区加载失败';
        else state.moreError = error.message || '加载更多失败';
      } finally {
        if (my === seq) {
          state.loading = false;
          state.loadingMore = false;
          state.loaded = true;
          paintFeed();
          scheduleAutoLoad();
        }
      }
    }

    feed.addEventListener('click', async (event) => {
      const card = event.target.closest('[data-community-card]');
      if (!card) return;
      const post = state.items.find((item) => item.id === card.dataset.postId);
      if (!post) return;

      const imageButton = event.target.closest('[data-post-image-index]');
      if (imageButton) {
        openPostGallery(post, Number(imageButton.dataset.postImageIndex) || 0);
        return;
      }

      const likeButton = event.target.closest('[data-like]');
      if (likeButton) {
        const user = currentUser();
        if (!user) {
          openAuthSheet({ message: '登录后即可点赞。' });
          return;
        }
        // 以 post 上的锁为准，按钮即使被分页重绘也不会重复发请求。
        if (post._likePending) return;

        const wasLiked = Boolean(user.id && Array.isArray(post.likedBy) && post.likedBy.includes(user.id));
        const beforeLikes = Math.max(0, Number(post.likes) || 0);
        const beforeLikedBy = Array.isArray(post.likedBy) ? [...post.likedBy] : [];
        const nextLiked = !wasLiked;
        const nextLikes = Math.max(0, beforeLikes + (nextLiked ? 1 : -1));

        // 先反馈，再请求；网络等待期间图标、数量和颜色已经更新。
        post._likePending = true;
        setPostLikeState(post, nextLiked, nextLikes, user);
        updateLikeButtons(post.id, nextLiked, nextLikes);
        markLikePending(post.id, true);
        playLikeFeedback(likeButton, nextLiked);

        try {
          const res = await api.posts.like(post.id);
          const serverLiked = typeof res?.liked === 'boolean' ? res.liked : nextLiked;
          const serverLikes = Number.isFinite(Number(res?.likes)) ? Math.max(0, Number(res.likes)) : nextLikes;
          setPostLikeState(post, serverLiked, serverLikes, user);
          if (serverLiked !== nextLiked || serverLikes !== nextLikes) {
            updateLikeButtons(post.id, serverLiked, serverLikes);
          }
          if (serverLiked && !wasLiked) {
            recordInteraction({ id: post.id, title: post.title || String(post.content || '').slice(0, 40), type: 'like', label: '点赞了这条帖子' });
          }
        } catch (error) {
          // 失败回到点击前的服务端快照，而不是猜测服务端状态。
          setPostLikeState(post, wasLiked, beforeLikes, user);
          post.likedBy = beforeLikedBy;
          updateLikeButtons(post.id, wasLiked, beforeLikes);
          playLikeFeedback(
            feed.querySelector(`[data-like][data-post-id="${post.id}"]`),
            false
          );
          toast(error.message || '点赞没有成功，已恢复', 'err');
        } finally {
          post._likePending = false;
          markLikePending(post.id, false);
        }
        return;
      }

      // 卡片空白处的点击也进入详情；图片、链接和操作按钮各自保留原行为。
      if (event.target.closest('a,button')) return;
      navigate(card.dataset.cardHref);
    });

    root.querySelectorAll('[data-sort]').forEach((button) => {
      button.addEventListener('click', () => {
        if (state.sort === button.dataset.sort) return;
        state.sort = button.dataset.sort;
        root.querySelectorAll('[data-sort]').forEach((item) => item.classList.toggle('is-on', item === button));
        load(true);
      });
    });

    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) load(false);
        },
        { rootMargin: '360px 0px' }
      );
      observer.observe(sentinel);
    }

    window.addEventListener('resize', scheduleFit);
    await load(true);

    return {
      onShow() {
        const userId = currentUser()?.id || '';
        if (userId !== state.userId) {
          // 换账号后必须重新拉取，卡片上的 likedBy 不能沿用上一个账号。
          state.userId = userId;
          load(true);
          return;
        }
        fitCardTags(feed);
        syncCardFavorites();
      }
    };
  }
};