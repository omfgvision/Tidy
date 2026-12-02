import assert from 'node:assert/strict';
import {validateContainerBytes,validateProbe} from '../assets/media/output-validator.js';

const box=(type,payload=new Uint8Array(0))=>{
  const out=new Uint8Array(8+payload.length);
  new DataView(out.buffer).setUint32(0,out.length);
  out.set([...type].map(c=>c.charCodeAt(0)),4);
  out.set(payload,8);
  return out;
};
const concat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;};

const goodMp4=concat(box('ftyp',new Uint8Array(8)),box('mdat',new Uint8Array(100)),box('moov',new Uint8Array(40)));
assert.equal(validateContainerBytes('mp4',goodMp4).ok,true);
assert.equal(validateContainerBytes('mov',goodMp4).ok,true);

// The failure that used to be reported as success: encoder stopped before the index was written.
const noMoov=concat(box('ftyp',new Uint8Array(8)),box('mdat',new Uint8Array(100)));
assert.match(validateContainerBytes('mp4',noMoov).reason,/moov/);
assert.equal(validateContainerBytes('mp4',goodMp4.subarray(0,goodMp4.length-10)).ok,false,'a truncated MP4 must be rejected');
assert.equal(validateContainerBytes('mp4',new Uint8Array(0)).ok,false);

const png=Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,...new Array(30).fill(0),0x49,0x45,0x4e,0x44,0xae,0x42,0x60,0x82]);
assert.equal(validateContainerBytes('png',png).ok,true);
assert.equal(validateContainerBytes('png',png.subarray(0,png.length-12)).ok,false,'PNG without IEND is cut off');
assert.equal(validateContainerBytes('jpg',Uint8Array.from([0xff,0xd8,1,2,3,4,0xff,0xd9])).ok,true);
assert.equal(validateContainerBytes('jpg',Uint8Array.from([0xff,0xd8,1,2,3,4,5,6])).ok,false);
const riff=(form,declared,total)=>{const b=new Uint8Array(total);b.set([...'RIFF'].map(c=>c.charCodeAt(0)),0);new DataView(b.buffer).setUint32(4,declared,true);b.set([...form].map(c=>c.charCodeAt(0)),8);return b;};
assert.equal(validateContainerBytes('webp',riff('WEBP',92,100)).ok,true);
assert.equal(validateContainerBytes('webp',riff('WEBP',500,100)).ok,false);
assert.equal(validateContainerBytes('avi',riff('AVI ',500,100)).ok,false);
const mkv=new Uint8Array(80);mkv.set([0x1a,0x45,0xdf,0xa3],0);mkv.set([0x18,0x53,0x80,0x67],20);
assert.equal(validateContainerBytes('webm',mkv).ok,true);
assert.equal(validateContainerBytes('mkv',new Uint8Array(80)).ok,false);

// Probe checks: this is what catches "plays nowhere" H.264.
const base={hasVideo:true,hasAudio:true,videoCodec:'h264',pixFmt:'yuv420p',width:1280,height:720,duration:10};
assert.equal(validateProbe('mp4',base,{kind:'video',hasAudio:true,duration:10}).ok,true);
assert.match(validateProbe('mp4',{...base,pixFmt:'yuv420p10le'},{kind:'video',duration:10}).reason,/pixel format/);
assert.match(validateProbe('mp4',{...base,pixFmt:'yuv444p'},{kind:'video',duration:10}).reason,/pixel format/);
assert.match(validateProbe('mp4',{...base,width:1279},{kind:'video',duration:10}).reason,/odd/);
assert.match(validateProbe('mp4',{...base,hasAudio:false},{kind:'video',hasAudio:true,duration:10}).reason,/audio/);
assert.match(validateProbe('mp4',{...base,duration:2},{kind:'video',duration:10}).reason,/long/);
assert.equal(validateProbe('mkv',{...base,pixFmt:'yuv420p10le'},{kind:'video',copied:true,duration:10}).ok,true,'a stream copy keeps the source format');
assert.equal(validateProbe('jpg',{width:10,height:10},{kind:'image',width:10,height:10}).ok,true);
assert.equal(validateProbe('jpg',{width:5,height:5},{kind:'image',width:10,height:10}).ok,false);
assert.equal(validateProbe('mp3',{hasAudio:false},{kind:'audio'}).ok,false);
assert.equal(validateProbe('mp4',null,{kind:'video'}).ok,false);

console.log('output validator tests passed');

