// 실행 후 남은 항목으로 다시 넘기기
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("./harness");

const N = 30;
const failIds = new Set(["f3", "f7"]);
let app;

before(async () => {
  app = await setup({ files: N, failIds });
  await app.login();
  await app.scan();
});
after(() => app && app.close());

test("실행 중에는 체크박스를 눌러도 넘기기 버튼이 켜지지 않는다", async () => {
  const { page } = app;
  await app.startTransfer();
  await page.click("#file-rows input >> nth=5");
  await page.click("#file-rows input >> nth=5");
  assert.equal((await app.snapshot()).btnTransferDisabled, true);
  await app.waitIdle();
});

test("실패한 항목만 목록에 남고 넘기기 버튼이 다시 켜진다", async () => {
  const s = await app.snapshot();
  assert.equal(s.items, failIds.size);
  assert.equal(s.selected, failIds.size);
  assert.equal(s.btnTransferDisabled, false);
  assert.equal(s.reviewHidden, false);
  assert.match(s.scanStatus, /아직 넘기지 않은 항목 2개/);
  assert.match(s.runStatusClass, /status-error/);
  const rowIds = await app.page.$$eval("#file-rows input", (els) => els.map((e) => e.dataset.id).sort());
  assert.deepEqual(rowIds, [...failIds].sort());
});

test("남은 항목을 모두 넘기면 목록을 숨기고 다시 찾기를 안내한다", async () => {
  failIds.clear();
  await app.startTransfer();
  await app.waitIdle();
  const s = await app.snapshot();
  assert.equal(s.items, 0);
  assert.equal(s.btnTransferDisabled, true);
  assert.equal(s.reviewHidden, true);
  assert.match(s.scanStatus, /모두 넘겼어요/);
  assert.match(s.runStatusClass, /status-ok/);
});

test("중간에 멈추면 처리하지 않은 항목이 남고 다시 넘길 수 있다 (멈춤은 주의색)", async () => {
  await app.scan();
  await app.startTransfer();
  await app.waitProcessing(6);
  await app.page.click("#btn-stop");
  await app.waitIdle();
  const s = await app.snapshot();
  assert.equal(s.items, N - s.results);
  assert.ok(s.items > 0);
  assert.equal(s.btnTransferDisabled, false);
  assert.match(s.runStatus, /^멈췄어요\./);
  assert.match(s.runStatusClass, /status-warn/);
});

test("페이지 오류가 없다", () => {
  assert.deepEqual(app.errors, []);
});
