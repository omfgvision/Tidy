import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import worker, {applySettings} from '../_worker.js';

const root = new URL('../', import.meta.url);
const indexHtml = await readFile(new URL('index.html', root), 'utf8');

// A stand-in for Cloudflare's env.ASSETS, serving the real project files.
// `overrides` replaces or removes files in /discord-embed/ for a test.
function makeEnv(overrides = {}) {
  return {
    ASSETS: {
      async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path in overrides) {
          if (overrides[path] === null) return new Response('Not found', {status: 404, headers: {'content-type': 'text/html'}});
          return new Response(overrides[path], {headers: {'content-type': 'text/plain'}});
        }
        try {
          if (path === '/' || path === '/index.html') return new Response(indexHtml, {headers: {'content-type': 'text/html; charset=utf-8'}});
          const body = await readFile(new URL('.' + path, root), 'utf8');
          return new Response(body, {headers: {'content-type': path.endsWith('.txt') ? 'text/plain' : 'text/html'}});
        } catch {
          return new Response('Not found', {status: 404, headers: {'content-type': 'text/html'}});
        }
      },
    },
  };
}

const metas = html => [...html.matchAll(/<meta\s+(?:property|name)="((?:og|twitter):[^"]+)"\s+content="([^"]*)"/g)].map(m => [m[1], m[2]]);
const get = (html, key) => metas(html).filter(([k]) => k === key).map(([, v]) => v);
const home = overrides => worker.fetch(new Request('https://tidy.cold.monster/'), makeEnv(overrides)).then(r => r.text());

// 1. With the shipped text files, the card says what it said before.
{
  const html = await home();
  assert.deepEqual(get(html, 'og:title'), ['Tidy - local-first file compressor &amp; converter']);
  assert.deepEqual(get(html, 'twitter:title'), ['Tidy - local-first file compressor &amp; converter']);
  assert.equal(get(html, 'og:description').length, 1);
  assert.deepEqual(get(html, 'og:site_name'), ['Tidy']);
  assert.deepEqual(get(html, 'og:image'), ['https://tidy.cold.monster/og-image.png', 'https://tidy.cold.monster/Icons/icon-512.png']);
  assert.deepEqual(get(html, 'og:image:width'), ['1200', '512']);
  assert.deepEqual(get(html, 'twitter:image'), ['https://tidy.cold.monster/og-image.png']);
  assert.ok(html.includes('<title>Tidy</title>'), 'page title must not change');
}

// 2. Editing the text files changes the card. An empty second image gives one image.
{
  const html = await home({
    '/discord-embed/title.txt': 'Tidy\n',
    '/discord-embed/description.txt': 'Shrink and convert files. Private & free.',
    '/discord-embed/second-image.txt': '',
  });
  assert.deepEqual(get(html, 'og:title'), ['Tidy']);
  assert.deepEqual(get(html, 'twitter:title'), ['Tidy']);
  assert.deepEqual(get(html, 'og:description'), ['Shrink and convert files. Private &amp; free.']);
  assert.deepEqual(get(html, 'twitter:description'), ['Shrink and convert files. Private &amp; free.']);
  assert.deepEqual(get(html, 'og:image'), ['https://tidy.cold.monster/og-image.png']);
  assert.deepEqual(get(html, 'og:image:width'), ['1200']);
  assert.deepEqual(get(html, 'og:image:height'), ['630']);
}

// 3. Empty description removes it. Quotes and angle brackets cannot break the tag.
{
  const html = await home({
    '/discord-embed/description.txt': '',
    '/discord-embed/title.txt': 'A "quoted" <title>',
  });
  assert.deepEqual(get(html, 'og:description'), []);
  assert.deepEqual(get(html, 'twitter:description'), []);
  assert.deepEqual(get(html, 'og:title'), ['A &quot;quoted&quot; &lt;title&gt;']);
}

// 4. Missing files or bad values leave the page's own tags alone.
{
  const html = await home({
    '/discord-embed/title.txt': null,
    '/discord-embed/main-image.txt': 'not-a-link',
  });
  assert.deepEqual(get(html, 'og:title'), ['Tidy - local-first file compressor &amp; converter']);
  assert.deepEqual(get(html, 'og:image'), ['https://tidy.cold.monster/og-image.png', 'https://tidy.cold.monster/Icons/icon-512.png']);
}

// 5. A bad size is dropped without breaking the image.
{
  const html = await home({'/discord-embed/main-image-size.txt': 'big'});
  assert.deepEqual(get(html, 'og:image').length, 2);
  assert.deepEqual(get(html, 'og:image:width'), ['512']);
}

// 6. Other pages and non-HTML files pass through untouched.
{
  const env = makeEnv();
  const res = await worker.fetch(new Request('https://tidy.cold.monster/discord-embed/title.txt'), env);
  assert.equal(await res.text(), 'Tidy - local-first file compressor & converter');
  const post = await worker.fetch(new Request('https://tidy.cold.monster/', {method: 'POST'}), env);
  assert.equal(await post.text(), indexHtml);
}

// 7. The page is otherwise byte for byte the same apart from the embed tags.
{
  const html = await home();
  const strip = s => s.replace(/<!-- Embed tags from \/discord-embed\/ -->[\s\S]*?(?=<\/head>)/, '')
    .replace(/<meta (?:property|name)="(?:og:(?:title|description|site_name|image[^"]*)|twitter:(?:title|description|image))"[^>]*>\s*/g, '');
  assert.equal(strip(html), strip(indexHtml));
}

// 8. applySettings with every setting missing changes nothing.
assert.equal(applySettings(indexHtml, {title: null, description: null, siteName: null, mainImage: null, mainImageSize: null, secondImage: null, secondImageSize: null}), indexHtml);

console.log('discord-embed tests passed');

