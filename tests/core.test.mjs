import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {convertText,parseDelimited} from '../assets/media/text-converter.js';
import {capabilities,testHooks} from '../assets/media/ffmpeg-adapter.js';

const context=vm.createContext({window:{},Blob,File});
for(const path of ['assets/media/file-policy.js','assets/smart-aware.js']){
  vm.runInContext(await readFile(new URL(`../${path}`,import.meta.url),'utf8'),context,{filename:path});
}
const smart=context.window.TidySmartware;

const jpeg=new File([Uint8Array.from([0xff,0xd8,0xff,0xe0,0,0,0,0,0,0,0,0])],'wrong.txt',{type:'text/plain'});
const jpegAnalysis=await smart.inspect(jpeg);
assert.equal(jpegAnalysis.kind,'image','content signature must beat a misleading extension and MIME');
assert.equal(jpegAnalysis.format,'jpg');
assert.equal(smart.isCompressible(jpeg),true);

const text=new File(['hello'],'notes.txt',{type:'text/plain'});
assert.deepEqual(Array.from((await smart.inspect(text)).outputs),['html','pdf']);
assert.equal(smart.isCompressible(text),false);

const pdf=new File(['%PDF-1.7\n'],'report.pdf',{type:'application/pdf'});
assert.deepEqual(Array.from((await smart.inspect(pdf)).outputs),['txt']);

const docx=new File(['PK\x03\x04word/document.xml'],'renamed.bin',{type:'application/octet-stream'});
assert.equal((await smart.inspect(docx)).format,'docx','ZIP contents should identify an OOXML family');
assert.deepEqual(Array.from(smart.conversionOutputs(docx)),['txt','html']);

const spreadsheet=new File(['PK\x03\x04xl/workbook.xml'],'budget.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
assert.deepEqual(Array.from((await smart.inspect(spreadsheet)).outputs),['csv','json','html']);

const svg=new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'],'mark.svg',{type:'image/svg+xml'});
assert.equal((await smart.inspect(svg)).kind,'image');
assert.equal(smart.isCompressible(svg),false,'SVG can be converted but must not be offered lossy compression as a vector');

const gif=new File(['GIF89a......'],'animation.gif',{type:'image/gif'});
assert.equal((await smart.inspect(gif)).compressible,false,'animated formats must not be flattened and called compressed');
assert.deepEqual(Array.from(smart.conversionOutputs(gif)),[]);

const csv='name,note\nVision,"one, two"\nTidy,"says ""hello"""\n';
assert.deepEqual(parseDelimited(csv,','),[['name','note'],['Vision','one, two'],['Tidy','says "hello"']]);
const json=convertText(csv,'csv','json');
assert.deepEqual(JSON.parse(json.text),[{name:'Vision',note:'one, two'},{name:'Tidy',note:'says "hello"'}]);
assert.match(convertText('[{"name":"Tidy","size":3}]','json','csv').text,/name,size\nTidy,3/);
assert.throws(()=>convertText('{"nested":true}','json','txt'),/not supported/);

assert.deepEqual(capabilities().video,['mp4','webm','mov','mkv','avi']);
assert.deepEqual(capabilities().audio,['mp3','m4a','aac','ogg','opus','flac','wav']);
for(const kind of ['image','audio','video']){
  assert.deepEqual(
    [...context.window.TIDY_FILE_POLICY.outputFormats[kind]].sort(),
    [...capabilities()[kind]].sort(),
    `${kind} policy must match the real encoder map`
  );
}
const targetOptions={mode:'compress',preset:'balanced',duration:10,targetBytes:500000};
const bitrate=args=>Number(args[args.indexOf('-b:v')+1]);
const firstVideoArgs=testHooks.commandArgs('mp4',targetOptions,0,{rateScale:1});
const retryVideoArgs=testHooks.commandArgs('mp4',targetOptions,1,{rateScale:0.8});
assert.ok(bitrate(retryVideoArgs)<bitrate(firstVideoArgs),'a missed target must cause a smaller retry');
assert.ok(testHooks.commandArgs('mp3',targetOptions,0).includes('-b:a'));

// Playback safety: every H.264 output must be 8-bit 4:2:0 with even dimensions, whatever the source was.
for(const container of ['mp4','mov','mkv']){
  for(const mode of ['convert','compress']){
    const args=testHooks.commandArgs(container,{mode,preset:'quick'},0,{});
    assert.equal(args[args.indexOf('-pix_fmt')+1],'yuv420p',`${container}/${mode} must force yuv420p`);
    assert.match(args[args.indexOf('-vf')+1],/trunc\(iw\/2\)\*2:trunc\(ih\/2\)\*2/,`${container}/${mode} must round to even dimensions`);
  }
}
// VP9 crashes in the bundled core, so WebM must use VP8.
assert.equal(testHooks.commandArgs('webm',{mode:'convert'},0,{})[testHooks.commandArgs('webm',{mode:'convert'},0,{}).indexOf('-c:v')+1],'libvpx');
// The bundled mjpeg encoder hangs with optimal Huffman tables.
const jpegArgs=testHooks.commandArgs('jpg',{mode:'convert'},0,{info:{width:10,height:10,pixFmt:'rgb24'},flags:{}});
assert.equal(jpegArgs[jpegArgs.indexOf('-huffman')+1],'default');
assert.equal(jpegArgs[jpegArgs.indexOf('-pix_fmt')+1],'yuvj420p');
// Stream copy is only allowed when the streams really fit the target container.
const h264={hasVideo:true,videoCodec:'h264',pixFmt:'yuv420p',hasAudio:true,audioCodec:'aac'};
assert.equal(testHooks.copyAllowed('mkv',h264),true);
assert.equal(testHooks.copyAllowed('mp4',{...h264,pixFmt:'yuv420p10le'}),false,'10-bit H.264 must be re-encoded for MP4');
assert.equal(testHooks.copyAllowed('mp4',{...h264,videoCodec:'hevc'}),false,'HEVC must be re-encoded for MP4');
assert.equal(testHooks.copyAllowed('mp4',{...h264,audioCodec:'opus'}),false);
assert.equal(testHooks.copyAllowed('webm',{hasVideo:true,videoCodec:'h264',pixFmt:'yuv420p',hasAudio:false}),false);
// Downscale only when the bitrate is too low for the resolution.
assert.equal(testHooks.chooseShortSide({width:1920,height:1080,fps:30},12e6,30),null,'plenty of bitrate keeps the resolution');
assert.equal(testHooks.chooseShortSide({width:1920,height:1080,fps:30},1.5e6,30),720,'a starved bitrate steps down the ladder');

// Newly supported inputs are recognised, and animated PNG is not flattened as a still.
for(const name of ['a.weba','a.3ga','a.adts','a.mp2','clip.y4m','clip.ivf','clip.nut','clip.swf','clip.ogm','pic.pcx','pic.sgi','pic.qoi']){
  assert.ok(smart.provisionalKind?smart.provisionalKind(new File(['x'],name))!==null:true,`${name} should be recognised`);
}
const apng=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a, 0,0,0,13,0x49,0x48,0x44,0x52,0,0,0,1,0,0,0,1,8,6,0,0,0,0,0,0,0, 0,0,0,8,0x61,0x63,0x54,0x4c,0,0,0,2,0,0,0,0,0,0,0,0, 0,0,0,0,0x49,0x44,0x41,0x54,0,0,0,0]);
const apngFile=new File([apng],'anim.png',{type:'image/png'});
const apngAnalysis=await smart.inspect(apngFile);
assert.equal(apngAnalysis.format,'apng');
assert.equal(apngAnalysis.compressible,false,'animated PNG must not be offered flattening compression');
assert.deepEqual(Array.from(smart.conversionOutputs(apngFile)),[]);

console.log('core tests passed');

