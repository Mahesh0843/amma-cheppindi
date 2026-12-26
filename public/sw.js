const SHELL = "shell-v4";
const FILES = ["/", "/app.css", "/js/app.js", "/js/api.js", "/js/audio.js", "/js/box.js", "/js/call-words.js", "/js/listener.js", "/js/phone-app.js", "/js/phone-talk.js", "/js/rules.js", "/js/samples.js", "/js/store.js", "/icons/icon-192.png", "/manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Another app shared a voice note: keep the file, then open the app.
async function receiveShare(request) {
  try {
    const file = (await request.formData()).getAll("audio").find((f) => f instanceof File && f.size > 0);
    if (!file) return Response.redirect("/?share=empty", 303);
    const cache = await caches.open("shared");
    await cache.put("/shared-audio", new Response(file, { headers: { "content-type": file.type || "audio/ogg" } }));
    return Response.redirect("/?share=ready", 303);
  } catch {
    return Response.redirect("/?share=retry", 303);
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (request.method === "POST" && url.pathname === "/share") return event.respondWith(receiveShare(request));
  if (request.method !== "GET" || url.pathname.startsWith("/api/")) return;
  // Newest version first; the saved copy only when offline.
  event.respondWith(
    fetch(request).catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? Response.error()),
  );
});
