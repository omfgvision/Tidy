import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

globalThis.window=globalThis;
globalThis.document={
  createElement(tag){return {tagName:String(tag).toUpperCase()};},
  head:{
    appendChild(script){
      readFile(fileURLToPath(script.src),'utf8')
        .then(code=>vm.runInThisContext(code,{filename:fileURLToPath(script.src)}))
        .then(()=>script.onload&&script.onload(),error=>script.onerror&&script.onerror(error));
    }
  }
};

const {convertDocument}=await import('../assets/media/document-converter.js');

const sourceText=new File(['Tidy local PDF test\nSecond line.'],'notes.txt',{type:'text/plain'});
const pdf=await convertDocument(sourceText,'txt','pdf',{title:'Tidy test'});
assert.equal(pdf.extension,'pdf');
assert.equal(pdf.blob.type,'application/pdf');
assert.ok(pdf.blob.size>100,'PDF output should contain a real document');

const extracted=await convertDocument(new File([pdf.blob],'notes.pdf',{type:'application/pdf'}),'pdf','txt');
assert.match(await extracted.blob.text(),/Tidy local PDF test/);

const docxBytes=await readFile(new URL('./fixtures/single-paragraph.docx',import.meta.url));
const docx=await convertDocument(new File([docxBytes],'sample.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),'docx','txt');
assert.ok((await docx.blob.text()).trim().length>0,'DOCX should yield readable text');

const csv=new File(['name,size\nTidy,3\n'],'sample.csv',{type:'text/csv'});
const workbook=await convertDocument(csv,'csv','xlsx');
assert.equal(workbook.extension,'xlsx');
assert.equal(workbook.blob.type,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

const json=await convertDocument(new File([workbook.blob],'sample.xlsx',{type:workbook.blob.type}),'xlsx','json');
const parsed=JSON.parse(await json.blob.text());
assert.equal(parsed.Sheet1[0].name,'Tidy');

console.log('document conversion tests passed');

