(() => {
  const photos=window.PhotoService,client=photos?.client,bucket='product-photos';
  const labels={
    real:'리얼징크',
    color:'칼라강판',
    'temba-zinc':'템바/징크',
    'zinc-accessories':'징크부자재',
    'steel-accessories':'강판부자재',
    'gutter-materials':'물받이자재',
    'metal-siding':'메탈사이딩',
    'composite-sheet':'복합판넬/쉬트판넬',
    'sandwich-panel':'샌드위치 판넬',
    'interior-exterior':'내·외부인테리어'
  };
  // Public catalog groups keep existing storage categories and photo management intact.
  const excludedCatalogCategories=new Set();
  const catalogLabels={...labels,'louver-steel':'루버강판',zinc:'징크'};
  for(const key of ['temba-zinc','real',...excludedCatalogCategories])delete catalogLabels[key];
  const catalogImages={};
  const cleanVariantText=text=>String(text||'').replace(/^(?:메탈렉스|HN\s*메탈릭|에이치엔메탈릭|HN\s*METALLIC|Metalex)[_\s-]*/i,'').replace(/메탈렉스|HN\s*메탈릭|에이치엔메탈릭|HN\s*METALLIC|Metalex/gi,'신명건설');
  const cleanVariants=rows=>Array.isArray(rows)?rows.map(row=>({...row,...Object.fromEntries(['color','thickness','length'].map(key=>[key,cleanVariantText(row[key])]))})):rows;
  // Temporarily unpublish every product; keep source data and photos for restoration.
  const catalogPublished=false;
  const catalogProduct=product=>{
    if(!catalogPublished)return null;
    if(excludedCatalogCategories.has(product.category))return null;
    const combined=['temba-zinc','real'].includes(product.category);
    const category=combined?(/템바|루버/.test(product.title)?'louver-steel':'zinc'):product.category;
    const rename=text=>String(text||'').replace(/메탈렉스|HN\s*메탈릭|에이치엔메탈릭|HN\s*METALLIC|Metalex/gi,'신명건설').replace(/템바(?:징크)?/g,'루버강판');
    return {...product,category,title:rename(product.title),description:rename(product.description),variants:cleanVariants(product.variants),...(catalogImages[product.id]?{url:catalogImages[product.id],is_ai:true}:{})};
  };
  const categoryRank=category=>['temba-zinc','real'].includes(category)?0:category==='color'?1:2;
  if (window.SITE_PUBLIC_MODE) {
    const assetUrl = value => {
      if (typeof value !== 'string' || !/^assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9._-]+\.(?:jpe?g|png|webp|gif|svg)$/i.test(value)) return null;
      try { return new URL(value, window.location.href).href; } catch (_) { return null; }
    };
    let pending;
    const read = () => !catalogPublished ? Promise.resolve([]) : (pending ||= (async () => {
      const response = await fetch('products-catalog.json', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('자재 안내를 불러오지 못했습니다. 다시 시도해 주세요.');
      const catalog = await response.json();
      if (!Array.isArray(catalog.products)) throw new Error('상품 자료를 확인해 주세요.');
      return catalog.products.filter(p => p && typeof p.id === 'string' && /^[a-f0-9-]{36}$/i.test(p.id) &&
        labels[p.category] && typeof p.title === 'string' && typeof p.description === 'string' && assetUrl(p.url))
        .map(p => ({ ...p, variants: cleanVariants(p.variants || []), url: assetUrl(p.url), catalog_fallback: false }))
        .sort((a, b) => {
          const aSaved = Number.isInteger(a.display_order) && a.display_order > 0;
          const bSaved = Number.isInteger(b.display_order) && b.display_order > 0;
          if (aSaved || bSaved) return aSaved && bSaved ? a.display_order - b.display_order : aSaved ? -1 : 1;
          return categoryRank(a.category) - categoryRank(b.category) || (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
        });
    })());
    const unavailable = async () => { throw new Error('상품 수정은 관리자 화면에서 진행해 주세요.'); };
    window.ProductService = Object.freeze({ ready: false, labels, catalogLabels, catalogProduct, list: read,
      detailImageUrl: assetUrl,
      async readDetailImages(id) {
        const product = (await read()).find(p => p.id === id);
        const items = product?.variants?.[0]?.__detailImages || [];
        return Array.isArray(items) ? items.slice(0, 20).filter(item => item && assetUrl(item.image_path))
          .map(item => ({ image_path: item.image_path, alt_text: String(item.alt_text || '').slice(0, 250) })) : [];
      },
      saveOrder: unavailable, add: unavailable, update: unavailable, remove: unavailable,
      uploadDetailImage: unavailable, saveDetailImages: unavailable });
    return;
  }
  async function readCatalogFallback(){
    const response=await fetch('products-catalog.json?v=20261118',{signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new Error('자재 안내를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    const catalog=await response.json();
    if(!Array.isArray(catalog.products)||!catalog.products.length)throw new Error('자재 안내를 확인해 주세요.');
    return catalog.products.filter(p=>labels[p.category]&&/^assets\/product-catalog\/[a-f0-9-]{36}\.jpg$/.test(p.url||''))
      .map(p=>({...p,variants:cleanVariants(p.variants).map(v=>({...v,price:null})),catalog_fallback:true}))
      .sort((a,b)=>categoryRank(a.category)-categoryRank(b.category));
  }
  async function readProducts(fields,allowFallback){
    const query=client.from('products').select(fields).order('created_at',{ascending:false});
    return allowFallback?await query.abortSignal(AbortSignal.timeout(6000)):await query;
  }
  const validIds=ids=>Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id))&&new Set(ids).size===ids.length;
  const imageUrl=product=>{
    if(product.image_source==='sample'&&['real-1.jpg','color-1.jpg'].includes(product.storage_path))return product.storage_path;
    if(product.image_source==='upload'&&/^products\/[a-z0-9-]+\.(jpg|png|webp)$/.test(product.storage_path||'')&&client)return client.storage.from(bucket).getPublicUrl(product.storage_path).data.publicUrl;
    return null;
  };
  const validate=(category,title,description,variants,unit)=>{
    if(!labels[category]||!title.trim()||title.trim().length>80||description.trim().length>1200)throw new Error('분야, 상품명과 설명을 확인해 주세요.');
    if(!ProductOptions.units.includes(unit))throw new Error('가격 단위를 선택해 주세요.');
    return {category,title:title.trim(),description:description.trim(),variants:ProductOptions.normalize(variants),price_unit:unit};
  };
  async function upload(file){
    const extensions={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
    if(!file||!extensions[file.type]||!file.size||file.size>8*1024*1024)throw new Error('8MB 이하의 JPG·PNG·WEBP 사진을 선택해 주세요.');
    const path=`products/${crypto.randomUUID()}.${extensions[file.type]}`;
    const result=await client.storage.from(bucket).upload(path,file,{contentType:file.type,upsert:false});
    if(result.error)throw new Error('상품 사진을 저장하지 못했습니다. 저장공간과 연결 상태를 확인해 주세요.');
    return path;
  }
  window.ProductService={
    ready:Boolean(client),labels,catalogLabels,catalogProduct,
    async readDetailImages(id){
      const r=await client.from('products').select('variants').eq('id',id).single();
      if(r.error)throw new Error('상품 상세 이미지를 불러오지 못했습니다.');
      const rows=r.data.variants?.[0]?.__detailImages||[];
      if(!Array.isArray(rows)||rows.length>20)throw new Error('상품 상세 이미지 목록을 확인해 주세요.');
      return rows.filter(x=>/^products\/[a-z0-9-]+\.(jpg|png|webp)$/.test(x.image_path||''));
    },
    async uploadDetailImage(file){await photos.requireAdmin();return upload(file);},
    detailImageUrl:path=>/^products\/[a-z0-9-]+\.(jpg|png|webp)$/.test(path||'')?client.storage.from(bucket).getPublicUrl(path).data.publicUrl:null,
    async saveDetailImages(id,items){
      await photos.requireAdmin();if(!Array.isArray(items)||items.length>20||items.some(x=>!/^products\/[a-z0-9-]+\.(jpg|png|webp)$/.test(x.image_path||'')||String(x.alt_text||'').length>250))throw new Error('상세 이미지 정보를 확인해 주세요.');
      const r=await client.from('products').select('variants').eq('id',id).single();if(r.error)throw new Error('상품을 찾을 수 없습니다.');
      const variants=r.data.variants?.length?r.data.variants:[{}];variants[0]={...variants[0],__detailImages:items.map(x=>({image_path:x.image_path,alt_text:x.alt_text||''}))};
      const saved=await client.from('products').update({variants}).eq('id',id).select('id').single();if(saved.error)throw new Error('상세 이미지 저장에 실패했습니다.');
    },
    async list({allowFallback=false}={}){
      // Recovery is opt-in for public viewing. Admin reads must still fail on outages.
      if(!client){
        if(allowFallback)return readCatalogFallback();
        throw new Error('상품 저장공간이 아직 연결되지 않았습니다.');
      }
      const fields='id,category,title,description,is_ai,image_source,storage_path,created_at,variants,price_unit,display_order';
      let result;
      try{
        result=await readProducts(fields,allowFallback);
        if(result.error&&['42703','PGRST204'].includes(result.error.code))result=await readProducts('id,category,title,description,is_ai,image_source,storage_path,created_at',allowFallback);
      }catch(error){
        if(allowFallback)return readCatalogFallback();
        throw error;
      }
      if(result.error){
        console.error('products read error', result.error);
        if(allowFallback)return readCatalogFallback();
        throw new Error('상품 목록을 불러오지 못했습니다. 연결 상태를 확인해 주세요.');
      }
      return (result.data||[]).map(product=>({...product,variants:cleanVariants(product.variants),title:String(product.title||'').replace(/메탈렉스|HN\s*메탈릭|에이치엔메탈릭|HN\s*METALLIC|Metalex/gi,'신명건설'),description:String(product.description||'').replace(/메탈렉스|HN\s*메탈릭|에이치엔메탈릭|HN\s*METALLIC|Metalex/gi,'신명건설'),url:imageUrl(product)})).filter(product=>product.url&&labels[product.category]).sort((a,b)=>{
        const aSaved=Number.isInteger(a.display_order)&&a.display_order>0,bSaved=Number.isInteger(b.display_order)&&b.display_order>0;
        if(aSaved||bSaved)return aSaved&&bSaved?a.display_order-b.display_order:aSaved?-1:1;
        return categoryRank(a.category)-categoryRank(b.category);
      });
    },
    async saveOrder(ids){
      if(!validIds(ids)||!ids.length||ids.length>5000)throw new Error('저장할 상품 순서를 확인해 주세요. 상품은 최대 5,000개까지 정렬할 수 있습니다.');
      await photos.requireAdmin();
      const result=await client.rpc('set_product_display_order',{product_ids:ids});
      if(result.error||result.data!==ids.length){console.warn('상품 순서 저장 오류',result.error?.code,result.error?.message);throw new Error(result.error?.code==='40001'?'상품 목록이 바뀌었습니다. 새로고침한 뒤 순서를 다시 저장해 주세요.':'노출 순서를 저장하지 못했습니다. 연결 상태와 관리자 권한을 확인한 뒤 다시 저장해 주세요.');}
    },
    async add(file,category,title,description,isAi,variants=[],unit='원/장'){
      const values=validate(category,title,description,variants,unit),admin=await photos.requireAdmin(),path=await upload(file);
      const record=await client.from('products').insert({...values,is_ai:Boolean(isAi),image_source:'upload',storage_path:path,created_by:admin.id});
      if(record.error){await client.storage.from(bucket).remove([path]);throw new Error('상품 등록에 실패했습니다. 상품 가격·옵션 저장 설정을 확인해 주세요.');}
      return {};
    },
    async update(id,file,category,title,description,isAi,variants=[],unit='원/장'){
      const values=validate(category,title,description,variants,unit);await photos.requireAdmin();
      const current=await client.from('products').select('image_source,storage_path,variants').eq('id',id).single();
      if(current.error||!current.data)throw new Error('수정할 상품을 찾지 못했습니다. 새로고침해 주세요.');
      if(!file&&current.data.image_source==='sample'&&!isAi)throw new Error('참고 예시를 실제 제품 사진으로 바꾸려면 실제 사진도 함께 선택해 주세요.');
      const detailImages=current.data.variants?.[0]?.__detailImages;if(detailImages?.length){if(!values.variants.length)values.variants=[{}];values.variants[0]={...values.variants[0],__detailImages:detailImages};}
      const path=file?await upload(file):null;
      const result=await client.from('products').update({...values,is_ai:Boolean(isAi),...(path?{image_source:'upload',storage_path:path}:{})}).eq('id',id).select('id').single();
      if(result.error){if(path)await client.storage.from(bucket).remove([path]);throw new Error('상품을 수정하지 못했습니다. 관리자 수정 권한과 가격·옵션 저장 설정을 확인해 주세요.');}
      if(path&&current.data.image_source==='upload'&&imageUrl(current.data)){
        const cleanup=await client.storage.from(bucket).remove([current.data.storage_path]);
        if(cleanup.error)return {warning:'상품은 수정됐지만 이전 사진 파일 정리는 실패했습니다.'};
      }
      return {};
    },
    async remove(id){
      await photos.requireAdmin();
      const result=await client.from('products').delete().eq('id',id).select('image_source,storage_path').single();
      if(result.error||!result.data)throw new Error('상품을 삭제하지 못했습니다. 관리자 권한과 연결 상태를 확인해 주세요.');
      if(result.data.image_source==='sample')return {};
      if(!imageUrl(result.data))return {warning:'상품은 삭제됐습니다. 사진 파일 경로를 확인해 주세요.'};
      const cleanup=await client.storage.from(bucket).remove([result.data.storage_path]);
      return cleanup.error?{warning:'상품은 삭제됐지만 사진 파일 정리에 실패했습니다.'}:{};
    }
  };
})();


