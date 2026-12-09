import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { CUISINE_BY_ID } from '../data/taxonomy.js';
import {
  emptyState,
  formatTime,
  html,
  icon,
  image,
  openConfirm,
  openSheet,
  pageHeader,
  qs,
  qsa,
  toast
} from '../lib/ui.js';

export default {
  title: '美食打卡 · 食有灵',
  tab: 'map',

  async mount(root, ctx) {
    const id = ctx.params?.id || '';
    let state = { checkin: null, busy: false };
    let disposed = false;

    async function load() {
      root.innerHTML = html`${pageHeader({ title: '美食打卡', sub: '一条城市味觉记录', back: true })}<div class="checkin-loading">${icon('compass')} 正在读取这条足迹…</div>`;
      try {
        const { checkin } = await api.map.checkin(id);
        if (disposed) return;
        state.checkin = checkin;
        render();
      } catch (error) {
        if (disposed) return;
        root.innerHTML = html`
          ${pageHeader({ title: '美食打卡', back: true })}
          ${emptyState({
            iconName: 'mapPin',
            title: '这条足迹不存在',
            text: error?.status === 404 ? '可能已被作者删除，或它只对作者可见。' : error?.message || '网络暂时不可用。'
          })}
          <div class="checkin-detail__center"><a class="btn btn--ghost" href="/map" data-nav>回到食遇</a></div>
        `;
      }
    }

    function render() {
      const c = state.checkin;
      const user = currentUser();
      const isOwner = Boolean(user && c.author?.id === user.id);
      const postActive = Boolean(c.postId && !c.postDeleted);
      root.innerHTML = html`
        ${pageHeader({
          title: '美食打卡',
          sub: `${c.cityName || '未知城市'} · ${formatTime(c.createdAt)}`,
          back: true,
          actions: isOwner
            ? html`<a class="icon-button" href="/checkins/${encodeURIComponent(c.id)}/edit" data-nav aria-label="编辑打卡">${icon('edit')}</a>`
            : ''
        })}
        <article class="checkin-detail">
          <header class="checkin-detail__head">
            ${isOwner
              ? html`<a class="checkin-detail__author" href="/profile/content?view=posts" data-nav>
                  ${c.author?.avatar
                    ? image(c.author.avatar, c.author.name, { className: 'checkin-detail__avatar' })
                    : html`<span class="checkin-detail__avatar checkin-detail__avatar--text">${String(c.author?.name || '食').slice(0, 1)}</span>`}
                  <span><strong>${c.author?.name || '食客'}</strong><small>${formatTime(c.createdAt)} · ${c.visibility === 'private' ? '仅自己可见' : '公开打卡'}</small></span>
                </a>`
              : html`<div class="checkin-detail__author">
                  ${c.author?.avatar
                    ? image(c.author.avatar, c.author.name, { className: 'checkin-detail__avatar' })
                    : html`<span class="checkin-detail__avatar checkin-detail__avatar--text">${String(c.author?.name || '食').slice(0, 1)}</span>`}
                  <span><strong>${c.author?.name || '食客'}</strong><small>${formatTime(c.createdAt)} · 公开打卡</small></span>
                </div>`}
            <span class="checkin-detail__privacy">${c.visibility === 'private' ? icon('lock') : icon('globe')} ${c.visibility === 'private' ? '私密' : '公开'}</span>
          </header>

          <div class="checkin-detail__place">
            <span class="checkin-detail__place-icon">${icon('mapPin')}</span>
            <div>
              <strong>${c.cityName || '城市未记录'}</strong>
              <p>${c.locationLabel || c.provinceName || '城市级位置'}${c.locationPrecision === 'exact' ? ' · 精确位置' : ' · 城市级位置'}</p>
            </div>
            <a class="checkin-detail__map-link" href="${c.visibility === 'public' ? `/map?checkin=${encodeURIComponent(c.id)}` : `/map?city=${encodeURIComponent(c.cityId || '')}`}" data-nav>${icon('globe')} 看地图</a>
          </div>

          ${c.dish
            ? html`
                <a class="checkin-detail__dish" href="/dishes/${encodeURIComponent(c.dish.id)}" data-nav>
                  ${image(c.dish.image, c.dish.name, { className: 'checkin-detail__dish-img' })}
                  <span><small>关联菜品</small><strong>${c.dish.name}</strong><em>${CUISINE_BY_ID[c.dish.cuisine]?.name || c.dish.cuisine || ''}${c.tasteNames?.length ? ` · ${c.tasteNames.join(' / ')}` : ''}</em></span>
                  ${icon('chevronRight')}
                </a>
              `
            : c.dishName
              ? html`
                  <div class="checkin-detail__dish checkin-detail__dish--manual">
                    <span class="checkin-detail__dish-mark">${icon('flame')}</span>
                    <span><small>吃了什么</small><strong>${c.dishName}</strong></span>
                  </div>
                `
              : html`<div class="checkin-detail__nodish">${icon('flame')} 这条打卡没有填写吃了什么</div>`}

          <div class="checkin-detail__copy">${c.content}</div>

          ${c.tasteNames?.length
            ? html`<div class="checkin-detail__tastes">${c.tasteNames.map((name) => html`<span>${name}</span>`)}</div>`
            : ''}

          ${c.photos?.length
            ? html`
                <div class="checkin-detail__photos">
                  ${c.photos.map(
                    (url, index) => html`
                      <button type="button" class="checkin-detail__photo" data-photo-index="${index}">
                        ${image(url, `${c.cityName || ''}打卡照片 ${index + 1}`, { className: 'checkin-detail__photo-img' })}
                      </button>
                    `
                  )}
                </div>
              `
            : ''}

          <div class="checkin-detail__links">
            ${postActive
              ? html`<a class="btn btn--primary btn--wide" href="/community/${encodeURIComponent(c.postId)}" data-nav>${icon('users')} 在广场看这条打卡</a>`
              : c.postId && c.postDeleted
                ? html`<div class="checkin-sync-state">${icon('info')} 关联的广场帖子已被删除；打卡本身仍保留。</div>`
                : html`<div class="checkin-sync-state">${icon('info')} 这条打卡还没有同步到广场。</div>`}
            ${isOwner && c.visibility === 'public' && !postActive
              ? html`<button class="btn btn--ghost btn--wide" type="button" data-sync-post ${state.busy ? 'disabled' : ''}>${icon('refresh')} ${c.postDeleted ? '帖子已删除，不能自动重建' : '同步到广场'}</button>`
              : ''}
          </div>

          ${isOwner
            ? html`
                <div class="checkin-detail__owner">
                  <a class="btn btn--ghost" href="/checkins/${encodeURIComponent(c.id)}/edit" data-nav>${icon('edit')} 编辑</a>
                  <button class="btn btn--danger-ghost" type="button" data-delete>${icon('trash')} 删除</button>
                </div>
              `
            : ''}

          <p class="checkin-detail__note">打卡属于个人味觉记录。公开打卡只展示你选择公开的城市与内容；精确位置需要你主动确认。</p>
        </article>
      `;

      qsa('[data-photo-index]', root).forEach((button) => {
        button.addEventListener('click', () => {
          const url = c.photos[Number(button.dataset.photoIndex)];
          if (!url) return;
          openSheet({
            title: `${c.cityName || ''} · 打卡照片`,
            content: html`<div class="checkin-photo-viewer">${image(url, '打卡照片', { className: 'checkin-photo-viewer__img', eager: true })}</div>`
          });
        });
      });
      qs('[data-sync-post]', root)?.addEventListener('click', syncPost);
      qs('[data-delete]', root)?.addEventListener('click', remove);
    }

    async function syncPost() {
      if (state.busy) return;
      if (state.checkin?.postDeleted) {
        toast('关联帖子已被删除，为避免重复内容不会自动重建', 'warn', 4200);
        return;
      }
      state.busy = true;
      const button = qs('[data-sync-post]', root);
      if (button) {
        button.disabled = true;
        button.textContent = '同步中…';
      }
      try {
        const result = await api.map.syncCheckin(state.checkin.id);
        toast('已同步到广场', 'success', 2200);
        if (result.post?.id) ctx.navigate(`/community/${encodeURIComponent(result.post.id)}`);
        else await load();
      } catch (error) {
        toast(error?.message || '同步失败，请稍后重试', 'err', 4200);
        state.busy = false;
        if (button) {
          button.disabled = false;
          button.innerHTML = `${icon('refresh')} 重试同步`;
        }
      }
    }

    async function remove() {
      if (state.busy) return;
      const c = state.checkin;
      const ok = await openConfirm({
        title: '删除这条打卡？',
        message: '删除后不会出现在你的美食足迹里。若已同步广场，下一步可以选择是否同时删除帖子。',
        confirmText: '继续删除',
        danger: true
      });
      if (!ok) return;
      let postAction = 'keep';
      if (c.postId) {
        const deletePost = await openConfirm({
          title: '关联广场帖子怎么处理？',
          message: '点「同时删除帖子」会把广场帖子一起删除；点「取消」则保留帖子，只删除打卡。',
          confirmText: '同时删除帖子',
          danger: true
        });
        postAction = deletePost ? 'delete' : 'keep';
      }
      state.busy = true;
      try {
        await api.map.deleteCheckin(c.id, postAction);
        toast('打卡已删除', 'ok', 1800);
        window.dispatchEvent(new CustomEvent('fs:checkins-changed', { detail: { id: c.id } }));
        ctx.navigate('/profile/footprints', { replace: true, dropOrigin: true });
      } catch (error) {
        state.busy = false;
        toast(error?.message || '删除失败，请稍后再试', 'err', 4200);
      }
    }

    await load();
    return {
      onAuth() {
        if (currentUser()) void load();
      }
    };
  }
};