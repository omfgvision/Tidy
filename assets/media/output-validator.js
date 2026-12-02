/*
 * Structural checks for files Tidy has just produced. These run on the bytes in
 * the browser so a truncated or half-written file is never presented as a
 * successful conversion. They are deliberately cheap: they walk container
 * headers, they do not decode.
 */

function u32(b, o){ return ((b[o] << 24) | (b[o+1] << 16) | (b[o+2] << 8) | b[o+3]) >>> 0; }
function ascii(b, o, n){ let s = ''; for(let i = 0; i < n; i++) s += String.fromCharCode(b[o+i]); return s; }

function checkIsoBmff(bytes){
  // Walk top-level boxes; they must tile the file exactly and include ftyp, moov and mdat.
  let pos = 0; const seen = new Set();
  while(pos < bytes.length){
    if(pos + 8 > bytes.length) return {ok:false, reason:'trailing bytes after the last MP4 box'};
    let size = u32(bytes, pos); const type = ascii(bytes, pos + 4, 4);
    let header = 8;
    if(size === 1){
      if(pos + 16 > bytes.length) return {ok:false, reason:'truncated 64-bit MP4 box'};
      const hi = u32(bytes, pos + 8), lo = u32(bytes, pos + 12);
      size = hi * 4294967296 + lo; header = 16;
    }else if(size === 0){
      size = bytes.length - pos; // box runs to end of file
    }
    if(size < header) return {ok:false, reason:`invalid MP4 box size for "${type}"`};
    if(pos + size > bytes.length) return {ok:false, reason:`MP4 box "${type}" is cut off`};
    seen.add(type); pos += size;
  }
  if(!seen.has('ftyp')) return {ok:false, reason:'MP4 has no ftyp header'};
  if(!seen.has('moov')) return {ok:false, reason:'MP4 has no moov index (the file is incomplete)'};
  if(!seen.has('mdat') && !seen.has('moof')) return {ok:false, reason:'MP4 has no media data'};
  return {ok:true};
}

function checkEbml(bytes){
  if(bytes.length < 64) return {ok:false, reason:'file is too small to be a valid Matroska/WebM'};
  if(!(bytes[0] === 0x1A && bytes[1] === 0x45 && bytes[2] === 0xDF && bytes[3] === 0xA3)) return {ok:false, reason:'missing EBML header'};
  // A Segment element (0x18538067) must follow the header.
  const limit = Math.min(bytes.length - 4, 512);
  for(let i = 4; i < limit; i++){
    if(bytes[i] === 0x18 && bytes[i+1] === 0x53 && bytes[i+2] === 0x80 && bytes[i+3] === 0x67) return {ok:true};
  }
  return {ok:false, reason:'missing Matroska segment'};
}

function checkRiff(bytes, form){
  if(bytes.length < 12) return {ok:false, reason:'file is too small'};
  if(ascii(bytes, 0, 4) !== 'RIFF') return {ok:false, reason:'missing RIFF header'};
  if(ascii(bytes, 8, 4) !== form) return {ok:false, reason:`RIFF form is not ${form}`};
  const declared = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  // Streaming writers leave 0 or 0xFFFFFFFF; otherwise the declared size must fit the data.
  if(declared !== 0 && declared !== 0xFFFFFFFF && declared + 8 > bytes.length) return {ok:false, reason:`${form} data is cut off`};
  return {ok:true};
}

function checkJpeg(bytes){
  if(bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return {ok:false, reason:'missing JPEG start marker'};
  let end = bytes.length; while(end > 2 && bytes[end-1] === 0) end--;
  if(bytes[end-2] !== 0xFF || bytes[end-1] !== 0xD9) return {ok:false, reason:'JPEG is cut off (no end marker)'};
  return {ok:true};
}

function checkPng(bytes){
  const sig = [0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A];
  if(bytes.length < 33 || sig.some((v, i) => bytes[i] !== v)) return {ok:false, reason:'missing PNG signature'};
  const n = bytes.length;
  if(ascii(bytes, n - 8, 4) !== 'IEND') return {ok:false, reason:'PNG is cut off (no IEND chunk)'};
  return {ok:true};
}

function checkWebp(bytes){
  const r = checkRiff(bytes, 'WEBP');
  if(!r.ok) return r;
  const declared = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  if(declared + 8 !== bytes.length && declared + 9 !== bytes.length) return {ok:false, reason:'WebP size does not match its header'};
  return {ok:true};
}

function checkOgg(bytes){
  return bytes.length > 27 && ascii(bytes, 0, 4) === 'OggS' ? {ok:true} : {ok:false, reason:'missing Ogg header'};
}

function checkFlac(bytes){
  return bytes.length > 42 && ascii(bytes, 0, 4) === 'fLaC' ? {ok:true} : {ok:false, reason:'missing FLAC header'};
}

function checkMp3(bytes){
  if(bytes.length < 128) return {ok:false, reason:'MP3 is too small'};
  if(ascii(bytes, 0, 3) === 'ID3') return {ok:true};
  for(let i = 0; i < Math.min(bytes.length - 1, 4096); i++){
    if(bytes[i] === 0xFF && (bytes[i+1] & 0xE0) === 0xE0) return {ok:true};
  }
  return {ok:false, reason:'no MP3 frame found'};
}

function checkAdts(bytes){
  for(let i = 0; i < Math.min(bytes.length - 1, 4096); i++){
    if(bytes[i] === 0xFF && (bytes[i+1] & 0xF6) === 0xF0) return {ok:true};
  }
  return {ok:false, reason:'no AAC frame found'};
}

function validateContainerBytes(extension, input){
  const ext = String(extension || '').toLowerCase().replace(/^\./, '');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if(!bytes.length) return {ok:false, reason:'the output file is empty'};
  switch(ext){
    case 'mp4': case 'mov': case 'm4a': case 'm4v': return checkIsoBmff(bytes);
    case 'webm': case 'mkv': return checkEbml(bytes);
    case 'avi': return checkRiff(bytes, 'AVI ');
    case 'wav': return checkRiff(bytes, 'WAVE');
    case 'jpg': case 'jpeg': return checkJpeg(bytes);
    case 'png': return checkPng(bytes);
    case 'webp': return checkWebp(bytes);
    case 'ogg': case 'opus': case 'ogv': return checkOgg(bytes);
    case 'flac': return checkFlac(bytes);
    case 'mp3': return checkMp3(bytes);
    case 'aac': return checkAdts(bytes);
    default: return {ok:true};
  }
}

/*
 * Compare what we asked for with what ffprobe says the output really is.
 * `probe` is the normalised result of probeInFs (see ffmpeg-adapter.js).
 */
function validateProbe(extension, probe, expect = {}){
  const ext = String(extension || '').toLowerCase().replace(/^\./, '');
  if(!probe) return {ok:false, reason:'the result could not be read back'};
  if(expect.kind === 'image'){
    if(!probe.width || !probe.height) return {ok:false, reason:'the image has no size'};
    if(expect.width && expect.height && !expect.allowResize && (probe.width !== expect.width || probe.height !== expect.height)){
      return {ok:false, reason:'the image size changed unexpectedly'};
    }
    return {ok:true};
  }
  if(expect.kind === 'audio'){
    if(!probe.hasAudio) return {ok:false, reason:'the result has no audio'};
  }
  if(expect.kind === 'video'){
    if(!probe.hasVideo) return {ok:false, reason:'the result has no video'};
    if(expect.hasAudio && !probe.hasAudio) return {ok:false, reason:'the audio track was lost'};
    if(['mp4','mov','mkv'].includes(ext) && probe.videoCodec === 'h264' && !expect.copied){
      if(!/^yuvj?420p$/.test(probe.pixFmt || '')) return {ok:false, reason:`the video uses an unplayable pixel format (${probe.pixFmt || 'unknown'})`};
    }
    if(!expect.copied && (probe.width % 2 || probe.height % 2) && ['mp4','mov','mkv','webm'].includes(ext)){
      return {ok:false, reason:'the video has odd dimensions'};
    }
  }
  if(expect.duration > 0){
    if(!(probe.duration > 0)) return {ok:false, reason:'the result has no duration'};
    const tolerance = Math.max(1.5, expect.duration * 0.08);
    if(Math.abs(probe.duration - expect.duration) > tolerance){
      return {ok:false, reason:`the result is ${probe.duration.toFixed(1)}s long but the original is ${expect.duration.toFixed(1)}s`};
    }
  }
  return {ok:true};
}

export {validateContainerBytes, validateProbe};

