/* ==========================================================================
   SHINMYEONG CONSTRUCTION — redesign v2 · 시공사례 갤러리 + 전/중/후 상세 모달
   (local preview only · branch redesign/catalog-concept)

   - 홈페이지 #projects 섹션의 시공사례를 "현장(site)별 사진 카드" 갤러리로 보여준다.
   - 카드를 누르면 상세 라이트박스가 열리고, 상단 탭 [전체 / 시공 전 / 시공 중 / 시공 후]로
     그 현장의 사진을 단계별로 걸러 본다.
   - 사진 캡션/제목(예: "강화도 루버강판｜루버강판 시공 후 ⟦22.1.0⟧")에 적힌
     시공 전 / 시공 중 / 시공 후 (또는 [전]·[중]·[후] 태그)를 자동으로 분류한다.
     태그가 없는 사진은 '전체'에서만 보인다.
   - 데이터는 기존 gallery-static.json / Supabase 사진 목록(PublicPhotoLibrary)과
     기존 그룹핑 로직(ProjectAlbums.build)을 그대로 사용한다. 새 사진을 올려
     제목에 단계만 적으면 별도 수정 없이 자동으로 탭에 분류된다.
   ========================================================================== */
(() => {
  'use strict';

  const section = document.querySelector('#projects');
  if (!section) return;
  const staticGrid = section.querySelector('.project-grid');
  const filtersEl = section.querySelector('.filters');
  if (!staticGrid || !filtersEl) return;

  const GROUPS = {
    'all': ['real', 'exterior', 'temba-zinc', 'metal-siding', 'composite-sheet', 'sandwich-panel', 'color'],
    '외벽공사': ['real', 'exterior', 'temba-zinc', 'metal-siding', 'composite-sheet', 'sandwich-panel'],
    '지붕공사': ['color']
  };
  const FILTER_LABEL = { 'all': '전체', '외벽공사': '외벽공사', '지붕공사': '지붕공사' };
  const STAGE_TABS = [
    { key: 'all', label: '전체' },
    { key: 'before', label: '시공 전' },
    { key: 'during', label: '시공 중' },
    { key: 'after', label: '시공 후' }
  ];
  const STAGE_LABEL = { before: '시공 전', during: '시공 중', after: '시공 후' };
  const STAGE_SHORT = { before: '전', during: '중', after: '후' };
  const STAGE_ORDER = { before: 0, during: 1, after: 2, none: 3 };
  const PAGE = 9;

  /* ------------------------------------------------------------------ DOM */
  let gallery = document.getElementById('rdxv2-gallery');
  let statusEl = document.getElementById('rdxv2-gallery-status');
  let moreBtn = document.getElementById('rdxv2-gallery-more');
  if (!gallery) {
    gallery = document.createElement('div');
    gallery.className = 'rdxv2-gallery';
    gallery.id = 'rdxv2-gallery';
    statusEl = document.createElement('p');
    statusEl.className = 'rdxv2-gallery-status';
    statusEl.id = 'rdxv2-gallery-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'rdxv2-gallery-more';
    moreBtn.id = 'rdxv2-gallery-more';
    filtersEl.after(statusEl, gallery, moreBtn);
  }

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  /* ------------------------------------------- stage classification (전/중/후) */
  function stageOf(photo) {
    let text = String((photo && (photo.caption || '')) + ' ' + String((photo && photo.title) || ''));
    try { text = text.normalize('NFC'); } catch (_) {}
    text = text.replace(/⟦[^⟧]*⟧/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    // "전/중/후", "전·중·후" 처럼 단계 전체를 나열한 문구는 특정 단계가 아니다.
    if (/전\s*[\/·,]\s*중\s*[\/·,]\s*후/.test(text)) return null;
    // 1) 명시적: "시공 전", "시공전", "공사 중", "작업 후" …
    const explicit = text.match(/(?:시공|공사|작업|보수|철거|설치|방수|마감|외벽|지붕)\s*(전|중|후)(?=$|[\s()[\]{}·,./|｜:;~+\-]|사진|입니다|현장|모습|완료|상태)/);
    if (explicit) return { '전': 'before', '중': 'during', '후': 'after' }[explicit[1]];
    // 2) 태그형: "[전]", "(중)", "#후", "｜후", " · 전 "
    const tagged = text.match(/(?:^|[\s([（【{〈「『#|｜·:,/])(전|중|후)(?=$|[\s)\]）】}〉」』·:,/])/);
    if (tagged) return { '전': 'before', '중': 'during', '후': 'after' }[tagged[1]];
    return null;
  }

  function annotate(album) {
    const counts = { all: album.photos.length, before: 0, during: 0, after: 0 };
    const orig = album.photos.map(p => {
      const s = stageOf(p);
      if (s) counts[s] += 1;
      return Object.assign({}, p, { rdxStage: s });
    });
    // 카드 대표 사진: 사진관리에서 "대표로 지정"한 대표 사진(isCover) 우선 표시, 없으면 첫 사진
    const cardPhoto = orig.find(p => p.isCover) || orig[0];
    // 모달 안 사진 순서: 전 → 중 → 후 → 태그 없음 (같은 단계는 사진 순번 순)
    const photos = orig.slice().sort((a, b) => {
      const sa = STAGE_ORDER[a.rdxStage || 'none'], sb = STAGE_ORDER[b.rdxStage || 'none'];
      if (sa !== sb) return sa - sb;
      const oa = Number.isFinite(a.photoOrder) ? a.photoOrder : 9e9;
      const ob = Number.isFinite(b.photoOrder) ? b.photoOrder : 9e9;
      if (oa !== ob) return oa - ob;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
    const stageKeys = ['before', 'during', 'after'].filter(k => counts[k] > 0);
    const hasColor = photos.some(p => p.category === 'color');
    const hasWall = photos.some(p => p.category !== 'color');
    const en = hasColor && hasWall ? 'EXTERIOR · ROOFING' : hasColor ? 'ROOFING' : 'EXTERIOR WALL';
    const latest = photos.reduce((t, p) => Math.max(t, Date.parse(p.created_at) || 0), 0);
    return Object.assign({}, album, { photos, counts, cardPhoto, stageKeys, en, latest });
  }

  /* ------------------------------------------------------------- data load */
  function loadRows() {
    const viaLibrary = () => {
      if (!window.PublicPhotoLibrary || typeof window.PublicPhotoLibrary.load !== 'function') return Promise.reject(new Error('no library'));
      return window.PublicPhotoLibrary.load().then(res => {
        if (!res || !Array.isArray(res.photos) || !res.photos.length) throw new Error('empty');
        return res.photos;
      });
    };
    const viaStatic = () => fetch('./gallery-static.json', { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('static ' + r.status); return r.json(); })
      .then(rows => rows.map(row => Object.assign({}, row, { url: new URL(row.url, location.href).href })));
    return viaLibrary().catch(viaStatic);
  }

  /* ------------------------------------------------------------------ state */
  const state = { rows: null, filter: 'all', limit: PAGE, albums: [] };
  let loadPromise = null;
  function rows() {
    if (!loadPromise) loadPromise = loadRows();
    return loadPromise;
  }

  function setFilter(filter, initial) {
    if (!GROUPS[filter]) filter = 'all';
    state.filter = filter;
    state.limit = PAGE;
    filtersEl.querySelectorAll('[data-filter]').forEach(b => {
      const active = b.dataset.filter === filter;
      b.classList.toggle('selected', active);
      b.setAttribute('aria-pressed', String(active));
    });
    if (!state.rows) return;
    let albums = [];
    try {
      const built = window.ProjectAlbums.build(state.rows, GROUPS[filter]);
      albums = built.albums.map(annotate).sort((a, b) => b.latest - a.latest);
    } catch (_) { albums = []; }
    state.albums = albums;
    render();
  }

  function render() {
    const albums = state.albums;
    clear(gallery);
    if (!albums.length) {
      gallery.append(el('p', 'rdxv2-gallery-empty', '등록된 시공사진이 아직 없습니다.'));
    }
    albums.slice(0, state.limit).forEach((album, i) => gallery.append(card(album, i)));
    const rest = albums.length - state.limit;
    if (moreBtn) {
      moreBtn.hidden = rest <= 0;
      if (rest > 0) moreBtn.textContent = '현장 더 보기 (' + rest + ')';
    }
    if (statusEl) {
      clear(statusEl);
      const total = albums.reduce((n, a) => n + a.photos.length, 0);
      statusEl.append(
        el('strong', null, FILTER_LABEL[state.filter]),
        document.createTextNode(' · 현장 ' + albums.length + '곳 · 사진 ' + total + '장 — 사진을 누르면 현장별 시공 전 · 중 · 후를 볼 수 있습니다.')
      );
    }
  }

  function card(album, index) {
    const b = el('button', 'rdxv2-card');
    b.type = 'button';
    b.dataset.album = String(index);
    b.setAttribute('aria-label', album.name + ' 현장 사진 ' + album.photos.length + '장 보기' +
      (album.stageKeys.length ? ' — ' + album.stageKeys.map(k => STAGE_LABEL[k]).join(', ') + ' 기록' : ''));
    b.addEventListener('click', () => openModal(album, b));

    const media = el('span', 'rdxv2-card-media');
    const img = document.createElement('img');
    img.src = album.cardPhoto.url;
    img.alt = album.name + ' 시공사진';
    img.loading = 'lazy';
    img.decoding = 'async';
    media.append(img);
    if (album.stageKeys.length) media.append(el('span', 'rdxv2-card-badge', '시공 ' + album.stageKeys.map(k => STAGE_SHORT[k]).join('·')));

    const body = el('span', 'rdxv2-card-body');
    body.append(el('span', 'rdxv2-card-cat', album.en));
    body.append(el('span', 'rdxv2-card-title', album.name));
    const meta = el('span', 'rdxv2-card-meta');
    meta.append(el('span', null, '사진 ' + album.photos.length + '장'));
    meta.append(el('i', 'd'));
    meta.append(el('span', null, fmtDate(album.latest)));
    if (album.stageKeys.length) {
      meta.append(el('i', 'd'));
      meta.append(el('em', 'rdxv2-card-stages', album.stageKeys.map(k => STAGE_LABEL[k]).join(' · ')));
    }
    body.append(meta);
    b.append(media, body);
    return b;
  }

  function fmtDate(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0');
  }

  /* ----------------------------------------------------------------- modal */
  let modal = null;

  function buildModal() {
    const root = el('div', 'rdxv2-modal');
    root.hidden = true;
    root.setAttribute('aria-hidden', 'true');

    const backdrop = el('div', 'rdxv2-modal-backdrop');
    backdrop.dataset.close = '';

    const dialog = el('div', 'rdxv2-modal-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'rdxv2-modal-title');
    dialog.tabIndex = -1;

    const head = el('header', 'rdxv2-modal-head');
    const heading = el('div', 'rdxv2-modal-heading');
    const eyebrow = el('p', 'rdxv2-modal-eyebrow', 'CONSTRUCTION CASE');
    const title = el('h2', 'rdxv2-modal-title', '');
    title.id = 'rdxv2-modal-title';
    heading.append(eyebrow, title);
    const meta = el('div', 'rdxv2-modal-meta');
    const count = el('span', null, '');
    const date = el('span', null, '');
    meta.append(count, date);
    const close = el('button', 'rdxv2-modal-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', '상세 사진 닫기');
    close.dataset.close = '';
    head.append(heading, meta, close);

    const tabs = el('div', 'rdxv2-modal-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '시공 단계 — 전체, 시공 전, 시공 중, 시공 후');

    const bodyEl = el('div', 'rdxv2-modal-body');
    const figure = el('figure', 'rdxv2-modal-figure');
    const image = document.createElement('img');
    image.alt = '';
    image.decoding = 'async';
    const caption = el('figcaption', 'rdxv2-modal-caption');
    const stageChip = el('span', 'rdxv2-modal-stage', '');
    stageChip.hidden = true;
    const capText = el('span', null, '');
    caption.append(stageChip, capText);
    figure.append(image, caption);
    const prev = el('button', 'rdxv2-modal-pager rdxv2-modal-prev', '‹');
    prev.type = 'button'; prev.setAttribute('aria-label', '이전 사진');
    const next = el('button', 'rdxv2-modal-pager rdxv2-modal-next', '›');
    next.type = 'button'; next.setAttribute('aria-label', '다음 사진');
    bodyEl.append(figure, prev, next);

    const thumbs = el('div', 'rdxv2-modal-thumbs');
    thumbs.setAttribute('role', 'group');
    thumbs.setAttribute('aria-label', '현장 사진 목록');

    dialog.append(head, tabs, bodyEl, thumbs);
    root.append(backdrop, dialog);
    document.body.append(root);

    const m = { root, dialog, eyebrow, title, count, date, tabs, image, stageChip, capText, caption, prev, next, thumbs, close, album: null, stage: 'all', list: [], index: 0, trigger: null };

    root.addEventListener('click', e => {
      const t = e.target;
      if (t && t.closest && t.closest('[data-close]')) { closeModal(); return; }
      const tab = t && t.closest && t.closest('.rdxv2-modal-tab');
      if (tab && !tab.disabled) { setStage(tab.dataset.stage); return; }
      const th = t && t.closest && t.closest('.rdxv2-thumb');
      if (th) { show(Number(th.dataset.photo)); return; }
    });
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    document.addEventListener('keydown', onKey, true);
    return m;
  }

  function focusables() {
    if (!modal) return [];
    return Array.from(modal.dialog.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
      .filter(n => n.offsetParent !== null && !n.hidden);
  }

  function onKey(e) {
    if (!modal || modal.root.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); return; }
    if (e.key === 'Tab') {
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || !modal.dialog.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !modal.dialog.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
    }
  }

  function openModal(album, trigger) {
    if (!modal) modal = buildModal();
    modal.album = album;
    modal.trigger = trigger || null;
    modal.stage = 'all';
    modal.list = album.photos;
    let start = album.photos.indexOf(album.cardPhoto);
    if (start < 0) start = 0;
    modal.index = start;

    modal.eyebrow.textContent = 'CONSTRUCTION CASE · ' + album.en;
    modal.title.textContent = album.name;
    modal.count.textContent = '사진 ' + album.photos.length + '장';
    modal.date.textContent = fmtDate(album.latest);

    renderTabs();
    renderThumbs();
    show(modal.index);

    modal.root.hidden = false;
    modal.root.setAttribute('aria-hidden', 'false');
    document.body.classList.add('rdxv2-modal-open');
    modal.dialog.focus({ preventScroll: true });
  }

  function closeModal() {
    if (!modal || modal.root.hidden) return;
    modal.root.hidden = true;
    modal.root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('rdxv2-modal-open');
    const t = modal.trigger;
    modal.trigger = null;
    if (t && typeof t.focus === 'function') t.focus({ preventScroll: true });
  }

  function renderTabs() {
    const album = modal.album;
    clear(modal.tabs);
    STAGE_TABS.forEach(t => {
      const n = t.key === 'all' ? album.photos.length : album.counts[t.key];
      const b = el('button', 'rdxv2-modal-tab');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.stage = t.key;
      const selected = t.key === modal.stage;
      b.setAttribute('aria-selected', String(selected));
      if (!n) { b.disabled = true; b.setAttribute('aria-disabled', 'true'); }
      b.append(el('span', null, t.label), el('span', 'n', String(n)));
      modal.tabs.append(b);
    });
    // the stage filter tabs are placed after the gallery grid's own filter row; mark active tab for a11y
    const active = modal.tabs.querySelector('[aria-selected="true"]');
    if (active) active.setAttribute('tabindex', '0');
  }

  function setStage(stage) {
    if (!modal) return;
    modal.stage = stage;
    modal.list = stage === 'all' ? modal.album.photos : modal.album.photos.filter(p => p.rdxStage === stage);
    modal.index = 0;
    renderTabs();
    renderThumbs();
    show(0);
  }

  function step(delta) {
    if (!modal || modal.list.length < 2) return;
    const n = modal.list.length;
    show(((modal.index + delta) % n + n) % n);
  }

  function show(i) {
    const list = modal.list;
    if (!list.length) return;
    modal.index = ((i % list.length) + list.length) % list.length;
    const photo = list[modal.index];
    modal.image.src = photo.url;
    modal.image.alt = (photo.caption ? photo.caption + ' — ' : '') + (photo.site || modal.album.name) + ' 시공사진 (' + (modal.index + 1) + '/' + list.length + ')';
    modal.capText.textContent = photo.caption || modal.album.name;
    if (photo.rdxStage) {
      modal.stageChip.hidden = false;
      modal.stageChip.textContent = STAGE_LABEL[photo.rdxStage];
    } else {
      modal.stageChip.hidden = true;
      modal.stageChip.textContent = '';
    }
    const multi = list.length > 1;
    modal.prev.style.visibility = multi ? '' : 'hidden';
    modal.next.style.visibility = multi ? '' : 'hidden';
    modal.thumbs.querySelectorAll('.rdxv2-thumb').forEach((t, idx) => {
      if (idx === modal.index) t.setAttribute('aria-current', 'true');
      else t.removeAttribute('aria-current');
    });
  }

  function renderThumbs() {
    clear(modal.thumbs);
    modal.list.forEach((photo, i) => {
      const b = el('button', 'rdxv2-thumb');
      b.type = 'button';
      b.dataset.photo = String(i);
      b.setAttribute('aria-label', (photo.caption || modal.album.name) + ' 사진 ' + (i + 1) + ' / ' + modal.list.length);
      const im = document.createElement('img');
      im.src = photo.url;
      im.alt = '';
      im.loading = 'lazy';
      im.decoding = 'async';
      b.append(im);
      if (photo.rdxStage) b.append(el('span', 'rdxv2-thumb-stage', STAGE_SHORT[photo.rdxStage]));
      modal.thumbs.append(b);
    });
    if (!modal.list.length) modal.thumbs.append(el('p', 'rdxv2-modal-thumbs-empty', '이 단계의 사진은 아직 없습니다.'));
  }

  /* -------------------------------------------------------------- handlers */
  // The v1 script (project-gallery-tabs.js) owns filter/card clicks via a
  // capture listener on #projects. We take over at document capture so the v2
  // gallery + modal drives the section, and the legacy panel never opens.
  document.addEventListener('click', e => {
    const t = e.target;
    if (!t || !t.closest) return;
    const filterBtn = t.closest('#projects .filters [data-filter]');
    if (filterBtn) {
      if (section.classList.contains('rdxv2-fallback')) return; // legacy behaviour takes over
      e.preventDefault();
      e.stopPropagation();
      setFilter(filterBtn.dataset.filter);
      return;
    }
    if (!section.classList.contains('rdxv2-fallback')) {
      // the v1 static cards / legacy panel links should never trigger navigation in v2
      const legacy = t.closest('#projects .project-card-hit, #projects .project-saved-grid a, #projects .project-album-open');
      if (legacy) { e.preventDefault(); e.stopImmediatePropagation(); }
    }
    if (t.closest('#rdxv2-gallery-more')) {
      e.preventDefault();
      state.limit += PAGE;
      render();
    }
  }, true);

  if (moreBtn) {
    moreBtn.addEventListener('click', () => {
      state.limit += PAGE;
      render();
    });
  }

  /* ------------------------------------------------------------------ boot */
  rows().then(list => {
    if (!Array.isArray(list) || !list.length) throw new Error('empty photo data');
    state.rows = list;
    setFilter('all', true);
    section.classList.add('rdxv2-ready');
  }).catch(() => {
    // 사진 데이터를 불러오지 못하면 기존(1차) 시공사례 카드·필터로 자동 복귀한다.
    section.classList.add('rdxv2-fallback');
    gallery.hidden = true;
    if (moreBtn) moreBtn.hidden = true;
    if (statusEl) statusEl.hidden = true;
  });

  // expose for debugging / preview tooling only
  window.Rdxv2Gallery = {
    stageOf,
    get state() { return { filter: state.filter, count: state.albums.length }; },
    open: i => { const a = state.albums[i]; if (a) openModal(a, null); },
    setStage: k => setStage(k),
    show: i => show(i),
    close: closeModal
  };
})();
