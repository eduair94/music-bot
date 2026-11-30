#!/usr/bin/env node
/**
 * Tell IndexNow engines (Bing, Yandex, Seznam, Naver; DuckDuckGo and ChatGPT
 * search read Bing's index) that pages changed, so they recrawl in hours
 * instead of weeks.
 *
 *   node scripts/indexnow.mjs                 # every URL in the live sitemap
 *   node scripts/indexnow.mjs /alternatives   # only URLs whose path starts with this
 *
 * The key is public by design: IndexNow proves ownership by fetching
 * https://<host>/<key>.txt, which dashboard/public/<key>.txt serves.
 */

const SITE = process.env.SITE_URL || "https://music-bot.checkleaked.com";
const KEY = "05ca3d8ae44bbe2e7183e7359f2d8141";
const prefix = process.argv[2];

const host = new URL(SITE).host;
const keyLocation = `${SITE}/${KEY}.txt`;

const keyRes = await fetch(keyLocation);
if (!keyRes.ok || (await keyRes.text()).trim() !== KEY) {
  console.error(`Key file not live at ${keyLocation} (HTTP ${keyRes.status}). Deploy the dashboard first.`);
  process.exit(1);
}

const xml = await (await fetch(`${SITE}/sitemap.xml`)).text();
let urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
if (prefix) urls = urls.filter((u) => new URL(u).pathname.startsWith(prefix));
if (urls.length === 0) {
  console.error("No URLs to submit.");
  process.exit(1);
}

const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host, key: KEY, keyLocation, urlList: urls }),
});
// 200 = accepted, 202 = accepted, key validation pending. 4xx = see https://www.indexnow.org/documentation
console.log(`IndexNow: HTTP ${res.status} for ${urls.length} URLs`);
if (res.status >= 400) {
  console.error(await res.text());
  process.exit(1);
}
