import { logout, openAuthSheet, refreshAuth } from '../components/auth.js';
import { APP_NAME, APP_VERSION } from '../config.js';
import { api } from '../lib/api.js';
import { clearHistory, currentUser, isAdmin, listFavorites, listHistory, listPostFavorites } from '../lib/store.js';
import { avatar, formatDate, html, icon, openConfirm, openSheet, pageHeader, qs, toast } from '../lib/ui.js';

const MENU = [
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
                ${avatar(user.name || user.email || '食客', 'lg')}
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
      qs('[data-edit-profile]', root)?.addEventListener('click', () => {
        const person = currentUser();
        if (!person) return;
        openSheet({
          title: '编辑资料',
          sub: '新昵称会用于之后发布的内容',
          content: html`
            <form class="profile-edit" data-profile-form>
              <div class="profile-edit__avatar">
                ${avatar(person.name || person.email || '食客', 'lg')}
                <p>头像按昵称首字生成。当前版本没有头像上传接口，也不会假装上传成功。</p>
              </div>
              <label class="field"><span class="field__label">昵称 <span class="field__hint">1–20 字</span></span><input class="input" name="name" maxlength="20" value="${person.name || ''}" required data-profile-name /></label>
              <label class="field"><span class="field__label">邮箱 <span class="field__hint">账号唯一标识，暂不支持修改</span></span><input class="input" value="${person.email || ''}" disabled /></label>
              <p class="profile-edit__note">${icon('info')} 昵称保存在共用账号数据库，网页端与 APP 会看到同一个名字；历史帖子保留发布时的作者名。邮箱与密码仍由原账号体系统一管理。</p>
              <div class="sheet-actions"><button class="btn btn--primary btn--wide" type="submit">保存昵称</button></div>
            </form>
          `,
          onMount(body, close) {
            const form = body.querySelector('[data-profile-form]');
            const input = body.querySelector('[data-profile-name]');
            input?.focus();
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
      });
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