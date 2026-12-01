/**
 * APP 内更新：检查服务端发布清单，提示后交给原生下载并拉起系统安装器。
 *
 * 这不是系统级推送通知；它只在 APP 启动或用户主动检查时询问。
 * 服务端没有发布包时保持静默，不把“检查失败”写成“已是最新”。
 */
import { App } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { APP_BUILD, APP_VERSION, IS_NATIVE, apiUrl } from '../config.js';
import { api } from './api.js';
import { closeSheet, html, icon, openSheet, toast } from './ui.js';

const AppUpdater = registerPlugin('AppUpdater');
const PROMPT_KEY = 'foodsoul.android.v1.updatePrompted';

function readPrompted() {
  try {
    return localStorage.getItem(PROMPT_KEY) || '';
  } catch {
    return '';
  }
}

function markPrompted(versionCode) {
  try {
    localStorage.setItem(PROMPT_KEY, String(versionCode));
  } catch {
    /* 本机存储不可用时最多重复提示一次 */
  }
}

async function currentApp() {
  if (!IS_NATIVE) return { native: false, version: APP_VERSION, build: APP_BUILD };
  try {
    const info = await App.getInfo();
    return {
      native: true,
      version: String(info.version || APP_VERSION),
      build: Number(info.build) || APP_BUILD
    };
  } catch {
    return { native: true, version: APP_VERSION, build: APP_BUILD };
  }
}

function showUpdateSheet(current, release) {
  const notes = (release.notes || []).map((note) => html`<li>${note}</li>`);
  const sizeMb = release.apk?.size ? Math.max(0.1, release.apk.size / 1024 / 1024).toFixed(1) : '';
  const content = html`
    <div class="update-sheet">
      <div class="update-sheet__versions">
        <span>v${current.version}</span>
        ${icon('arrowRight')}
        <strong>v${release.versionName}</strong>
      </div>
      <div class="update-sheet__notes">
        <p>本次更新</p>
        ${notes.length ? html`<ul>${notes}</ul>` : html`<p class="update-sheet__empty">包含体验与稳定性改进。</p>`}
      </div>
      <p class="update-sheet__hint">
        ${sizeMb ? `安装包约 ${sizeMb} MB。` : ''}下载完成后交给 Android 系统安装；首次更新需要允许“安装未知应用”。
      </p>
      ${release.force
        ? html`<p class="notice notice--warn">这是一个必须更新的版本，完成后才能继续使用。</p>`
        : ''}
      <div class="sheet-actions">
        <button class="btn btn--primary btn--wide" type="button" data-update-install>立即更新</button>
        ${release.force
          ? ''
          : html`<button class="btn btn--ghost btn--wide" type="button" data-sheet-close>稍后</button>`}
      </div>
    </div>
  `;

  openSheet({
    title: '发现新版本',
    sub: `食有灵 Android v${release.versionName}`,
    content,
    dismissible: !release.force,
    onMount(body) {
      const button = body.querySelector('[data-update-install]');
      if (!button) return;
      button.addEventListener('click', async () => {
        if (!Capacitor.isPluginAvailable('AppUpdater')) {
          toast('当前安装包不支持应用内更新，请重新安装新版', 'err', 3600);
          return;
        }
        button.disabled = true;
        button.textContent = '正在下载…';
        try {
          await AppUpdater.install({
            url: apiUrl(release.apk.url),
            fileName: `food-soul-${release.versionName}.apk`,
            sha256: release.apk.sha256,
            versionName: release.versionName
          });
          markPrompted(release.versionCode);
          button.textContent = '正在打开安装器…';
          setTimeout(closeSheet, 700);
        } catch (error) {
          button.disabled = false;
          button.textContent = '重试更新';
          if (error?.code === 'INSTALL_PERMISSION') {
            toast(error.message || '请允许安装未知应用后重试', 'info', 4200);
            try {
              await AppUpdater.openInstallSettings();
            } catch {
              /* 设置页打不开时仍保留重试按钮 */
            }
            return;
          }
          toast(error?.message || '更新下载失败，请稍后重试', 'err', 4200);
        }
      });
    }
  });
}

/**
 * @param {{ silent?: boolean }} options
 * silent=true 用于启动检查：没有更新、没有发布包或网络失败都不打扰用户。
 */
export async function checkForUpdate({ silent = false } = {}) {
  if (!IS_NATIVE) {
    if (!silent) toast('浏览器预览不能安装 APP 更新，请在 Android 版中检查', 'info', 3200);
    return null;
  }

  const current = await currentApp();
  let release;
  try {
    release = await api.appVersion();
  } catch {
    if (!silent) toast('检查更新失败，请检查网络后重试', 'err');
    return null;
  }

  if (!release?.ok) {
    if (!silent) toast('开发者暂未发布可安装的 APP 安装包', 'info');
    return null;
  }
  if (Number(release.versionCode) <= current.build) {
    if (!silent) toast(`已是最新版本 v${current.version}`, 'ok');
    return null;
  }

  // 同一版本在启动时只自动提示一次；用户手动检查仍会显示。
  if (silent && !release.force && readPrompted() === String(release.versionCode)) return null;
  if (silent) markPrompted(release.versionCode);
  showUpdateSheet(current, release);
  return release;
}