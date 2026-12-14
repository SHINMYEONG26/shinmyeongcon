
(() => {
  for (const group of document.querySelectorAll('.material-tabs')) {
    const tabs = [...group.querySelectorAll('[role="tab"]')];
    function select(tab, focus = false) {
      for (const item of tabs) {
        const active = item === tab;
        item.setAttribute('aria-selected', String(active));
        item.tabIndex = active ? 0 : -1;
        document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
      }
      if (focus) tab.focus();
    }
    for (const tab of tabs) {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', event => {
        const i = tabs.indexOf(tab);
        let next;
        if (event.key === 'ArrowRight') next = tabs[(i + 1) % tabs.length];
        if (event.key === 'ArrowLeft') next = tabs[(i + tabs.length - 1) % tabs.length];
        if (event.key === 'Home') next = tabs[0];
        if (event.key === 'End') next = tabs[tabs.length - 1];
        if (next) { event.preventDefault(); select(next, true); }
      });
    }
  }
  const dialog = document.getElementById('catalog-image-dialog');
  const image = dialog.querySelector('img');
  const title = dialog.querySelector('[data-dialog-title]');
  const body = dialog.querySelector('.catalog-dialog-body');
  const zoom = dialog.querySelector('[data-dialog-zoom]');
  function resetZoom() { body.classList.remove('is-zoomed'); zoom.setAttribute('aria-pressed', 'false'); zoom.textContent = '확대'; }
  for (const button of document.querySelectorAll('[data-full-image]')) {
    button.addEventListener('click', () => {
      image.src = button.dataset.fullImage;
      image.alt = button.querySelector('img').alt;
      title.textContent = button.dataset.imageTitle;
      resetZoom();
      dialog.showModal();
      body.scrollTop = 0;
      body.scrollLeft = 0;
    });
  }
  zoom.addEventListener('click', () => {
    const active = body.classList.toggle('is-zoomed');
    zoom.setAttribute('aria-pressed', String(active));
    zoom.textContent = active ? '축소' : '확대';
  });
  dialog.querySelector('[data-dialog-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } });
  dialog.addEventListener('close', resetZoom);
})();
