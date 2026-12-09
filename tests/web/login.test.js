// 로그인 화면 안내
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./harness");

let app;
before(async () => { app = await setup({ files: 1 }); });
after(() => app && app.close());

test("로그인 버튼 아래에 사용 신청 안내(SIGNUP_NOTICE)가 보인다", async () => {
  const { page } = app;
  await page.goto("http://app.test/index.html");
  await page.waitForSelector("#signup-notice:not([hidden])");
  const text = await page.textContent("#signup-notice");
  assert.match(text, /사용 신청/);
  await page.screenshot({ path: process.env.SHOT || "/dev/null", clip: { x: 0, y: 0, width: 1000, height: 420 } });
});

test("로그인 후에는 안내가 로그인 영역과 함께 숨겨진다", async () => {
  const { page } = app;
  await page.click("#btn-login");
  await page.waitForSelector("#user-area:not([hidden])");
  assert.equal(await page.isVisible("#signup-notice"), false);
  assert.deepEqual(app.errors, []);
});
