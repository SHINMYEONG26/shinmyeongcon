(() => {
  const config = window.PHOTO_CONFIG || {};
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.url || '') &&
    (config.publishableKey || '').startsWith('sb_publishable_');

  const labels = {
    color: '지붕공사',
    real: '외벽공사',
    exterior: '외벽공사',
    'temba-zinc': '외벽공사',
    'metal-siding': '외벽공사',
    'composite-sheet': '외벽공사',
    'sandwich-panel': '외벽공사',
    'interior-exterior': '내부인테리어'
  };

  // Keep the login only in this tab, including navigation and refreshes.
  // Never recover the old persistent login after the tab has been closed.
  const authOptions = () => {
    const project = new URL(config.url).hostname.split('.')[0];
    const legacyKey = `sb-${project}-auth-token`;
    try {
      [legacyKey, `${legacyKey}-code-verifier`, `${legacyKey}-user`]
        .forEach(key => window.localStorage.removeItem(key));
    } catch (_) { /* Storage can be disabled by the browser. */ }

    const memory = new Map();
    let storage = {
      getItem: key => memory.get(key) ?? null,
      setItem: (key, value) => memory.set(key, value),
      removeItem: key => memory.delete(key)
    };
    let tabId = window.crypto.randomUUID();
    try {
      const tabKey = `shinmyeong-${project}-admin-tab`;
      const session = window.sessionStorage;
      tabId = session.getItem(tabKey) || tabId;
      session.setItem(tabKey, tabId);
      storage = session;
    } catch (_) { /* Use memory only; do not fall back to persistent storage. */ }
    return { storage, storageKey: `${legacyKey}-tab-${tabId}`, persistSession: true };
  };

  const client = configured && window.supabase
    ? window.supabase.createClient(config.url, config.publishableKey, { auth: authOptions() })
    : null;

  const bucket = 'construction-photos';
  const assertClient = () => {
    if (!client) throw new Error('온라인 사진 저장공간을 먼저 연결해 주세요.');
  };

  // Provider errors must not all look like an incorrect password. Keep raw
  // responses private and show only the relevant, fixed Korean explanation.
  const authError = (error, fallback) => {
    const status = Number(error?.status || error?.statusCode || 0);
    const code = String(error?.code || '').toLowerCase();
    const message = String(error?.message || '');
    if (status === 402 || /quota|egress|usage.?limit|payment.?required|(?:organization|service|project).{0,40}restricted/i.test(code + ' ' + message)) {
      return new Error('온라인 저장공간의 사용량 제한으로 로그인할 수 없습니다. 서비스 제한 해제 후 다시 시도해 주세요.');
    }
    if (status === 429 || /rate_limit|too_many_requests/.test(code)) {
      return new Error('로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (status >= 500) {
      return new Error('로그인 서버에 일시적인 문제가 있습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (code === 'email_not_confirmed') {
      return new Error('이메일 인증이 필요합니다. 가입한 이메일의 인증 안내를 확인해 주세요.');
    }
    if (code === 'invalid_credentials' || code === 'invalid_grant' || /invalid login credentials/i.test(message)) {
      return new Error('이메일 또는 비밀번호를 확인해 주세요.');
    }
    if (error?.name === 'AuthRetryableFetchError' || /failed to fetch|fetch failed|network|load failed|timed?\s*out|timeout/i.test(message)) {
      return new Error('로그인 서버에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.');
    }
    return new Error(fallback);
  };

  const requireAdmin = async () => {
    assertClient();
    let current;
    try {
      current = await client.auth.getUser();
    } catch (error) {
      throw authError(error, '로그인 상태를 확인하지 못했습니다. 다시 로그인해 주세요.');
    }
    const { data, error } = current;
    if (error) throw authError(error, '관리자 로그인이 필요합니다.');
    if (!data?.user) throw new Error('관리자 로그인이 필요합니다.');

    let member;
    try {
      member = await client
        .from('photo_admins')
        .select('user_id')
        .eq('user_id', data.user.id)
        .maybeSingle();
    } catch (error) {
      throw authError(error, '관리자 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }

    if (member.error) {
      throw authError(member.error, '관리자 권한을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    if (!member.data) {
      throw new Error('사진을 추가할 관리자 권한이 없습니다.');
    }
    return data.user;
  };

  const publicUrl = path => {
    if (!/^(color|real|exterior|temba-zinc|metal-siding|composite-sheet|sandwich-panel|interior-exterior)\/[a-z0-9-]+\.(jpg|png|webp)$/.test(path || '')) return null;
    if(!client) return null;
    return client.storage.from(bucket).getPublicUrl(path).data.publicUrl;
  };

  window.PhotoService = {
    ready: Boolean(client),
    client,
    labels,
    requireAdmin,

    async login(email, password) {
      assertClient();
      let result;
      try {
        result = await client.auth.signInWithPassword({ email, password });
      } catch (error) {
        throw authError(error, '로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
      if (result.error) throw authError(result.error, '로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      try {
        return await requireAdmin();
      } catch (error) {
        try { await client.auth.signOut(); } catch (_) { /* Keep the original sign-in or permission failure. */ }
        throw error;
      }
    },

    async logout() {
      assertClient();
      const { error } = await client.auth.signOut();
      if (error) throw new Error('로그아웃하지 못했습니다. 다시 시도해 주세요.');
    },

    async list() {
      assertClient();
      const { data, error } = await client
        .from('gallery_photos')
        .select('id,category,title,is_ai,storage_path,created_at')
        .order('created_at', { ascending: false });

      if (error) throw new Error('사진 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');

      return (data || [])
        .map(photo => ({ ...photo, raw_title:photo.title, title:String(photo.title||'').replace(/ ⟦([0-9a-z]+)\.([0-9a-z]+)\.([01])⟧$/,''), url: publicUrl(photo.storage_path) }))
        .filter(photo => photo.url && labels[photo.category]);
    },

    async deletePhoto(id) {
      await requireAdmin();
      const result = await client
        .from('gallery_photos')
        .delete()
        .eq('id', id)
        .select('storage_path')
        .single();

      if (result.error || !result.data) {
        throw new Error('삭제하지 못했습니다. 관리자 삭제 권한 설정과 연결 상태를 확인해 주세요.');
      }

      const path = result.data.storage_path;
      if (!publicUrl(path)) {
        return { warning: '홈페이지에서 삭제됐습니다. 저장 파일 경로를 확인해 주세요.' };
      }

      const cleanup = await client.storage.from(bucket).remove([path]);
      return cleanup.error
        ? { warning: '홈페이지에서 삭제됐지만 저장 파일 정리는 실패했습니다.' }
        : {};
    },

    async upload(file, category, isAi, title) {
      if (!labels[category]) throw new Error('분야를 선택해 주세요.');

      const extensions = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
      };

      if (!extensions[file.type] || !file.size || file.size > 8 * 1024 * 1024) {
        throw new Error('JPG·PNG·WEBP 사진을 8MB 이하로 선택해 주세요.');
      }

      const admin = await requireAdmin();
      const path = `${category}/${crypto.randomUUID()}.${extensions[file.type]}`;

      const result = await client.storage
        .from(bucket)
        .upload(path, file, { contentType: file.type, upsert: false });

      if (result.error) {
        throw new Error('사진을 저장하지 못했습니다. 연결 상태와 저장공간을 확인해 주세요.');
      }

      const record = await client
        .from('gallery_photos')
        .insert({
          category,
          title: title.trim().slice(0, 80) || labels[category],
          is_ai: Boolean(isAi),
          storage_path: path,
          created_by: admin.id
        });

      if (record.error) {
        await client.storage.from(bucket).remove([path]);
        throw new Error('사진 등록에 실패했습니다. 다시 시도해 주세요.');
      }
    }
  };
})();
