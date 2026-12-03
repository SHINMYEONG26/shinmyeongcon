(() => {
 const body=document.body;
 if(!body.classList.contains('enterprise-site'))return;
 let scheduled=false;
 const update=()=>{body.classList.toggle('is-scrolled',window.scrollY>24);scheduled=false;};
 update();window.addEventListener('scroll',()=>{if(!scheduled){scheduled=true;requestAnimationFrame(update);}},{passive:true});
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
 if(!reduced.matches&&'IntersectionObserver' in window){
  body.classList.add('enterprise-motion');
  const observer=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){entry.target.classList.add('is-visible');observer.unobserve(entry.target);}},{threshold:.08,rootMargin:'0px 0px 30px 0px'});
  document.querySelectorAll('.enterprise-reveal').forEach(node=>observer.observe(node));
  reduced.addEventListener('change',()=>{if(reduced.matches){body.classList.remove('enterprise-motion');observer.disconnect();}});
 }
})();
