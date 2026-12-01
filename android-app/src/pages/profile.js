import { logout, openAuthSheet, refreshAuth } from '../components/auth.js';
import { APP_NAME, APP_VERSION } from '../config.js';
import { api } from '../lib/api.js';
import { clearHistory, currentUser, isAdmin, listFavorites, listHistory, listPostFavorites } from '../lib/store.js';
import { avatar, formatDate, html, icon, openConfirm, openSheet, pageHeader, qs, toast } from '../lib/ui.js';

const AVATAR_INPUT_MAX = 12 * 1024 * 1024;

/** 用户选图后本地裁成 512×512 JPEG，避免把几 MB 原图直接塞进请求体。 */
async function avatarDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('请选择图片文件');
  if (file.size > AVATAR_INPUT_MAX) throw new Error('图片不能超过 12MB');
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('图片无法读取，请换一张'));
      img.src = objectUrl;
    });
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    if (!side) throw new Error('图片尺寸不正确');
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('当前设备不支持图片处理');
    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(0, 0, 512, 512);
    const sx = (image.naturalWidth - side) / 2;
    const sy = (image.naturalHeight - side) / 2;
    ctx.drawImage(image, sx, sy, side, side, 0, 0, 512, 512);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const MENU = [
  { href: '/profile/footprints', icon: 'globe', title: '我的美食足迹', sub: '地图足迹、打卡日记与隐私' },
  { href: '/profile/favorites', icon: 'heart', title: '我的收藏', sub: '菜品与帖子，换设备不同步' },
  { href: '/profile/history', icon: 'clock', title: '浏览历史', sub: '只保存在这台设备' },
  { href: '/profile/content?view=posts', icon: 'edit', title: '我的帖子', sub: '当前账号发布的社区内容' },
  { href: '/profile/content?view=recipes', icon: 'book', title: '我的菜谱', sub: '从 AI厨房分享的原创菜谱' },
  { href: '/profile/content?view=interactions', icon: 'chat', title: '互动记录', sub: '本机点赞、收藏与评论动作' },
  { href: '/profile/ai', icon: 'sparkles', title: '我的模型', sub: '接入自己的 AI' },
  { href: '/settings', icon: 'settings', title: '设置', sub: '模型、本机数据与通知' },
  { href: '/notifications', icon: 'bell', title: '通知', sub: '站内通知尚未开放' },
  { href: '/about', icon: 'info', title: '关于食有灵', sub: `${APP_NAME} v${APP_VERSION}` }
];

export default {
  title: '我的 · 食有灵',
  tab: 'profile',
  async mount(root) {
    let health = null;

    const paint = () => {
      const user = currentUser();
      const favorites = listFavorites();
      const postFavorites = listPostFavorites();
      const history = listHistory();
      root.innerHTML = html`
        ${pageHeader({ title: '我的', sub: '账号、本机数据与设置', back: false, actions: html`<a class="icon-button" href="/about" data-nav aria-label="关于">${icon('info')}</a>` })}
        <section class="profile-head">
          ${user
            ? html`
              <div class="profile-head__identity">
                <button class="profile-head__avatar" type="button" data-edit-profile aria-label="编辑资料与头像">
                  ${avatar(user.name || user.email || '食客', 'lg', user.avatar)}
                  <span class="profile-head__avatar-badge" aria-hidden="true">${icon('camera')}</span>
                </button>
                <div>
                  <span class="eyebrow">${isAdmin() ? 'ADMIN' : 'SIGNED IN'}</span>
                  <h1>${user.name || user.email?.split('@')[0] || '食客'}</h1>
                  <p>${user.email || ''}${user.createdAt ? ` · ${formatDate(user.createdAt)} 加入` : ''}</p>
                </div>
              </div>
              <div class="profile-head__actions">
                <button class="btn btn--soft btn--sm" type="button" data-edit-profile>${icon('edit')} 编辑资料</button>
                ${isAdmin() ? html`<a class="btn btn--soft btn--sm" href="/admin" data-nav>${icon('shield')} 管理后台</a>` : ''}
                <button class="btn btn--ghost btn--sm" type="button" data-logout>退出登录</button>
              </div>
            `
            : html`
              <div class="profile-head__guest">
                <span class="eyebrow">GUEST</span>
                <h1>先坐一会儿，<br /><em>也可以登录。</em></h1>
                <p>登录账号与网页端共用。收藏、历史和搜索记录在本机上独立保存，不冒充账号云同步。</p>
                <button class="btn btn--primary" type="button" data-login>${icon('user')} 登录 / 注册</button>
              </div>
            `}
        </section>

        <section class="profile-stats">
          <a href="/profile/favorites" data-nav><strong>${favorites.length + postFavorites.length}</strong><span>我的收藏</span></a>
          <a href="/profile/history" data-nav><strong>${history.length}</strong><span>浏览记录</span></a>
          <a href="/profile/content?view=recipes" data-nav><strong>${icon('book')}</strong><span>我的菜谱</span></a>
        </section>

        <section class="section">
          <div class="section-title"><div><h2>书架与设置</h2><p>这里只列出 APP 真正有的能力</p></div></div>
          <div class="profile-menu">
            ${MENU.map(
              (item) => html`
                <a class="profile-menu__row" href="${item.href}" data-nav>
                  <span class="profile-menu__icon">${icon(item.icon)}</span>
                  <span class="profile-menu__body"><strong>${item.title}</strong><em>${item.sub}</em></span>
                  ${icon('chevronRight')}
                </a>
              `
            )}
          </div>
        </section>

        <section class="section">
          <div class="section-title"><div><h2>连接状态</h2><p>打开页面时实时检查，不写死“正常”</p></div></div>
          <div class="profile-health" data-health>
            ${health
              ? html`
                  <div><span>后端</span><b class="${health.ok ? 'is-ok' : 'is-bad'}">${health.ok ? '在线' : '异常'}</b></div>
                  <div><span>菜品</span><b>${health.dishes ?? '—'} 道</b></div>
                  <div><span>AI</span><b>${health.ai === 'user-config' ? '用户自配' : health.ai || '未知'}</b></div>
                  <div><span>账号</span><b>${health.auth ? '可用' : '不可用'}</b></div>
                `
              : html`<div class="profile-health__loading">${icon('refresh')} 正在检查后端…</div>`}
          </div>
        </section>

        <section class="section">
          <div class="section-title"><div><h2>本机数据</h2><p>这些数据存在本机 localStorage，不随账号同步</p></div></div>
          <div class="settings-list">
            <button class="settings-row" type="button" data-clear-history><span>${icon('trash')} 清空浏览历史</span><em>${history.length} 条</em></button>
            <a class="settings-row" href="/about" data-nav><span>${icon('info')} 关于与来源说明</span>${icon('chevronRight')}</a>
          </div>
        </section>

        <p class="profile-foot">${APP_NAME} · v${APP_VERSION} · 与网页端共用后端、数据库和账号；前端代码与路由独立。</p>
      `;

      qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录后可以发帖、评论、点赞和保存模型配置。' }));
      const openEditor = () => {
        const person = currentUser();
        if (!person) return;
        openSheet({
          title: '编辑资料',
          sub: '头像与昵称会同步到账号',
          content: html`
            <form class="profile-edit" data-profile-form>
              <div class="profile-edit__avatar">
                <button class="profile-edit__avatar-button" type="button" data-pick-avatar aria-label="更换头像">
                  <span data-avatar-preview>${avatar(person.name || person.email || '食客', 'lg', person.avatar)}</span>
                  <span class="profile-edit__avatar-camera" aria-hidden="true">${icon('camera')}</span>
                </button>
                <div class="profile-edit__avatar-copy">
                  <button class="btn btn--soft btn--sm" type="button" data-pick-avatar>${icon('camera')} 更换头像</button>
                  ${person.avatar ? html`<button class="btn btn--ghost btn--sm" type="button" data-remove-avatar>恢复首字头像</button>` : ''}
                  <p data-avatar-status>支持 JPG / PNG / WebP，原图最大 12MB；会裁成正方形并压缩。</p>
                </div>
                <input type="file" accept="image/*" hidden data-avatar-input />
              </div>
              <label class="field"><span class="field__label">昵称 <span class="field__hint">1–20 字</span></span><input class="input" name="name" maxlength="20" value="${person.name || ''}" required data-profile-name /></label>
              <label class="field"><span class="field__label">邮箱 <span class="field__hint">账号唯一标识，暂不支持修改</span></span><input class="input" value="${person.email || ''}" disabled /></label>
              <p class="profile-edit__note">${icon('info')} 头像保存在共用账号数据库，社区帖子与评论会同步展示；昵称与网页端共用。邮箱与密码仍由原账号体系统一管理。</p>
              <div class="sheet-actions"><button class="btn btn--primary btn--wide" type="submit">保存资料</button></div>
            </form>
          `,
          onMount(body, close) {
            const form = body.querySelector('[data-profile-form]');
            const input = body.querySelector('[data-profile-name]');
            const fileInput = body.querySelector('[data-avatar-input]');
            const preview = body.querySelector('[data-avatar-preview]');
            const status = body.querySelector('[data-avatar-status]');
            const remove = body.querySelector('[data-remove-avatar]');
            const pickers = [...body.querySelectorAll('[data-pick-avatar]')];
            let uploading = false;
            const setBusy = (busy, text = '') => {
              uploading = busy;
              pickers.forEach((button) => {
                button.disabled = busy;
              });
              if (status && text) status.textContent = text;
            };
            input?.focus();
            pickers.forEach((button) => {
              button.addEventListener('click', () => {
                if (!uploading) fileInput?.click();
              });
            });
            fileInput?.addEventListener('change', async () => {
              const file = fileInput.files?.[0];
              if (!file) return;
              setBusy(true, '正在处理并上传头像…');
              try {
                const dataUrl = await avatarDataUrl(file);
                const saved = await api.upload(dataUrl);
                if (!saved?.url) throw new Error(saved?.error || '头像上传失败');
                await api.auth.updateProfile({ avatar: saved.url });
                await refreshAuth();
                preview.innerHTML = String(avatar(person.name || person.email || '食客', 'lg', saved.url));
                toast('头像已更新', 'ok');
                close();
                paint();
              } catch (error) {
                toast(error.message || '头像上传失败', 'err');
                setBusy(false, '上传失败，请换一张图片重试');
              } finally {
                fileInput.value = '';
              }
            });
            remove?.addEventListener('click', async () => {
              if (uploading) return;
              setBusy(true, '正在恢复首字头像…');
              try {
                await api.auth.updateProfile({ avatar: '' });
                await refreshAuth();
                toast('已恢复首字头像', 'ok');
                close();
                paint();
              } catch (error) {
                toast(error.message || '操作失败', 'err');
                setBusy(false, '操作失败，请重试');
              }
            });
            form?.addEventListener('submit', async (event) => {
              event.preventDefault();
              const name = String(input?.value || '').trim();
              if (!name) {
                toast('昵称不能为空', 'err');
                return;
              }
              if (name === person.name) {
                close();
                return;
              }
              const button = form.querySelector('button[type="submit"]');
              if (button) button.disabled = true;
              try {
                await api.auth.updateProfile({ name });
                await refreshAuth();
                toast('昵称已更新', 'ok');
                close();
                paint();
              } catch (error) {
                toast(error.message || '资料保存失败', 'err');
                if (button) button.disabled = false;
              }
            });
          }
        });
      };
      root.querySelectorAll('[data-edit-profile]').forEach((button) => button.addEventListener('click', openEditor));
      qs('[data-logout]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '退出登录', message: '退出后仍可浏览公开内容；本机收藏和历史不会被删除。', confirmText: '退出' });
        if (ok) await logout();
      });
      qs('[data-clear-history]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '清空浏览历史', message: '只清除这台设备上的浏览记录，不影响账号。', confirmText: '清空', danger: true });
        if (!ok) return;
        clearHistory();
        toast('已清空本机历史', 'ok');
        paint();
      });
    };

    paint();
    try {
      health = await api.health();
      const host = qs('[data-health]', root);
      if (host) {
        host.innerHTML = html`
          <div><span>后端</span><b class="${health.ok ? 'is-ok' : 'is-bad'}">${health.ok ? '在线' : '异常'}</b></div>
          <div><span>菜品</span><b>${health.dishes ?? '—'} 道</b></div>
          <div><span>AI</span><b>${health.ai === 'user-config' ? '用户自配' : health.ai || '未知'}</b></div>
          <div><span>账号</span><b>${health.auth ? '可用' : '不可用'}</b></div>
        `.toString();
      }
    } catch {
      const host = qs('[data-health]', root);
      if (host) host.innerHTML = html`<div class="profile-health__loading is-bad">${icon('alert')} 后端状态读取失败，请检查网络。</div>`.toString();
    }

    return {
      onAuth() {
        paint();
        if (health) {
          // 重新渲染后把上一次的健康结果放回去，避免闪空。
          const host = qs('[data-health]', root);
          if (host) {
            host.innerHTML = html`
              <div><span>后端</span><b class="${health.ok ? 'is-ok' : 'is-bad'}">${health.ok ? '在线' : '异常'}</b></div>
              <div><span>菜品</span><b>${health.dishes ?? '—'} 道</b></div>
              <div><span>AI</span><b>${health.ai === 'user-config' ? '用户自配' : health.ai || '未知'}</b></div>
              <div><span>账号</span><b>${health.auth ? '可用' : '不可用'}</b></div>
            `.toString();
          }
        }
      }
    };
  }
};