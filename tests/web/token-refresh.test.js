// 장시간 작업 중 로그인(토큰) 만료 처리
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./harness");

const N = 30;
let app;

before(async () => {
  app = await setup({ files: N });
  await app.login();
  await app.scan();
});
after(() => app && app.close());

test("넘기기 클릭 시 남은 시간이 30분 미만이면 미리 토큰을 갱신한다", async () => {
  const { page } = app;
  await page.evaluate(() => { window.__app.state.tokenExpiresAt = Date.now() + 10 * 60 * 1000; });
  const before = (await app.snapshot()).tokenReqs;
  await app.startTransfer();
  await page.waitForFunction((n) => window.__tokenReqs > n, before);
  assert.equal((await app.snapshot()).blocked, 0);
});

test("진행 중 만료되면 팝업을 띄우지 않고 멈춘 뒤, 버튼으로 연장하면 이어서 끝까지 진행한다", async () => {
  const { page } = app;
  await app.waitProcessing(9);
  await app.waitActivationLapse();
  await app.expireToken();
  await page.waitForSelector("#reauth:not([hidden])");

  const paused = await app.snapshot();
  await page.waitForTimeout(1000);
  const later = await app.snapshot();
  assert.equal(later.results, paused.results, "배너가 떠 있는 동안 진행이 멈춰야 함");
  assert.equal(later.blocked, 0, "사용자 클릭 없이 팝업을 시도하면 안 됨");
  assert.match(later.title, /로그인 연장 필요/);
  assert.match(later.runStatus, /로그인 연장을 기다리는 중/);

  await page.click("#btn-reauth");
  await page.waitForSelector("#reauth", { state: "hidden" });
  await app.waitIdle();

  const done = await app.snapshot();
  assert.equal(done.results, N);
  assert.equal(done.runStatus, "모두 넘겼어요! 🎉");
  assert.doesNotMatch(done.title, /로그인 연장 필요/);
  const lastToken = app.tokensSeen.at(-1);
  assert.equal(lastToken, `Bearer tok${done.tokenReqs}`, "연장 후에는 새 토큰을 써야 함");
});

test("만료 대기 중 '그만두기'를 누르면 멈추고, 처리하지 않은 항목은 기록하지 않는다", async () => {
  const { page } = app;
  await app.scan();
  await app.startTransfer();
  await app.waitProcessing(9);
  await app.waitActivationLapse();
  await app.expireToken();
  await page.waitForSelector("#reauth:not([hidden])");
  await page.click("#btn-reauth-cancel");
  await app.waitIdle(5000);

  const s = await app.snapshot();
  assert.ok(s.results > 0 && s.results < N, `일부만 기록되어야 함 (results=${s.results})`);
  assert.match(s.runStatus, /^멈췄어요\./);
  assert.match(s.runStatusClass, /status-warn/);
  assert.ok(!s.reauthVisible);
});

test("목록을 찾는 중 만료되어 '그만두기'를 누르면 안내 문구를 보여 준다", async () => {
  const { page } = app;
  await app.waitActivationLapse();
  await app.expireToken();
  // 사용자 활성화 없는 클릭(스크립트 클릭)으로 스캔 시작 → 팝업 대신 배너
  await page.evaluate(() => document.getElementById("btn-scan").click());
  await page.waitForSelector("#reauth:not([hidden])");
  await page.click("#btn-reauth-cancel");
  await page.waitForFunction(() => /그만뒀어요/.test(document.getElementById("scan-status").textContent));
});

test("페이지 오류가 없다", () => {
  assert.deepEqual(app.errors, []);
});
