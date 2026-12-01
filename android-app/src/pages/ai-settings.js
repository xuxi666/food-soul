import { refreshAuth, openAuthSheet } from '../components/auth.js';
import { AI_PRESETS } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { currentUser } from '../lib/store.js';
import { html, icon, openConfirm, pageHeader, qs, toast } from '../lib/ui.js';

function presetOf(id) {
  return AI_PRESETS.find((x) => x.id === id) || AI_PRESETS[AI_PRESETS.length - 1];
}

export default {
  title: 'AI 设置 · 食有灵',
  tab: 'profile',
  async mount(root) {
    const state = { config: null, loading: true, error: '', testing: false, saving: false, status: null, models: [] };

    const draw = () => {
      const user = currentUser();
      if (!user) {
        root.innerHTML = html`
          ${pageHeader({ title: '我的模型', sub: '接入自己的 OpenAI 兼容模型', back: true })}
          <div class="state-block"><div class="state-block__icon">${icon('lock')}</div><h3>登录后才能配置</h3><p>模型配置只属于账号，保存在服务端并加密；APP 不保存 API Key，也不提供内置密钥。</p><button class="btn btn--primary btn--sm" type="button" data-login>去登录</button></div>
        `;
        qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录后即可接入自己的模型。' }));
        return;
      }
      if (state.loading) {
        root.innerHTML = html`${pageHeader({ title: '我的模型', sub: '接入自己的 OpenAI 兼容模型', back: true })}<div class="skeleton skeleton--text"><div class="skeleton-line"></div><div class="skeleton-line"></div><div class="skeleton-line is-short"></div></div>`;
        return;
      }
      const config = state.config || {};
      const provider = config.provider || 'deepseek';
      const preset = presetOf(provider);
      root.innerHTML = html`
        ${pageHeader({ title: '我的模型', sub: '接入自己的 OpenAI 兼容模型', back: true })}
        <div class="ai-state ${config.configured ? 'is-on' : ''}">
          <span>${icon(config.configured ? 'check' : 'info')}</span>
          <div>
            <strong>${config.configured ? `已接入 ${config.provider || ''} · ${config.model || ''}` : '还没有接入模型'}</strong>
            <p>${config.configured
              ? `${config.verified ? '最近一次调用已验证。' : '配置已保存，但还没有成功调用过。'}${config.lastError ? ` 最近错误：${config.lastError}` : ''}`
              : '推荐、菜谱、聊天、厨房和菜品 AI 回复都需要模型。没有内置密钥，也不会伪造 AI 结果。'}</p>
          </div>
        </div>
        ${state.error ? html`<div class="notice notice--warn">${icon('alert')}<span>${state.error}</span></div>` : ''}
        <form class="card ai-form" data-ai-form>
          <label class="field"><span class="field__label">服务商</span>
            <select class="select" name="provider">${AI_PRESETS.map((x) => html`<option value="${x.id}" ${x.id === provider ? 'selected' : ''}>${x.label}</option>`)}</select>
          </label>
          <label class="field"><span class="field__label">API Base URL</span>
            <input class="input" name="baseUrl" type="url" value="${config.baseUrl || preset.baseUrl}" placeholder="https://api.example.com/v1" required />
            <span class="field__hint">填 OpenAI 兼容接口地址，通常以 /v1 结尾。</span>
          </label>
          <label class="field"><span class="field__label">API Key</span>
            <input class="input" name="apiKey" type="password" autocomplete="new-password" placeholder="${config.keyConfigured ? '已保存，留空则不修改' : '只发送到服务端加密保存'}" />
            <span class="field__hint">APP 不把 Key 写进 localStorage，也不会显示已保存的 Key。</span>
          </label>
          <div class="field">
            <span class="field__label">模型 ID</span>
            <div class="ai-model-row">
              <input class="input" name="model" value="${config.model || ''}" placeholder="${preset.hint}" required />
              <button class="btn btn--ghost btn--sm" type="button" data-models ${state.models.length ? '' : ''}>拉取模型</button>
            </div>
            ${state.models.length ? html`<div class="chip-row ai-models">${state.models.slice(0, 24).map((id) => html`<button class="chip" type="button" data-model="${id}">${id}</button>`)}</div>` : ''}
          </div>
          <div class="ai-form__foot">
            <button class="btn btn--soft" type="button" data-test ${state.testing ? 'disabled' : ''}>${state.testing ? '测试中…' : '测试连接'}</button>
            <button class="btn btn--primary" type="submit" ${state.saving ? 'disabled' : ''}>${state.saving ? '保存中…' : '保存配置'}</button>
            ${config.configured ? html`<button class="btn btn--ghost" type="button" data-remove>移除配置</button>` : ''}
          </div>
          ${state.status ? html`<div class="notice ${state.status.ok ? 'notice--ok' : 'notice--warn'}">${icon(state.status.ok ? 'check' : 'alert')}<span>${state.status.message}</span></div>` : ''}
        </form>
        <p class="page-footnote">密钥由服务端 AES-256-GCM 加密；APP 与网页共用同一份用户模型配置。请只使用你自己的 Key，并遵守服务商条款。</p>
      `;

      qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录后即可接入自己的模型。' }));
      const form = qs('[data-ai-form]', root);
      const providerSelect = form.querySelector('select[name="provider"]');
      providerSelect.addEventListener('change', () => {
        const p = presetOf(providerSelect.value);
        form.querySelector('input[name="baseUrl"]').value = p.baseUrl;
        form.querySelector('input[name="model"]').placeholder = p.hint;
        state.models = [];
      });

      function formPayload() {
        return {
          provider: form.querySelector('select[name="provider"]').value,
          baseUrl: form.querySelector('input[name="baseUrl"]').value.trim(),
          apiKey: form.querySelector('input[name="apiKey"]').value.trim(),
          model: form.querySelector('input[name="model"]').value.trim()
        };
      }

      qs('[data-test]', root)?.addEventListener('click', async () => {
        const payload = formPayload();
        if (!payload.baseUrl || !payload.model) {
          toast('先填 Base URL 和模型 ID', 'warn');
          return;
        }
        if (!payload.apiKey && !config.keyConfigured) {
          toast('先填 API Key', 'warn');
          return;
        }
        state.testing = true;
        state.status = { ok: false, message: '正在连接模型服务…' };
        draw();
        try {
          const res = await api.ai.test(payload);
          state.status = { ok: Boolean(res.ok), message: res.message || (res.ok ? '连接成功。' : '连接失败。') };
        } catch (error) {
          state.status = { ok: false, message: error.message || '连接失败。' };
        } finally {
          state.testing = false;
          draw();
        }
      });

      qs('[data-models]', root)?.addEventListener('click', async () => {
        const payload = formPayload();
        if (!payload.baseUrl) return toast('先填 Base URL', 'warn');
        if (!payload.apiKey && !config.keyConfigured) return toast('先填 API Key', 'warn');
        try {
          const res = await api.ai.models(payload);
          state.models = Array.isArray(res.models) ? res.models : [];
          toast(state.models.length ? `找到 ${state.models.length} 个模型` : res.error || '没有取到模型', state.models.length ? 'ok' : 'warn');
          draw();
        } catch (error) {
          toast(error.message || '拉取模型失败', 'err');
        }
      });

      root.querySelectorAll('[data-model]').forEach((button) => {
        button.addEventListener('click', () => {
          form.querySelector('input[name="model"]').value = button.dataset.model;
          toast('已填入模型 ID', 'ok');
        });
      });

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const payload = formPayload();
        if (!payload.baseUrl || !payload.model) return toast('Base URL 和模型 ID 都要填', 'warn');
        if (!payload.apiKey && !config.keyConfigured) return toast('第一次接入需要填 API Key', 'warn');
        state.saving = true;
        draw();
        try {
          const res = await api.ai.save(payload);
          state.status = { ok: Boolean(res.ok), message: res.ok ? '已保存。现在可以使用 AI 功能。' : res.error || '保存失败。' };
          state.config = await api.ai.config();
          await refreshAuth();
          toast('模型配置已保存', 'ok');
        } catch (error) {
          state.status = { ok: false, message: error.message || '保存失败。' };
        } finally {
          state.saving = false;
          draw();
        }
      });

      qs('[data-remove]', root)?.addEventListener('click', async () => {
        const ok = await openConfirm({ title: '移除模型配置', message: '移除后 AI 功能将不可用，直到重新接入。', confirmText: '移除', danger: true });
        if (!ok) return;
        try {
          await api.ai.remove();
          state.config = { configured: false };
          state.status = { ok: true, message: '已移除模型配置。' };
          await refreshAuth();
          draw();
        } catch (error) {
          toast(error.message || '移除失败', 'err');
        }
      });
    };

    async function load() {
      state.loading = true;
      try {
        state.config = await api.ai.config();
      } catch (error) {
        state.error = error.message || '读取模型配置失败';
      } finally {
        state.loading = false;
        draw();
      }
    }

    draw();
    if (currentUser()) await load();
  }
};