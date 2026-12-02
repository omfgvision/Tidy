/*
 * Tidy Smartware
 *
 * Quietly identifies files and exposes only operations backed by a real local
 * processor. `inspect()` reads a small prefix of the file; the file is never
 * uploaded. Synchronous callers use the cached inspection automatically.
 */
(function(){
  const P = window.TIDY_FILE_POLICY || {};
  const set = value => value instanceof Set ? value : new Set(value || []);
  const IMAGE = set(P.imageExtensions);
  const AUDIO = set(P.audioExtensions);
  const VIDEO = set(P.videoExtensions);
  const DOCS = set(P.documentExtensions);
  const COMPRESSIBLE = set(P.compressibleKinds);
  const OUTPUTS = P.outputFormats || {};
  const TEXT_CONVERSIONS = P.textConversions || {};
  const cache = new WeakMap();

  function extension(name){
    const match = /\.([a-z0-9]+)$/i.exec(name || '');
    return match ? match[1].toLowerCase() : '';
  }

  function mimeKind(type){
    const value = String(type || '').toLowerCase();
    if(value.startsWith('image/')) return 'image';
    if(value.startsWith('audio/')) return 'audio';
    if(value.startsWith('video/')) return 'video';
    if(value.startsWith('text/') || value === 'application/pdf' || /(?:json|xml|csv)/.test(value)) return 'document';
    return null;
  }

  function extensionKind(value){
    if(IMAGE.has(value)) return 'image';
    if(AUDIO.has(value)) return 'audio';
    if(VIDEO.has(value)) return 'video';
    if(DOCS.has(value)) return 'document';
    return 'other';
  }

  function ascii(bytes, start, length){
    return String.fromCharCode(...bytes.subarray(start, start + length));
  }

  function isProbablyText(bytes){
    if(!bytes.length) return true;
    let controls = 0;
    for(const value of bytes){
      if(value === 0) return false;
      if(value < 9 || (value > 13 && value < 32)) controls++;
    }
    return controls / bytes.length < 0.02;
  }

  function signatureKind(bytes, file){
    const suffix = extension(file && file.name);
    if(bytes.length >= 12){
      const head4 = ascii(bytes, 0, 4);
      const head8 = ascii(bytes, 0, 8);
      const riffType = ascii(bytes, 8, 4);
      if(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image';
      if(head8 === '\x89PNG\r\n\x1a\n' || head4 === 'GIF8' || head4 === 'II*\x00' || head4 === 'MM\x00*') return 'image';
      if(head4 === 'RIFF' && (riffType === 'WEBP' || riffType === 'ACON')) return 'image';
      if(head4 === 'BM') return 'image';
      if(head4 === 'RIFF' && riffType === 'WAVE') return 'audio';
      if(head4 === 'FORM' && ['AIFF','AIFC'].includes(riffType)) return 'audio';
      if(head4 === 'OggS') return suffix === 'ogv' ? 'video' : 'audio';
      if(head4 === 'fLaC' || head4 === '.snd') return 'audio';
      if(ascii(bytes,0,3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio';
      if(head4 === 'RIFF' && riffType === 'AVI ') return 'video';
      if(head4 === '\x1aE\xdf\xa3') return suffix === 'mka' ? 'audio' : 'video';
      if(ascii(bytes,4,4) === 'ftyp'){
        const brand = ascii(bytes,8,4).toLowerCase();
        if(['m4a ','m4b ','m4p ','f4a '].includes(brand) || ['m4a','m4b','m4p'].includes(suffix)) return 'audio';
        if(['heic','heix','hevc','hevx','mif1','msf1','avif','avis'].includes(brand)) return 'image';
        return 'video';
      }
      if(head4 === '%PDF' || head4 === 'PK\x03\x04') return 'document';
    }
    if(isProbablyText(bytes)){
      const textHead=ascii(bytes,0,Math.min(bytes.length,2048)).replace(/^\s*<\?xml[^>]*>\s*/i,'').trimStart();
      if(suffix==='svg'||/^<svg(?:\s|>)/i.test(textHead))return 'image';
      return 'document';
    }
    return null;
  }

  // An animated PNG carries an 'acTL' chunk before its first 'IDAT'. Flattening it to a still would
  // silently drop the animation, so it is recognised as its own format.
  function isAnimatedPng(bytes){
    let position = 8;
    while(position + 8 <= bytes.length){
      const length = ((bytes[position] << 24) | (bytes[position+1] << 16) | (bytes[position+2] << 8) | bytes[position+3]) >>> 0;
      const type = ascii(bytes, position + 4, 4);
      if(type === 'acTL') return true;
      if(type === 'IDAT' || type === 'IEND') return false;
      position += 12 + length;
    }
    return false;
  }

  function signatureFormat(bytes, file, kind){
    if(bytes.length>=12){
      const head4=ascii(bytes,0,4), head8=ascii(bytes,0,8), riffType=ascii(bytes,8,4);
      if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'jpg';
      if(head8==='\x89PNG\r\n\x1a\n')return isAnimatedPng(bytes)?'apng':'png';
      if(head4==='GIF8')return 'gif';
      if(head4==='RIFF'&&riffType==='WEBP')return 'webp';
      if(head4==='BM')return 'bmp';
      if(head4==='II*\x00'||head4==='MM\x00*')return 'tiff';
      if(head4==='RIFF'&&riffType==='WAVE')return 'wav';
      if(head4==='FORM'&&['AIFF','AIFC'].includes(riffType))return 'aiff';
      if(head4==='fLaC')return 'flac';
      if(head4==='OggS')return extension(file&&file.name)==='opus'?'opus':'ogg';
      if(ascii(bytes,0,3)==='ID3'||(bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0))return 'mp3';
      if(head4==='RIFF'&&riffType==='AVI ')return 'avi';
      if(head4==='\x1aE\xdf\xa3')return extension(file&&file.name)==='webm'?'webm':kind==='audio'?'mka':'mkv';
      if(ascii(bytes,4,4)==='ftyp'){
        const brand=ascii(bytes,8,4).toLowerCase();
        if(['m4a ','m4b ','m4p ','f4a '].includes(brand))return 'm4a';
        if(['heic','heix','hevc','hevx','mif1','msf1'].includes(brand))return 'heic';
        if(['avif','avis'].includes(brand))return 'avif';
        return extension(file&&file.name)==='mov'?'mov':'mp4';
      }
      if(head4==='%PDF')return 'pdf';
      if(head4==='PK\x03\x04'){
        const zipNames=ascii(bytes,0,bytes.length).toLowerCase();
        if(zipNames.includes('word/'))return 'docx';
        if(zipNames.includes('xl/'))return 'xlsx';
        if(zipNames.includes('ppt/'))return 'pptx';
        if(zipNames.includes('application/vnd.oasis.opendocument.text'))return 'odt';
        if(zipNames.includes('application/vnd.oasis.opendocument.spreadsheet'))return 'ods';
        if(zipNames.includes('application/vnd.oasis.opendocument.presentation'))return 'odp';
        if(zipNames.includes('application/epub+zip'))return 'epub';
      }
    }
    if(kind==='image'){
      const textHead=ascii(bytes,0,Math.min(bytes.length,2048)).replace(/^\s*<\?xml[^>]*>\s*/i,'').trimStart();
      if(/^<svg(?:\s|>)/i.test(textHead))return 'svg';
    }
    return extension(file&&file.name);
  }

  function provisionalKind(file){
    return mimeKind(file && file.type) || extensionKind(extension(file && file.name));
  }

  function kindOf(file){
    const saved = file && cache.get(file);
    return saved ? saved.kind : provisionalKind(file);
  }

  function formatOf(file){
    const saved=file&&cache.get(file);
    return saved?saved.format:extension(file&&file.name);
  }

  function outputsFor(kind, source){
    if(kind === 'document') return [...(TEXT_CONVERSIONS[source] || [])];
    if(kind === 'image' && ['gif','apng'].includes(source)) return [];
    return [...(OUTPUTS[kind] || [])].filter(format => format !== source && !(source === 'jpeg' && format === 'jpg'));
  }

  function buildAnalysis(file, detectedKind, detection, detectedFormat){
    const source = extension(file && file.name);
    const kind = detectedKind || 'other';
    const format = detectedFormat || source;
    const outputs = outputsFor(kind, format);
    return Object.freeze({
      kind,
      extension: source,
      format,
      mime: String(file && file.type || '').toLowerCase(),
      detection,
      compressible: COMPRESSIBLE.has(kind) && !(kind === 'image' && ['gif','apng','svg'].includes(format)),
      convertible: outputs.length > 0,
      outputs: Object.freeze(outputs),
      reason: kind === 'document' ? 'document-compression-disabled' : (kind === 'other' ? 'unknown-file' : null)
    });
  }

  async function inspect(file){
    if(!file) return buildAnalysis(file, 'other', 'none');
    const existing = cache.get(file);
    if(existing) return existing;
    let detected = null;
    let detectedFormat = null;
    try{
      const prefix = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
      detected = signatureKind(prefix, file);
      detectedFormat = signatureFormat(prefix,file,detected);
    }catch(error){}
    const analysis = buildAnalysis(file, detected || provisionalKind(file), detected ? 'content' : 'metadata', detectedFormat);
    cache.set(file, analysis);
    return analysis;
  }

  function isCompressible(file){
    const source = formatOf(file);
    return COMPRESSIBLE.has(kindOf(file)) && !(kindOf(file) === 'image' && ['gif','apng','svg'].includes(source));
  }
  function conversionOutputs(file){ return outputsFor(kindOf(file), formatOf(file)); }
  function analyse(file){ return cache.get(file) || buildAnalysis(file, provisionalKind(file), 'metadata'); }

  window.TidySmartware = Object.freeze({extension,kindOf,formatOf,isCompressible,conversionOutputs,analyse,inspect});
})();

