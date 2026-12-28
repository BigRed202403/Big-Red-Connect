// Optional local smoke test with a real Canvas implementation; existing CI is unchanged.
// Usage: node front-fixed-modes.smoke.cjs /path/to/baseline-index.html [candidate-index.html]
// Requires @napi-rs/canvas already available in the test runtime. No Bluetooth writes.
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict'),{createCanvas}=require('@napi-rs/canvas');
function load(name){
 const html=fs.readFileSync(name,'utf8'), code=html.slice(html.indexOf('<script>')+8,html.lastIndexOf('</script>')),els={};
 const defaults={target:'Small rear',glyph:'14',vertical:'middle',font:'sans-serif',color:'white',mode:'6',mtu:'180',ledSpeed:'2',ledBrightness:'70',art:'truck',artPlayback:'still',artDelay:'1200',msg:'BRC TEST',pickup:'',rider:'',offset:'0'};
 function el(id){if(!els[id]){const e=['preview','strip'].includes(id)?createCanvas(96,16):{};Object.assign(e,{value:defaults[id]||'',style:{},textContent:'',checked:false,disabled:false,hidden:false,selectedOptions:[{textContent:'selected'}],addEventListener(){},focus(){},click(){this.onclick?.()},replaceChildren(){},append(){}});els[id]=e}return els[id]}
 const window={matchMedia:()=>({matches:false}),isSecureContext:true};window.parent=window;
 const ctx=vm.createContext({window,document:{getElementById:el,createElement:t=>t==='canvas'?createCanvas(1,1):{},visibilityState:'visible',addEventListener(){}},navigator:{},localStorage:{getItem(){return null},setItem(){}},setInterval(){},setTimeout,clearTimeout,console,Uint8Array,DataView});
 vm.runInContext(code,ctx);assert.equal(vm.runInContext('selfTest()',ctx),true);return ctx
}
function sample(ctx,target,mode,msg,platform='',rider='',preset=''){
 ctx.input={target,mode,msg,platform,rider,preset};
 return JSON.parse(vm.runInContext(`(()=>{const {target,mode,msg,platform,rider,preset}=input;$('target').value=target;profileNote();$('pickup').value=platform;$('rider').value=rider;$('mode').value=String(mode);$('msg').value=preset?builtInPresets[preset]:msg;$('prepare').onclick();if(!prepared)return JSON.stringify({error:$('plan').textContent});const cs=prepared.canvases||[$('strip')];const bounds=cs.map(c=>{let data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let y=[];for(let j=0;j<c.height;j++)for(let x=0;x<c.width;x++){let i=(j*c.width+x)*4;if(data[i]+data[i+1]+data[i+2]){y.push(j);break}}return {w:c.width,h:c.height,ink:y.length?Math.max(...y)-Math.min(...y)+1:0}});return JSON.stringify({kind:prepared.kind||'text',mode:prepared.mode,plan:$('plan').textContent,bounds,frames:prepared.frames.map(x=>Array.from(x)),signature:settings()===prepared.signature,confirm:$('confirm').checked})})()`,ctx));
}
const orig=load(process.argv[2]), cand=load(process.argv[3]||require('path').join(__dirname,'index.html')), msg='BIG RED CONNECT TEXT RED TO 405-378-4024';
const b=sample(orig,'Front',1,msg);console.log('baseline',b.bounds,b.plan);
let count=0;
for(const mode of [1,4,5]){
 for(const message of ['BIG RED',msg,'{red}BIG {white}RED {green}CONNECT','ALEXANDERCHRISTOPHER']){
  const a=sample(cand,'Front',mode,message);
  assert(!a.error,JSON.stringify(a));assert(a.bounds.every(x=>x.w===96&&x.h===16));assert(a.signature&&!a.confirm); assert(a.bounds[0].ink>=12,JSON.stringify({message,mode,bounds:a.bounds}));
  assert.equal(a.kind,mode===1&&message==='BIG RED'?'image':'animation');console.log(mode,message,a.plan,a.bounds[0].ink);count++;
 }
 const a=sample(cand,'Front',mode,'','','','front');assert(a.bounds[0].ink>=12);assert.equal(a.kind,'animation');count++;
 const c=sample(cand,'Front',mode,'BRC','Uber','CHRISTOPHER');assert(c.bounds[0].ink>=12);assert.equal(c.kind,'animation');count++;
}
const up=sample(cand,'Front',4,'BIG RED'),down=sample(cand,'Front',5,'BIG RED');assert.notDeepEqual(up.frames,down.frames);count++;
for(const [target,mode,preset] of [['Front',6,'front'],['Front',2,'front'],['Front',3,'front'],['Large rear',2,'newyear'],['Large rear',2,'holiday'],['Small rear',1,'front']]){
 assert.deepEqual(sample(orig,target,mode,'','','',preset),sample(cand,target,mode,'','','',preset));count++;
}
for(const c of [orig,cand])vm.runInContext("$('art').value='newyear';$('artPlayback').value='anim';$('artDelay').value='1200';$('artPreview').onclick()",c);
assert.equal(vm.runInContext('JSON.stringify(prepared.frames.map(x=>Array.from(x)))',orig),vm.runInContext('JSON.stringify(prepared.frames.map(x=>Array.from(x)))',cand));count++;
assert(sample(cand,'Front',4,'ABCD '.repeat(50)).error);count++;
console.log('PASS',count,'native Canvas + controller VM checks; no BLE hardware');
