
(() => {
  const materialSections = [...document.querySelectorAll('.material-section')];
  const materialCards = [...document.querySelectorAll('.materials-shortcut')];
  const selectionNote = document.getElementById('materials-selection-note');
  const detailId = document.body.dataset.materialId;
  const isCatalogIndex = document.body.dataset.materialIndex === 'true';
  if (isCatalogIndex && ['louver','bit','zinc','interlock','thermal','zinc250','color045'].includes(location.hash.slice(1))) {
    location.replace('material-' + location.hash.slice(1) + '.html');
    return;
  }
  function showMaterial(id) {
    const selected = materialSections.find(section => section.id === id);
    for (const section of materialSections) section.hidden = section !== selected;
    for (const card of materialCards) {
      const active = !!selected && card.getAttribute('href') === '#' + selected.id;
      card.setAttribute('aria-expanded', String(active));
      card.classList.toggle('is-selected', active);
      if (active) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    }
    if (selectionNote) selectionNote.hidden = !!selected;
    return selected;
  }
  for (const card of materialCards) card.addEventListener('click', event => {
    if (!card.getAttribute('href').startsWith('#')) return;
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
      showMaterial(card.getAttribute('href').slice(1));
  }, true);
  for (const back of document.querySelectorAll('[data-material-back]'))
    back.addEventListener('click', () => showMaterial(''), true);
  window.addEventListener('hashchange', () => showMaterial(detailId || location.hash.slice(1)));
  const initialMaterial = showMaterial(detailId || location.hash.slice(1));
  if (initialMaterial && !detailId) requestAnimationFrame(() => initialMaterial.scrollIntoView({block: 'start'}));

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
    select(tabs.find(tab => tab.getAttribute('aria-selected') === 'true') || tabs[0]);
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
