/* Public pages read repository snapshots. Authentication is confined to admin.html. */
(() => {
  window.SITE_PUBLIC_MODE = true;
  const labels = Object.freeze({ color: '지붕공사', real: '외벽공사', exterior: '외벽공사',
    'temba-zinc': '외벽공사', 'metal-siding': '외벽공사', 'composite-sheet': '외벽공사',
    'sandwich-panel': '외벽공사', 'interior-exterior': '내부인테리어', tent: '천막' });
  const unavailable = async () => { throw new Error('사진 등록·수정은 GitHub 사진 등록 화면을 이용해 주세요.'); };
  window.PhotoService = Object.freeze({ ready: false, client: null, labels,
    list: async () => (await window.PublicPhotoLibrary.load()).photos,
    requireAdmin: unavailable, login: unavailable, logout: unavailable, upload: unavailable, deletePhoto: unavailable });
})();
