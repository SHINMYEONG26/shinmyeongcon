(async()=>{
 const q=s=>document.querySelector(s),status=q('.detail-status'),id=new URLSearchParams(location.search).get('id');
 if(!id){status.textContent='선택된 상품이 없습니다. 자재·상품 목록에서 상품을 선택해 주세요.';return}
 try{
  const product=(await ProductService.list({allowFallback:true})).map(ProductService.catalogProduct).filter(Boolean).find(p=>String(p.id)===id);if(!product){status.textContent='상품을 찾을 수 없습니다. 목록에서 다른 상품을 선택해 주세요.';return}
  document.title=product.title+' | 주식회사 신명건설';const label=ProductService.catalogLabels[product.category];q('[data-detail-category]').textContent=label;
  // Keep each product's ID in its canonical URL; options and tracking parameters
  // do not create duplicate product pages. Never combine all products into one URL.
  const canonical='https://shinmyeongcon.co.kr/product.html?'+new URLSearchParams({id:String(product.id)});
  let canonicalNode=q('link[rel="canonical"]');if(!canonicalNode){canonicalNode=document.createElement('link');canonicalNode.rel='canonical';document.head.append(canonicalNode);}canonicalNode.href=canonical;
  const summary=(label+' · '+product.title+'. '+product.description).replace(/\s+/g,' ').trim().slice(0,180);
  function metadata(attribute,key,value){let node=q(`meta[${attribute}="${key}"]`);if(!node){node=document.createElement('meta');node.setAttribute(attribute,key);document.head.append(node);}node.content=value;}
  metadata('name','description',summary);metadata('property','og:title',document.title);metadata('property','og:description',summary);metadata('property','og:url',canonical);metadata('property','og:image',product.url);metadata('property','og:image:alt',product.title);
  q('#detail-product-title').textContent=product.title;q('[data-spec-category]').textContent=label;q('[data-spec-description]').textContent=product.description;
  const image=q('.detail-photo');image.src=product.url;image.alt=product.title+(product.is_ai?' · 참고 예시':' · 제품 사진');q('.detail-photo-link').href=product.url;q('.detail-photo-link').setAttribute('aria-label',product.title+' 사진 크게 보기 (새 창)');q('.detail-image-kind').textContent=product.is_ai?'참고 예시':'제품 사진';
  let variants=[];try{variants=ProductOptions.normalize(product.variants||[])}catch{}
  const prices=variants.map(v=>v.price).filter(v=>v!==null);const minimum=prices.length?Math.min(...prices):null;
  q('.detail-base-price strong').textContent=minimum===null?'가격 문의':ProductOptions.priceText(minimum,product.price_unit)+(new Set(prices).size>1?'부터':'');
  let selection={complete:false,price:null,summary:''};const quantity=q('#detail-quantity-input'),optionContent=q('.detail-option-content');
  function calculate(){const amount=Math.max(1,Math.min(9999,Math.trunc(Number(quantity.value)||1)));quantity.value=String(amount);q('.detail-total strong').textContent=!selection.complete?'옵션을 선택해 주세요':selection.price===null?'가격 문의':new Intl.NumberFormat('ko-KR').format(selection.price*amount)+'원';q('.detail-selection').textContent=selection.complete?[selection.summary,`수량 ${amount}개`].filter(Boolean).join(' · '):'색상과 규격을 선택해 주세요.';q('.detail-email').href='inquiry.html?'+new URLSearchParams({product:product.title,category:product.category,selection:q('.detail-selection').textContent}).toString();}
  optionContent.addEventListener('product-price-change',e=>{selection=e.detail;calculate()});ProductOptions.mount(optionContent,product);quantity.addEventListener('change',calculate);quantity.addEventListener('input',calculate);
  for(const select of optionContent.querySelectorAll('select')){const labelNode=select.parentElement.firstChild;const optionLabels=[...select.options].map(o=>o.textContent).filter(t=>t.includes(': '));if(optionLabels.length&&optionLabels.length===select.options.length-1){const names=new Set(optionLabels.map(t=>t.split(': ')[0]));if(names.size===1){const name=[...names][0];labelNode.nodeValue=name;select.setAttribute('aria-label',product.title+' '+name+' 선택');select.options[0].textContent=name+' 선택';for(const option of [...select.options].slice(1))option.textContent=option.textContent.slice(name.length+2);}}}
  ProductDetailContent.mount(q('.detail-description-section'),product,variants,label);
  try { const custom=window.SITE_PUBLIC_MODE?{items:await ProductService.readDetailImages(product.id)}:product.catalog_fallback?{items:[]}:await ProductDetailImages.read(product.id); if(custom.items.length){const host=q('.detail-description-section');host.replaceChildren();const heading=document.createElement('h2');heading.textContent=product.title+' 상품 상세';const copy=document.createElement('p');copy.textContent=product.description;host.append(heading,copy);for(const item of custom.items){const figure=document.createElement('figure'),img=new Image();img.src=ProductService.detailImageUrl(item.image_path);img.alt=item.alt_text||product.title+' 상세 이미지';img.loading='lazy';img.style.cssText='display:block;width:100%;height:auto;max-width:1000px;margin:auto';figure.style.margin='0 auto';figure.append(img);if(item.alt_text){const caption=document.createElement('figcaption');caption.textContent=item.alt_text;figure.append(caption);}host.append(figure);}} } catch(error){console.warn('상세 이미지 안내:',error.message);}
if(product.catalog_fallback)q('.detail-supply-note').textContent='기존 등록 자료로 안내 중입니다. 최신 가격·규격 및 공급 가능 여부는 전화로 확인해 주세요.';
q('.detail-layout').hidden=false;q('.detail-description-section').hidden=false;status.hidden=true;
 }catch{status.textContent='상품을 불러오지 못했습니다. 잠시 후 새로고침하거나 전화로 문의해 주세요.'}
})();
