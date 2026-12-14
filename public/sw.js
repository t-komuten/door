// D.O.O.R. service worker: アプリ本体だけをキャッシュする。
// Supabase / AI など外部APIの応答は一切キャッシュしない（個人データを持たない）。
const CACHE = "door-v6";
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(["./", "./index.html", "./manifest.webmanifest"])).then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 外部APIは素通し
  if (req.mode === "navigate") {
    // 画面遷移は最新を優先し、オフライン時だけキャッシュへ
    event.respondWith(fetch(req).catch(() => caches.match("./index.html")));
    return;
  }
  if (url.pathname.endsWith("/manifest.webmanifest")) {
    // manifestはアイコン更新の入口なので、古い控えを先に返さない
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }
  // キャッシュがあっても裏で最新を取り直す（画像差し替えが古いまま残らないように）
  event.respondWith(
    caches.match(req).then((hit) => {
      const network = fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      });
      return hit || network;
    })
  );
});
