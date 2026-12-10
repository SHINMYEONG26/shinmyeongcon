(() => {
 const categories=new Set(['general','color','temba-zinc','zinc-accessories','steel-accessories','gutter-materials','metal-siding','composite-sheet','sandwich-panel','interior-exterior','accessories','zinc','louver-steel','composite','tent']);
 let previousKey='',previousId='';
 function validate(values){
  if(values.website)throw Error('요청을 다시 확인해 주세요.');
  const name=String(values.name||'').trim(),phone=String(values.phone||'').trim(),message=String(values.message||'').trim(),category=String(values.category||'general');
  if(!name||name.length>80||/[\u0000-\u001f\u007f]/.test(name))throw Error('이름 또는 업체명을 80자 이내로 입력해 주세요.');
  const digits=phone.replace(/\D/g,'');if(!/^[+0-9() -]{7,30}$/.test(phone)||digits.length<7||digits.length>15)throw Error('연락 가능한 전화번호를 입력해 주세요.');
  if(!categories.has(category))throw Error('문의 분야를 다시 선택해 주세요.');
  if(message.length<5||message.length>3000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message))throw Error('문의 내용을 5자 이상, 3,000자 이내로 입력해 주세요.');
  if(values.privacyConsent!==true)throw Error('상담을 위한 개인정보 수집·이용에 동의해 주세요.');
  return{name,phone,category,message,privacyConsent:true,website:''};
 }
 window.InquiryService=Object.freeze({ready:true,validate,async submit(values){
  const data=validate(values),key=JSON.stringify(data);if(key!==previousKey){previousKey=key;previousId=crypto.randomUUID();}
  const response=await fetch("https://shinmyeong-contact-receiver-20261206.fmzfrjqpkv.chatgpt.site/api/inquiries",{method:'POST',mode:'cors',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,requestId:previousId}),signal:AbortSignal.timeout(25000)});
  const result=await response.json().catch(()=>null);
  if(!response.ok||result?.saved!==true||typeof result?.id!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(result.id)))throw Error(typeof result?.error==='string'?result.error:'문의가 저장됐는지 확인하지 못했습니다. 잠시 후 같은 내용으로 다시 시도해 주세요.');
  previousKey='';previousId='';return{id:result.id};
 }});
})();
