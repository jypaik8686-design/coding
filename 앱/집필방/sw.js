// 망 먼저, 끊기면 저장해 둔 것(짤뽑기최적화와 같은 방식). 고친 파일이 바로 보이고, 오프라인이면 마지막으로 받은 것이 뜬다.
const VERSION = "집필방-v3.5";
const PRE = "집필방-"; // 같은 주소의 다른 앱 캐시는 건드리지 않는다
const SHELL = ["./", "index.html", "style.css", "app.js", "core.js", "plan.js", "ai.js", "gemini.js", "openrouter.js", "store.js", "presets.js", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PRE) && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  if (new URL(e.request.url).origin !== location.origin) return; // Gemini·오픈라우터 같은 바깥 요청은 건드리지 않는다
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(VERSION).then((c) => c.put(e.request, copy)).catch(() => {})); }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error())))
  );
});
