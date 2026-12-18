import {mountRiderReceipt} from './rider-receipt.mjs';
export function createRiderReceiptLoader(fetcher=globalThis.fetch){
 return async id=>{
  if(typeof id!=='string'||!id.trim()||id.length>200)throw Error('Invalid booking');
  const res=await fetcher('/secure-rider/payment?id='+encodeURIComponent(id),{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json'}});
  if(!res.ok||!/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')||''))throw Error('Unavailable');
  const view=await res.json();
  if(view?.bookingId!==id)throw Error('Booking mismatch');
  return view;
 };
}
export function attachRiderReceipt(card,id,{enabled=false,loadPayment=createRiderReceiptLoader(),mount=mountRiderReceipt}={}){
 if(!enabled||!card||typeof id!=='string'||!id.trim()||id.length>200)return null;
 const doc=card.ownerDocument,button=doc.createElement('button'),container=doc.createElement('div');
 button.type='button';button.className='btn btn-secondary';button.textContent='View payment details';
 container.className='rider-payment-details';
 card.append(button,container);
 let controller=null,disposed=false,busy=false;
 async function refresh(){
  if(disposed||busy||!card.isConnected)return;
  busy=true;button.disabled=true;
  try{
   if(controller)await controller.refresh();
   else{controller=mount(container,{id,loadPayment});await controller.ready}
  }catch{container.textContent='Payment details unavailable.'}
  finally{busy=false;if(!disposed&&card.isConnected){button.disabled=false;button.textContent='Refresh payment details'}}
 }
 button.addEventListener('click',refresh);
 return {refresh,dispose(){disposed=true;controller?.dispose();button.remove();container.remove()}};
}
