/* Tidy audio editor and top-button preferences.
   The editor only opens on a computer with a landscape monitor. On phones, tablets and
   small or portrait windows it stays off and a short message explains why. */
(()=>{
const $=s=>document.querySelector(s), root=document.documentElement;
const toastEl=$('#completionToast'); let tt;
const say=m=>{toastEl.textContent=m;toastEl.classList.add('show');clearTimeout(tt);tt=setTimeout(()=>toastEl.classList.remove('show'),3200)};
const broom=`<svg class="mascot" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M64 8 L54 62" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>
      <path d="M54 62 C50 58 34 58 30 66 C41 64 47 68 49 74 C52 68 58 66 66 68 C72 70 76 66 84 68 C78 60 68 58 62 62 C58 65 57 60 54 62Z" fill="currentColor"/>
      <g transform="translate(0,4)">
        <path d="M22 74 C18 96 26 108 40 112 C60 118 78 110 84 96 C88 86 82 78 70 78 C50 74 32 66 22 74Z" fill="currentColor" opacity=".12" stroke="currentColor" stroke-width="6"/>
        <path d="M30 92 L28 108 M42 96 L41 112 M55 97 L56 113 M68 94 L71 109" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/>
      </g>
      <circle cx="52" cy="80" r="3.6" fill="currentColor"/>
      <circle cx="66" cy="79" r="3.6" fill="currentColor"/>
      <path d="M55 89 Q60 93 65 89" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    </svg>`, mop=`<svg class="mascot" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M62 8 L57 65" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>
      <path d="M44 61 C39 55 28 57 25 65 C35 63 42 69 43 76 C47 69 53 67 61 69 C68 71 75 68 84 70 C78 61 66 58 58 63 C52 66 49 64 44 61Z" fill="currentColor"/>
      <path d="M26 73 C20 81 22 98 35 107 C48 117 70 116 83 105 C92 97 91 85 80 79 C64 70 42 68 26 73Z" fill="currentColor" opacity=".12" stroke="currentColor" stroke-width="6"/>
      <path d="M31 91 Q54 84 80 92 M31 99 Q56 91 80 99 M38 106 Q57 99 75 105" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <circle cx="49" cy="82" r="3.6" fill="currentColor"/>
      <circle cx="65" cy="82" r="3.6" fill="currentColor"/>
      <path d="M53 92 Q58 96 63 92" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
    </svg>`;
const mascot=()=>root.dataset.theme==='dark'?mop:broom;
const paintMascots=()=>document.querySelectorAll('.edMascot').forEach(e=>e.innerHTML=mascot());
paintMascots();
/* app.js owns the theme switch. When it changes, repaint the editor to match. */
new MutationObserver(()=>{paintMascots();draw()}).observe(root,{attributes:true,attributeFilter:['data-theme']});
const sp=$('#settingsPop'),sb=$('#settingsBtn');
const setOpen=o=>{sp.classList.toggle('show',o);sp.setAttribute('aria-hidden',!o);sb.setAttribute('aria-expanded',o)};
/* preferences: which top buttons show, saved on this device only */
let hid=[];try{const v=JSON.parse(localStorage.getItem('tidy-hidden'));if(Array.isArray(v))hid=v}catch(e){}
const prefs=[...document.querySelectorAll('[data-pref]')];
function applyPrefs(){prefs.forEach(c=>{const id=c.dataset.pref,h=hid.includes(id);c.checked=h;$('#'+id).classList.toggle('pref-hidden',h);$('[data-open="'+id+'"]').hidden=!h;
 if(id==='modeBtn'){const no=!editorFits();$('#modeBtn').classList.toggle('no-fit',no);c.closest('.pref-row').classList.toggle('unavailable',no);c.setAttribute('aria-disabled',no);if(no){c.checked=true;$('[data-open="modeBtn"]').hidden=true}}})}
/* The editor needs a computer with a mouse and a large landscape screen and window.
   Once it fails it stays off until the page is reloaded, so resizing cannot switch it back on. */
function isPC(){const ua=navigator.userAgent,handheld=/iPhone|iPad|iPod|Android|Mobi/i.test(ua)||(navigator.userAgentData&&navigator.userAgentData.mobile)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1);
 return !handheld&&matchMedia('(hover:hover) and (pointer:fine)').matches}
function editorFits(){if(window.tidyFit===false)return false;if(!innerWidth||!innerHeight)return false;
 return window.tidyFit=isPC()&&screen.width>=900&&screen.width>screen.height&&innerWidth>=900&&innerHeight>=500&&innerWidth>innerHeight}
prefs.forEach(c=>c.onchange=()=>{hid=hid.filter(i=>i!==c.dataset.pref);if(c.checked)hid.push(c.dataset.pref);try{localStorage.setItem('tidy-hidden',JSON.stringify(hid))}catch(e){}applyPrefs()});
document.querySelectorAll('[data-open]').forEach(b=>b.onclick=e=>{e.stopPropagation();setOpen(false);$('#'+b.dataset.open).click()});
applyPrefs();
/* ---------- editor mode and the landscape monitor check ---------- */
const AUDIO=/\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|aiff?|wma)$/i;
const isAudio=f=>(f.type||'').startsWith('audio/')||AUDIO.test(f.name);
const mode=$('#modeBtn');
function setMode(ed){
 if(ed&&!editorFits()){needScreen();return}
 document.body.classList.toggle('editing',ed);
 mode.textContent=ed?'Back to compressor':'Switch to editor';
 if(ed)draw();
}
const nf=document.createElement('div');nf.className='fit-pop';nf.hidden=true;
nf.innerHTML='<div class="fit-card" role="alertdialog" aria-modal="true" aria-labelledby="fitTitle" aria-describedby="fitText"><p id="fitTitle"></p><span id="fitText"></span><button type="button">OK</button></div>';
document.body.appendChild(nf);
function needScreen(){const pc=isPC();setOpen(false);
 $('#fitTitle').textContent=pc?'You need a landscape monitor':'The editor is PC only';
 $('#fitText').textContent=pc?'On one already? Make the window full size, then reload.':'It needs a PC with a landscape monitor for now.';
 nf.hidden=false;nf.querySelector('button').focus()}
nf.onclick=e=>{e.stopPropagation();if(e.target===nf||e.target.tagName==='BUTTON')nf.hidden=true};
document.addEventListener('keydown',e=>{if(e.key==='Escape')nf.hidden=true});
$('[data-pref="modeBtn"]').closest('.pref-row').addEventListener('click',e=>{if(editorFits())return;e.preventDefault();e.stopPropagation();needScreen()});
addEventListener('resize',()=>{if(!editorFits()&&document.body.classList.contains('editing')){const p=$('#edPlay');if(p.dataset.s==='1')p.click();setMode(false);needScreen()}applyPrefs()});
mode.onclick=()=>{setMode(!document.body.classList.contains('editing'))};
function hookDrop(zone,input,btn,fn){
 zone.onclick=()=>input.click();btn.onclick=e=>{e.stopPropagation();input.click()};
 zone.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();input.click()}};
 ['dragenter','dragover'].forEach(v=>zone.addEventListener(v,e=>{e.preventDefault();zone.classList.add('over')}));
 ['dragleave','drop'].forEach(v=>zone.addEventListener(v,e=>{e.preventDefault();zone.classList.remove('over')}));
 zone.addEventListener('drop',e=>{const f=e.dataTransfer.files[0];if(f)fn(f)});
 input.onchange=()=>{const f=input.files[0];input.value='';if(f)fn(f)};
}
hookDrop($('#edDrop'),$('#edFile'),$('#edChoose'),f=>{if(!editorFits()){needScreen();return}if(isAudio(f))load(f);else say('Only audio files open in the editor.')});
/* ---------- audio editor (trim, fades, volume, equalizer, save as) ---------- */
const AC=window.AudioContext||window.webkitAudioContext;let ctx;const actx=()=>ctx||(ctx=new AC());
const FADE=2,BANDS=[60,310,1000,3000,12000],BLAB=['60','310','1k','3k','12k'];
const PRESETS={Default:[0,0,0,0,0],Voice:[-4,-1,1,3,1],Bass:[6,3,0,0,0],Treble:[0,0,0,3,6]};
const FORMATS=[['mp3','Works everywhere'],['m4a','AAC'],['m4r','iPhone ringtone'],['flac','Lossless'],['wav','Uncompressed']];
/* ---------- encoders: everything runs in the browser ---------- */
const clip16=v=>{v=Math.max(-1,Math.min(1,v));return v<0?v*32768|0:v*32767|0};
function flacBlob(buf){
 const ch=Math.min(buf.numberOfChannels,8),n=buf.length,rate=buf.sampleRate,BS=4096,pcm=[];
 for(let c=0;c<ch;c++){const d=buf.getChannelData(c),a=new Int32Array(n);for(let i=0;i<n;i++)a[i]=clip16(d[i]);pcm.push(a)}
 const crc8=u=>{let c=0;for(const b of u){c^=b;for(let i=0;i<8;i++)c=c&128?((c<<1)^7)&255:(c<<1)&255}return c};
 const T16=new Uint16Array(256);for(let i=0;i<256;i++){let c=i<<8;for(let j=0;j<8;j++)c=c&32768?((c<<1)^0x8005)&65535:(c<<1)&65535;T16[i]=c}
 const crc16=u=>{let c=0;for(const b of u)c=((c<<8)&65535)^T16[(c>>8)^b];return c};
 const parts=[];
 const si=new Uint8Array(42),dv=new DataView(si.buffer);si.set([102,76,97,67,128,0,0,34]);
 dv.setUint16(8,Math.max(16,Math.min(BS,n)));dv.setUint16(10,BS);
 const hi=Math.floor(n/4294967296),lo=n>>>0;
 dv.setUint32(18,((rate<<12)|((ch-1)<<9)|(15<<4)|hi)>>>0);dv.setUint32(22,lo);
 parts.push(si);
 let frame=0;
 for(let s=0;s<n;s+=BS,frame++){
  const bs=Math.min(BS,n-s),B=[];let cur=0,cn=0;
  const put=(v,k)=>{while(k>0){const t=Math.min(k,8-cn),sh=k-t;cur=(cur<<t)|(Math.floor(v/2**sh)%(2**t));cn+=t;k-=t;v%=2**sh;if(cn===8){B.push(cur);cur=0;cn=0}}};
  const hdr=[255,248,bs===BS?0xC9:0x79,0];hdr[3]=((ch-1)<<4)|8;
  hdr[2]=(bs===BS?0xC0:0x70)|0;
  /* utf8-style frame number */
  if(frame<128)hdr.push(frame);else{let v=frame,len=v<2048?2:v<65536?3:v<2097152?4:5;const by=[];for(let i=0;i<len-1;i++){by.unshift(0x80|(v&63));v=Math.floor(v/64)}by.unshift(((0xFF00>>len)&255)|v);hdr.push(...by)}
  if(bs!==BS){hdr.push((bs-1)>>8,(bs-1)&255)}
  hdr.push(crc8(hdr));B.push(...hdr);
  for(let c=0;c<ch;c++){
   const x=pcm[c].subarray(s,s+bs);let bestP=0,bestSum=Infinity;
   for(let p=0;p<=Math.min(4,bs-1);p++){let sum=0;for(let i=p;i<bs;i++){sum+=Math.abs(res(x,i,p))}if(sum<bestSum){bestSum=sum;bestP=p}}
   const p=bestP,r=new Int32Array(bs-p);let tot=0;
   for(let i=p;i<bs;i++){const v=res(x,i,p);r[i-p]=v;tot+=v<0?-2*v-1:2*v}
   const mean=r.length?tot/r.length:0;let k=mean>1?Math.min(14,Math.max(0,Math.floor(Math.log2(mean)))):0;
   put(0,1);put(8+p,6);put(0,1);for(let i=0;i<p;i++)put(x[i]&0xFFFF,16);
   put(0,2);put(0,4);put(k,4);
   for(let i=0;i<r.length;i++){const u=r[i]<0?-2*r[i]-1:2*r[i],q=Math.floor(u/2**k);for(let z=q;z>0;){const t=Math.min(z,24);put(0,t);z-=t}put(1,1);if(k)put(u%2**k,k)}
  }
  if(cn)put(0,8-cn);
  const u=Uint8Array.from(B),c16=crc16(u),f=new Uint8Array(u.length+2);f.set(u);f[u.length]=c16>>8;f[u.length+1]=c16&255;parts.push(f);
 }
 return new Blob(parts,{type:'audio/flac'})}
function res(x,i,p){switch(p){case 0:return x[i];case 1:return x[i]-x[i-1];case 2:return x[i]-2*x[i-1]+x[i-2];case 3:return x[i]-3*x[i-1]+3*x[i-2]-x[i-3];default:return x[i]-4*x[i-1]+6*x[i-2]-4*x[i-3]+x[i-4]}}
/* MP4 / M4A muxer: frames = raw AAC access units, asc = AudioSpecificConfig */
function m4aBlob(frames,asc,rate,ch,brand){
 const u32=v=>[v>>>24&255,v>>>16&255,v>>>8&255,v&255],str=s=>[...s].map(c=>c.charCodeAt(0));
 const box=(t,...c)=>{const b=[].concat(...c);return[...u32(b.length+8),...str(t),...b]};
 const full=(t,v,...c)=>box(t,[0,0,0,v],...c);
 const total=frames.reduce((a,f)=>a+f.length,0),count=frames.length,dur=count*1024;
 const ftyp=box('ftyp',str(brand),u32(0),str(brand),str('mp42'),str('isom'));
 const esds=full('esds',0,[3,25+asc.length,0,0,0,4,17+asc.length,64,21,0,0,0,0,0,0,0,0,0,0,0,0,5,asc.length],asc,[6,1,2]);
 const mp4a=box('mp4a',[0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,ch,0,16,0,0,0,0],u32(rate*65536>>>0),esds);
 const mk=(mdatOff)=>{
  const stbl=box('stbl',full('stsd',0,u32(1),mp4a),full('stts',0,u32(1),u32(count),u32(1024)),full('stsc',0,u32(1),u32(1),u32(count),u32(1)),
   full('stsz',0,u32(0),u32(count),...frames.map(f=>u32(f.length))),full('stco',0,u32(1),u32(mdatOff)));
  const minf=box('minf',full('smhd',0,[0,0,0,0]),box('dinf',full('dref',0,u32(1),full('url ',1,[]))),stbl);
  const mdia=box('mdia',full('mdhd',0,u32(0),u32(0),u32(rate),u32(dur),[0x55,0xC4,0,0]),full('hdlr',0,u32(0),str('soun'),u32(0),u32(0),u32(0),[0]),minf);
  const secs=dur;const mvDur=Math.round(dur/rate*1000);
  const tkhd=full('tkhd',3,u32(0),u32(0),u32(1),u32(0),u32(mvDur),u32(0),u32(0),[0,0,0,0,1,0,0,0],[0,0,0,0],[0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0x40,0,0,0],u32(0),u32(0));
  const mvhd=full('mvhd',0,u32(0),u32(0),u32(1000),u32(mvDur),[0,1,0,0,1,0,0,0,0,0,0,0,0,0,0,0],[0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0x40,0,0,0],new Array(24).fill(0),u32(2));
  return box('moov',mvhd,box('trak',tkhd,mdia))};
 const moovLen=mk(0).length,off=ftyp.length+moovLen+8;
 return new Blob([Uint8Array.from(ftyp),Uint8Array.from(mk(off)),Uint8Array.from([...u32(total+8),...str('mdat')]),...frames],{type:'audio/mp4'})}
async function aacBlob(b,brand){
 if(!window.AudioEncoder)throw new Error('noaac');
 const ch=Math.min(b.numberOfChannels,2),rate=b.sampleRate,cfg={codec:'mp4a.40.2',sampleRate:rate,numberOfChannels:ch,bitrate:192000};
 const ok=await AudioEncoder.isConfigSupported(cfg);if(!ok.supported)throw new Error('noaac');
 const frames=[];let asc=null,err=null;
 const enc=new AudioEncoder({output:(c,m)=>{if(m&&m.decoderConfig&&m.decoderConfig.description)asc=new Uint8Array(m.decoderConfig.description.buffer||m.decoderConfig.description);const u=new Uint8Array(c.byteLength);c.copyTo(u);frames.push(u)},error:e=>{err=e}});
 enc.configure(cfg);
 const N=4096,pl=[];for(let c=0;c<ch;c++)pl.push(b.getChannelData(c));
 for(let s=0;s<b.length;s+=N){const n=Math.min(N,b.length-s),d=new Float32Array(n*ch);for(let c=0;c<ch;c++)d.set(pl[c].subarray(s,s+n),c*n);
  enc.encode(new AudioData({format:'f32-planar',sampleRate:rate,numberOfFrames:n,numberOfChannels:ch,timestamp:Math.round(s/rate*1e6),data:d}));
  if(enc.encodeQueueSize>8)await new Promise(r=>setTimeout(r,0))}
 await enc.flush();enc.close();if(err||!asc||!frames.length)throw new Error('noaac');
 return m4aBlob(frames,asc,rate,ch,brand)}
const LAME_URLS=['/assets/vendor/lamejs/lame.min.js','https://cdnjs.cloudflare.com/ajax/libs/lamejs/1.2.1/lame.min.js'];
async function loadLame(){if(window.lamejs)return;for(const u of LAME_URLS){try{await new Promise((ok,no)=>{const s=document.createElement('script');s.src=u;s.onload=ok;s.onerror=no;document.head.appendChild(s)});if(window.lamejs)return}catch(e){}}throw new Error('nomp3')}
async function mp3Blob(b){
 await loadLame();const ch=Math.min(b.numberOfChannels,2),enc=new lamejs.Mp3Encoder(ch,b.sampleRate,192),out=[],N=1152;
 const L=new Int16Array(b.length),R=ch>1?new Int16Array(b.length):null,l=b.getChannelData(0),r=ch>1?b.getChannelData(1):null;
 for(let i=0;i<b.length;i++){L[i]=clip16(l[i]);if(R)R[i]=clip16(r[i])}
 for(let i=0;i<b.length;i+=N){const o=ch>1?enc.encodeBuffer(L.subarray(i,i+N),R.subarray(i,i+N)):enc.encodeBuffer(L.subarray(i,i+N));if(o.length)out.push(new Uint8Array(o));if((i/N)%400===0)await new Promise(r=>setTimeout(r,0))}
 const f=enc.flush();if(f.length)out.push(new Uint8Array(f));return new Blob(out,{type:'audio/mpeg'})}

const ENCODERS={mp3:mp3Blob,m4a:b=>aacBlob(b,'M4A '),m4r:b=>aacBlob(b,'M4A '),flac:async b=>flacBlob(b),wav:async b=>wavBlob(b)};
const I_PLAY='<svg viewBox="0 0 24 24"><path class="f" d="M8.5 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8a1 1 0 0 0-1.5.86z" transform="translate(-1.5 0)"/></svg>',I_PAUSE='<svg viewBox="0 0 24 24"><rect class="f" x="6" y="5" width="4.2" height="14" rx="1.6"/><rect class="f" x="13.8" y="5" width="4.2" height="14" rx="1.6"/></svg>',I_CHECK='<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const E={buf:null,name:'',fmt:'mp3',a:0,b:0,cur:0,fin:false,fout:false,fi:FADE,fo:FADE,vol:0,eq:[0,0,0,0,0],playing:false,src:null,t0:0,from:0,to:0,nodes:null};
const cv=$('#edCanvas'),g=cv.getContext('2d');
const fmt=t=>{t=Math.max(0,t);const m=Math.floor(t/60),s=t-m*60;return m+':'+(s<10?'0':'')+s.toFixed(1)};
const parse=s=>String(s).trim().split(':').reverse().reduce((t,x,i)=>t+(parseFloat(x)||0)*Math.pow(60,i),0);
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const sr=()=>E.buf.sampleRate,dur=()=>E.buf.duration,MINLEN=.1;
const gainOf=()=>Math.max(0,1+E.vol/100);
const fdi=()=>Math.max(.001,Math.min(E.fi||FADE,(E.b-E.a)/2)),fdo=()=>Math.max(.001,Math.min(E.fo||FADE,(E.b-E.a)/2));
const env=t=>Math.min(E.fin?clamp((t-E.a)/fdi(),0,1):1,E.fout?clamp((E.b-t)/fdo(),0,1):1);
/* the saved file starts out in the same format as the file that was opened */
const extFmt=n=>{let x=(n.match(/\.([^.]+)$/)||[])[1];x&&(x=x.toLowerCase());return ({mp3:'mp3',m4a:'m4a',aac:'m4a',mp4:'m4a',m4r:'m4r',flac:'flac',wav:'wav',wave:'wav'})[x]||'mp3'};
async function load(f){
 try{const b=await actx().decodeAudioData(await f.arrayBuffer());
  stopSrc();Object.assign(E,{buf:b,name:f.name,fmt:extFmt(f.name),a:0,b:b.duration,cur:0,fin:false,fout:false,fi:FADE,fo:FADE,vol:0,eq:[0,0,0,0,0],playing:false});
  $('#edDrop').style.display='none';$('#edWork').style.display='block';tab('trim');ui();draw()}
 catch(e){say('Couldn\u2019t read that file. It may be damaged or use a codec this browser can\u2019t decode.')}
}
/* one audio chain, used for both live playback and the saved file */
function wire(c,src,p,a,b){
 const gn=c.createGain(),gp=gn.gain,base=1,now=c.currentTime,di=Math.max(.001,Math.min(E.fi||FADE,(b-a)/2)),d=Math.max(.001,Math.min(E.fo||FADE,(b-a)/2));
 gp.setValueAtTime(base*Math.max(0,env(p)),now);
 if(E.fin&&p<a+di)gp.linearRampToValueAtTime(base,now+(a+di-p));
 if(E.fout){const s=Math.max(p,b-d);if(s>p)gp.setValueAtTime(base,now+(s-p));gp.linearRampToValueAtTime(0,now+(b-p))}
 src.connect(gn);let node=gn;
 const fl=E.eq.map((v,i)=>{const f=c.createBiquadFilter();f.type=i===0?'lowshelf':i===4?'highshelf':'peaking';f.frequency.value=BANDS[i];f.gain.value=v;if(i&&i<4)f.Q.value=1;node.connect(f);node=f;return f});
 const m=c.createGain();m.gain.value=gainOf();node.connect(m);m.connect(c.destination);wire.m=m;return fl}
const pos=()=>E.playing?Math.min(E.from+actx().currentTime-E.t0,E.to):E.cur;
function stopSrc(){if(E.src){const s=E.src;E.src=null;s.onended=null;try{const m=s._m;if(m){const t=actx().currentTime;m.gain.cancelScheduledValues(t);m.gain.setValueAtTime(m.gain.value,t);m.gain.linearRampToValueAtTime(0,t+.012);s.stop(t+.016)}else s.stop()}catch(e){}}}
function play(){
 if(!E.buf)return;stopSrc();const c=actx();if(c.state==='suspended')c.resume();
 let p=E.cur;if(p<E.a||p>=E.b-.02)p=E.a;
 const s=c.createBufferSource();s.buffer=E.buf;E.nodes=wire(c,s,p,E.a,E.b);{const m=wire.m,v=gainOf(),t=c.currentTime;m.gain.setValueAtTime(0,t);m.gain.linearRampToValueAtTime(v,t+.012);s._m=m;E.master=m}s.start(0,p,E.b-p);
 Object.assign(E,{src:s,t0:c.currentTime,from:p,to:E.b,playing:true});
 s.onended=()=>{if(E.src!==s)return;E.src=null;E.playing=false;E.cur=E.a;ui();draw()};
 ui();tick()}
function pause(){if(!E.playing)return;E.cur=pos();stopSrc();E.playing=false;ui();draw()}
const again=()=>{if(E.playing){E.cur=clamp(pos(),E.a,E.b);play()}};
let raf=0;function tick(){cancelAnimationFrame(raf);const f=()=>{if(!E.playing)return;timeText();draw();raf=requestAnimationFrame(f)};f()}
function timeText(){$('#edTime').textContent=fmt(clamp(pos(),E.a,E.b)-E.a)+' / '+fmt(E.b-E.a)}
$('#edPlay').onclick=()=>E.playing?pause():play();
/* tabs */
let following=0;
function measureInd(){const ind=$('#edInd'),sel=document.querySelector('.ed-tabs button[aria-selected=true]');if(!ind||!sel||!sel.offsetWidth)return false;
 ind.style.width=sel.offsetWidth+'px';ind.style.transform='translateX('+sel.offsetLeft+'px)';return true}
function placeInd(instant){const ind=$('#edInd');if(!ind)return;
 if(instant&&!following){ind.classList.add('noanim');measureInd();void ind.offsetWidth;ind.classList.remove('noanim')}else measureInd()}
/* while the clicked tab's label opens, glide the pill by re-measuring each frame so it never trails behind */
function followInd(){const ind=$('#edInd');cancelAnimationFrame(following);ind.classList.add('noanim');const t0=performance.now();
 const f=()=>{measureInd();if(performance.now()-t0<420)following=requestAnimationFrame(f);else{following=0;ind.classList.remove('noanim')}};following=requestAnimationFrame(f)}
{const tabs=document.querySelector('.ed-tabs');let first=true;if(window.ResizeObserver)new ResizeObserver(()=>{placeInd(first);if(tabs.offsetWidth)first=false}).observe(tabs);addEventListener('resize',()=>placeInd(true))}
function tab(n){document.querySelectorAll('.ed-tabs button').forEach(b=>b.setAttribute('aria-selected',b.dataset.tab===n));if(!parseFloat($('#edInd').style.width))placeInd(true);else followInd();
 $('#tool-trim').hidden=n!=='trim';$('#tool-volume').hidden=n!=='volume';$('#tool-eq').hidden=n!=='eq'}
document.querySelectorAll('.ed-tabs button').forEach(b=>b.onclick=()=>tab(b.dataset.tab));
/* trim: start and end boxes, fades */
const setA=t=>{E.a=clamp(t,0,E.b-MINLEN)},setB=t=>{E.b=clamp(t,E.a+MINLEN,dur())};
$('#edStart').onchange=e=>{setA(parse(e.target.value));settle()};
$('#edEnd').onchange=e=>{setB(parse(e.target.value));settle()};
function settle(){E.cur=clamp(E.playing?pos():E.cur,E.a,E.b);ui();draw();again()}
$('#edFin').onclick=()=>{E.fin=!E.fin;if(!E.fin)E.fi=FADE;ui();draw();again()};
$('#edFout').onclick=()=>{E.fout=!E.fout;if(!E.fout)E.fo=FADE;ui();draw();again()};
{let kb=false;addEventListener('keydown',e=>{kb=true;if(e.key==='Escape')document.querySelectorAll('.fw.kb').forEach(w=>{w.classList.remove('kb');w.contains(document.activeElement)&&document.activeElement.blur()})},true);
 addEventListener('pointerdown',e=>{kb=false;document.querySelectorAll('.fw.kb').forEach(w=>{if(!w.contains(e.target))w.classList.remove('kb')})},true);
 document.querySelectorAll('.fw').forEach(w=>{w.addEventListener('focusin',()=>{if(kb)w.classList.add('kb')});w.addEventListener('focusout',()=>w.classList.remove('kb'));
  w.addEventListener('pointerleave',()=>{const a=document.activeElement;if(a&&w.contains(a)&&a.type==='range')a.blur()})})}
for(const[k,on,len]of[['fi','fin','#fiRng'],['fo','fout','#foRng']]){const r=$(len);
 r.oninput=()=>{E[k]=+r.value;E[on]=true;ui();draw()};   /* fade switches on as soon as you move the slider */
 r.onchange=()=>again()}
/* volume */
function applyVol(){const m=E.master;if(!m||!E.playing)return;const c=actx(),t=c.currentTime,v=gainOf();
 try{const g=m.gain;g.cancelScheduledValues(t);g.setValueAtTime(g.value,t);g.setTargetAtTime(v,t,.015);g.setValueAtTime(v,t+.15)}catch(e){m.gain.value=v}}
$('#edVol').oninput=e=>{let v=+e.target.value;if(Math.abs(v)<=3)v=0;E.vol=v;ui();applyVol()};
$('#edVol').ondblclick=()=>{E.vol=0;ui();applyVol()};
/* equalizer */
$('#edPresets').innerHTML=Object.keys(PRESETS).map(k=>'<button type="button" class="tg" data-p="'+k+'" aria-pressed="false">'+k+'</button>').join('');
$('#edEq').innerHTML=BLAB.map((l,i)=>'<label class="eqc"><input type="range" min="-12" max="12" step="1" value="0" data-i="'+i+'" aria-label="'+l+' Hz"><span>'+l+'</span></label>').join('');
document.querySelectorAll('#edPresets button').forEach(b=>b.onclick=()=>{E.eq=PRESETS[b.dataset.p].slice();ui();if(E.nodes&&E.playing){const c=actx(),t=c.currentTime;E.nodes.forEach((n,i)=>{try{n.gain.cancelScheduledValues(t);n.gain.setValueAtTime(n.gain.value,t);n.gain.setTargetAtTime(E.eq[i],t,.02);n.gain.setValueAtTime(E.eq[i],t+.2)}catch(x){n.gain.value=E.eq[i]}})}});
document.querySelectorAll('#edEq input').forEach(r=>r.oninput=()=>{const i=+r.dataset.i;E.eq[i]=+r.value;if(E.nodes&&E.playing){const c=actx(),f=E.nodes[i].gain,t=c.currentTime;try{f.cancelScheduledValues(t);f.setValueAtTime(f.value,t);f.setTargetAtTime(E.eq[i],t,.015);f.setValueAtTime(E.eq[i],t+.15)}catch(x){f.value=E.eq[i]}}ui()});
/* reset */
$('#edReset').onclick=()=>{if(!E.buf)return;stopSrc();Object.assign(E,{a:0,b:dur(),cur:0,fin:false,fout:false,fi:FADE,fo:FADE,vol:0,eq:[0,0,0,0,0],playing:false});ui();draw()};
/* format picker */
const menu=$('#edMenu'),fbtn=$('#edFmt');
menu.innerHTML=FORMATS.map(([k,s])=>'<button type="button" role="option" data-f="'+k+'" aria-selected="false"><span><b>'+k+'</b><small>'+s+'</small></span>'+I_CHECK+'</button>').join('');
function menuOpen(o){if(o){menu.classList.remove('up');menu.hidden=false;const r=menu.getBoundingClientRect();if(!false&&r.bottom>innerHeight-12&&fbtn.getBoundingClientRect().top>r.height+20)menu.classList.add('up')}else menu.hidden=true;fbtn.setAttribute('aria-expanded',o)}
fbtn.onclick=e=>{e.stopPropagation();menuOpen(menu.hidden)};
menu.onclick=e=>{const b=e.target.closest('button');if(!b)return;E.fmt=b.dataset.f;menuOpen(false);ui()};
document.addEventListener('click',e=>{if(!menu.hidden&&!menu.contains(e.target))menuOpen(false)});
/* close: ask first */
const conf=$('#edConfirm');
const askClose=o=>{conf.hidden=!o;if(o)$('#edNo').focus()};
$('#edClose').onclick=()=>askClose(true);
$('#edNo').onclick=()=>askClose(false);
conf.onclick=e=>{if(e.target===conf)askClose(false)};
$('#edYes').onclick=()=>{askClose(false);stopSrc();E.playing=false;E.buf=null;$('#edWork').style.display='none';$('#edDrop').style.display=''};
document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(!conf.hidden)askClose(false);else if(!menu.hidden)menuOpen(false)});
/* save in the chosen format */
$('#edSave').onclick=async()=>{if(!E.buf)return;const btn=$('#edSave');btn.disabled=true;btn.textContent='Saving...';
 try{const ch=E.buf.numberOfChannels,mp3ok=[8000,11025,12000,16000,22050,24000,32000,44100,48000],rate=(E.fmt==='mp3'&&!mp3ok.includes(sr()))?44100:sr(),len=Math.max(1,Math.round((E.b-E.a)*rate)),oc=new OfflineAudioContext(ch,len,rate),s=oc.createBufferSource();
  s.buffer=E.buf;wire(oc,s,E.a,E.a,E.b);s.start(0,E.a,E.b-E.a);const out=await oc.startRendering();
  let fmt=E.fmt,blob,note='';
  try{blob=await ENCODERS[fmt](out)}
  catch(err){const next=fmt==='mp3'||fmt==='flac'?'flac':'mp3';
   try{blob=await ENCODERS[next](out);note='This browser couldn\u2019t make '+fmt+', so it saved as '+next+' instead.';fmt=next}
   catch(e2){blob=flacBlob(out);note='Couldn\u2019t make '+fmt+' here, so it saved as flac instead.';fmt='flac'}}
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=E.name.replace(/\.[^.]+$/,'')+' (cut by Tidy).'+fmt;document.body.appendChild(a);a.click();a.remove();
  say(note||'Saved as '+fmt+'.')}
 catch(e){say('Couldn\u2019t save that. Try a shorter selection.')}
 btn.disabled=false;btn.textContent='Save'};
function wavBlob(b){const n=b.length,c=b.numberOfChannels,o=new DataView(new ArrayBuffer(44+n*c*2));
 const w=(p,s)=>[...s].forEach((ch,i)=>o.setUint8(p+i,ch.charCodeAt(0)));w(0,'RIFF');o.setUint32(4,36+n*c*2,true);w(8,'WAVEfmt ');o.setUint32(16,16,true);o.setUint16(20,1,true);o.setUint16(22,c,true);o.setUint32(24,b.sampleRate,true);o.setUint32(28,b.sampleRate*c*2,true);o.setUint16(32,c*2,true);o.setUint16(34,16,true);w(36,'data');o.setUint32(40,n*c*2,true);
 const d=[];for(let i=0;i<c;i++)d.push(b.getChannelData(i));let k=44;for(let i=0;i<n;i++)for(let j=0;j<c;j++){const v=Math.max(-1,Math.min(1,d[j][i]));o.setInt16(k,v<0?v*32768:v*32767,true);k+=2}
 return new Blob([o],{type:'audio/wav'})}
/* waveform: drag the two edges to trim, click anywhere else to move the playhead */
let drag=null;const x2t=e=>{const r=cv.getBoundingClientRect();const rot=false;const x=rot?(e.clientY-r.top):(e.clientX-r.left);const w=rot?r.height:r.width;return clamp(x/w,0,1)*dur()};
const t2x=t=>t/dur()*cv.clientWidth;
cv.addEventListener('pointerdown',e=>{if(!E.buf)return;cv.setPointerCapture(e.pointerId);const x=e.offsetX;
 drag=Math.abs(x-t2x(E.a))<14?'a':Math.abs(x-t2x(E.b))<14?'b':'play';
 if(drag==='play'){E.cur=clamp(x2t(e),E.a,E.b);ui();draw();again()}});
cv.addEventListener('pointermove',e=>{if(!E.buf)return;const x=e.offsetX;
 if(!drag){cv.style.cursor=Math.abs(x-t2x(E.a))<14||Math.abs(x-t2x(E.b))<14?'ew-resize':'pointer';return}
 if(drag==='a')setA(x2t(e));else if(drag==='b')setB(x2t(e));else{E.cur=clamp(x2t(e),E.a,E.b)}
 ui();draw()});
cv.addEventListener('pointerup',()=>{if(!drag)return;const d=drag;drag=null;if(d!=='play')settle()});
document.addEventListener('keydown',e=>{if(!document.body.classList.contains('editing')||!E.buf||!conf.hidden)return;
 const tg=e.target.tagName;if(tg==='INPUT'||tg==='BUTTON'||tg==='SELECT'||tg==='TEXTAREA')return;
 if(e.key===' '){e.preventDefault();E.playing?pause():play()}});
/* keep every control in step with the state */
function ui(){if(!E.buf)return;
 $('#edName').textContent=E.name;{const pb=$('#edPlay'),st=E.playing?'1':'0';if(pb.dataset.s!==st){pb.dataset.s=st;pb.innerHTML=E.playing?I_PAUSE:I_PLAY;pb.classList.remove('pop');void pb.offsetWidth;pb.classList.add('pop')}}$('#edPlay').setAttribute('aria-label',E.playing?'Pause':'Play');
 const st=$('#edStart'),en=$('#edEnd');if(document.activeElement!==st)st.value=fmt(E.a);if(document.activeElement!==en)en.value=fmt(E.b);
 const fl=v=>(Math.round(v*10)/10)+' sec';$('#fiRng').value=E.fi;$('#foRng').value=E.fo;$('#fiLbl').textContent='Fade in '+fl(E.fi);$('#foLbl').textContent='Fade out '+fl(E.fo);
 $('#edFin').setAttribute('aria-pressed',E.fin);$('#edFout').setAttribute('aria-pressed',E.fout);
 $('#edVol').value=E.vol;$('#edVs').style.setProperty('--p',(E.vol+100)/300);$('#edVolOut').textContent=(E.vol>0?'+':E.vol<0?'\u2212':'')+Math.abs(E.vol)+'%';
 {const mod={trim:E.a>.001||E.b<dur()-.001||E.fin||E.fout,volume:E.vol!==0,eq:E.eq.some(v=>v!==0)};document.querySelectorAll('.ed-tabs button').forEach(b=>b.dataset.mod=!!mod[b.dataset.tab])}
 document.querySelectorAll('#edEq input').forEach(r=>r.value=E.eq[+r.dataset.i]);
 document.querySelectorAll('#edPresets button').forEach(b=>b.setAttribute('aria-pressed',PRESETS[b.dataset.p].every((v,i)=>v===E.eq[i])));
 $('#edFmtName').textContent=E.fmt;menu.querySelectorAll('button').forEach(b=>b.setAttribute('aria-selected',b.dataset.f===E.fmt));
 timeText()}
function draw(){if(!E.buf||!document.body.classList.contains('editing'))return;
 const d=devicePixelRatio||1,W=cv.clientWidth,H=cv.clientHeight;if(!W)return;
 if(cv.width!==Math.round(W*d)||cv.height!==Math.round(H*d)){cv.width=Math.round(W*d);cv.height=Math.round(H*d)}
 g.setTransform(d,0,0,d,0,0);const th=root.dataset.theme||'light';if(draw.th!==th){const cs=getComputedStyle(root);draw.C={ink:cs.getPropertyValue('--ink').trim(),line:cs.getPropertyValue('--line').trim(),red:cs.getPropertyValue('--red').trim()};draw.th=th}
 const ink=draw.C.ink,line=draw.C.line,red=draw.C.red;
 g.clearRect(0,0,W,H);const mid=H/2,amp=H/2-12,x1=t2x(E.a),x2=t2x(E.b);
 g.fillStyle=line;g.globalAlpha=.35;g.fillRect(x1,0,x2-x1,H);g.globalAlpha=1;
 g.fillStyle=line;g.fillRect(0,Math.round(mid),W,1);
 const ch=[];for(let i=0;i<E.buf.numberOfChannels;i++)ch.push(E.buf.getChannelData(i));
 const spp=dur()*sr()/W;g.fillStyle=ink;
 if(draw.k!==E.buf||draw.w!==W){const PL=new Float32Array(W),PH=new Float32Array(W);
  for(let x=0;x<W;x++){const i0=Math.floor(x*spp),i1=Math.min(E.buf.length,Math.ceil((x+1)*spp+1)),sk=Math.max(1,Math.floor((i1-i0)/40));let lo=0,hi=0;
   for(const c of ch)for(let i=i0;i<i1;i+=sk){const v=c[i];if(v<lo)lo=v;if(v>hi)hi=v}PL[x]=lo;PH[x]=hi}
  draw.k=E.buf;draw.w=W;draw.PL=PL;draw.PH=PH}
 for(let x=0;x<W;x++){const lo=draw.PL[x],hi=draw.PH[x];
  const inside=x>=x1&&x<=x2,k=inside?env(x/W*dur()):1;g.globalAlpha=inside?1:.22;
  g.fillRect(x,mid-hi*amp*k,1,Math.max(1,(hi-lo)*amp*k))}
 g.globalAlpha=1;g.fillStyle=red;g.fillRect(x1,0,5,H);g.fillRect(x2-5,0,5,H);
 const px=t2x(E.playing?pos():E.cur);g.fillStyle=ink;g.fillRect(Math.round(px)-1,0,2,H)}
addEventListener('resize',draw);
})();

