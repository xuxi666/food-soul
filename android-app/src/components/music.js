import { mediaUrl } from '../config.js';
import { MUSIC_TRACKS } from '../data/taxonomy.js';
import { getMusicPrefs, setMusicPrefs } from '../lib/store.js';
import { html, icon, openSheet, qs, toast } from '../lib/ui.js';

/**
 * APP 全局背景音乐。和网页的 music.js 独立，不共享 Audio 实例或 CSS。
 * 原生后台播放需要在 Android 侧再加前台服务；当前实现只保证 APP 前台可播。
 */
export function createMusicPlayer() {
  const prefs = getMusicPrefs();
  let trackIndex = Math.max(0, MUSIC_TRACKS.findIndex((x) => x.id === prefs.trackId));
  if (trackIndex < 0) trackIndex = 0;
  let playing = false;
  let failed = false;

  const root = document.createElement('div');
  root.className = 'music-dock';
  root.innerHTML = html`
    <button class="music-fab" type="button" aria-label="背景音乐" data-music-toggle>
      <span class="music-fab__ring"></span>
      ${icon('music')}
    </button>
    <span class="music-fab__label" data-music-label></span>
    <audio preload="none" data-audio></audio>
  `.toString();

  const button = qs('[data-music-toggle]', root);
  const label = qs('[data-music-label]', root);
  const audio = qs('[data-audio]', root);
  audio.volume = Number(prefs.volume) || 0.42;

  const track = () => MUSIC_TRACKS[trackIndex] || MUSIC_TRACKS[0];

  function paint() {
    button.classList.toggle('is-playing', playing);
    button.innerHTML = html`<span class="music-fab__ring"></span>${icon(playing ? 'pause' : 'music')}`.toString();
    label.textContent = playing ? track().title : '';
    label.classList.toggle('is-on', playing);
  }

  function loadTrack({ autoplay = false } = {}) {
    const item = track();
    if (!item) return;
    audio.src = mediaUrl(`/music/${item.file}`);
    setMusicPrefs({ trackId: item.id });
    if (autoplay) void play();
    paint();
  }

  async function play() {
    try {
      if (!audio.src) loadTrack();
      await audio.play();
      playing = true;
      failed = false;
      setMusicPrefs({ enabled: true, trackId: track().id });
      paint();
    } catch (error) {
      playing = false;
      if (!failed) {
        failed = true;
        toast('音乐暂时无法播放，可能是网络或音频资源问题', 'err');
      }
      paint();
    }
  }

  function pause() {
    audio.pause();
    playing = false;
    setMusicPrefs({ enabled: false });
    paint();
  }

  function next() {
    trackIndex = (trackIndex + 1) % MUSIC_TRACKS.length;
    loadTrack({ autoplay: playing });
  }

  function openTracks() {
    openSheet({
      title: '背景音乐',
      sub: '十二首东方与 Lo-fi 曲目，随机顺序播放',
      content: html`
        <div class="track-list">
          ${MUSIC_TRACKS.map((item, index) => html`
            <button class="track-row ${index === trackIndex ? 'is-on' : ''}" type="button" data-track="${index}">
              <span class="track-row__index">${String(index + 1).padStart(2, '0')}</span>
              <span class="track-row__title">${item.title}</span>
              ${index === trackIndex ? icon('play') : html`<span class="track-row__line"></span>`}
            </button>
          `)}
        </div>
        <div class="music-controls">
          <button class="btn btn--ghost btn--sm" type="button" data-music-prev>上一首</button>
          <button class="btn btn--primary btn--sm" type="button" data-music-play>${playing ? '暂停' : '播放'}</button>
          <button class="btn btn--ghost btn--sm" type="button" data-music-next>下一首</button>
        </div>
        <label class="range-field">
          <span>音量</span>
          <input type="range" min="0" max="1" step="0.01" value="${audio.volume}" data-volume />
        </label>
        <p class="sheet-note">音乐来自站内资源。APP 退到后台后是否继续播放取决于原生配置；当前版本不承诺后台播放。</p>
      `,
      onMount(body, close) {
        body.querySelectorAll('[data-track]').forEach((row) => {
          row.addEventListener('click', () => {
            trackIndex = Number(row.dataset.track);
            loadTrack({ autoplay: true });
            close();
          });
        });
        body.querySelector('[data-music-prev]')?.addEventListener('click', () => {
          trackIndex = (trackIndex - 1 + MUSIC_TRACKS.length) % MUSIC_TRACKS.length;
          loadTrack({ autoplay: true });
          close();
        });
        body.querySelector('[data-music-next]')?.addEventListener('click', () => {
          next();
          close();
        });
        body.querySelector('[data-music-play]')?.addEventListener('click', () => {
          if (playing) pause();
          else void play();
          close();
        });
        const range = body.querySelector('[data-volume]');
        range?.addEventListener('input', () => {
          const value = Number(range.value);
          audio.volume = value;
          setMusicPrefs({ volume: value });
        });
      }
    });
  }

  button.addEventListener('click', () => {
    if (playing) pause();
    else if (audio.src) void play();
    else openTracks();
  });
  button.addEventListener('dblclick', openTracks);
  button.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    openTracks();
  });

  audio.addEventListener('ended', next);
  audio.addEventListener('play', () => {
    playing = true;
    paint();
  });
  audio.addEventListener('pause', () => {
    playing = false;
    paint();
  });
  audio.addEventListener('error', () => {
    if (!audio.src) return;
    toast('当前音乐加载失败，换一首试试', 'err');
    playing = false;
    paint();
  });

  loadTrack({ autoplay: false });

  return {
    root,
    destroy() {
      audio.pause();
      audio.removeAttribute('src');
      root.remove();
    }
  };
}