(() => {
  const categories = new Set(['color', 'real', 'exterior', 'temba-zinc', 'metal-siding',
    'composite-sheet', 'sandwich-panel', 'interior-exterior', 'tent']);
  const backupOrigin = 'https://shinmyeongcon.pages.dev/';
  const hashPattern = /^[0-9a-f]{64}$/i;
  const controlCharacters = /[\u0000-\u001f\u007f]/;
  const orderSuffix = / ⟦([0-9a-z]+)\.([0-9a-z]+)\.([01])⟧$/;
  // These two photographs were verified in the existing public project gallery.
  // They supplement only a failed live listing; a successful listing owns deletions.
  const verified = [
    { id: 'f612655e-ca9b-4400-a79c-1cca23f12e5c', category: 'composite-sheet',
      title: '용인 펜션 수영장 울타리 시공｜ ⟦1.1.1⟧', is_ai: false,
      created_at: '2026-11-10T08:45:38.076627Z',
      storage_path: 'composite-sheet/02e23fd0-ee8a-49b0-86c3-4429d74aa078.png',
      url: 'assets/corporate/latest-exterior.jpg' },
    { id: '612c744f-bc75-4133-a2f4-86a69d7deaac', category: 'color',
      title: '건물 옥상 징크 지붕｜ ⟦3.5.1⟧', is_ai: false,
      created_at: '2026-10-21T05:33:53.733403Z',
      storage_path: 'color/928e6984-18fa-4813-b23b-862db3db76ab.jpg',
      url: 'assets/corporate/latest-roofing.jpg' }
  ];
  let pending;

  function safeUrl(value, base) {
    if (typeof value !== 'string' || !value.trim() || controlCharacters.test(value)) return null;
    try {
      const url = new URL(value, base);
      return /^https?:$/.test(url.protocol) && !url.username && !url.password &&
        !(window.SITE_PUBLIC_MODE && /(^|\.)supabase\.(co|in)$/i.test(url.hostname)) ? url.href : null;
    } catch (_) { return null; }
  }

  function selectionTime(value) {
    if (typeof value !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
    if (!match) return null;
    const [, year, month, day, hour, minute, second, fraction = '', zone] = match;
    const leap = Number(year) % 4 === 0 && (Number(year) % 100 !== 0 || Number(year) % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (Number(month) < 1 || Number(month) > 12 || Number(day) < 1 || Number(day) > days[Number(month) - 1] ||
        Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
        (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59))) return null;
    const milliseconds = Date.parse(value);
    // Keep server microseconds when several choices fall within one millisecond.
    return Number.isFinite(milliseconds) ? { seconds: Math.floor(milliseconds / 1000), fraction: fraction.padEnd(9, '0') } : null;
  }

  function normalize(row, base) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        typeof row.id !== 'string' || !row.id.trim() || row.id.length > 256 ||
        controlCharacters.test(row.id) || !categories.has(row.category) ||
        typeof row.title !== 'string' || typeof row.is_ai !== 'boolean' ||
        typeof row.storage_path !== 'string' ||
        !new RegExp('^' + row.category + '/[A-Za-z0-9._-]+\\.(?:jpg|jpeg|png|webp)$', 'i').test(row.storage_path) ||
        typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at)) ||
        (row.raw_title !== undefined && typeof row.raw_title !== 'string')) return null;
    const url = safeUrl(row.url, base);
    if (!url) return null;
    const result = { id: row.id, category: row.category, title: row.title,
      raw_title: row.raw_title ?? row.title, is_ai: row.is_ai,
      storage_path: row.storage_path, created_at: row.created_at, url };
    if (row.source === 'github') result.source = 'github';
    if (row.source === 'github' && row.is_ai === false && selectionTime(row.album_cover_selected_at)) {
      result.album_cover_selected_at = row.album_cover_selected_at;
    }
    for (const key of ['content_sha256', 'image_sha256']) {
      if (row[key] !== undefined) {
        if (typeof row[key] !== 'string' || !hashPattern.test(row[key])) return null;
        result[key] = row[key].toLowerCase();
      }
    }
    return result;
  }

  function normalizeList(rows, baseForRow) {
    if (!Array.isArray(rows)) throw new Error('Invalid public photo listing');
    return rows.map(row => normalize(row, baseForRow(row))).filter(Boolean);
  }

  function finish(rows) {
    const ids = new Set(), hashes = new Set();
    const unique = rows.filter(row => {
      if (ids.has(row.id) || (row.content_sha256 && hashes.has(row.content_sha256))) return false;
      ids.add(row.id);
      if (row.content_sha256) hashes.add(row.content_sha256);
      return true;
    });
    const albumKey = row => JSON.stringify([row.category,
      (row.raw_title || row.title).replace(orderSuffix, '').split('｜', 1)[0].normalize('NFC').trim(), row.is_ai]);
    const choices = new Map();
    for (const row of unique) {
      const time = selectionTime(row.album_cover_selected_at);
      // The importer always encodes the selected photo's order. Never invent an
      // album/photo order for an unrelated legacy record with no such metadata.
      if (row.source !== 'github' || row.is_ai !== false || !time ||
          !(orderSuffix.test(row.raw_title) || orderSuffix.test(row.title))) continue;
      const key = albumKey(row), previous = choices.get(key);
      if (!previous || time.seconds > previous.time.seconds ||
          (time.seconds === previous.time.seconds && (time.fraction > previous.time.fraction ||
            (time.fraction === previous.time.fraction && row.id > previous.row.id)))) {
        choices.set(key, { row, time });
      }
    }
    const coverTitle = (title, selected, metadata) => {
      if (orderSuffix.test(title)) return title.replace(orderSuffix, (_, album, photo) => ` ⟦${album}.${photo}.${selected ? 1 : 0}⟧`);
      return selected ? `${title} ⟦${metadata[1]}.${metadata[2]}.1⟧` : title;
    };
    return unique.map(row => {
      const choice = choices.get(albumKey(row));
      if (!choice) return row;
      const selected = choice.row.id === row.id;
      const metadata = orderSuffix.exec(choice.row.raw_title) || orderSuffix.exec(choice.row.title);
      return { ...row, title: coverTitle(row.title, selected, metadata), raw_title: coverTitle(row.raw_title, selected, metadata) };
    }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async function readStatic(primaryOrigin) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('./gallery-static.json', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Public photo backup unavailable');
      return normalizeList(await response.json(), row => row?.source === 'github' || /^assets\//.test(row?.url || '') ? primaryOrigin : backupOrigin);
    } finally { clearTimeout(timer); }
  }

  async function readLive(primaryOrigin) {
    const service = window.PhotoService;
    if (!service?.ready || typeof service.list !== 'function') throw new Error('Live photo listing unavailable');
    let timer;
    try {
      const rows = await Promise.race([
        Promise.resolve().then(() => service.list()),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Live photo listing timed out')), 3000); })
      ]);
      return normalizeList(rows, () => primaryOrigin);
    } finally { clearTimeout(timer); }
  }

  async function loadPhotos() {
    const primaryOrigin = new URL('/', window.location.href).href;
    // Static data is authoritative, including deletions. Live reads require an
    // explicit legacy opt-in and can never be enabled on a public-mode page.
    if (window.SITE_PUBLIC_MODE || window.PUBLIC_PHOTO_LIVE_READS !== true) {
      return { photos: finish(await readStatic(primaryOrigin)), staticOnly: true };
    }
    const [backup, live] = await Promise.allSettled([readStatic(primaryOrigin), readLive(primaryOrigin)]);
    if (live.status === 'fulfilled') {
      const staticRows = backup.status === 'fulfilled' ? backup.value : [];
      const byId = new Map(staticRows.filter(row => row.source !== 'github').map(row => [row.id, row]));
      const photos = live.value.map(row => {
        const saved = byId.get(row.id);
        return saved && saved.storage_path === row.storage_path ? { ...row, url: saved.url } : row;
      });
      return { photos: finish([...photos, ...staticRows.filter(row => row.source === 'github')]), staticOnly: false };
    }
    if (backup.status !== 'fulfilled') throw new Error('Public photos could not be loaded');
    const photos = backup.value.slice();
    for (const original of verified) {
      const supplemental = normalize(original, primaryOrigin);
      const index = photos.findIndex(row => row.id === supplemental.id);
      if (index < 0) photos.push(supplemental);
      else if (photos[index].storage_path === supplemental.storage_path) {
        photos[index] = { ...photos[index], url: supplemental.url };
      }
    }
    return { photos: finish(photos), staticOnly: true };
  }


  async function managedPhotos(result) {
    const response = await fetch('https://shinmyeong-contact-receiver-20261206.fmzfrjqpkv.chatgpt.site/api/photo-overrides', {
      cache: 'no-store', signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('Photo management settings unavailable');
    const data = await response.json();
    if (!Array.isArray(data.overrides)) throw new Error('Invalid photo management settings');
    const edits = new Map(data.overrides.filter(row => row && typeof row.id === 'string' &&
      typeof row.title === 'string' && typeof row.hidden === 'boolean' && typeof row.coverAt === 'string').map(row => [row.id, row]));
    const groupKey = row => JSON.stringify([row.category,
      (row.raw_title || row.title).replace(orderSuffix, '').split('｜', 1)[0].normalize('NFC').trim(), row.is_ai]);
    const affected = new Set(result.photos.filter(row => edits.has(row.id)).map(groupKey));
    if (!affected.size) return result;
    const photos = result.photos.filter(row => !edits.get(row.id)?.hidden).map(row => {
      const edit = edits.get(row.id);
      if (!edit) return { ...row };
      const changed = { ...row, title: edit.title, raw_title: edit.title, managedCoverAt: edit.coverAt };
      affected.add(groupKey(changed));
      return changed;
    });
    const groups = new Map();
    for (const row of photos) {
      const site = (row.raw_title || row.title).replace(orderSuffix, '').split('｜', 1)[0].normalize('NFC').trim();
      const key = JSON.stringify([row.category, site, row.is_ai]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    for (const [key, group] of groups) {
      if (!affected.has(key)) continue;
      const selected = group.filter(row => selectionTime(row.managedCoverAt)).sort((a,b) =>
        b.managedCoverAt.localeCompare(a.managedCoverAt) || b.id.localeCompare(a.id))[0] ||
        group.find(row => orderSuffix.exec(row.raw_title || row.title)?.[3] === '1') || group[0];
      group.forEach((row, index) => {
        const rewrite = title => orderSuffix.test(title) ? title.replace(orderSuffix, (_,a,p) => ' ⟦' + a + '.' + p + '.' + (row === selected ? '1' : '0') + '⟧') :
          row === selected ? title + ' ⟦0.' + index.toString(36) + '.1⟧' : title;
        row.title = rewrite(row.title); row.raw_title = rewrite(row.raw_title);
      });
    }
    return { ...result, photos };
  }

  // Share only this page's pending/result promise. Never persist public listings.
  window.PublicPhotoLibrary = Object.freeze({ load: () => (pending ||= loadPhotos().then(managedPhotos)) });
})();
