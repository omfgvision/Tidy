import {convertText} from './text-converter.js';

const scriptPromises = new Map();
const PDF_MIME = 'application/pdf';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function loadScript(url, ready){
  if(ready()) return Promise.resolve();
  if(!scriptPromises.has(url)){
    scriptPromises.set(url, new Promise((resolve, reject) => {
      const script=document.createElement('script');
      script.src=url;
      script.onload=()=>ready()?resolve():reject(new Error('The local document tool did not start.'));
      script.onerror=()=>reject(new Error('A local document tool could not be loaded.'));
      document.head.appendChild(script);
    }).catch(error=>{scriptPromises.delete(url);throw error;}));
  }
  return scriptPromises.get(url);
}

function blobResult(value, mime, extension, notice=''){
  const blob=value instanceof Blob?value:new Blob([value],{type:mime});
  return {blob,mime,extension,notice};
}

function updateProgress(job, progress){
  if(!job) return;
  if(!job.startedAt) job.startedAt=performance.now();
  const value=Math.max(0,Math.min(1,Number(progress)||0));
  job.progress=value;
  job.eta=()=>{
    if(value<0.03||value>=1)return null;
    const elapsed=(performance.now()-job.startedAt)/1000;
    return elapsed>0?(elapsed*(1-value))/value:null;
  };
}

function fullHtml(body,title){
  const safeTitle=String(title||'Converted document').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${safeTitle}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
}

function sanitizeConvertedHtml(markup){
  const doc=new DOMParser().parseFromString(`<body>${markup}</body>`,'text/html');
  doc.querySelectorAll('script,iframe,object,embed,base,form,meta[http-equiv],link').forEach(node=>node.remove());
  doc.body.querySelectorAll('*').forEach(node=>{
    for(const attribute of [...node.attributes]){
      const name=attribute.name.toLowerCase();
      const value=attribute.value.trim().toLowerCase();
      if(name.startsWith('on')||name==='srcdoc'||((name==='href'||name==='src'||name==='xlink:href')&&value.startsWith('javascript:'))){
        node.removeAttribute(attribute.name);
      }
    }
    if(node.tagName==='A'&&node.hasAttribute('target'))node.setAttribute('rel','noopener noreferrer');
  });
  return doc.body.innerHTML;
}

async function pdfToText(file,job){
  const pdfjs=await import('../vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('../vendor/pdfjs/pdf.worker.min.mjs',import.meta.url).href;
  const task=pdfjs.getDocument({
    data:new Uint8Array(await file.arrayBuffer()),
    cMapUrl:new URL('../vendor/pdfjs/cmaps/',import.meta.url).href,
    cMapPacked:true,
    standardFontDataUrl:new URL('../vendor/pdfjs/standard_fonts/',import.meta.url).href
  });
  const documentValue=await task.promise;
  const pages=[];
  for(let pageNumber=1;pageNumber<=documentValue.numPages;pageNumber++){
    if(job&&job.cancelled)throw new Error('cancelled');
    const page=await documentValue.getPage(pageNumber);
    const content=await page.getTextContent();
    let text='';
    for(const item of content.items){
      if(!item||typeof item.str!=='string')continue;
      text+=item.str;
      text+=item.hasEOL?'\n':' ';
    }
    pages.push(text.replace(/[ \t]+\n/g,'\n').trim());
    updateProgress(job,pageNumber/documentValue.numPages);
  }
  const text=pages.filter(Boolean).join('\n\n--- Page break ---\n\n').trim();
  if(!text)throw new Error('This PDF has no extractable text. It may be a scan that needs OCR.');
  return blobResult(text+'\n','text/plain','txt','Text was extracted from the PDF. Page layout and images are not included.');
}

async function docxConvert(file,to,title,job){
  await loadScript(new URL('../vendor/mammoth/mammoth.browser.min.js',import.meta.url).href,()=>!!window.mammoth);
  const arrayBuffer=await file.arrayBuffer();
  updateProgress(job,0.2);
  const converted=to==='html'
    ? await window.mammoth.convertToHtml({arrayBuffer})
    : await window.mammoth.extractRawText({arrayBuffer});
  updateProgress(job,1);
  if(!converted.value.trim())throw new Error('The Word file has no readable text.');
  const notice='Word content was converted locally. Complex page layout may not match the original document.';
  return to==='html'
    ? blobResult(fullHtml(sanitizeConvertedHtml(converted.value),title),'text/html','html',notice)
    : blobResult(converted.value.trim()+'\n','text/plain','txt',notice);
}

async function textToPdf(file,from,job){
  await loadScript(new URL('../vendor/jspdf/jspdf.umd.min.js',import.meta.url).href,()=>!!(window.jspdf&&window.jspdf.jsPDF));
  const source=await file.text();
  let plain=source;
  if(['md','markdown','html','htm'].includes(from))plain=convertText(source,from,'txt').text;
  const {jsPDF}=window.jspdf;
  const pdf=new jsPDF({unit:'pt',format:'a4',compress:true});
  pdf.setFont('helvetica','normal');
  pdf.setFontSize(11);
  const margin=48;
  const pageHeight=pdf.internal.pageSize.getHeight();
  const width=pdf.internal.pageSize.getWidth()-margin*2;
  const lines=String(plain).replace(/\t/g,'    ').split(/\r?\n/).flatMap(line=>pdf.splitTextToSize(line||' ',width));
  let y=margin;
  lines.forEach((line,index)=>{
    if(y>pageHeight-margin){pdf.addPage();y=margin;}
    pdf.text(line,margin,y);
    y+=15;
    if(index%50===0)updateProgress(job,index/Math.max(1,lines.length));
  });
  updateProgress(job,1);
  return blobResult(pdf.output('blob'),PDF_MIME,'pdf','A clean text-based PDF was created. Advanced styling and uncommon fonts may be simplified.');
}

async function loadXlsx(){
  await loadScript(new URL('../vendor/xlsx/xlsx.full.min.js',import.meta.url).href,()=>!!window.XLSX);
  return window.XLSX;
}

function workbookFromText(XLSX,source,from){
  if(from==='json'){
    const parsed=JSON.parse(source);
    const rows=Array.isArray(parsed)?parsed:[parsed];
    const book=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(rows),'Data');
    return book;
  }
  return XLSX.read(source,{type:'string',FS:from==='tsv'?'\t':','});
}

async function spreadsheetConvert(file,from,to,title,job){
  const XLSX=await loadXlsx();
  updateProgress(job,0.15);
  const workbook=['csv','tsv','json'].includes(from)
    ? workbookFromText(XLSX,await file.text(),from)
    : XLSX.read(await file.arrayBuffer(),{type:'array'});
  if(!workbook.SheetNames.length)throw new Error('The spreadsheet has no readable sheets.');
  updateProgress(job,0.55);
  if(to==='xlsx'){
    const bytes=XLSX.write(workbook,{type:'array',bookType:'xlsx',compression:true});
    updateProgress(job,1);
    return blobResult(bytes,XLSX_MIME,'xlsx','Workbook data was converted locally. Some advanced formatting, macros, and external links may not carry across.');
  }
  if(to==='csv'){
    const first=workbook.Sheets[workbook.SheetNames[0]];
    const csv=XLSX.utils.sheet_to_csv(first);
    updateProgress(job,1);
    const extra=workbook.SheetNames.length>1?' Only the first worksheet is included because CSV cannot contain multiple sheets.':'';
    return blobResult(csv,'text/csv','csv',`Spreadsheet data was converted locally.${extra}`);
  }
  if(to==='json'){
    const data=Object.fromEntries(workbook.SheetNames.map(name=>[name,XLSX.utils.sheet_to_json(workbook.Sheets[name],{defval:null})]));
    updateProgress(job,1);
    return blobResult(JSON.stringify(data,null,2)+'\n','application/json','json','Each worksheet is stored under its sheet name. Formatting and formulas are represented by their available cell values.');
  }
  if(to==='html'){
    const body=workbook.SheetNames.map(name=>`<section><h2>${String(name).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</h2>${XLSX.utils.sheet_to_html(workbook.Sheets[name])}</section>`).join('\n');
    updateProgress(job,1);
    return blobResult(fullHtml(body,title),'text/html','html','Spreadsheet values were converted locally. Complex workbook styling and interactive features may be simplified.');
  }
  throw new Error('That spreadsheet conversion is not supported.');
}

async function loadZip(file){
  await loadScript(new URL('../vendor/jszip/jszip.min.js',import.meta.url).href,()=>!!window.JSZip);
  return window.JSZip.loadAsync(await file.arrayBuffer());
}

function xmlText(xml,localNames){
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  if(doc.querySelector('parsererror'))throw new Error('The document XML is not valid.');
  const lines=[];
  localNames.forEach(name=>{
    for(const node of doc.getElementsByTagNameNS('*',name)){
      const value=(node.textContent||'').replace(/\s+/g,' ').trim();
      if(value)lines.push(value);
    }
  });
  return lines;
}

async function zippedDocumentToText(file,from,job){
  const zip=await loadZip(file);
  let lines=[];
  if(['pptx','ppsx'].includes(from)){
    const slides=Object.keys(zip.files).filter(name=>/^ppt\/slides\/slide\d+\.xml$/i.test(name)).sort((a,b)=>(Number(a.match(/\d+/)?.[0])||0)-(Number(b.match(/\d+/)?.[0])||0));
    for(let index=0;index<slides.length;index++){
      const xml=await zip.file(slides[index]).async('string');
      const slide=xmlText(xml,['t']);
      if(slide.length)lines.push(`Slide ${index+1}`,...slide,'');
      updateProgress(job,(index+1)/Math.max(1,slides.length));
    }
  }else if(['odt','odp'].includes(from)){
    const entry=zip.file('content.xml');
    if(!entry)throw new Error('The OpenDocument content is missing.');
    lines=xmlText(await entry.async('string'),['h','p']);
    updateProgress(job,1);
  }else if(from==='epub'){
    const entries=Object.keys(zip.files).filter(name=>/\.(?:xhtml|html|htm)$/i.test(name)&&!/nav\./i.test(name));
    for(let index=0;index<entries.length;index++){
      const markup=await zip.file(entries[index]).async('string');
      const doc=new DOMParser().parseFromString(markup,'text/html');
      const value=(doc.body.textContent||'').replace(/[ \t]+/g,' ').replace(/\n\s*/g,'\n').trim();
      if(value)lines.push(value,'');
      updateProgress(job,(index+1)/Math.max(1,entries.length));
    }
  }
  const text=lines.join('\n').replace(/\n{3,}/g,'\n\n').trim();
  if(!text)throw new Error('No readable text was found in this document.');
  return blobResult(text+'\n','text/plain','txt','Readable text was extracted locally. Original layout, images, transitions, and other rich features are not included.');
}

async function convertDocument(file,from,to,options={}){
  const input=String(from||'').toLowerCase();
  const output=String(to||'').toLowerCase();
  const job=options.job||null;
  if(input==='pdf'&&output==='txt')return pdfToText(file,job);
  if(input==='docx'&&['txt','html'].includes(output))return docxConvert(file,output,options.title,job);
  if(output==='pdf'&&['txt','log','md','markdown','html','htm'].includes(input))return textToPdf(file,input,job);
  if(['xls','xlsx','xlsm','xlsb','ods','csv','tsv','json'].includes(input)&&['xlsx','csv','json','html'].includes(output))return spreadsheetConvert(file,input,output,options.title,job);
  if(['pptx','ppsx','odt','odp','epub'].includes(input)&&output==='txt')return zippedDocumentToText(file,input,job);
  const converted=convertText(await file.text(),input,output,{title:options.title});
  updateProgress(job,1);
  return blobResult(converted.text,converted.mime,converted.extension);
}

export {convertDocument};

