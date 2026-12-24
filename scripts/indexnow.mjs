// Tells Bing, Yandex, Naver and Seznam (indexnow.org) that pages changed, once they are live:
//   node scripts/indexnow.mjs            every page in the sitemap
//   node scripts/indexnow.mjs 2026-12-24 only pages whose lastmod is that day or later
// The key is public by design: the engines check it against /<key>.txt on the site.
const site = 'https://sunnyputt.wwarby.com';
const key = '7401b9a301e380984969120339d777b0';
const since = process.argv[2] ?? '';

const xml = await (await fetch(`${site}/sitemap.xml`)).text();
const urlList = [...xml.matchAll(/<loc>(.*?)<\/loc>\s*<lastmod>(.*?)<\/lastmod>/g)]
  .filter(([, , lastmod]) => lastmod >= since)
  .map(([, loc]) => loc);
if (!urlList.length) throw new Error('No pages to send');

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: new URL(site).host, key, urlList }),
});
console.log(`${urlList.length} pages: ${res.status} ${res.statusText}`);
if (!res.ok) process.exit(1);
