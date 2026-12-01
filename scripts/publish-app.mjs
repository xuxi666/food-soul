#!/usr/bin/env node
/**
 * 发布 Android APP 更新包（不经过网页前端构建）。
 *
 * 用法：
 *   node scripts/publish-app.mjs --notes "说明一|说明二"
 *   node scripts/publish-app.mjs --version-name 0.1.2 --version-code 3 --upload
 *
 * 默认读取 android-app 当前构建的 Debug APK；上传使用 .deploy.env 的 SSH 配置。
 * 服务端 GET /api/app/version 会立即读到新清单，无需重启 Node 进程。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback = '') => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] || fallback : fallback;
};
const has = (name) => args.includes(name);

const apkPath = path.resolve(ROOT, flag('--apk', path.join('android-app', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')));
const gradle = fs.readFileSync(path.join(ROOT, 'android-app', 'android', 'app', 'build.gradle'), 'utf8');
const config = fs.readFileSync(path.join(ROOT, 'android-app', 'src', 'config.js'), 'utf8');
const versionName = String(flag('--version-name') || /APP_VERSION\s*=\s*'([^']+)'/.exec(config)?.[1] || '').trim();
const versionCode = Number(flag('--version-code') || /versionCode\s+(\d+)/.exec(gradle)?.[1] || 0);
const notes = String(flag('--notes') || '')
  .split('|')
  .map((item) => item.trim())
  .filter(Boolean);
const force = has('--force');
const upload = has('--upload');

if (!versionName || !/^\d+\.\d+\.\d+$/.test(versionName)) {
  console.error('[失败] 版本名不合法，例如 0.1.2');
  process.exit(1);
}
if (!Number.isInteger(versionCode) || versionCode < 1) {
  console.error('[失败] versionCode 不合法');
  process.exit(1);
}
if (!fs.existsSync(apkPath)) {
  console.error(`[失败] 找不到 APK：${apkPath}`);
  console.error('       先构建：cd android-app && npm run build && npx cap sync android && cd android && gradlew.bat assembleDebug');
  process.exit(1);
}
const stat = fs.statSync(apkPath);
if (!stat.isFile() || stat.size < 1024) {
  console.error('[失败] APK 文件为空或过小');
  process.exit(1);
}

const sha256 = crypto.createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');
const releaseDir = path.join(ROOT, 'data', 'app-release');
fs.mkdirSync(releaseDir, { recursive: true });
const fileName = `food-soul-${versionName}.apk`;
const targetApk = path.join(releaseDir, fileName);
fs.copyFileSync(apkPath, targetApk);

const manifest = {
  versionCode,
  versionName,
  minVersionCode: Number(flag('--min-version-code', '1')) || 1,
  force,
  notes: notes.length ? notes : ['更新应用内更新能力与稳定性改进。'],
  publishedAt: new Date().toISOString(),
  file: fileName,
  size: stat.size,
  sha256,
};
const manifestFile = path.join(ROOT, 'data', 'app-release.json');
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(`[发布] v${versionName} (${versionCode})`);
console.log(`[发布] APK   ${targetApk}`);
console.log(`[发布] 大小  ${stat.size} B`);
console.log(`[发布] SHA   ${sha256}`);
console.log(`[发布] 说明  ${manifest.notes.join(' / ')}`);
if (!upload) {
  console.log('[提示] 本地清单已生成；加 --upload 可同步到 .deploy.env 指向的服务器');
  process.exit(0);
}

// 与 scripts/ship.mjs 使用同一份 .deploy.env，不打印任何密钥内容。
function loadDeployEnv() {
  const file = path.join(ROOT, '.deploy.env');
  const env = {};
  if (!fs.existsSync(file)) return env;
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    env[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return env;
}

const deploy = loadDeployEnv();
const host = process.env.DEPLOY_HOST || deploy.DEPLOY_HOST || '';
const user = process.env.DEPLOY_USER || deploy.DEPLOY_USER || 'root';
const port = process.env.DEPLOY_PORT || deploy.DEPLOY_PORT || '22';
const app = process.env.DEPLOY_APP || deploy.DEPLOY_APP || '/opt/food-soul';
const key = (process.env.DEPLOY_KEY || deploy.DEPLOY_KEY || path.join(os.homedir(), '.ssh', 'id_ed25519')).replace('$HOME', os.homedir());
if (!host || !fs.existsSync(key)) {
  console.error('[失败] 缺少服务器地址或 SSH 私钥，检查 .deploy.env');
  process.exit(1);
}

const ssh = (remote) => execFileSync('ssh', ['-i', key, '-p', String(port), '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', `${user}@${host}`, remote], { stdio: 'inherit' });
const scp = (local, remote) => execFileSync('scp', ['-q', '-i', key, '-P', String(port), local, `${user}@${host}:${remote}`], { stdio: 'inherit' });

console.log(`[上传] ${user}@${host}:${app}/data/`);
ssh(`mkdir -p ${app}/data/app-release && chmod 755 ${app}/data/app-release`);
scp(targetApk, `${app}/data/app-release/${fileName}`);
scp(manifestFile, `${app}/data/app-release.json`);
ssh(`chmod 644 ${app}/data/app-release/${fileName} ${app}/data/app-release.json`);
console.log('[上传] 完成，清单与安装包已就位');
console.log(`[检查] http://${host}/api/app/version`);