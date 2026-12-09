import { openAuthSheet } from '../components/auth.js';
import { POST_KINDS } from '../data/taxonomy.js';
import { api } from '../lib/api.js';
import { clearRecipeShareDraft, currentUser, getRecipeShareDraft } from '../lib/store.js';
import { compressImage, html, icon, image, pageHeader, qs, toast } from '../lib/ui.js';
import { navigate } from '../router.js';

export default {
  title: '发布 · 食有灵',
  tab: 'map',
  mount(root, ctx) {
    const shared = ['kitchen', 'recipe'].includes(ctx.query.share) ? getRecipeShareDraft() : null;
    const sharedRecipe = shared?.recipe || null;
    const fromRecipeStudio = shared?.source === 'recipe';
    const shareOrigin = shared?.source === 'recommendation'
      ? { eyebrow: 'FROM AI RECOMMENDATION', note: '这道菜从 AI推荐带来，食材与步骤会随帖子一起发布。' }
      : fromRecipeStudio
        ? { eyebrow: 'FROM RECIPE STUDIO', note: '这道菜从菜谱制作带来，食材与步骤会随帖子一起发布。' }
        : { eyebrow: 'FROM AI KITCHEN', note: '这道菜从食材厨房带来，食材与步骤会随帖子一起发布。' };
    const recipeText = (recipe) => {
      if (!recipe) return '';
      const ingredients = (recipe.ingredients || [])
        .map((item) => `${item.name}${item.amount ? ` ${item.amount}${item.unit || ''}` : ''}`)
        .join('、');
      const steps = (recipe.steps || [])
        .map((step, index) => `${index + 1}. ${step.action || ''}${step.minutes ? `（${step.minutes} 分钟）` : ''}`)
        .join('\n');
      return [recipe.intro, ingredients ? `食材：${ingredients}` : '', steps].filter(Boolean).join('\n\n').slice(0, 800);
    };
    const state = {
      kind: sharedRecipe ? '菜谱分享' : POST_KINDS[0],
      images: shared?.imageUrl ? [String(shared.imageUrl)] : [],
      busy: false,
      shareRecipe: sharedRecipe,
      title: sharedRecipe?.title || '',
      content: String(shared?.shareText || recipeText(sharedRecipe)).slice(0, 800)
    };

    const draw = () => {
      const user = currentUser();
      root.innerHTML = html`
        ${pageHeader({ title: '发布', sub: '把这一顿写下来', back: true })}
        ${!user
          ? html`<div class="state-block"><div class="state-block__icon">${icon('lock')}</div><h3>登录后才能发布</h3><p>广场内容与网页共用同一套账号，APP 不另建用户库。</p><button class="btn btn--primary btn--sm" type="button" data-login>去登录</button></div>`
          : html`
            <form class="compose" data-compose>
              <div class="compose__kind">
                ${POST_KINDS.map((kind) => html`<button class="chip ${state.kind === kind ? 'is-on' : ''}" type="button" data-kind="${kind}">${kind}</button>`)}
              </div>
              ${state.shareRecipe
                ? html`<section class="share-recipe">
                    <span class="eyebrow">${shareOrigin.eyebrow}</span>
                    ${state.images[0] ? html`<div class="share-recipe__media">${image(state.images[0], `${state.shareRecipe.title || '菜谱'} 成品图`, { name: state.shareRecipe.title || '菜谱成品图' })}</div>` : ''}
                    <h3>${state.shareRecipe.title || 'AI 原创菜'}</h3>
                    <p>${state.shareRecipe.intro || shareOrigin.note}</p>
                    <div class="share-recipe__facts">
                      <span>${icon('leaf')} ${(state.shareRecipe.ingredients || []).length} 种食材</span>
                      <span>${icon('book')} ${(state.shareRecipe.steps || []).length} 个步骤</span>
                      ${state.shareRecipe.minutes ? html`<span>${icon('clock')} 约 ${state.shareRecipe.minutes} 分钟</span>` : ''}
                    </div>
                    <p class="share-recipe__hint">${icon('info')} ${state.images[0] ? '已带上生成时的成品图，可在下面替换或移除。' : '这次没有可用的成品图，可在下面补一张实拍；菜谱结构不会因为换设备或清空输入而丢失。'}</p>
                  </section>`
                : ''}
              <label class="field"><span class="field__label">标题 <span class="field__hint">可选</span></span><input class="input" name="title" maxlength="60" placeholder="给这段内容一个标题" value="${state.title}" data-compose-title /></label>
              <label class="field"><span class="field__label">正文</span><textarea class="textarea textarea--tall" name="content" maxlength="800" rows="7" placeholder="这道菜怎么做的？哪里好吃？或者你想问什么…" required data-compose-content>${state.content}</textarea></label>
              <div class="field">
                <span class="field__label">图片 <span class="field__hint">最多 3 张，每张不超过 3MB</span></span>
                <div class="compose__images" data-images></div>
                <label class="upload-button">
                  ${icon('image')} 添加图片
                  <input type="file" accept="image/*" multiple data-files hidden />
                </label>
              </div>
              <div class="compose__foot">
                <p>发布后内容会进入共用广场数据；作者身份由服务端会话决定，客户端无法伪造。</p>
                <button class="btn btn--primary" type="submit" ${state.busy ? 'disabled' : ''}>${state.busy ? '发布中…' : '发布'}</button>
              </div>
            </form>
          `}
      `;

      qs('[data-login]', root)?.addEventListener('click', () => openAuthSheet({ message: '登录后即可发布广场内容。' }));
      root.querySelectorAll('[data-kind]').forEach((button) => {
        button.addEventListener('click', () => {
          state.kind = button.dataset.kind;
          draw();
        });
      });
      paintImages();
      qs('[data-compose-title]', root)?.addEventListener('input', (event) => {
        state.title = event.target.value;
      });
      qs('[data-compose-content]', root)?.addEventListener('input', (event) => {
        state.content = event.target.value;
      });
      qs('[data-files]', root)?.addEventListener('change', addFiles);
      qs('[data-compose]', root)?.addEventListener('submit', submit);
    };

    function paintImages() {
      const host = qs('[data-images]', root);
      if (!host) return;
      host.innerHTML = state.images
        .map(
          (src, index) => html`
            <div class="compose__thumb">
              ${image(src, `待发布图片 ${index + 1}`, { name: '帖子图片' })}
              <button type="button" data-remove-image="${index}" aria-label="移除图片">${icon('x')}</button>
            </div>
          `
        )
        .join('');
      host.querySelectorAll('[data-remove-image]').forEach((button) => {
        button.addEventListener('click', () => {
          const removed = Number(button.dataset.removeImage);
          state.images.splice(removed, 1);
          if (removed === 0 && state.shareRecipe) draw();
          else paintImages();
        });
      });
    }

    async function addFiles(event) {
      const files = [...(event.target.files || [])].slice(0, 3 - state.images.length);
      event.target.value = '';
      for (const file of files) {
        if (!/^image\//.test(file.type)) {
          toast('只能选图片', 'warn');
          continue;
        }
        if (file.size > 3 * 1024 * 1024) {
          toast(`${file.name} 超过 3MB`, 'warn');
          continue;
        }
        try {
          const dataUrl = await compressImage(file, 1400, 0.8);
          state.images.push(dataUrl);
          paintImages();
        } catch (error) {
          toast(error.message || '图片读取失败', 'err');
        }
      }
    }

    async function submit(event) {
      event.preventDefault();
      if (state.busy) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      const content = String(data.get('content') || '').trim();
      const title = String(data.get('title') || '').trim();
      if (content.length < 2) {
        toast('正文至少写 2 个字', 'err');
        return;
      }
      if (!currentUser()) {
        openAuthSheet({ message: '登录后即可发布。' });
        return;
      }
      state.title = title;
      state.content = content;
      state.busy = true;
      draw();
      const formNow = qs('[data-compose]', root);
      formNow.querySelector('textarea[name="content"]').value = content;
      formNow.querySelector('input[name="title"]').value = title;
      try {
        const res = await api.posts.add({
          kind: state.kind,
          title,
          content,
          images: state.images,
          ...(ctx.query.dishId ? { dishId: ctx.query.dishId } : {}),
          ...(state.shareRecipe ? { recipe: state.shareRecipe } : {})
        });
        const created = res.post;
        if (state.shareRecipe) clearRecipeShareDraft();
        toast('已发布', 'ok');
        if (created?.id) navigate(`/community/${encodeURIComponent(created.id)}`);
        else navigate('/community');
      } catch (error) {
        toast(error.message || '发布失败，请稍后再试', 'err', 3800);
        state.busy = false;
        draw();
        const formAfter = qs('[data-compose]', root);
        if (formAfter) {
          formAfter.querySelector('textarea[name="content"]').value = content;
          formAfter.querySelector('input[name="title"]').value = title;
        }
      }
    }

    draw();
    return {
      onAuth() {
        // 登录弹层可能从发布页打开；只重绘登录态，保留已输入的标题、正文和图片。
        draw();
      }
    };
  }
};