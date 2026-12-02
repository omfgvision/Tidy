/*
 * Tidy's self-hosted local media engine.
 *
 * FFmpeg and its WebAssembly core are served with Tidy. User-selected bytes
 * are written only to FFmpeg's in-browser virtual filesystem and are never
 * uploaded by this module.
 *
 * Reliability notes (see DEV-NOTES/conversion-engine.md):
 *  - Jobs run one at a time on the single FFmpeg instance.
 *  - A watchdog restarts the engine if it stops responding, then retries once
 *    with conservative settings.
 *  - Every result is checked (container structure + ffprobe) before it is
 *    handed back, so a broken file is never reported as a success.
 *  - Video is always written as 8-bit 4:2:0 with even dimensions so MP4/MOV
 *    play everywhere; compatible conversions are remuxed (stream copy).
 *  - The engine is released after a short idle period (and immediately after
 *    very large jobs) so its memory is returned to the browser.
 */
import {FFmpeg} from '../vendor/ffmpeg/index.js';
import {validateContainerBytes, validateProbe} from './output-validator.js';

const CORE_URL = new URL('../vendor/ffmpeg-core/ffmpeg-core.js', import.meta.url).href;
const WASM_PART_URLS = Object.freeze([
  new URL('../vendor/ffmpeg-core/chunks/ffmpeg-core.wasm.part-00.bin', import.meta.url).href,
  new URL('../vendor/ffmpeg-core/chunks/ffmpeg-core.wasm.part-01.bin', import.meta.url).href,
  new URL('../vendor/ffmpeg-core/chunks/ffmpeg-core.wasm.part-02.bin', import.meta.url).href
]);

// NOTE: the bundled core's libvpx-vp9 encoder crashes ("memory access out of
// bounds") at every resolution, so WebM uses VP8 + Opus, which works and plays
// in every browser.
const VIDEO = Object.freeze({
  mp4:  {video:'libx264', audio:'aac',        mime:'video/mp4'},
  webm: {video:'libvpx',  audio:'libopus',    mime:'video/webm'},
  mov:  {video:'libx264', audio:'aac',        mime:'video/quicktime'},
  mkv:  {video:'libx264', audio:'aac',        mime:'video/x-matroska'},
  avi:  {video:'mpeg4',   audio:'libmp3lame', mime:'video/x-msvideo'}
});

const AUDIO = Object.freeze({
  mp3:  {codec:'libmp3lame', mime:'audio/mpeg', lossy:true},
  m4a:  {codec:'aac',         mime:'audio/mp4',  lossy:true},
  aac:  {codec:'aac',         mime:'audio/aac',  lossy:true},
  ogg:  {codec:'libvorbis',   mime:'audio/ogg',  lossy:true},
  opus: {codec:'libopus',     mime:'audio/ogg',  lossy:true},
  flac: {codec:'flac',        mime:'audio/flac', lossy:false},
  wav:  {codec:'pcm_s16le',   mime:'audio/wav',  lossy:false}
});

const IMAGE = Object.freeze({
  jpg:  {codec:'mjpeg',      mime:'image/jpeg'},
  jpeg: {codec:'mjpeg',      mime:'image/jpeg'},
  png:  {codec:'png',        mime:'image/png'},
  webp: {codec:'libwebp',    mime:'image/webp'}
});

// Streams that can be copied into a container without re-encoding.
const COPY_RULES = Object.freeze({
  mp4:  {video:['h264'], audio:['aac','mp3'], pix:/^yuvj?420p$/},
  mov:  {video:['h264'], audio:['aac'],       pix:/^yuvj?420p$/},
  mkv:  {video:['h264','hevc','vp8','vp9','mpeg4','mpeg2video','theora'], audio:['aac','mp3','opus','vorbis','flac','ac3','eac3','pcm_s16le']},
  webm: {video:['vp8','vp9','av1'], audio:['opus','vorbis']},
  avi:  {video:['mpeg4','msmpeg4v3','mjpeg'], audio:['mp3','ac3','pcm_s16le']}
});

const IDLE_RELEASE_MS = 45000;
const BIG_JOB_BYTES = 256 * 1024 * 1024;
const WORKERFS_MIN_BYTES = 16 * 1024 * 1024;
const VIDEO_STALL_MS = 150000;

let instance = null;
let instancePromise = null;
let currentJob = null;
let runningJob = null;
let wasmBlobPromise = null;
let idleTimer = null;
let lastActivity = 0;
let queueTail = Promise.resolve();
let pending = 0;
let stagingOverride = null; // 'memfs' | 'workerfs' | null (tests)
const engineStats = {loads: 0, releases: 0, lastRelease: null, lastEngine: null};

/* Plain-language status the UI shows under the job title (job.stage). */
function setStage(job, text){ if(job) job.stage = text; }

const CODEC_NAMES = {h264:'H.264', hevc:'HEVC (H.265)', vp8:'VP8', vp9:'VP9', av1:'AV1', mpeg4:'MPEG-4', msmpeg4v3:'MPEG-4', mpeg2video:'MPEG-2',
  mjpeg:'Motion JPEG', theora:'Theora', wmv1:'Windows Media', wmv2:'Windows Media', wmv3:'Windows Media', flv1:'Flash video', h263:'H.263',
  dvvideo:'DV', rawvideo:'uncompressed', aac:'AAC', mp3:'MP3', opus:'Opus', vorbis:'Vorbis', flac:'FLAC', ac3:'AC-3', pcm_s16le:'PCM'};
const codecName = name => CODEC_NAMES[name] || String(name || '').toUpperCase();

function describeFound(info, mediaType){
  if(!info) return 'Couldn\u2019t read the details, so using safe settings';
  const bits = [];
  if(info.hasVideo){
    const depth = /10|12/.test(info.pixFmt || '') ? ' 10-bit' : '';
    const size = info.width && info.height ? `${info.width}\u00d7${info.height}` : '';
    bits.push(`${codecName(info.videoCodec)}${depth} video${size ? ' ' + size : ''}`);
  }
  if(info.hasAudio) bits.push(`${codecName(info.audioCodec)} audio`);
  if(!bits.length) bits.push(mediaType === 'image' ? 'an image' : 'media');
  return `Found ${bits.join(' + ')}`;
}

function makeError(code, message){
  const error = new Error(message);
  error.code = code;
  return error;
}
const isCancel = (error, job) => !!(job && job.cancelled) || (error && error.code === 'cancelled');

async function getWasmBlob(){
  if(!wasmBlobPromise){
    wasmBlobPromise = Promise.all(WASM_PART_URLS.map(async url => {
      const response = await fetch(url, {cache:'force-cache'});
      if(!response.ok) throw new Error('A local media-engine part could not be loaded.');
      return response.arrayBuffer();
    })).then(parts => new Blob(parts, {type:'application/wasm'})).catch(error => {
      wasmBlobPromise = null;
      throw error;
    });
  }
  return wasmBlobPromise;
}

function cancelIdleTimer(){
  if(idleTimer){ clearTimeout(idleTimer); idleTimer = null; }
}

function scheduleIdleRelease(){
  cancelIdleTimer();
  idleTimer = setTimeout(() => { if(!pending) releaseEngine('idle'); }, IDLE_RELEASE_MS);
}

/* Terminate the worker so the WebAssembly heap (up to 2 GB) is handed back. */
function releaseEngine(reason){
  cancelIdleTimer();
  const ffmpeg = instance;
  instance = null;
  instancePromise = null;
  currentJob = null;
  if(ffmpeg){
    try{ ffmpeg.terminate(); }catch(error){}
    engineStats.releases++;
    engineStats.lastRelease = reason || 'manual';
  }
  if(reason === 'idle' || reason === 'big-job') wasmBlobPromise = null;
}

async function getInstance(){
  cancelIdleTimer();
  if(instance) return instance;
  if(!instancePromise){
    instancePromise = (async() => {
      const ffmpeg = new FFmpeg();
      ffmpeg.on('progress', ({progress}) => {
        lastActivity = performance.now();
        if(!currentJob) return;
        const value = Number(progress);
        if(Number.isFinite(value) && value >= 0 && value <= 1){
          const pass = Number(currentJob.passIndex) || 0;
          const passes = Math.max(1, Number(currentJob.totalPasses) || 1);
          currentJob.progress = Math.min(1, (pass + value) / passes);
        }
      });
      ffmpeg.on('log', () => { lastActivity = performance.now(); });
      const blob = await getWasmBlob();
      const wasmURL = URL.createObjectURL(blob);
      try{
        await ffmpeg.load({coreURL: CORE_URL, wasmURL});
      }finally{
        try{ URL.revokeObjectURL(wasmURL); }catch(error){}
      }
      instance = ffmpeg;
      engineStats.loads++;
      return ffmpeg;
    })().catch(error => {
      instance = null;
      instancePromise = null;
      throw error;
    });
  }
  return instancePromise;
}

function normalizedExtension(value){
  return String(value || '').toLowerCase().replace(/^\./, '');
}

function mediaTypeForOutput(extension){
  if(VIDEO[extension]) return 'video';
  if(AUDIO[extension]) return 'audio';
  if(IMAGE[extension]) return 'image';
  return null;
}

function clamp(value, minimum, maximum){
  return Math.max(minimum, Math.min(maximum, value));
}

/* Run one FFmpeg call with a stall/time watchdog. */
function guarded(runner, {stallMs = Infinity, hardMs = Infinity} = {}){
  return new Promise((resolve, reject) => {
    const started = performance.now();
    lastActivity = started;
    let finished = false;
    const timer = setInterval(() => {
      if(finished) return;
      const now = performance.now();
      if(now - lastActivity > stallMs || now - started > hardMs){
        finished = true;
        clearInterval(timer);
        releaseEngine('stalled');
        reject(makeError('stalled', 'The media engine stopped responding.'));
      }
    }, 1000);
    Promise.resolve().then(runner).then(value => {
      if(finished) return;
      finished = true; clearInterval(timer); resolve(value);
    }, error => {
      if(finished) return;
      finished = true; clearInterval(timer); reject(error);
    });
  });
}

async function safeDelete(ffmpeg, path){
  try{ await ffmpeg.deleteFile(path); }catch(error){}
}

/* ---------- input staging ---------- */

async function stageInput(ffmpeg, file, token, mode){
  const ext = normalizedExtension((file.name.match(/\.([a-z0-9]+)$/i) || [])[1]) || 'bin';
  const name = `in-${token}.${ext}`;
  const wantMount = (stagingOverride || mode) === 'workerfs';
  if(wantMount){
    const dir = `/w-${token}`;
    try{
      await ffmpeg.createDir(dir);
      const mounted = await ffmpeg.mount('WORKERFS', {files:[new File([file], name)]}, dir);
      const listing = await ffmpeg.listDir(dir);
      if(mounted !== false && Array.isArray(listing) && listing.some(item => item.name === name)){
        return {
          path: `${dir}/${name}`, mode: 'workerfs',
          cleanup: async() => {
            try{ await ffmpeg.unmount(dir); }catch(error){}
            try{ await ffmpeg.deleteDir(dir); }catch(error){}
          }
        };
      }
      try{ await ffmpeg.unmount(dir); }catch(error){}
      try{ await ffmpeg.deleteDir(dir); }catch(error){}
    }catch(error){
      if(instance !== ffmpeg) throw error;
    }
  }
  await ffmpeg.writeFile(name, new Uint8Array(await file.arrayBuffer()));
  return {path: name, mode: 'memfs', cleanup: () => safeDelete(ffmpeg, name)};
}

/* ---------- probing ---------- */

const PROBE_ENTRIES = 'format=duration,format_name:stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,sample_rate,channels,profile:stream_disposition=attached_pic';

function normalizeProbe(parsed){
  const streams = Array.isArray(parsed && parsed.streams) ? parsed.streams : [];
  const video = streams.find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const art = streams.find(s => s.codec_type === 'video' && s.disposition && s.disposition.attached_pic);
  const audio = streams.find(s => s.codec_type === 'audio');
  const fraction = String(video && video.r_frame_rate || '').split('/').map(Number);
  const fps = fraction.length === 2 && fraction[1] > 0 ? fraction[0] / fraction[1] : null;
  const duration = Number(parsed && parsed.format && parsed.format.duration);
  return {
    kind: video ? 'video' : audio ? 'audio' : art ? 'image' : 'other',
    format: String(parsed && parsed.format && parsed.format.format_name || ''),
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    hasVideo: !!video,
    hasAudio: !!audio,
    videoCodec: video ? String(video.codec_name || '') : '',
    audioCodec: audio ? String(audio.codec_name || '') : '',
    pixFmt: video ? String(video.pix_fmt || '') : '',
    width: Number(video && video.width) || Number(art && art.width) || null,
    height: Number(video && video.height) || Number(art && art.height) || null,
    fps: Number.isFinite(fps) && fps > 0 && fps < 1000 ? Math.round(fps * 100) / 100 : null,
    sampleRate: Number(audio && audio.sample_rate) || null,
    channels: Number(audio && audio.channels) || null
  };
}

async function probeInFs(ffmpeg, path, token){
  const out = `probe-${token}-${Math.random().toString(16).slice(2, 8)}.json`;
  try{
    // The bundled core's ffprobe reports exit code -1 even on success, so judge by the JSON it wrote.
    await guarded(() => ffmpeg.ffprobe(['-v','error','-show_entries',PROBE_ENTRIES,'-of','json',path,'-o',out]), {hardMs: 60000});
    const data = await ffmpeg.readFile(out);
    const parsed = JSON.parse(new TextDecoder().decode(data));
    if(!parsed || !Array.isArray(parsed.streams) || !parsed.streams.length) return null;
    return normalizeProbe(parsed);
  }catch(error){
    if(error && error.code === 'stalled') throw error;
    return null;
  }finally{
    if(instance === ffmpeg) await safeDelete(ffmpeg, out);
  }
}

/* ---------- argument builders ---------- */

function audioBitrate(options, attempt){
  const duration = Number(options.duration);
  const target = Number(options.targetBytes);
  let bits = options.preset === 'quick' ? 160000 : options.preset === 'smaller' ? 80000 : 128000;
  if(duration > 0 && target > 0){
    const overhead = Math.max(4096, Math.round(target * 0.015));
    bits = ((target - overhead) * 8) / duration;
  }
  bits *= Math.pow(0.86, attempt);
  return Math.round(clamp(bits, 32000, 320000) / 1000) * 1000;
}

function videoRates(options, scale){
  const duration = Number(options.duration);
  const target = Number(options.targetBytes);
  let video = null;
  let audio = options.preset === 'smaller' ? 64000 : 96000;
  if(duration > 0 && target > 0){
    const total = Math.max(112000, (target * 8 * 0.94) / duration);
    audio = Math.round(clamp(total * 0.12, 48000, 128000));
    video = Math.max(64000, total - audio);
    video *= scale;
    audio = Math.max(32000, Math.round(audio * Math.max(0.6, scale)));
  }
  return {video: video === null ? null : Math.round(video), audio};
}

const SCALE_LADDER = [2160, 1440, 1080, 720, 540, 432, 360, 270];

/* Pick the biggest short-side size at which the bitrate still gives sane quality. */
function chooseShortSide(info, videoBits, fps){
  if(!info || !info.width || !info.height || !videoBits) return null;
  const width = info.width, height = info.height;
  const short = Math.min(width, height);
  const rate = fps || info.fps || 30;
  const threshold = 0.035; // bits per pixel per frame
  for(const side of SCALE_LADDER){
    if(side > short) continue;
    const factor = side / short;
    if(videoBits / (width * factor * height * factor * rate) >= threshold) return side === short ? null : side;
  }
  const floor = SCALE_LADDER[SCALE_LADDER.length - 1];
  return short > floor ? floor : null;
}

function x264Preset(options, info, flags){
  if(flags.safe) return 'ultrafast';
  const base = options.preset === 'quick' ? 'superfast' : options.preset === 'smaller' ? 'faster' : 'veryfast';
  if(options.mode !== 'compress' && base === 'veryfast'){
    // Plain conversions: stay fast on long/large sources.
    const work = (info && info.width || 1280) * (info && info.height || 720) * (info && info.fps || 30) * (info && info.duration || 30);
    if(work > 4e9) return 'superfast';
  }
  return base;
}

function videoFilter(info, shortSide){
  const filters = [];
  if(shortSide){
    filters.push(`scale='if(lt(iw,ih),${shortSide},-2)':'if(lt(iw,ih),-2,${shortSide})'`);
  }
  // Every encoder here needs even dimensions.
  filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  return filters.join(',');
}

function copyAllowed(extension, info){
  const rule = COPY_RULES[extension];
  if(!rule || !info || !info.hasVideo) return false;
  if(!rule.video.includes(info.videoCodec)) return false;
  if(rule.pix && !rule.pix.test(info.pixFmt)) return false;
  if(info.hasAudio && !rule.audio.includes(info.audioCodec)) return false;
  return true;
}

function copyArgs(extension){
  const args = ['-map','0:v:0','-map','0:a?','-sn','-dn','-map_chapters','-1','-c','copy'];
  if(extension === 'mp4' || extension === 'mov') args.push('-movflags','+faststart');
  return args;
}

function videoArgs(extension, options, ctx){
  const format = VIDEO[extension];
  const info = ctx.info;
  const flags = ctx.flags;
  const rates = videoRates(options, ctx.rateScale);
  const fps = Number(options.fps) || (info && info.fps) || 30;
  const shortSide = rates.video && options.mode === 'compress' ? chooseShortSide(info, rates.video, fps) : null;
  const args = ['-map','0:v:0','-map','0:a?','-sn','-dn','-map_chapters','-1','-max_muxing_queue_size','4096',
    '-vf', videoFilter(info, shortSide), '-pix_fmt','yuv420p','-c:v',format.video];
  if(format.video === 'libx264'){
    args.push('-preset', x264Preset(options, info, flags), '-profile:v', flags.safe ? 'main' : 'high');
    if(rates.video){
      args.push('-b:v', String(rates.video), '-maxrate', String(Math.round(rates.video * 1.15)), '-bufsize', String(rates.video * 2));
    }else{
      const crf = options.mode === 'compress'
        ? (options.preset === 'quick' ? 26 : options.preset === 'smaller' ? 30 : 28)
        : 21;
      args.push('-crf', String(crf));
    }
  }else if(format.video === 'libvpx'){
    const fast = flags.safe || options.preset === 'quick';
    args.push('-deadline', fast ? 'realtime' : 'good', '-cpu-used', fast ? '8' : options.preset === 'smaller' ? '2' : '5', '-auto-alt-ref','0','-lag-in-frames','0');
    if(rates.video) args.push('-b:v', String(rates.video));
    else args.push('-b:v', '12M', '-crf', options.mode === 'compress' ? '30' : '10');
  }else{
    // mpeg4 (AVI)
    if(rates.video) args.push('-b:v', String(rates.video));
    else args.push('-q:v', options.mode === 'compress' ? '7' : '4');
    args.push('-tag:v','XVID');
  }
  args.push('-c:a', format.audio, '-b:a', String(rates.audio));
  if(options.fps) args.push('-r', String(options.fps));
  if((extension === 'mp4' || extension === 'mov') && !flags.safe) args.push('-movflags', '+faststart');
  return args;
}

function audioArgs(extension, options, attempt){
  const format = AUDIO[extension];
  if(!format.lossy){
    if(extension === 'flac') return ['-map','0:a:0','-c:a','flac','-compression_level','8'];
    return ['-map','0:a:0','-c:a','pcm_s16le'];
  }
  const bitrate = audioBitrate(options, attempt);
  return ['-map','0:a:0','-c:a',format.codec,'-b:a',String(bitrate)];
}

const ALPHA_FORMAT = /^(rgba|bgra|argb|abgr|ya8|ya16.*|gbrap.*|yuva.*|ayuv.*|pal8|rgba64.*|bgra64.*)$/;

function imageArgs(extension, options, attempt, info, flags){
  const format = IMAGE[extension];
  const args = [];
  const w = info && info.width, h = info && info.height;
  const jpeg = extension === 'jpg' || extension === 'jpeg';
  if(jpeg && w && h && info && ALPHA_FORMAT.test(info.pixFmt || '')){
    // Flatten transparency onto white (JPEG has no alpha).
    args.push('-filter_complex', `color=c=white:s=${w}x${h}:d=1[bg];[bg][0:v]overlay=format=auto,format=yuvj420p[v]`, '-map','[v]');
  }else{
    args.push('-map','0:v:0');
  }
  args.push('-frames:v','1','-update','1','-c:v',format.codec);
  if(jpeg){
    // The bundled core's mjpeg "optimal Huffman" pass hangs or crashes ("memory access out of
    // bounds") on many RGB images, so always use the default tables. yuvj420p is the standard JPEG layout.
    args.push('-huffman','default','-pix_fmt','yuvj420p','-q:v', String(clamp((flags.safe ? 5 : 3) + attempt * 3, 2, 24)));
  }else if(extension === 'webp'){
    args.push('-q:v', String(clamp(85 - attempt * 12, 20, 90)));
  }else if(extension === 'png'){
    args.push('-compression_level', (w && h && w * h > 12e6) ? '6' : '9');
  }
  if(attempt > 1 && options.mode === 'compress'){
    const scale = Math.max(0.5, 1 - (attempt - 1) * 0.12);
    args.push('-vf', `scale=trunc(iw*${scale}/2)*2:trunc(ih*${scale}/2)*2`);
  }
  return args;
}

function commandArgs(extension, options, attempt, ctx = {}){
  const context = {info: null, flags: {}, rateScale: 1, ...ctx};
  if(VIDEO[extension]) return videoArgs(extension, options, context);
  if(AUDIO[extension]) return audioArgs(extension, options, attempt);
  if(IMAGE[extension]) return imageArgs(extension, options, attempt, context.info, context.flags);
  throw new Error(`Unsupported output format: ${extension || 'unknown'}`);
}

function targetCanBeAdjusted(extension){
  return !!VIDEO[extension] || !!(AUDIO[extension] && AUDIO[extension].lossy) || ['jpg','jpeg','webp'].includes(extension);
}

/* ---------- one encode + verification ---------- */

async function encodeOnce(ffmpeg, args, extension, ctx){
  const {token, attempt, mediaType, info, copied, options} = ctx;
  const output = `out-${token}-${attempt}-${Math.random().toString(16).slice(2, 6)}.${extension}`;
  const fullArgs = ['-hide_banner','-loglevel','error','-y','-i',ctx.inputPath,...args,output];
  const pixels = (info && info.width && info.height) ? info.width * info.height : 8e6;
  const limits = mediaType === 'image'
    ? {hardMs: 40000 + Math.round(pixels / 1e6) * 12000}
    : {stallMs: VIDEO_STALL_MS};
  try{
    let code;
    try{
      code = await guarded(() => ffmpeg.exec(fullArgs), limits);
    }catch(error){
      if(error && error.code === 'stalled') throw error;
      // A thrown error (not just a non-zero exit) means the wasm instance trapped; don't reuse it.
      if(!(ctx.job && ctx.job.cancelled)) releaseEngine('crashed');
      throw makeError(ctx.job && ctx.job.cancelled ? 'cancelled' : 'encode', 'The media engine hit an error while encoding.');
    }
    if(code !== 0) throw makeError('encode', 'FFmpeg could not encode this file.');

    // Ask ffprobe what the result really is, before copying it out.
    let probe = await probeInFs(ffmpeg, output, token);
    const expectation = {
      kind: mediaType,
      copied,
      hasAudio: !!(info && info.hasAudio) && mediaType === 'video',
      duration: mediaType === 'image' ? 0 : Number(info && info.duration) || 0,
      width: mediaType === 'image' && !(attempt > 1 && options.mode === 'compress') ? info && info.width : 0,
      height: mediaType === 'image' && !(attempt > 1 && options.mode === 'compress') ? info && info.height : 0
    };
    const verdict = validateProbe(extension, probe, expectation);
    if(!verdict.ok) throw makeError('invalid-output', `The result failed verification: ${verdict.reason}.`);

    const data = await ffmpeg.readFile(output);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const structural = validateContainerBytes(extension, bytes);
    if(!structural.ok) throw makeError('invalid-output', `The result failed verification: ${structural.reason}.`);
    return {bytes, probe};
  }finally{
    if(instance === ffmpeg) await safeDelete(ffmpeg, output);
  }
}

/* One full attempt: stage input, probe, encode (one or more passes). */
async function runAttempt(file, extension, mediaType, options, job, plan){
  setStage(job, 'Loading Tidy\u2019s local media engine\u2026');
  const ffmpeg = await getInstance();
  if(job && job.cancelled) throw makeError('cancelled', 'cancelled');
  setStage(job, 'Found Tidy\u2019s local media engine. Opening your file\u2026');
  const token = `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
  const staged = await stageInput(ffmpeg, file, token, plan.stage);
  engineStats.lastEngine = `ffmpeg-wasm/${staged.mode}`;
  try{
    setStage(job, 'Reading the file\u2026');
    const info = await probeInFs(ffmpeg, staged.path, token);
    if(mediaType === 'video' && info && !info.hasVideo) throw makeError('encode', 'This file has no video stream.');
    const requestedTarget = Number(options.targetBytes);
    const hasTarget = options.mode === 'compress' && requestedTarget > 0 && requestedTarget < file.size;
    const optionsWithDuration = {...options, duration: Number(options.duration) || (info && info.duration) || 0};
    const maxPasses = clamp(Number(options.maxPasses) || (options.preset === 'quick' ? 1 : options.preset === 'smaller' ? 4 : 3), 1, 6);
    const flags = {safe: plan.safe};
    const ctx = {token, mediaType, info, options, job, inputPath: staged.path, attempt: 0, copied: false};

    // Fast, lossless path: stream copy when the streams already fit the target container.
    if(mediaType === 'video' && options.mode === 'convert' && plan.allowCopy && copyAllowed(extension, info)){
      setStage(job, `${describeFound(info, mediaType)}. It already fits .${extension}, so Tidy is re-wrapping it with no quality loss.`);
      try{
        const result = await encodeOnce(ffmpeg, copyArgs(extension), extension, {...ctx, copied: true});
        return {bytes: result.bytes, method: 'remux', hasTarget: false, requestedTarget: null};
      }catch(error){
        if(isCancel(error, job) || error.code === 'stalled' || instance !== ffmpeg) throw error;
        // Fall through to a normal re-encode.
      }
    }

    if(plan.safe) setStage(job, 'Retrying with the safest settings\u2026');
    else if(mediaType === 'video'){
      const odd = info && (info.width % 2 || info.height % 2) ? ' (fixing the odd size)' : '';
      const fmt = /10|12|422|444/.test(info && info.pixFmt || '') ? ', converting to standard 8-bit so it plays everywhere' : '';
      setStage(job, `${describeFound(info, mediaType)}. Re-encoding to ${codecName(VIDEO[extension].video === 'libx264' ? 'h264' : VIDEO[extension].video === 'libvpx' ? 'vp8' : 'mpeg4')}${fmt}${odd}.`);
    }else if(mediaType === 'audio') setStage(job, `${describeFound(info, mediaType)}. Converting the audio to .${extension}.`);
    else setStage(job, `${describeFound(info, mediaType)}. Converting with Tidy\u2019s local media engine.`);
    let best = null;
    let rateScale = 1;
    if(job){ job.totalPasses = hasTarget ? maxPasses : 1; }
    for(let attempt = 0; attempt < maxPasses; attempt++){
      if(job && job.cancelled) throw makeError('cancelled', 'cancelled');
      if(job) job.passIndex = attempt;
      const args = commandArgs(extension, optionsWithDuration, attempt, {info, flags, rateScale: hasTarget ? rateScale : 1});
      const result = await encodeOnce(ffmpeg, args, extension, {...ctx, attempt});
      const size = result.bytes.byteLength;
      if(!best || size < best.byteLength) best = result.bytes;
      if(!hasTarget || size <= requestedTarget || !targetCanBeAdjusted(extension)) break;
      // Aim the next pass using how far over target this one landed.
      rateScale = clamp(rateScale * (requestedTarget / size) * 0.96, 0.25, 0.97);
    }
    return {bytes: best, method: 'transcode', hasTarget, requestedTarget: hasTarget ? requestedTarget : null};
  }finally{
    if(instance === ffmpeg){ try{ await staged.cleanup(); }catch(error){} }
  }
}

function enqueue(job, task){
  pending++;
  cancelIdleTimer();
  const run = queueTail.then(() => {
    if(job && job.cancelled) throw makeError('cancelled', 'cancelled');
    return task();
  });
  queueTail = run.catch(() => {}).then(() => {
    pending--;
    if(!pending) scheduleIdleRelease();
  });
  return run;
}

function attachJobControls(job){
  if(!job) return;
  job.startedAt = performance.now();
  job.progress = 0;
  job.passIndex = 0;
  job.totalPasses = 1;
  job.eta = () => {
    const progress = Number(job.progress);
    if(!Number.isFinite(progress) || progress < 0.02 || progress >= 1) return null;
    const elapsed = (performance.now() - job.startedAt) / 1000;
    return elapsed > 0 ? (elapsed * (1 - progress)) / progress : null;
  };
  job.cancel = () => {
    job.cancelled = true;
    if(runningJob === job) releaseEngine('cancelled');
  };
}

async function processMedia(file, targetExtension, options = {}){
  const extension = normalizedExtension(targetExtension);
  const mediaType = mediaTypeForOutput(extension);
  if(!mediaType) throw new Error(`Unsupported output format: ${extension || 'unknown'}`);
  const job = options.job || null;
  attachJobControls(job);

  return enqueue(job, async() => {
    runningJob = job;
    currentJob = job;
    if(job){ job.startedAt = performance.now(); job.progress = 0; }
    setStage(job, 'Finding the best resources for this file\u2026');
    const stage = file.size >= WORKERFS_MIN_BYTES ? 'workerfs' : 'memfs';
    const plans = [
      {stage, safe: false, allowCopy: true},
      {stage: 'memfs', safe: true, allowCopy: false}
    ];
    let outcome = null;
    let lastError = null;
    try{
      for(const plan of plans){
        try{
          outcome = await runAttempt(file, extension, mediaType, options, job, plan);
          break;
        }catch(error){
          lastError = error;
          if(isCancel(error, job)) throw makeError('cancelled', 'cancelled');
          if(error && error.message === 'This file has no video stream.') break;
          // Anything else: restart the engine cleanly and retry once with safe settings.
          if(instance) releaseEngine('retry');
          currentJob = job;
        }
      }
    }finally{
      runningJob = null;
      currentJob = null;
      if(file.size >= BIG_JOB_BYTES) releaseEngine('big-job');
    }
    if(!outcome){
      throw lastError || makeError('encode', 'No output was produced.');
    }
    const metadata = VIDEO[extension] || AUDIO[extension] || IMAGE[extension];
    const blob = new Blob([outcome.bytes], {type: metadata.mime});
    return {
      blob,
      size: blob.size,
      url: URL.createObjectURL(blob),
      newExt: extension === 'jpeg' ? 'jpg' : extension,
      requestedTarget: outcome.requestedTarget,
      targetReached: outcome.hasTarget ? blob.size <= outcome.requestedTarget : null,
      method: outcome.method,
      engine: engineStats.lastEngine,
      isVideo: mediaType === 'video',
      isAudio: mediaType === 'audio',
      isImage: mediaType === 'image'
    };
  });
}

async function probeMedia(file){
  return enqueue(null, async() => {
    const ffmpeg = await getInstance();
    const token = `probe-${Date.now().toString(36)}${Math.random().toString(16).slice(2, 6)}`;
    const staged = await stageInput(ffmpeg, file, token, file.size >= WORKERFS_MIN_BYTES ? 'workerfs' : 'memfs');
    try{
      const info = await probeInFs(ffmpeg, staged.path, token);
      if(!info) throw new Error('FFprobe could not read this file.');
      return info;
    }finally{
      if(instance === ffmpeg){ try{ await staged.cleanup(); }catch(error){} }
    }
  });
}

function capabilities(){
  return Object.freeze({
    image: Object.freeze(Object.keys(IMAGE).filter(value => value !== 'jpeg')),
    audio: Object.freeze(Object.keys(AUDIO)),
    video: Object.freeze(Object.keys(VIDEO))
  });
}

function engineInfo(){
  return Object.freeze({
    name: 'ffmpeg-wasm',
    loaded: !!instance,
    pendingJobs: pending,
    loads: engineStats.loads,
    releases: engineStats.releases,
    lastRelease: engineStats.lastRelease,
    lastEngine: engineStats.lastEngine
  });
}

/* Test-only: run raw FFmpeg arguments through the same watchdog the real jobs use. */
async function rawExecForTest(inputName, bytes, args, limits){
  const ffmpeg = await getInstance();
  await ffmpeg.writeFile(inputName, bytes);
  return guarded(() => ffmpeg.exec(args), limits || {});
}

const testHooks = Object.freeze({
  rawExecForTest, commandArgs, mediaTypeForOutput, copyAllowed, chooseShortSide, engineInfo,
  releaseEngine,
  setStaging(mode){ stagingOverride = mode; }
});

export {processMedia, probeMedia, capabilities, engineInfo, releaseEngine, testHooks};

