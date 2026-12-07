// 안드로이드 앱(Capacitor)에서만 도는 덧붙이개. 웹 주소로 열 때는 아무것도 안 한다.
// index.html은 고치지 않고, build.sh가 이 파일을 본 스크립트보다 먼저 끼워 넣는다.
(() => {
  const Cap = window.Capacitor;
  if (!Cap || !Cap.isNativePlatform || !Cap.isNativePlatform()) return;
  const P = Cap.Plugins;
  const realFetch = window.fetch.bind(window);

  // 1) NovelAI는 브라우저 요청(CORS)을 막는다. 앱에서는 네이티브 HTTP로 보내 프록시 없이 닿게 한다.
  //    제미니·Claude는 CORS를 허락하고 스트리밍이 필요하니 웹뷰 fetch를 그대로 쓴다.
  const NATIVE_HOSTS = new Set(["image.novelai.net"]);
  const b64ToBytes = s => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input && input.url;
    let host = ""; try { host = new URL(url).hostname; } catch {}
    if (!NATIVE_HOSTS.has(host)) return realFetch(input, init);
    const headers = {}; new Headers(init.headers || {}).forEach((v, k) => { headers[k] = v; });
    let data; if (typeof init.body === "string") { try { data = JSON.parse(init.body); } catch { data = init.body; } }
    let r;
    try { r = await P.CapacitorHttp.request({ url, method: init.method || "GET", headers, data, responseType: "arraybuffer", connectTimeout: 30000, readTimeout: 300000 }); }
    catch (e) { throw new TypeError("네이티브 요청 실패: " + (e && e.message || e)); }
    // 성공하면 그림 zip이 base64로 온다. 오류 응답은 JSON 글이나 객체로 올 수 있다.
    let body;
    if (typeof r.data === "string") { try { body = b64ToBytes(r.data); } catch { body = r.data; } }
    else body = JSON.stringify(r.data == null ? "" : r.data);
    return new Response(body, { status: r.status, headers: r.headers || {} });
  };

  // 2) 웹뷰는 <a download>로 파일을 못 내려받는다. 백업·대화 txt·이미지 저장을 공유 창으로 돌린다
  //    (공유 창에서 '파일에 저장', 드라이브 등을 고른다).
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.hasAttribute("download") || !/^(blob:|data:)/.test(this.href)) return origClick.call(this);
    saveFile(this.getAttribute("download") || "file", this.href);
  };
  async function saveFile(name, href) {
    try {
      const blob = await (await realFetch(href)).blob();
      const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
      const safe = name.replace(/[\\/:*?"<>|\n\r]/g, "_");
      const { uri } = await P.Filesystem.writeFile({ path: safe, data: b64, directory: "CACHE" });
      await P.Share.share({ title: safe, files: [uri] });
    } catch (e) {
      const msg = String(e && e.message || e);
      if (!/cancel/i.test(msg)) alert("파일 저장 실패: " + msg);
    }
  }

  // 3) 뒤로 가기: 열린 창(시트·서랍)이 있으면 그것부터 닫고, 없으면 앱을 내린다.
  if (P.App) P.App.addListener("backButton", () => {
    const on = id => { const e = document.getElementById(id); return e && e.classList.contains("on"); };
    if (on("sheet") && typeof window.closeSheet === "function") return window.closeSheet();
    if (on("drawer") && typeof window.closeDrawer === "function") return window.closeDrawer();
    if (typeof window.studioBack === "function" && window.studioBack()) return;
    P.App.minimizeApp ? P.App.minimizeApp() : P.App.exitApp();
  });
})();
