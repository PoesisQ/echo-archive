import { dialog, openDialog } from './app.js?v=10';

export function bindMusicShare(app, board) {
  app.on('share-music', () => {
    const items = app.visibleItems;
    if (items.length) showShare({ board, limit: app.limit, items });
  });
}

function displayedCovers() {
  const images = new Map();
  for (const image of document.querySelectorAll('#ranking .artwork img')) {
    const card = image.closest('[data-id], [data-row]');
    const id = card?.dataset.id || card?.dataset.row;
    if (id) images.set(id, image);
  }
  const featured = document.querySelector('#featured');
  const featuredId = featured?.querySelector('[data-action=detail]')?.dataset.id;
  const image = featured?.querySelector('.artwork img');
  if (featuredId && image?.complete && image.naturalWidth) images.set(featuredId, image);
  return images;
}

function showShare(collection) {
  const onlyLocalCover = collection.items.some((item) => {
    const address = item.remoteImage || item.image || '';
    return !/^https:\/\/|^\/media\//i.test(address) && Boolean(item.imageData || address.startsWith('/artwork/'));
  });
  openDialog('分享收藏', `
    <div class="share-panel">
      <p class="dialog-copy">分享当前 Top ${collection.limit} 中的 ${collection.items.length} 条收藏。长图二维码会打开这份收藏。</p>
      ${onlyLocalCover ? '<p class="dialog-copy">本地上传的封面会出现在分享图里。展示链接只显示可公开访问的图片。</p>' : ''}
      <label class="field">署名或标题（选填）<input name="share-name" maxlength="48" placeholder="例如 小徐的 2026 收藏"></label>
      <div class="share-actions">
        <button class="button" type="button" data-share-copy>复制短链接</button>
        <button class="button primary" type="button" data-share-poster>生成朋友圈长图</button>
      </div>
      <p class="share-status" role="status" hidden></p>
      <div class="share-link" hidden>
        <label class="field">展示短链接<input name="share-url" type="url" readonly></label>
        <a class="text-link" target="_blank" rel="noreferrer">预览展示页</a>
      </div>
      <div class="share-preview" hidden>
        <div class="share-actions">
          <a class="button primary" download>保存图片</a>
          <button class="button" type="button" data-share-native hidden>分享图片</button>
        </div>
        <p class="dialog-copy">保存或长按下面的图片，就可以发到朋友圈。</p>
        <div class="share-poster-preview"><img alt="当前收藏的分享长图，底部二维码可打开这份收藏">
          <a class="share-poster-qr" target="_blank" rel="noreferrer" aria-label="打开二维码对应的收藏"></a>
        </div>
      </div>
    </div>`);

  const panel = dialog.querySelector('.share-panel');
  const name = panel.querySelector('[name=share-name]');
  const status = panel.querySelector('.share-status');
  const copy = panel.querySelector('[data-share-copy]');
  const generate = panel.querySelector('[data-share-poster]');
  const linkBox = panel.querySelector('.share-link');
  const linkField = linkBox.querySelector('input');
  const preview = panel.querySelector('.share-preview');
  const previewImage = preview.querySelector('img');
  const download = preview.querySelector('[download]');
  const qrLink = preview.querySelector('.share-poster-qr');
  const shareNative = preview.querySelector('[data-share-native]');
  let change = 0;
  let posterUrl;
  let posterFile;
  let generation;
  let prepared;

  const current = (version) => panel.isConnected && dialog.open && change === version;
  const parameters = () => ({ ...collection, name: name.value.trim() });
  const filename = `${collection.board === 'albums' ? 'Album' : 'Artist'}-Top-${collection.limit}.jpg`;

  function shareLink(version, snapshot) {
    if (prepared?.version === version) return prepared.promise;
    const promise = import('./share-link.js?v=2').then(({ prepareShareLink }) => prepareShareLink(snapshot)).catch((error) => {
      if (prepared?.version === version) prepared = undefined;
      throw error;
    });
    prepared = { version, promise };
    return promise;
  }

  function exposeLink(url) {
    linkField.value = url;
    linkBox.querySelector('a').href = url;
    linkBox.hidden = false;
  }

  function showStatus(message, isError = false) {
    status.hidden = !message;
    status.textContent = message;
    status.classList.toggle('form-error', isError);
  }

  function clearPoster() {
    if (posterUrl) URL.revokeObjectURL(posterUrl);
    posterUrl = undefined;
    posterFile = undefined;
    preview.hidden = true;
    previewImage.removeAttribute('src');
    download.removeAttribute('href');
    qrLink.removeAttribute('href');
  }

  function cancelPoster() {
    generation?.abort();
    clearPoster();
  }

  name.addEventListener('input', () => {
    change += 1;
    linkBox.hidden = true;
    cancelPoster();
    showStatus('');
  });
  linkField.addEventListener('click', () => linkField.select());
  dialog.addEventListener('close', cancelPoster, { once: true });

  copy.addEventListener('click', async () => {
    const version = change;
    const snapshot = parameters();
    copy.disabled = true;
    showStatus('正在生成短链接…');
    try {
      const { url } = await shareLink(version, snapshot);
      if (!current(version)) return;
      exposeLink(url);
      try {
        await navigator.clipboard.writeText(url);
        if (current(version)) showStatus('链接已复制。收到的人可以查看，也可以创建自己的收藏。');
      } catch {
        if (!current(version)) return;
        linkField.focus();
        linkField.select();
        showStatus('展示链接已生成。可以复制下面的地址。');
      }
    } catch (error) {
      if (current(version)) showStatus(error.message || '展示链接生成失败，请重试。', true);
    } finally {
      copy.disabled = false;
    }
  });

  generate.addEventListener('click', async () => {
    const version = change;
    const snapshot = parameters();
    const covers = displayedCovers();
    const controller = new AbortController();
    generation = controller;
    generate.disabled = true;
    showStatus('正在读取封面并生成分享图…');
    try {
      const { createSharePoster } = await import('./share-poster.js?v=14').catch(() => {
        throw new Error('海报模块暂时无法加载，请刷新页面后重试。');
      });
      const sharing = await shareLink(version, snapshot);
      if (!current(version)) return;
      exposeLink(sharing.url);
      const { blob, missingCovers, shareUrl, qrArea } = await createSharePoster(snapshot, covers, controller.signal, sharing);
      if (!current(version)) return;
      clearPoster();
      posterUrl = URL.createObjectURL(blob);
      posterFile = new File([blob], filename, { type: blob.type });
      previewImage.src = posterUrl;
      download.href = posterUrl;
      download.download = filename;
      qrLink.href = shareUrl;
      for (const [property, fraction] of Object.entries(qrArea)) qrLink.style[property] = `${fraction * 100}%`;
      shareNative.hidden = !(navigator.share && navigator.canShare?.({ files: [posterFile] }));
      preview.hidden = false;
      const outcome = missingCovers
        ? `分享图已生成。有 ${missingCovers} 张封面暂时无法导出，可重试或在对应条目里上传本地图片。`
        : '分享图已生成。';
      showStatus(sharing.compact ? outcome + ' 二维码保留全部条目，部分图片和附加资料已精简。' : outcome);
    } catch (error) {
      if (current(version)) showStatus(error.message || '分享图生成失败，请重试。', true);
    } finally {
      generation = undefined;
      generate.disabled = false;
    }
  });

  shareNative.addEventListener('click', async () => {
    if (!posterFile) return;
    try {
      await navigator.share({ files: [posterFile] });
    } catch (error) {
      if (dialog.open && panel.isConnected && error.name !== 'AbortError') {
        showStatus('系统分享暂不可用，也可以保存图片。');
      }
    }
  });
}
