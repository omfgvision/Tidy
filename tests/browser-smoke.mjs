import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright');

const base=process.env.TIDY_TEST_URL||'http://127.0.0.1:4173';
const fixtures=resolve('tests/fixtures');
const browser=await chromium.launch({headless:true});
const page=await browser.newPage();
const errors=[];
page.on('pageerror',error=>errors.push(String(error)));
page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});

await page.goto(base,{waitUntil:'networkidle'});
assert.equal(await page.title(),'Tidy');
await page.setInputFiles('#fileInput',resolve(fixtures,'table.csv'));
await page.getByRole('heading',{name:'What do you want to do?'}).waitFor();
await page.getByText('Convert',{exact:true}).click();
await page.getByRole('button',{name:'.json'}).click();
await page.getByRole('button',{name:'Convert to .json'}).click();
await page.getByRole('heading',{name:'Converted'}).waitFor();
assert.match(await page.locator('.document-result').innerText(),/\.json/);
assert.equal(await page.title(),'Tidy');

await page.getByRole('button',{name:'Close'}).click();
await page.setInputFiles('#fileInput',resolve(fixtures,'photo.jpg'));
await page.getByRole('heading',{name:'What do you want to do?'}).waitFor();
await page.getByText('Convert',{exact:true}).click();
await page.getByRole('button',{name:'.png'}).click();
await page.getByRole('button',{name:'Convert to .png'}).click();
await page.getByRole('heading',{name:'Converted'}).waitFor();
assert.equal(await page.locator('.preview-box img').count(),1);

assert.deepEqual(errors,[]);
await browser.close();
console.log('browser smoke tests passed');

