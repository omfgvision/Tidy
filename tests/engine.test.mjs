// Runs the real bundled FFmpeg core under Node. Needs a native `ffmpeg` on PATH only to make the test
// fixtures; it is skipped (not failed) when that is missing.
import './helpers/node-ffmpeg-env.mjs';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

if(spawnSync('ffmpeg',['-version']).status!==0){console.log('engine tests skipped: native ffmpeg not found (used only to build fixtures)');process.exit(0);}
const adapter=await import('../assets/media/ffmpeg-adapter.js');
adapter.testHooks.setStaging('memfs');
const dir=mkdtempSync(join(tmpdir(),'tidy-engine-'));
const make=(name,input,out=[])=>{
  const r=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...input,...out,join(dir,name)]);
  assert.equal(r.status,0,`fixture ${name}: ${r.stderr}`);
  return new File([readFileSync(join(dir,name))],name);
};
const test=(w,h,extra=[])=>['-f','lavfi','-i',`testsrc2=size=${w}x${h}:rate=30`,...extra];
const results=[];
const check=async(label,fn)=>{try{await fn();results.push(`PASS ${label}`);}catch(e){results.push(`FAIL ${label}: ${e.message}`);}};

// PNG variants that used to hang or crash the bundled MJPEG encoder.
const pngs={
  rgb:make('rgb.png',test(640,480),['-frames:v','1']),
  rgba:make('rgba.png',test(320,240),['-frames:v','1','-vf','format=rgba,colorchannelmixer=aa=0.5']),
  palette:make('pal.png',test(200,100),['-frames:v','1','-vf','format=pal8']),
  deep:make('deep.png',test(200,100),['-frames:v','1','-pix_fmt','rgb48be']),
  big:make('big.png',test(5001,3333),['-frames:v','1','-compression_level','1'])
};
for(const [name,file] of Object.entries(pngs)){
  for(const target of ['jpg','webp']){
    await check(`${name}.png -> ${target}`,async()=>{
      const r=await adapter.processMedia(file,target,{mode:'convert'});
      assert.ok(r.size>100);
    });
  }
}
await check('big PNG compress to a target',async()=>{
  const r=await adapter.processMedia(pngs.big,'jpg',{mode:'compress',preset:'balanced',targetBytes:600000});
  assert.ok(r.size<pngs.big.size);
});

// Video that used to produce unplayable MP4 while reporting success.
const clip=(name,pix,codec,vf=[])=>make(name,[...test(640,360),'-t','2'],['-vf',[...vf,`format=${pix}`].join(','),'-c:v',codec]);
const sources={
  tenBitHevc:clip('hevc10.mp4','yuv420p10le','libx265'),
  fourFourFour:clip('p444.mp4','yuv444p','libx264'),
  oddSize:make('odd.avi',[...test(640,360),'-t','2'],['-vf','scale=639:359','-c:v','mpeg4'])
};
for(const [name,file] of Object.entries(sources)){
  await check(`${name} -> mp4 is playable 8-bit 4:2:0`,async()=>{
    const r=await adapter.processMedia(file,'mp4',{mode:'convert'});
    const info=await adapter.probeMedia(new File([r.blob],'out.mp4'));
    assert.equal(info.pixFmt,'yuv420p');
    assert.equal(info.videoCodec,'h264');
    assert.equal(info.width%2,0);assert.equal(info.height%2,0);
  });
}
await check('compatible streams are re-wrapped, not re-encoded',async()=>{
  const file=clip('h264.mp4','yuv420p','libx264');
  const r=await adapter.processMedia(file,'mkv',{mode:'convert'});
  assert.equal(r.method,'remux');
});
await check('WebM output works (VP8)',async()=>{
  const r=await adapter.processMedia(sources.fourFourFour,'webm',{mode:'convert'});
  const info=await adapter.probeMedia(new File([r.blob],'out.webm'));
  assert.equal(info.videoCodec,'vp8');
});
await check('video compress meets its target',async()=>{
  const r=await adapter.processMedia(clip('c.mp4','yuv420p','libx264'),'mp4',{mode:'compress',preset:'quick',targetBytes:150000,duration:2});
  assert.ok(r.size<=150000,`got ${r.size}`);
});

// Resilience.
await check('watchdog recovers from an encode that never returns',async()=>{
  // A deliberately endless job stands in for the MJPEG hang (which depends on heap state).
  let code=null;
  try{await adapter.testHooks.rawExecForTest('in.bin',new Uint8Array(8),['-y','-f','lavfi','-i','testsrc2=size=1280x720:rate=30','-t','100000','-f','null','-'],{hardMs:4000});}catch(e){code=e.code;}
  assert.equal(code,'stalled');
  assert.equal(adapter.engineInfo().loaded,false);
  assert.ok((await adapter.processMedia(pngs.rgb,'jpg',{mode:'convert'})).size>100);
});
await check('cancel stops a running job and the engine stays usable',async()=>{
  const job={};
  const p=adapter.processMedia(make('long.mp4',[...test(1280,720),'-t','8'],['-c:v','libx264','-preset','ultrafast']),'mp4',{mode:'compress',preset:'smaller',targetBytes:50000,duration:8,job});
  setTimeout(()=>job.cancel(),1500);
  let code=null;try{await p;}catch(e){code=e.code;}
  assert.equal(code,'cancelled');
  assert.ok((await adapter.processMedia(pngs.rgb,'webp',{mode:'convert'})).size>100);
});
await check('overlapping jobs are serialised and all succeed',async()=>{
  const out=await Promise.all([
    adapter.processMedia(pngs.rgb,'jpg',{mode:'convert'}),
    adapter.processMedia(pngs.rgba,'webp',{mode:'convert'}),
    adapter.processMedia(clip('q.mp4','yuv420p','libx264'),'mov',{mode:'convert'})
  ]);
  assert.ok(out.every(r=>r.size>100));
});
await check('corrupt input is rejected rather than reported as success',async()=>{
  await assert.rejects(adapter.processMedia(new File([new Uint8Array(4000).map((_,i)=>i*7)],'junk.mp4'),'mkv',{mode:'convert'}));
});
await check('engine is released on demand',async()=>{
  adapter.releaseEngine('manual');
  assert.equal(adapter.engineInfo().loaded,false);
});

console.log(results.join('\n'));
adapter.releaseEngine('manual');
process.exit(results.some(l=>l.startsWith('FAIL'))?1:0);

