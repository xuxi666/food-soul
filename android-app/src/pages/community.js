import { openAuthSheet } from '../components/auth.js';
import { communityPostCard, likeButtonContent, openPostGallery, postTags } from '../components/community-post.js';
import { POST_SORTS } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { addBackInterceptor, navigate, removeBackInterceptor } from '../router.js';
import { currentUser, isPostFavorite, recordInteraction } from '../lib/store.js';
import { html, icon, qs, skeletonCards, toast } from '../lib/ui.js';

const PAGE_SIZE = 8;
const SEARCH_PAGE_SIZE = 12;
const SEARCH_MAX_PAGES = 50;
const SEARCH_CACHE_MS = 30_000;

export default {
  title: '广场 · 食有灵',
  tab: 'map',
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
      userId: currentUser()?.id || '',
      searchActive: false,
      searchQuery: '',
      searchPosts: [],
      searchResults: [],
      searchDishNames: new Map(),
      searchLoading: false,
      searchLoaded: false,
      searchLoadedAt: 0,
      searchError: ''
    };
    let seq = 0;
    let searchSeq = 0;
    let searchTimer = 0;
    let observer = null;

    function sortRecommended(items) {
      return [...items].sort((a, b) => {
        const score = (x) => (Number(x.likes) || 0) * 2 + (Array.isArray(x.comments) ? x.comments.length : Number(x.commentCount) || 0) * 3;
        return score(b) - score(a) || Number(b.createdAt) - Number(a.createdAt);
      });
    }

    root.classList.add('community-page');
    root.innerHTML = html`
      <div class="community-toolbar" aria-label="广场分类">
        <div class="segmented segmented--sm community-sort" role="group" aria-label="广场分类">
          ${POST_SORTS.map((item) => html`<button class="segmented__btn ${state.sort === item.id ? 'is-on' : ''}" type="button" data-sort="${item.id}">${item.label}</button>`)}
        </div>
        <button class="icon-button community-search-trigger" type="button" data-community-search aria-label="搜索广场" aria-expanded="false">
          ${icon('search')}
        </button>
      </div>
      <section class="community-search" data-community-search-panel aria-label="广场搜索" hidden>
        <form class="community-search__form" data-community-search-form role="search">
          <span class="community-search__icon" aria-hidden="true">${icon('search')}</span>
          <input class="community-search__input" type="search" inputmode="search" enterkeyhint="search"
            placeholder="搜索帖子、用户、菜品或标签" autocomplete="off" data-community-search-input />
          <button class="community-search__clear" type="button" data-community-search-clear aria-label="清除关键词" hidden>${icon('close')}</button>
          <button class="community-search__cancel" type="button" data-community-search-cancel>取消</button>
        </form>
        <p class="community-search__status" data-community-search-status role="status" aria-live="polite"></p>
      </section>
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
    const searchTrigger = qs('[data-community-search]', root);
    const searchPanel = qs('[data-community-search-panel]', root);
    const searchForm = qs('[data-community-search-form]', root);
    const searchInput = qs('[data-community-search-input]', root);
    const searchClear = qs('[data-community-search-clear]', root);
    const searchCancel = qs('[data-community-search-cancel]', root);
    const searchStatus = qs('[data-community-search-status]', root);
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

    function normalizeSearchValue(value) {
      return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
    }

    /**
     * 公开帖子列表没有搜索参数，先在客户端按真实字段过滤。
     * 搜索范围：正文/标题、作者昵称、关联菜品名称、帖子标签。
     */
    function searchHaystack(post) {
      const dishName = state.searchDishNames.get(post.dishId)
        || post.dishName
        || post.recipe?.dish_name
        || post.recipe?.title
        || '';
      return normalizeSearchValue([
        post.title,
        post.content,
        post.author?.name,
        post.author?.nickname,
        dishName,
        ...postTags(post)
      ].filter(Boolean).join(' '));
    }

    /** 分页读取全部真实帖子；现有公开接口没有关键词查询，不能伪造搜索结果。 */
    async function fetchAllSearchPosts(my) {
      const all = [];
      const seen = new Set();
      for (let page = 1; page <= SEARCH_MAX_PAGES; page += 1) {
        const res = await api.posts.list({ sort: 'latest', page, pageSize: SEARCH_PAGE_SIZE });
        if (my !== searchSeq) return null;
        const incoming = Array.isArray(res.items) ? res.items : [];
        for (const post of incoming) {
          if (!post?.id || seen.has(post.id)) continue;
          seen.add(post.id);
          all.push(post);
        }
        const hasMore = typeof res.hasMore === 'boolean' ? res.hasMore : incoming.length >= SEARCH_PAGE_SIZE;
        if (!hasMore || !incoming.length) break;
      }
      return all;
    }

    /** 菜品目录只用于把 dishId 解析成可搜索的菜名；失败不阻断其他字段。 */
    async function loadDishNames() {
      const names = new Map();
      try {
        let offset = 0;
        for (let page = 0; page < 10; page += 1) {
          const res = await api.dishes({ offset, limit: 120 });
          const items = Array.isArray(res.items) ? res.items : [];
          for (const dish of items) {
            if (dish?.id && dish?.name) names.set(dish.id, dish.name);
          }
          if (!res.hasMore || !items.length) break;
          offset = Number(res.nextOffset) || offset + items.length;
        }
      } catch {
        // 菜品目录不可用时，正文、昵称和标签搜索仍然可用。
      }
      return names;
    }

    async function loadSearchData(force = false) {
      if (!state.searchActive) return;
      if (!force && state.searchLoaded && Date.now() - state.searchLoadedAt < SEARCH_CACHE_MS) {
        runSearch();
        return;
      }
      const my = ++searchSeq;
      state.searchLoading = true;
      state.searchLoaded = false;
      state.searchError = '';
      state.searchPosts = [];
      state.searchResults = [];
      paintSearchResults();
      try {
        const [posts, dishNames] = await Promise.all([
          fetchAllSearchPosts(my),
          loadDishNames()
        ]);
        if (my !== searchSeq || !state.searchActive || !posts) return;
        state.searchPosts = posts;
        state.searchDishNames = dishNames;
        state.searchLoading = false;
        state.searchLoaded = true;
        state.searchLoadedAt = Date.now();
        runSearch();
      } catch (error) {
        if (my !== searchSeq || !state.searchActive) return;
        state.searchLoading = false;
        state.searchError = error.message || '广场搜索暂时不可用';
        paintSearchResults();
      }
    }

    function runSearch() {
      if (!state.searchActive) return;
      if (!state.searchLoaded) {
        paintSearchResults();
        return;
      }
      const query = normalizeSearchValue(state.searchQuery);
      if (!query) {
        state.searchResults = [];
        paintSearchResults();
        return;
      }
      const tokens = query.split(' ').map((token) => token.replace(/^#/, '')).filter(Boolean);
      state.searchResults = state.searchPosts.filter((post) => {
        const haystack = searchHaystack(post);
        return tokens.every((token) => haystack.includes(token));
      });
      paintSearchResults();
    }

    function paintSearchResults() {
      if (!state.searchActive) return;
      feed.classList.add('community-feed--search');
      const query = state.searchQuery.trim();

      if (state.searchLoading) {
        feed.innerHTML = skeletonCards(3).toString();
        searchStatus.textContent = '正在加载广场帖子…';
        return;
      }

      if (state.searchError) {
        feed.innerHTML = html`<div class="state-block state-block--error">
          <div class="state-block__icon">${icon('alert')}</div>
          <h3>搜索没有完成</h3>
          <p>${state.searchError}</p>
          <button class="btn btn--ghost btn--sm" type="button" data-search-retry>再试一次</button>
        </div>`.toString();
        feed.querySelector('[data-search-retry]')?.addEventListener('click', () => loadSearchData(true));
        searchStatus.textContent = '广场搜索暂时不可用';
        return;
      }

      if (!state.searchLoaded) {
        feed.innerHTML = skeletonCards(3).toString();
        searchStatus.textContent = '正在准备搜索…';
        return;
      }

      if (!query) {
        feed.innerHTML = html`<div class="state-block community-search__intro">
          <div class="state-block__icon">${icon('search')}</div>
          <h3>搜一搜广场</h3>
          <p>可以搜索帖子正文、用户昵称、关联菜品或帖子标签。</p>
        </div>`.toString();
        searchStatus.textContent = '输入关键词开始搜索';
        return;
      }

      if (!state.searchResults.length) {
        feed.innerHTML = html`<div class="state-block">
          <div class="state-block__icon">${icon('search')}</div>
          <h3>没有找到相关帖子</h3>
          <p>换个关键词试试，或清空后看看广场。</p>
          <button class="btn btn--ghost btn--sm" type="button" data-search-reset>清空关键词</button>
        </div>`.toString();
        feed.querySelector('[data-search-reset]')?.addEventListener('click', () => {
          searchInput.value = '';
          state.searchQuery = '';
          searchClear.hidden = true;
          searchInput.focus();
          runSearch();
        });
        searchStatus.textContent = '没有匹配结果';
        return;
      }

      feed.innerHTML = html`${state.searchResults.map((post) => communityPostCard(post, {
        currentUserId: currentUser()?.id || ''
      }))}`.toString();
      fitCardTags(feed);
      requestAnimationFrame(() => fitCardTags(feed));
      searchStatus.textContent = `找到 ${state.searchResults.length} 条相关帖子`;
    }

    function openSearch() {
      if (state.searchActive) {
        searchInput.focus();
        return;
      }
      state.searchActive = true;
      state.searchQuery = '';
      searchInput.value = '';
      searchClear.hidden = true;
      searchStatus.textContent = '';
      searchPanel.hidden = false;
      searchTrigger.classList.add('is-active');
      searchTrigger.setAttribute('aria-expanded', 'true');
      sentinel.hidden = true;
      more.innerHTML = '';
      if (state.searchLoaded && Date.now() - state.searchLoadedAt < SEARCH_CACHE_MS) {
        paintSearchResults();
      } else {
        loadSearchData();
      }
      requestAnimationFrame(() => searchInput.focus());
    }

    function closeSearch() {
      if (!state.searchActive) return;
      state.searchActive = false;
      searchSeq += 1;
      state.searchLoading = false;
      state.searchQuery = '';
      searchInput.value = '';
      searchClear.hidden = true;
      searchStatus.textContent = '';
      searchPanel.hidden = true;
      searchTrigger.classList.remove('is-active');
      searchTrigger.setAttribute('aria-expanded', 'false');
      sentinel.hidden = false;
      feed.classList.remove('community-feed--search');
      paintFeed();
    }

    // 广场搜索是页面内部的子状态，物理返回键应先收起搜索，而不是直接弹栈。
    const searchBackInterceptor = () => {
      if (!state.searchActive) return false;
      closeSearch();
      return true;
    };
    addBackInterceptor(searchBackInterceptor);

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

    /** 详情页点赞成功后广播，保证返回广场时卡片状态同步。 */
    function onExternalLike(event) {
      const detail = event.detail || {};
      const post = state.items.find((item) => item.id === detail.id)
        || state.searchResults.find((item) => item.id === detail.id);
      if (!post || post._likePending) return;
      const liked = Boolean(detail.liked);
      const likes = Number.isFinite(Number(detail.likes)) ? Math.max(0, Number(detail.likes)) : Number(post.likes) || 0;
      setPostLikeState(post, liked, likes, currentUser());
      updateLikeButtons(post.id, liked, likes);
    }
    window.addEventListener('foodsoul:post-like', onExternalLike);

    function paintFeed() {
      if (state.searchActive) return;

      if (!state.loaded && state.loading) {
        feed.innerHTML = skeletonCards(4).toString();
        paintStatus();
        return;
      }

      if (state.error && !state.items.length) {
        feed.innerHTML = html`<div class="state-block state-block--error">
          <div class="state-block__icon">${icon('alert')}</div>
          <h3>广场没有加载出来</h3>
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
      if (state.searchActive) return;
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
      if (state.searchActive) return;
      requestAnimationFrame(() => {
        if (state.searchActive || !state.hasMore || state.loading || state.loadingMore) return;
        if (!sentinel?.isConnected) return;
        if (sentinel.getBoundingClientRect().top < window.innerHeight + 360) load(false);
      });
    }

    async function load(reset = true) {
      if (state.searchActive) return;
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
        if (reset) state.error = error.message || '广场加载失败';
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
      const post = (state.searchActive ? state.searchResults : state.items)
        .find((item) => item.id === card.dataset.postId)
        || state.items.find((item) => item.id === card.dataset.postId)
        || state.searchResults.find((item) => item.id === card.dataset.postId);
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

    searchTrigger.addEventListener('click', () => {
      if (state.searchActive) closeSearch();
      else openSearch();
    });

    searchCancel.addEventListener('click', () => {
      closeSearch();
      searchTrigger.focus({ preventScroll: true });
    });

    searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      clearTimeout(searchTimer);
      state.searchQuery = searchInput.value.trim();
      if (!state.searchLoaded && !state.searchLoading) loadSearchData();
      else runSearch();
      searchInput.blur();
    });

    searchInput.addEventListener('input', () => {
      searchClear.hidden = !searchInput.value;
      state.searchQuery = searchInput.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (!state.searchActive) return;
        if (!state.searchLoaded && !state.searchLoading) loadSearchData();
        else runSearch();
      }, 180);
    });

    searchClear.addEventListener('click', () => {
      clearTimeout(searchTimer);
      searchInput.value = '';
      state.searchQuery = '';
      searchClear.hidden = true;
      searchInput.focus();
      runSearch();
    });

    root.querySelectorAll('[data-sort]').forEach((button) => {
      button.addEventListener('click', () => {
        if (state.searchActive) closeSearch();
        if (state.sort === button.dataset.sort) return;
        state.sort = button.dataset.sort;
        root.querySelectorAll('[data-sort]').forEach((item) => item.classList.toggle('is-on', item === button));
        load(true);
      });
    });

    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          if (!state.searchActive && entries.some((entry) => entry.isIntersecting)) load(false);
        },
        { rootMargin: '360px 0px' }
      );
      observer.observe(sentinel);
    }

    window.addEventListener('resize', scheduleFit);
    await load(true);

    return {
      onShow() {
        addBackInterceptor(searchBackInterceptor);
        const userId = currentUser()?.id || '';
        if (userId !== state.userId) {
          // 换账号后必须重新拉取，卡片上的 likedBy 不能沿用上一个账号。
          state.userId = userId;
          if (state.searchActive) closeSearch();
          load(true);
          return;
        }
        fitCardTags(feed);
        syncCardFavorites();
      },
      onLeave() {
        removeBackInterceptor(searchBackInterceptor);
      }
    };
  }
};