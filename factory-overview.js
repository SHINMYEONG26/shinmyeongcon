(() => {
 const gallery=document.querySelector('.factory-photo-gallery');
 if(!gallery)return;
 const image=gallery.querySelector('.factory-photo-stage>img');
 const buttons=[...gallery.querySelectorAll('[data-factory-photo]')];
 buttons.forEach(button=>button.addEventListener('click',()=>{
  image.src=button.dataset.factoryPhoto;
  buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
 }));
})();
