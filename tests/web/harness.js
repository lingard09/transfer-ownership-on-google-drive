// 웹앱 브라우저 테스트용 공통 환경
// - web/ 폴더를 가짜 오리진(http://app.test)으로 서빙 (서버 불필요)
// - Google 로그인(GIS)과 Drive API 를 가짜로 대체
// - 실제 Google 계정·네트워크를 쓰지 않음
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

// WEB_DIR 환경 변수로 빌드 결과물 등 다른 폴더를 시험할 수 있음
const WEB_DIR = process.env.WEB_DIR ? path.resolve(process.env.WEB_DIR) : path.resolve(__dirname, "../../web");
const ORIGIN = "http://app.test";
const ME = "me@handong.edu";
const TARGET = "you@handong.edu";

// 가짜 GIS. 실제 브라우저처럼 '사용자 클릭 직후'가 아니면 팝업을 차단합니다.
// Playwright 의 page.evaluate 는 사용자 제스처로 취급되어 navigator.userActivation 이
// 계속 활성으로 보이므로, 실제(trusted) 클릭 후 1초 동안만 활성으로 보이게 감쌉니다.
const FAKE_GIS = `
  let lastTrusted = 0;
  document.addEventListener("click", (e) => { if (e.isTrusted) lastTrusted = Date.now(); }, true);
  Object.defineProperty(Navigator.prototype, "userActivation", { get() {
    return { get isActive() { return Date.now() - lastTrusted < 1000; } };
  } });
  window.__tokenReqs = 0; window.__blocked = 0;
  window.google = { accounts: { oauth2: {
    initTokenClient(cfg) {
      const c = { callback: cfg.callback, error_callback: null,
        requestAccessToken() {
          if (!navigator.userActivation.isActive) {
            window.__blocked++;
            setTimeout(() => c.error_callback && c.error_callback({ type: "popup_failed_to_open" }), 10);
            return;
          }
          window.__tokenReqs++;
          setTimeout(() => c.callback({ access_token: "tok" + window.__tokenReqs, expires_in: 3600 }), 50);
        } };
      return c;
    },
    hasGrantedAllScopes: () => true,
    revoke: () => {},
  } } };
`;

/**
 * @param {object} opts
 * @param {number} opts.files    가짜 드라이브의 파일 수
 * @param {Set<string>} opts.failIds  소유권 이전이 403 으로 실패할 파일 id
 * @param {number} opts.sleepMs  API_SLEEP_MS (항목 사이 대기)
 */
async function setup({ files = 30, failIds = new Set(), sleepMs = 250 } = {}) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  const errors = [];
  const tokensSeen = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push("alert: " + d.message()); d.dismiss(); });
  await page.addInitScript(FAKE_GIS);

  await page.route("https://accounts.google.com/**", (r) => r.fulfill({ body: "", contentType: "text/javascript" }));
  await page.route("https://cdn.jsdelivr.net/**", (r) => r.fulfill({ body: "" }));
  await page.route(ORIGIN + "/**", (r) => {
    const p = new URL(r.request().url()).pathname.replace(/^\//, "") || "index.html";
    let body = fs.readFileSync(path.join(WEB_DIR, p), "utf8");
    if (p === "config.js") {
      body = body
        .replace("__GOOGLE_CLIENT_ID__", "test.apps.googleusercontent.com")
        .replace(/API_SLEEP_MS: \d+/, `API_SLEEP_MS: ${sleepMs}`);
    }
    const type = p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css" : "text/html";
    r.fulfill({ body, contentType: type });
  });
  await page.route("https://www.googleapis.com/**", (r) => {
    const req = r.request();
    const u = new URL(req.url());
    tokensSeen.push(req.headers().authorization);
    const json = (o, status = 200) => r.fulfill({ status, body: JSON.stringify(o), contentType: "application/json" });
    if (u.pathname.endsWith("/about")) return json({ user: { displayName: "테스터", emailAddress: ME } });
    if (u.pathname.endsWith("/files/root")) return json({ id: "ROOT" });
    if (u.pathname.endsWith("/files")) {
      return json({ files: Array.from({ length: files }, (_, i) => ({
        id: "f" + i, name: `파일${i}`, mimeType: "text/plain", ownedByMe: true, parents: ["ROOT"],
      })) });
    }
    if (u.pathname.endsWith("/permissions") && req.method() === "GET") return json({ permissions: [] });
    if (u.pathname.endsWith("/permissions") && req.method() === "POST") {
      const fileId = u.pathname.split("/").at(-2);
      if (failIds.has(fileId)) {
        return json({ error: { message: "forbidden", errors: [{ reason: "forbidden" }] } }, 403);
      }
      return json({ id: "p" });
    }
    json({});
  });

  const app = {
    browser, page, errors, tokensSeen,

    // 화면·상태 요약
    snapshot: () => page.evaluate(() => {
      const s = window.__app.state;
      const $ = (id) => document.getElementById(id);
      return {
        items: s.items.length, selected: s.selected.size, results: s.results.length, running: s.running,
        tokenReqs: window.__tokenReqs, blocked: window.__blocked,
        btnTransferDisabled: $("btn-transfer").disabled,
        reviewHidden: $("review-body").hidden,
        reauthVisible: !$("reauth").hidden,
        title: document.title,
        scanStatus: $("scan-status").textContent,
        runStatus: $("run-status").textContent,
        runStatusClass: $("run-status").className,
      };
    }),

    async login() {
      await page.goto(ORIGIN + "/index.html");
      await page.click("#btn-login");
      await page.waitForSelector("#user-area:not([hidden])");
      await page.fill("#target-email", TARGET);
    },

    async scan() {
      await page.click("#btn-scan");
      await page.waitForSelector("#review-body:not([hidden])");
      await page.waitForFunction(() => !document.getElementById("btn-transfer").disabled);
    },

    async startTransfer() {
      await page.click("#btn-transfer");
      await page.fill("#confirm-email", TARGET);
      await page.click("#confirm-ok");
      await page.waitForFunction(() => window.__app.state.running);
    },

    waitIdle: (timeout = 30000) =>
      page.waitForFunction(() => !window.__app.state.running, null, { timeout }),

    // 진행 문구가 "(n/" 로 시작할 때까지 대기 (이번 실행 기준)
    waitProcessing: (n) =>
      page.waitForFunction((n) => document.getElementById("run-status").textContent.startsWith(`(${n}/`), n),

    // 토큰을 즉시 만료 처리
    expireToken: () => page.evaluate(() => { window.__app.state.tokenExpiresAt = Date.now(); }),

    // 사용자 클릭 직후 상태(팝업 허용)가 끝나도록 대기
    waitActivationLapse: () => page.waitForTimeout(1200),

    close: () => browser.close(),
  };
  return app;
}

module.exports = { setup, TARGET };
