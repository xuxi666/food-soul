import { api } from '../lib/api.js';
import { clearAuth, clearSessionToken, currentUser, setAuth } from '../lib/store.js';
import { html, icon, openSheet, qs, raw, setHTML, toast } from '../lib/ui.js';

let refreshing = null;

/** 用服务端会话刷新本地账号缓存；失败时保留缓存，不把网络故障当成退出登录。 */
export async function refreshAuth() {
  if (refreshing) return refreshing;
  refreshing = api.auth
    .me()
    .then((data) => {
      // /api/auth/me 对游客返回 200 + user:null（不是 401）。此时服务端已经
      // 明确没有有效会话，必须丢掉本机旧的 fs_session，避免继续携带死令牌。
      if (!data?.user) {
        clearSessionToken();
        setAuth(null);
        return null;
      }
      setAuth(data);
      return data.user;
    })
    .catch((error) => {
      // 401 是服务端明确判定会话失效；清掉本地缓存，避免继续显示过期身份。
      // 网络错误没有 status，保留缓存，不能把断网当成退出登录。
      if (error?.status === 401) {
        clearSessionToken();
        clearAuth();
        return null;
      }
      return currentUser();
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export async function logout() {
  try {
    await api.auth.logout();
  } catch {
    /* 本地也清除；服务端会话可能已过期 */
  }
  clearAuth();
  toast('已退出登录', 'ok');
  window.dispatchEvent(new CustomEvent('fs:auth-changed', { detail: null }));
}

export function authMessage(error) {
  if (!error) return '操作失败，请稍后重试';
  if (error.status === 403) return '服务端拒绝了这次请求来源。APP 需要同源/CORS 配置后才能写操作。';
  if (error.status === 401) return '邮箱或密码错误，或登录已过期。';
  if (error.status === 409) return error.message || '该邮箱已经注册。';
  if (error.code === 'network') return error.message;
  return error.message || '操作失败，请稍后重试';
}

/**
 * 登录/注册弹层。成功后会广播 fs:auth-changed，让当前页面按需刷新。
 */
export function openAuthSheet({ message = '', initialMode = 'login', onSuccess } = {}) {
  let mode = initialMode === 'register' ? 'register' : 'login';
  const content = html`
    <div class="auth-sheet">
      ${message ? html`<div class="notice notice--soft">${icon('lock')}<span>${message}</span></div>` : ''}
      <div class="segmented segmented--full" role="tablist">
        <button class="segmented__btn is-on" type="button" data-mode="login">登录</button>
        <button class="segmented__btn" type="button" data-mode="register">注册</button>
      </div>
      <form class="form" data-auth-form novalidate>
        <label class="field" data-name-field hidden>
          <span class="field__label">昵称</span>
          <input class="input" name="name" type="text" maxlength="20" autocomplete="nickname" placeholder="怎么称呼你（可选）" />
        </label>
        <label class="field">
          <span class="field__label">邮箱</span>
          <input class="input" name="email" type="email" inputmode="email" autocomplete="email" required placeholder="you@example.com" />
        </label>
        <label class="field">
          <span class="field__label">密码</span>
          <input class="input" name="password" type="password" minlength="8" maxlength="128" autocomplete="current-password" required placeholder="至少 8 位" />
        </label>
        <p class="form__error" data-auth-error role="alert"></p>
        <button class="btn btn--primary btn--wide" type="submit" data-submit>登录</button>
        <p class="form__hint">账号与网页端共用；APP 不建立独立用户库。登录后才可以发帖、评论、点赞和保存模型配置。</p>
      </form>
    </div>
  `;

  return openSheet({
    title: '进入食有灵',
    sub: '同一份账号，同一张餐桌',
    content,
    onMount(body, close) {
      const form = qs('[data-auth-form]', body);
      const errorBox = qs('[data-auth-error]', body);
      const nameField = qs('[data-name-field]', body);
      const submit = qs('[data-submit]', body);
      const password = qs('input[name="password"]', body);

      const syncMode = () => {
        body.querySelectorAll('[data-mode]').forEach((button) => {
          button.classList.toggle('is-on', button.dataset.mode === mode);
        });
        nameField.hidden = mode !== 'register';
        submit.textContent = mode === 'login' ? '登录' : '创建账号';
        password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
        errorBox.textContent = '';
      };

      body.querySelectorAll('[data-mode]').forEach((button) => {
        button.addEventListener('click', () => {
          mode = button.dataset.mode;
          syncMode();
        });
      });
      syncMode();

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorBox.textContent = '';
        const data = new FormData(form);
        const email = String(data.get('email') || '').trim();
        const pass = String(data.get('password') || '');
        if (!email || !pass) {
          errorBox.textContent = '请填写邮箱和密码。';
          return;
        }
        if (mode === 'register' && pass.length < 8) {
          errorBox.textContent = '密码至少 8 位。';
          return;
        }
        submit.disabled = true;
        submit.textContent = mode === 'login' ? '正在登录…' : '正在创建…';
        try {
          const payload =
            mode === 'login'
              ? await api.auth.login({ email, password: pass })
              : await api.auth.register({ email, password: pass, name: String(data.get('name') || '').trim() });
          setAuth(payload);
          toast(mode === 'login' ? '欢迎回来' : '账号已创建', 'ok');
          close();
          window.dispatchEvent(new CustomEvent('fs:auth-changed', { detail: payload }));
          onSuccess?.(payload);
        } catch (error) {
          errorBox.textContent = authMessage(error);
        } finally {
          submit.disabled = false;
          submit.textContent = mode === 'login' ? '登录' : '创建账号';
        }
      });
    }
  });
}

/** 页面内需要写权限时调用：未登录则弹登录，并把提示带过去。 */
export function requireLogin(message = '登录后即可继续。') {
  if (currentUser()) return true;
  openAuthSheet({ message, initialMode: 'login' });
  return false;
}

export function authBadge() {
  const user = currentUser();
  if (!user) return html`<button class="pill pill--ghost" type="button" data-open-auth>${icon('user')} 登录</button>`;
  return raw(
    `<button class="pill pill--ghost" type="button" data-go-profile>${icon('user')} ${String(user.name || user.email || '我的')
      .slice(0, 8)
      .replace(/[<>&"]/g, '')}</button>`
  );
}

// 避免打包器把 setHTML 当未使用（保留给后续自定义表单扩展）
void setHTML;