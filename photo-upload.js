/* Photos stay on this device until the owner uploads the generated ZIP on GitHub. */
(() => {
  'use strict';
  const MAX_PHOTOS = 12;
  const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
  const MAX_EDGE = 1920;
  const JPEG_QUALITY = 0.82;
  const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
  const INVALID_TEXT = /[\p{C}<>⟦⟧]/u;
  const CATEGORY_LABELS = { 'composite-sheet': '외벽공사', color: '지붕공사', tent: '천막' };
  const form = document.getElementById('photo-form');
  const category = document.getElementById('category');
  const site = document.getElementById('site-name');
  const siteNames = document.getElementById('site-names');
  const replaceCover = document.getElementById('replace-cover');
  const coverSummary = document.getElementById('cover-summary');
  const photosIntro = document.getElementById('photos-intro');
  const fileInput = document.getElementById('photos');
  const dropzone = document.getElementById('dropzone');
  const list = document.getElementById('photo-list');
  const toolbar = document.getElementById('photos-toolbar');
  const count = document.getElementById('photo-count');
  const clearButton = document.getElementById('clear-photos');
  const photoStatus = document.getElementById('photo-status');
  const summary = document.getElementById('download-summary');
  const downloadButton = document.getElementById('download-button');
  const downloadStatus = document.getElementById('download-status');
  const next = document.getElementById('github-next');
  const packageFilename = document.getElementById('package-filename');
  const photos = [];
  let busy = false;
  let nextId = 1;
  let packageReady = false;
  let existingSites = [];

  function setStatus(element, message, error = false) {
    element.textContent = message;
    element.classList.toggle('is-error', error);
  }

  function invalidatePackage() {
    if (packageReady) setStatus(downloadStatus, '내용이 바뀌었습니다. 변경한 내용으로 사진 묶음을 다시 받아 주세요.');
    packageReady = false;
    next.hidden = true;
    refreshControls();
  }

  function validateSite() {
    const value = site.value.trim();
    site.setCustomValidity(!value && site.value ? '현장명을 공백 없이 입력해 주세요.' : (INVALID_TEXT.test(value) || value.includes('｜')) ? '현장명에는 특수괄호, 세로 구분선(｜), 보이지 않는 문자를 넣을 수 없습니다.' : '');
  }

  function validateCaption(input) {
    input.setCustomValidity(INVALID_TEXT.test(input.value) ? '사진 설명에는 특수괄호와 보이지 않는 문자를 넣을 수 없습니다.' : '');
  }

  function refreshControls() {
    const hasSite = Boolean(site.value.trim());
    downloadButton.disabled = busy || !photos.length || !hasSite;
    fileInput.disabled = busy;
    clearButton.disabled = busy;
    site.disabled = busy;
    category.disabled = busy;
    replaceCover.disabled = busy;
    dropzone.classList.toggle('is-busy', busy);
    dropzone.setAttribute('aria-busy', String(busy));
    list.setAttribute('aria-busy', String(busy));
    list.querySelectorAll('input,button').forEach(control => {
      control.disabled = busy || control.dataset.atBoundary === 'true';
    });
    toolbar.hidden = !photos.length;
    count.textContent = `${photos.length}장`;
    coverSummary.textContent = replaceCover.checked ? ' · 기존 현장도 첫 사진으로 대표 변경' : ' · 기존 대표사진 유지';
    photosIntro.textContent = replaceCover.checked ? '첫 사진으로 대표사진을 변경합니다. 원하는 사진의 ‘대표로’를 누르면 맨 앞으로 옮겨집니다.' : '새 현장은 첫 사진이 대표사진입니다. 기존 현장은 위의 변경 항목을 선택하면 바뀝니다.';
    if (hasSite && photos.length) {
      const totalBytes = photos.reduce((sum, photo) => sum + photo.blob.size, 0);
      summary.textContent = `${CATEGORY_LABELS[category.value]} · ${site.value.trim()} · 사진 ${photos.length}장 (약 ${formatSize(totalBytes)}) · ${replaceCover.checked ? '기존 대표사진도 첫 사진으로 변경' : '기존 대표사진 유지'}`;
    } else {
      summary.textContent = '현장명과 사진을 입력하면 사진 묶음을 만들 수 있습니다.';
    }
  }

  function formatSize(bytes) {
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }

  function refreshSiteSuggestions() {
    const names = new Set();
    for (const row of existingSites) {
      if (!row || row.category !== category.value || row.is_ai !== false) continue;
      const title = row.raw_title || row.title;
      if (typeof title !== 'string') continue;
      const name = title.replace(/ ⟦([0-9a-z]+)\.([0-9a-z]+)\.([01])⟧$/, '').split('｜', 1)[0].normalize('NFC').trim();
      if (name && name.length <= 80 && !INVALID_TEXT.test(name)) names.add(name);
    }
    siteNames.replaceChildren(...Array.from(names).sort((a, b) => a.localeCompare(b, 'ko')).map(name => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    }));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function actionButton(label, action, photo, index, boundary = false) {
    const button = element('button', action === 'remove' ? 'remove-photo' : '', label);
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.photoId = String(photo.id);
    button.dataset.atBoundary = String(boundary);
    button.disabled = busy || boundary;
    button.setAttribute('aria-label', `${index + 1}번 사진 ${label}`);
    return button;
  }

  function renderPhotos(focusId, focusAction) {
    list.replaceChildren();
    photos.forEach((photo, index) => {
      const card = element('li', `photo-card${index === 0 ? ' is-cover' : ''}`);
      const imageWrap = element('div', 'photo-image-wrap');
      const image = element('img', 'photo-image');
      image.src = photo.url;
      image.alt = `${index + 1}번 선택 사진: ${photo.name}`;
      image.width = photo.width;
      image.height = photo.height;
      imageWrap.append(image);
      if (index === 0) imageWrap.append(element('span', 'cover-label', replaceCover.checked ? '대표로 변경' : '첫 사진'));
      const info = element('div', 'photo-info');
      const name = element('p', 'photo-name');
      name.append(element('strong', '', `${index + 1}. ${photo.name}`), element('span', '', formatSize(photo.blob.size)));
      const captionLabel = element('label', 'caption-label', '사진 설명 (선택)');
      const caption = element('input');
      caption.type = 'text';
      caption.maxLength = 120;
      caption.value = photo.caption;
      caption.placeholder = '예: 루버강판 시공 후 전경';
      caption.dataset.captionId = String(photo.id);
      caption.setAttribute('aria-label', `${index + 1}번 사진 설명 (선택, 최대 120자)`);
      validateCaption(caption);
      captionLabel.append(caption);
      const actions = element('div', 'photo-actions');
      actions.append(
        actionButton('앞으로', 'up', photo, index, index === 0),
        actionButton('뒤로', 'down', photo, index, index === photos.length - 1),
        actionButton(replaceCover.checked ? '대표로' : '첫 사진으로', 'cover', photo, index, index === 0),
        actionButton('삭제', 'remove', photo, index)
      );
      info.append(name, captionLabel, actions);
      card.append(imageWrap, info);
      list.append(card);
    });
    refreshControls();
    if (focusId !== undefined) {
      const buttons = Array.from(list.querySelectorAll('button'));
      const match = buttons.find(button => button.dataset.photoId === String(focusId) && button.dataset.action === focusAction && !button.disabled)
        || buttons.find(button => button.dataset.photoId === String(focusId) && !button.disabled);
      if (match) match.focus();
      else if (!photos.length) fileInput.focus();
    }
  }

  async function identifyImage(file) {
    const signature = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const jpeg = signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff;
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte);
    const webp = signature.length >= 12 && String.fromCharCode(...signature.slice(0, 4)) === 'RIFF' && String.fromCharCode(...signature.slice(8, 12)) === 'WEBP';
    return jpeg || png || webp;
  }

  async function decodeImage(file) {
    if (typeof createImageBitmap === 'function') {
      try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { /* Try the browser image decoder below. */ }
    }
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('사진을 읽을 수 없습니다. 다른 JPG·PNG·WEBP 사진으로 다시 선택해 주세요.'));
        image.src = url;
      });
    } finally { URL.revokeObjectURL(url); }
  }

  async function preparePhoto(file) {
    const decoded = await decodeImage(file);
    let canvas;
    try {
      const sourceWidth = decoded.naturalWidth || decoded.width;
      const sourceHeight = decoded.naturalHeight || decoded.height;
      if (!sourceWidth || !sourceHeight) throw new Error('크기를 확인할 수 없는 사진입니다.');
      const scale = Math.min(1, MAX_EDGE / Math.max(sourceWidth, sourceHeight));
      const width = Math.max(1, Math.round(sourceWidth * scale));
      const height = Math.max(1, Math.round(sourceHeight * scale));
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('이 브라우저에서 사진을 정리할 수 없습니다. 최신 Chrome 또는 Edge로 열어 주세요.');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.drawImage(decoded, 0, 0, width, height);
      const blob = await new Promise((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('사진 변환에 실패했습니다. 다른 사진으로 다시 시도해 주세요.')), 'image/jpeg', JPEG_QUALITY));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      return { blob, bytes, sha256, width, height, name: file.name, caption: '' };
    } finally {
      if (typeof decoded.close === 'function') decoded.close();
      if (canvas) { canvas.width = 0; canvas.height = 0; }
    }
  }

  async function addPhotos(files) {
    if (busy || !files.length) return;
    if (!window.crypto || !crypto.subtle) {
      setStatus(photoStatus, '사진을 정리하려면 보안 연결(HTTPS)에서 최신 Chrome 또는 Edge로 열어 주세요.', true);
      return;
    }
    busy = true;
    refreshControls();
    const errors = [];
    let added = 0;
    let duplicates = 0;
    let overLimit = 0;
    try {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (photos.length >= MAX_PHOTOS) { overLimit += 1; continue; }
        setStatus(photoStatus, `사진을 정리하고 있습니다… ${i + 1} / ${files.length}`);
        if (file.size > MAX_SOURCE_BYTES) { errors.push(`${file.name}: 8MB 이하의 사진을 선택해 주세요.`); continue; }
        if (!await identifyImage(file)) { errors.push(`${file.name}: JPG·PNG·WEBP 사진만 담을 수 있습니다.`); continue; }
        try {
          const photo = await preparePhoto(file);
          if (photos.some(existing => existing.sha256 === photo.sha256)) { duplicates += 1; continue; }
          photo.id = nextId++;
          photo.url = URL.createObjectURL(photo.blob);
          photos.push(photo);
          added += 1;
          if (added === 1) invalidatePackage();
        } catch (error) {
          errors.push(`${file.name}: ${error.message || '사진을 읽지 못했습니다. 다른 사진으로 다시 시도해 주세요.'}`);
        }
      }
      const messages = [];
      if (added) messages.push(`사진 ${added}장을 담았습니다. 현재 ${photos.length}장입니다.`);
      if (duplicates) messages.push(`같은 사진 ${duplicates}장은 중복으로 담지 않았습니다.`);
      if (overLimit) messages.push(`최대 12장까지 담을 수 있어 ${overLimit}장은 추가하지 않았습니다.`);
      if (errors.length) messages.push(...errors);
      setStatus(photoStatus, messages.join('\n'), Boolean(errors.length || overLimit));
    } catch (_) {
      setStatus(photoStatus, '사진을 읽는 중 문제가 생겼습니다. 선택된 사진을 확인한 뒤 다시 시도해 주세요.', true);
    } finally {
      busy = false;
      fileInput.value = '';
      renderPhotos();
    }
  }

  // A standards-compliant ZIP with stored (uncompressed) entries. JPEGs are already compressed.
  // Keeping this writer local avoids any third-party upload or ZIP dependency.
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let crc = n;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
    crcTable[n] = crc >>> 0;
  }
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }
  function makeZip(entries) {
    const encoder = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;
    let centralSize = 0;
    for (const entry of entries) {
      const name = encoder.encode(entry.name);
      const bytes = entry.bytes;
      const checksum = crc32(bytes);
      const local = new Uint8Array(30 + name.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, 0x04034b50, true);
      localView.setUint16(4, 20, true);
      localView.setUint16(6, 0x0800, true); // UTF-8 filenames
      localView.setUint16(12, 33, true); // 1980-01-01
      localView.setUint32(14, checksum, true);
      localView.setUint32(18, bytes.length, true);
      localView.setUint32(22, bytes.length, true);
      localView.setUint16(26, name.length, true);
      local.set(name, 30);
      localParts.push(local, bytes);
      const central = new Uint8Array(46 + name.length);
      const centralView = new DataView(central.buffer);
      centralView.setUint32(0, 0x02014b50, true);
      centralView.setUint16(4, 20, true);
      centralView.setUint16(6, 20, true);
      centralView.setUint16(8, 0x0800, true);
      centralView.setUint16(14, 33, true);
      centralView.setUint32(16, checksum, true);
      centralView.setUint32(20, bytes.length, true);
      centralView.setUint32(24, bytes.length, true);
      centralView.setUint16(28, name.length, true);
      centralView.setUint32(42, offset, true);
      central.set(name, 46);
      centralParts.push(central);
      centralSize += central.length;
      offset += local.length + bytes.length;
    }
    const end = new Uint8Array(22);
    const endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054b50, true);
    endView.setUint16(8, entries.length, true);
    endView.setUint16(10, entries.length, true);
    endView.setUint32(12, centralSize, true);
    endView.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, end], { type: 'application/zip' });
  }

  function buildManifest({ site, category, createdAt, photos, replaceCover = false }) {
    const manifest = {
      version: 1,
      site: site.trim(),
      category,
      created_at: createdAt,
      photos: photos.map(photo => ({ file: `photos/${photo.sha256}.jpg`, caption: photo.caption.trim(), sha256: photo.sha256 }))
    };
    if (replaceCover === true) manifest.replace_cover = true;
    return manifest;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !photos.length || !site.value.trim()) return;
    if (!form.reportValidity()) return;
    busy = true;
    refreshControls();
    setStatus(downloadStatus, '사진 묶음 파일을 만들고 있습니다…');
    try {
      // Let the button and progress text paint before computing ZIP checksums.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const createdAt = new Date().toISOString();
      const manifest = buildManifest({ site: site.value, category: category.value, createdAt, photos, replaceCover: replaceCover.checked });
      const manifestBytes = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
      const entries = [{ name: 'manifest.json', bytes: manifestBytes }, ...photos.map(photo => ({ name: `photos/${photo.sha256}.jpg`, bytes: photo.bytes }))];
      const zip = makeZip(entries);
      if (zip.size > MAX_PACKAGE_BYTES) {
        setStatus(downloadStatus, '사진 묶음이 20MB를 넘었습니다. 사진 수를 줄여 두 번에 나누어 등록해 주세요.', true);
        return;
      }
      const stamp = createdAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
      const filename = `shinmyeong-photos-${stamp}.zip`;
      const url = URL.createObjectURL(zip);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      packageFilename.textContent = filename;
      packageReady = true;
      next.hidden = false;
      setStatus(downloadStatus, '다운로드를 시작했습니다. 다운로드 폴더에서 ZIP 파일을 확인한 뒤 아래 순서대로 GitHub에 전달해 주세요.');
      next.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
    } catch (_) {
      packageReady = false;
      next.hidden = true;
      setStatus(downloadStatus, '사진 묶음을 만들지 못했습니다. 사진 수를 줄이거나 최신 Chrome·Edge에서 다시 시도해 주세요.', true);
    } finally { busy = false; refreshControls(); }
  });

  fileInput.addEventListener('change', () => addPhotos(Array.from(fileInput.files || [])));
  ['dragenter', 'dragover'].forEach(type => dropzone.addEventListener(type, event => {
    event.preventDefault();
    if (!busy) dropzone.classList.add('drag-over');
  }));
  ['dragleave', 'drop'].forEach(type => dropzone.addEventListener(type, event => {
    event.preventDefault();
    dropzone.classList.remove('drag-over');
  }));
  dropzone.addEventListener('drop', event => addPhotos(Array.from(event.dataTransfer?.files || [])));
  site.addEventListener('input', () => { validateSite(); invalidatePackage(); });
  category.addEventListener('change', () => { refreshSiteSuggestions(); invalidatePackage(); });
  replaceCover.addEventListener('change', () => { invalidatePackage(); renderPhotos(); });
  list.addEventListener('input', event => {
    const input = event.target.closest('[data-caption-id]');
    if (!input || busy) return;
    const photo = photos.find(item => item.id === Number(input.dataset.captionId));
    if (photo) { validateCaption(input); photo.caption = input.value; invalidatePackage(); }
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button || busy || button.disabled) return;
    const id = Number(button.dataset.photoId);
    const index = photos.findIndex(photo => photo.id === id);
    if (index < 0) return;
    const action = button.dataset.action;
    let focusId = id;
    if (action === 'remove') {
      const [removed] = photos.splice(index, 1);
      URL.revokeObjectURL(removed.url);
      focusId = photos[Math.min(index, photos.length - 1)]?.id;
      setStatus(photoStatus, `사진을 목록에서 뺐습니다. 현재 ${photos.length}장입니다. 원본 사진은 그대로입니다.`);
    } else if (action === 'cover' && index > 0) {
      const [cover] = photos.splice(index, 1);
      photos.unshift(cover);
      setStatus(photoStatus, replaceCover.checked ? '선택한 사진을 맨 앞으로 옮겼습니다. GitHub에 등록하면 이 사진으로 대표사진을 바꿉니다.' : '선택한 사진을 맨 앞으로 옮겼습니다. 기존 현장의 대표사진을 바꾸려면 위의 변경 항목을 선택해 주세요.');
    } else if (action === 'up' && index > 0) {
      [photos[index - 1], photos[index]] = [photos[index], photos[index - 1]];
      setStatus(photoStatus, `사진을 ${index}번째로 옮겼습니다.`);
    } else if (action === 'down' && index < photos.length - 1) {
      [photos[index], photos[index + 1]] = [photos[index + 1], photos[index]];
      setStatus(photoStatus, `사진을 ${index + 2}번째로 옮겼습니다.`);
    }
    invalidatePackage();
    renderPhotos(focusId, action);
    if (!photos.length) fileInput.focus();
  });
  clearButton.addEventListener('click', () => {
    if (busy) return;
    photos.forEach(photo => URL.revokeObjectURL(photo.url));
    photos.length = 0;
    invalidatePackage();
    renderPhotos();
    setStatus(photoStatus, '사진 목록을 비웠습니다. 원본 사진은 그대로입니다.');
    fileInput.focus();
  });
  refreshControls();
  const suggestionOptions = { cache: 'no-store' };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') suggestionOptions.signal = AbortSignal.timeout(8000);
  fetch('./gallery-static.json', suggestionOptions)
    .then(response => response.ok ? response.json() : [])
    .then(rows => { if (Array.isArray(rows)) { existingSites = rows; refreshSiteSuggestions(); } })
    .catch(() => { /* Suggestions are optional; free entry always remains available. */ });
})();
