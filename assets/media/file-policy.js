/*
 * Tidy's capability contract.
 *
 * Recognition is deliberately broader than output support. An extension in an
 * input set means "Tidy knows which family this usually belongs to"; it does
 * not promise that every browser/FFmpeg build can decode that particular file.
 * Output lists are narrower and match encoders implemented by Tidy's local
 * processing paths.
 */
(function(){
  const freezeList = values => Object.freeze(values);

  window.TIDY_FILE_POLICY = Object.freeze({
    imageExtensions: new Set([
      'jpg','jpeg','jpe','jfif','png','apng','webp','avif','gif','svg','bmp','dib','tif','tiff',
      'ico','cur','heic','heif','jxl','ppm','pgm','pbm','pnm','pam','tga','dds','jp2','j2k','j2c','psd','exr',
      'pcx','sgi','qoi'
    ]),
    audioExtensions: new Set([
      'mp3','wav','wave','flac','ogg','oga','opus','m4a','m4b','m4p','aac','aiff','aif','aifc','caf',
      'mka','wma','amr','ac3','eac3','ape','wv','tta','tak','alac','au','snd','voc','gsm',
      'weba','3ga','adts','mp1','mp2','mpga','spx'
    ]),
    videoExtensions: new Set([
      'mp4','m4v','mov','qt','webm','ogv','avi','mkv','wmv','flv','f4v','mpeg','mpg','mpe','m1v','m2v',
      'ts','mts','m2ts','m2t','3gp','3g2','3gpp','vob','asf','rm','rmvb','divx','dv','mxf',
      'h264','h265','hevc','av1','mjpeg',
      'y4m','ivf','nut','swf','ogm','m2p','mjpg'
    ]),
    documentExtensions: new Set([
      'pdf','txt','md','markdown','rtf','csv','tsv','log','json','jsonl','xml','html','htm','epub','css','js','mjs','cjs','ts',
      'jsx','tsx','yaml','yml','toml','ini','cfg','conf','c','h','cpp','hpp','java','py','rb','php','go','rs','swift',
      'sh','bat','ps1','sql','doc','docx','xls','xlsx','xlsm','xlsb','ppt','pptx','ppsx','odt','ods','odp'
    ]),

    outputFormats: Object.freeze({
      image: freezeList(['jpg','png','webp']),
      audio: freezeList(['mp3','m4a','ogg','opus','flac','wav','aac']),
      video: freezeList(['mp4','webm','mov','mkv','avi'])
    }),

    textConversions: Object.freeze({
      pdf: freezeList(['txt']),
      docx: freezeList(['txt','html']),
      odt: freezeList(['txt']),
      epub: freezeList(['txt']),
      xls: freezeList(['xlsx','csv','json','html']),
      xlsx: freezeList(['csv','json','html']),
      xlsm: freezeList(['xlsx','csv','json','html']),
      xlsb: freezeList(['xlsx','csv','json','html']),
      ods: freezeList(['xlsx','csv','json','html']),
      pptx: freezeList(['txt']),
      ppsx: freezeList(['txt']),
      odp: freezeList(['txt']),
      txt: freezeList(['html','pdf']),
      log: freezeList(['html','pdf']),
      md: freezeList(['txt','html','pdf']),
      markdown: freezeList(['txt','html','pdf']),
      html: freezeList(['txt','pdf']),
      htm: freezeList(['txt','pdf']),
      csv: freezeList(['json','xlsx']),
      tsv: freezeList(['json','csv','xlsx']),
      json: freezeList(['csv','xlsx']),
      jsonl: freezeList(['json','csv']),
      xml: freezeList(['txt'])
    }),

    compressibleKinds: new Set(['image','audio','video'])
  });
})();

