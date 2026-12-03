(() => {
  const categories = new Set(['color', 'real', 'exterior', 'temba-zinc', 'metal-siding',
    'composite-sheet', 'sandwich-panel', 'interior-exterior', 'tent']);
  const backupOrigin = 'https://shinmyeongcon.pages.dev/';
  const hashPattern = /^[0-9a-f]{64}$/i;
  const controlCharacters = /[\u0000-\u001f\u007f]/;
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
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch (_) { return null; }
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
    return rows.filter(row => {
      if (ids.has(row.id) || (row.content_sha256 && hashes.has(row.content_sha256))) return false;
      ids.add(row.id);
      if (row.content_sha256) hashes.add(row.content_sha256);
      return true;
    }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }

  async function readStatic(primaryOrigin) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('./gallery-static.json', { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Public photo backup unavailable');
      return normalizeList(await response.json(), row => row?.source === 'github' ? primaryOrigin : backupOrigin);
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

  // Share only this page's pending/result promise. Never persist public listings.
  window.PublicPhotoLibrary = Object.freeze({ load: () => (pending ||= loadPhotos()) });
})();
