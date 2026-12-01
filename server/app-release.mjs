/**
 * Android APP 更新清单与安装包。
 *
 * 清单和 APK 都放在 data/ 下，不进入 Vite 的静态目录，也不影响网页端。
 * 生产环境只需把新的 APK 与 app-release.json 上传到服务器 data/ 即可，
 * 不需要改代码或重新构建前端。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_FILE = process.env.APP_RELEASE_MANIFEST
  ? path.resolve(process.env.APP_RELEASE_MANIFEST)
  : path.join(ROOT, 'data', 'app-release.json');
const RELEASE_DIR = process.env.APP_RELEASE_DIR
  ? path.resolve(process.env.APP_RELEASE_DIR)
  : path.join(ROOT, 'data', 'app-release');

const SHA256_RE = /^[a-f0-9]{64}$/i;
const FILE_RE = /^[a-z0-9][a-z0-9._-]*\.apk$/i;

/** 读取并校验清单；文件缺失、损坏或字段不合法时返回 null，不向客户端暴露路径。 */
export function getAppRelease() {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(MANIFEST_FILE, 'utf8'));
  } catch {
    return null;
  }

  const versionCode = Number(data.versionCode);
  const versionName = String(data.versionName || '').trim();
  const file = String(data.file || '').trim();
  const sha256 = String(data.sha256 || '').trim().toLowerCase();
  if (!Number.isInteger(versionCode) || versionCode < 1) return null;
  if (!versionName || versionName.length > 40) return null;
  if (!FILE_RE.test(file) || !SHA256_RE.test(sha256)) return null;

  const apkPath = path.join(RELEASE_DIR, file);
  let stat;
  try {
    stat = fs.statSync(apkPath);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size < 1024) return null;

  return {
    versionCode,
    versionName,
    file,
    apkPath,
    size: stat.size,
    sha256,
    minVersionCode: Number.isInteger(Number(data.minVersionCode)) ? Number(data.minVersionCode) : 1,
    force: data.force === true,
    notes: Array.isArray(data.notes)
      ? data.notes.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 8)
      : [],
    publishedAt: String(data.publishedAt || '').trim(),
  };
}

/** 只返回可公开的 JSON 字段，不暴露服务器绝对路径。 */
export function publicAppRelease(release) {
  if (!release) return { ok: false };
  return {
    ok: true,
    versionCode: release.versionCode,
    versionName: release.versionName,
    minVersionCode: release.minVersionCode,
    force: release.force,
    notes: release.notes,
    publishedAt: release.publishedAt,
    apk: {
      url: '/api/app/download',
      size: release.size,
      sha256: release.sha256,
    },
  };
}

/** 流式发送 APK；支持浏览器/下载器的 Range，便于大包续传。 */
export function sendAppApk(req, res) {
  const release = getAppRelease();
  if (!release) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.end(JSON.stringify({ error: '暂无可下载的 APP 安装包' }));
  }

  const total = release.size;
  const range = String(req.headers.range || '');
  let start = 0;
  let end = total - 1;
  let status = 200;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (match && (match[1] || match[2])) {
    if (match[1]) start = Number(match[1]);
    if (match[2]) end = Number(match[2]);
    if (!match[1] && match[2]) {
      start = Math.max(0, total - Number(match[2]));
      end = total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
      res.statusCode = 416;
      res.setHeader('Content-Range', `bytes */${total}`);
      return res.end();
    }
    end = Math.min(end, total - 1);
    status = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  }

  res.statusCode = status;
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="food-soul-${release.versionName}.apk"`);
  res.setHeader('Content-Length', String(end - start + 1));
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'HEAD') return res.end();
  const stream = fs.createReadStream(release.apkPath, { start, end });
  stream.on('error', () => {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end();
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}