import { APP_NAME, APP_VERSION } from '../config.js';
import {
  clearHistory,
  clearSearchHistory,
  currentUser,
  listFavorites,
  listHistory,
  listInteractions,
  listPostFavorites,
  listSearchHistory
} from '../lib/store.js';
import { html, icon, openConfirm, pageHeader, qs, toast } from '../lib/ui.js';

export default {
  title: '设置 · 食有灵',
  tab: 'profile',
  async mount(root) {
    const paint = () => {
      const user = currentUser();
      const counts = {
        favorites: listFavorites().length + listPostFavorites().length,
        history: listHistory().length,
        interactions: listInteractions().length,
        searches: listSearchHistory().length
      };
      root.innerHTML = html`
        ${pageHeader({ title: '设置', sub: '账号、本机数据与说明', back: true })}
        <section class="section">
          <div class="section-title"><div><h2>账号与 AI</h2><p>${user ? '当前账号的设置' : '游客也能浏览，登录后可配置模型'}</p></div></div>
          <div class="settings-list">
            <a class="settings-row" href="/profile/ai" data-nav><span>${icon('sparkles')} AI 模型设置</span><em>${user ? '用户自配' : '登录后配置'}</em>${icon('chevronRight')}</a>
            <a class="settings-row" href="/notifications" data-nav><span>${icon('bell')} 消息通知</span><em>尚未开放</em>${icon('chevronRight')}</a>
            <button class="settings-row" type="button" data-check-update><span>${icon('refresh')} 检查更新</span><em>v${APP_VERSION}</em>${icon('chevronRight')}</button>
            <a class="settings-row" href="/about" data-nav><span>${icon('info')} 关于食有灵</span><em>v${APP_VERSION}</em>${icon('chevronRight')}</a>
          </div>
        </section>

        <section class="section">
          <div class="section-title"><div><h2>本机数据</h2><p>只存在这台设备，不随后台账号同步</p></div></div>
          <div class="settings-list">
            <button class="settings-row" type="button" data-clear-history><span>${icon('trash')} 清空浏览历史</span><em>${counts.history} 条</em></button>
            <button class="settings-row" type="button" data-clear-search><span>${icon('search')} 清空搜索记录</span><em>${counts.searches} 条</em></button>
          </div>
          <p class="profile-foot">收藏 ${counts.favorites} · 浏览 ${counts.history} · 互动 ${counts.interactions} · 搜索 ${counts.searches}</p>
        </section>

        <section class="section">
          <div class="section-title"><div><h2>边界说明</h2><p>不把“本机”写成“云端”</p></div></div>
          <div class="notice">
            <p>收藏、浏览历史、搜索记录和互动记录保存在本机 localStorage；换设备不会同步。账号、帖子与菜谱数据由服务端保存。</p>
          </div>
        </section>

        <p class="profile-foot">${APP_NAME} · v${APP_VERSION} · 与网页端共用后端、数据库和账号；前端代码与路由独立。</p>
      `;

      qs('[data-clear-history]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '清空浏览历史', message: '只清除这台设备上的浏览记录，不影响账号。', confirmText: '清空', danger: true });
        if (!ok) return;
        clearHistory();
        toast('已清空本机历史', 'ok');
        paint();
      });
      qs('[data-clear-search]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '清空搜索记录', message: '只清除这台设备上的搜索词，不影响账号。', confirmText: '清空', danger: true });
        if (!ok) return;
        clearSearchHistory();
        toast('已清空搜索记录', 'ok');
        paint();
      });
      qs('[data-check-update]', root)?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        if (button.disabled) return;
        const label = button.querySelector('em');
        const previous = label?.textContent || '';
        button.disabled = true;
        if (label) label.textContent = '检查中…';
        try {
          const { checkForUpdate } = await import('../lib/updater.js');
          await checkForUpdate();
        } finally {
          button.disabled = false;
          if (label) label.textContent = previous;
        }
      });
    };

    paint();
  }
};