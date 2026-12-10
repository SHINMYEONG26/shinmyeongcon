/* Apply exported public content without authentication or database connections. */
(() => {
  const suffix = / ⟦([0-9a-z]+)\.([0-9a-z]+)\.([01])⟧$/;
  const safeImage = value => {
    if (typeof value !== 'string' || !/^(?:assets|gallery-media)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9._-]+\.(?:jpe?g|png|webp|gif|svg)$/i.test(value)) return null;
    try { return new URL(value, window.location.href).href; } catch (_) { return null; }
  };
  const safeLink = value => {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return false;
    if (/^(?:#|tel:\+?[\d ()-]+$|mailto:[^\s]+@[^\s]+$)/.test(value)) return true;
    try { const url = new URL(value, window.location.href); return /^https?:$/.test(url.protocol) && !url.username && !url.password; } catch (_) { return false; }
  };
  let pending;
  const load = () => (pending ||= (async () => {
    const response = await fetch('public-site-content.json', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Public content snapshot unavailable');
    const data = await response.json();
    if (!data || !['page', 'home', 'samples'].every(key => Array.isArray(data[key]))) throw new Error('Invalid public content snapshot');
    return data;
  })());

  function pageContent(rows) {
    const page = document.body.dataset.contentPage || 'index';
    const excluded = '.online-inquiry-link,#projects,#business,#products,.gallery-photos,.site-header .header-admin,[href^="admin.html"],script,style,svg,dialog';
    for (const row of rows) {
      if (!row || row.page !== page || typeof row.field_key !== 'string') continue;
      const key = /^(e\d{4}):(text:(\d+)|link|image|background)$/.exec(row.field_key);
      if (!key) continue;
      const element = document.querySelector(`[data-page-key="${key[1]}"]`);
      if (!element || element.closest(excluded)) continue;
      if (row.kind === 'text' && key[3] !== undefined && typeof row.value === 'string') {
        const node = element.childNodes[Number(key[3])];
        if (node?.nodeType === 3) node.nodeValue = row.value;
      } else if (row.kind === 'link' && key[2] === 'link' && element.tagName === 'A' && safeLink(row.value)) {
        element.setAttribute('href', row.value);
      } else if (row.kind === 'image' && key[2] === 'image' && element.tagName === 'IMG') {
        const url = safeImage(row.imageUrl);
        if (url) element.src = url;
        if (typeof row.alt_text === 'string') element.alt = row.alt_text;
      } else if (row.kind === 'background' && key[2] === 'background') {
        const url = safeImage(row.imageUrl);
        if (url) element.style.backgroundImage = `url(${JSON.stringify(url)})`;
      }
    }
  }

  function homeContent(rows) {
    for (const row of rows) {
      if (!row || typeof row.content_key !== 'string') continue;
      const [prefix, category] = row.content_key.split(':');
      if (!['portfolio', 'materials'].includes(prefix)) continue;
      const section = document.getElementById(prefix === 'portfolio' ? 'projects' : 'business');
      if (!section) continue;
      if (category === 'heading') {
        const heading = section.querySelector('.reference-title');
        if (heading?.querySelector('h2') && typeof row.title === 'string') heading.querySelector('h2').textContent = row.title;
        const description = heading?.querySelector('p:not(.corporate-eyebrow)');
        if (description && typeof row.description === 'string') description.textContent = row.description;
        continue;
      }
      const group = { color: 'roofing', tent: 'tent', real: 'exterior', exterior: 'exterior', 'composite-sheet': 'exterior',
        'temba-zinc': 'exterior', 'metal-siding': 'exterior', 'sandwich-panel': 'exterior' }[category];
      const cards = [...section.querySelectorAll(prefix === 'portfolio' ? 'article[data-project-group]' : '[data-business]')];
      const card = prefix === 'portfolio' ? cards.find(item => item.dataset.projectGroup === group) :
        cards.find(item => Object.keys(window.PhotoService.labels)[Number(item.dataset.business)] === category);
      if (!card) continue;
      const title = card.querySelector('h3'), description = card.querySelector('p:not(.photo-kind)');
      const image = card.querySelector(prefix === 'portfolio' ? '.project-image' : 'img');
      const eyebrow = prefix === 'portfolio' ? image?.querySelector('span') : card.querySelector('span');
      if (title && typeof row.title === 'string') title.textContent = row.title;
      if (description && typeof row.description === 'string') description.textContent = row.description;
      if (eyebrow && typeof row.eyebrow === 'string') eyebrow.textContent = row.eyebrow;
      const url = safeImage(row.imageUrl);
      if (image && url) {
        if (prefix === 'portfolio') image.style.backgroundImage = `url(${JSON.stringify(url)})`;
        else image.src = url;
      }
      const badge = card.querySelector('.photo-kind');
      if (badge) {
        badge.textContent = row.is_ai === false ? '실제 시공사진' : row.is_ai === true ? '참고 예시 · 실제 시공사진 아님' : '분야 안내 이미지';
        badge.classList.toggle('is-actual', row.is_ai === false);
      }
      for (const node of [title, description, eyebrow, badge, card.querySelector('.project-more')]) {
        if (node && typeof row.show_text === 'boolean') node.style.visibility = row.show_text ? 'visible' : 'hidden';
      }
    }
  }

  async function projectCovers(photos) {
    if (!window.ProjectCoverService) return;
    await Promise.allSettled([...document.querySelectorAll('#projects article[data-project-group]')].map(async card => {
      const photo = window.ProjectCoverService.pick(photos, card.dataset.projectGroup);
      if (!photo) return;
      let url;
      try { url = new URL(photo.url, window.location.href); } catch (_) { return; }
      if (!/^https?:$/.test(url.protocol) || /(^|\.)supabase\.(co|in)$/i.test(url.hostname)) return;
      const probe = new Image(); probe.src = url.href; await probe.decode();
      const image = card.querySelector('.project-image'), description = card.querySelector('p:not(.photo-kind)'), badge = card.querySelector('.photo-kind');
      if (image) { image.style.backgroundImage = `url(${JSON.stringify(url.href)})`; image.setAttribute('aria-label', `${photo.site || photo.title} · 최근 등록 시공사진`); }
      if (description) description.textContent = photo.site || photo.title;
      if (badge) { badge.textContent = '최근 등록 시공사진'; badge.classList.add('is-actual'); }
    }));
    const note = document.querySelector('#projects>.sample-note');
    if (note && photos.some(photo => photo.category === 'tent' && photo.is_ai === false)) note.textContent = '외벽·지붕·천막 분야별 최근 등록 현장의 대표 사진입니다.';
  }

  function sampleGallery(rows, photos) {
    if (document.body.dataset.publicGallery !== 'samples') return;
    const section = document.querySelector('section[id^="gallery-"]'), grid = section?.querySelector('.gallery-photos');
    if (!grid) return;
    const slug = section.id.slice(8), category = ({ real: 'temba-zinc', exterior: 'interior-exterior' })[slug] || slug;
    const page = window.location.pathname.split('/').pop();
    for (const figure of grid.querySelectorAll('.sample-photo')) {
      const image = figure.querySelector('img'), caption = figure.querySelector('figcaption');
      if (!image) continue;
      const row = rows.find(item => item?.sample_key === `${page}:${image.getAttribute('src')}` && item.category === category);
      if (!row) continue;
      if (typeof row.hidden === 'boolean') figure.hidden = row.hidden;
      const url = safeImage(row.imageUrl); if (url) image.src = url;
      if (typeof row.title === 'string') {
        image.alt = row.title;
        if (caption) { caption.textContent = row.title; const kind = document.createElement('small'); kind.textContent = row.is_ai === false ? '실제 시공사진' : row.is_ai === true ? '참고 예시 · 실제 시공사진 아님' : '분야 안내용 이미지'; caption.append(kind); }
      }
      const link = figure.querySelector('a'); if (link && url) link.href = url;
    }
    const fragment = document.createDocumentFragment();
    for (const photo of photos.filter(item => item.category === category)) {
      const figure = document.createElement('figure'), link = document.createElement('a'), image = document.createElement('img'), caption = document.createElement('figcaption');
      figure.className = 'uploaded-photo'; link.href = photo.url; link.target = '_blank'; link.rel = 'noopener';
      image.src = photo.url; image.loading = 'lazy'; image.alt = photo.title.replace(suffix, '');
      caption.textContent = image.alt; const kind = document.createElement('small'); kind.textContent = photo.is_ai ? '참고 예시 · 실제 시공사진 아님' : '실제 시공사진'; caption.append(kind);
      link.append(image); figure.append(link, caption); fragment.append(figure);
    }
    grid.prepend(fragment);
  }

  const ready = (async () => {
    const needsPhotos = Boolean(document.getElementById('projects')) || document.body.dataset.publicGallery === 'samples';
    const [snapshot, listing] = await Promise.allSettled([load(), needsPhotos && window.PublicPhotoLibrary ? window.PublicPhotoLibrary.load() : Promise.resolve({ photos: [] })]);
    const data = snapshot.status === 'fulfilled' ? snapshot.value : { page: [], home: [], samples: [] };
    const photos = listing.status === 'fulfilled' ? listing.value.photos : [];
    pageContent(data.page); homeContent(data.home); sampleGallery(data.samples, photos); await projectCovers(photos);
  })();
  window.PublicSiteContent = Object.freeze({ load, ready });
})();
