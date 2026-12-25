// 망 먼저, 끊기면 저장해 둔 것. 온라인이면 고친 파일이 바로 보이고, 오프라인이면 마지막으로 받은 것이 뜬다.
// 대가: 망이 아주 느리면 첫 화면도 그만큼 느리다. 그게 문제가 되면 그때 캐시 먼저로 바꾸고 VERSION을 올려 가며 쓴다.
const VERSION = "짤뽑기최적화-v69";
const PRE = "짤뽑기최적화-"; // 같은 주소의 다른 앱 캐시는 건드리지 않는다(전문가 검토 2026-12-15 2번)
const SHELL = ["./", "index.html", "style.css", "app.js", "assistant.js", "presets.js", "think.js", "../해체기/risu.js", "../짤뽑기/slots.js", "../짤뽑기/slots.json", "manifest.webmanifest", "icon.svg", "tags.json", "dict.js", "icon-180.png", "icon-192.png", "icon-512.png", "icon-mask-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith(PRE) && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  if (new URL(e.request.url).origin !== location.origin) return; // 밖으로 나가는 요청은 건드리지 않는다
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }) // GitHub Pages가 max-age=600을 붙여서, 그냥 fetch면 고친 뒤 10분 동안 옛 파일이 뜬다. 매번 서버에 바뀌었는지 묻는다
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil(caches.open(VERSION).then((c) => c.put(e.request, copy)).catch(() => {}));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || (e.request.mode === "navigate" ? caches.match("index.html") : Response.error())))
  );
});
