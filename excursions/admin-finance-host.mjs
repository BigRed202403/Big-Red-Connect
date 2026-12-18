import {mountAdminFinancePanel} from './admin-finance-panel.mjs';
// Same-origin protected Worker route, never the public Durable Object URL.
// A successful server response is required; a local mode toggle grants no authority.
export function createFinanceLoader(fetcher=globalThis.fetch){
 return async({after='',limit=25}={})=>{
  const params=new URLSearchParams({after,limit:String(limit)});
  const res=await fetcher('/secure-admin/finance?'+params,{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{Accept:'application/json'}});
  if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw Error('Financial access unavailable');
  return res.json();
 };
}
export function createFinanceModeController(container,{enabled=false,loadPage=createFinanceLoader(),mount=mountAdminFinancePanel}={}){
 let panel=null;
 function setMode(mode){
  if(enabled!==true||mode!=='admin'){
   if(panel){panel.dispose();panel=null}
   container.hidden=true;return;
  }
  container.hidden=false;
  if(!panel)panel=mount(container,{loadPage});
 }
 setMode('driver');
 return {setMode,dispose(){setMode('driver')}};
}
