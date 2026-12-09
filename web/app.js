/* 구글 드라이브 소유권 넘기기 - 브라우저 전용 웹앱
 * 서버 없이 Google Identity Services(토큰 방식)로 로그인하고
 * Drive API v3 를 직접 호출합니다. 액세스 토큰은 메모리에만 보관합니다.
 */
(() => {
  "use strict";

  const CFG = Object.assign(
    { GOOGLE_CLIENT_ID: "", ALLOWED_DOMAIN: "handong.edu", API_SLEEP_MS: 100, MAX_RETRIES: 5, SIGNUP_NOTICE: "" },
    window.APP_CONFIG || {}
  );
  const DRIVE = "https://www.googleapis.com/drive/v3";
  const SCOPE = "https://www.googleapis.com/auth/drive";
  const FOLDER_MIME = "application/vnd.google-apps.folder";
  const FILE_FIELDS = "id,name,mimeType,ownedByMe,driveId,parents,owners(emailAddress)";
  const RATE_LIMIT_REASONS = ["rateLimitExceeded", "userRateLimitExceeded"];

  const $ = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const state = {
    token: null,
    tokenExpiresAt: 0,
    tokenClient: null,
    pendingToken: null,
    user: null,
    target: "",
    items: [],
    selected: new Set(),
    results: [],
    stopRequested: false,
    running: false,
    reauth: null, // 재로그인 버튼 클릭 대기 { promise, resolve, reject }
  };

  // ------------------------------------------------------------------
  // 인증
  // ------------------------------------------------------------------
  const clientIdMissing = () =>
    !CFG.GOOGLE_CLIENT_ID || CFG.GOOGLE_CLIENT_ID.startsWith("__");

  window.onGisLoaded = () => {
    if (clientIdMissing()) return;
    state.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CFG.GOOGLE_CLIENT_ID,
      scope: SCOPE,
      hd: CFG.ALLOWED_DOMAIN,
      callback: () => {},
    });
    $("btn-login").disabled = false;
  };

  function requestToken(prompt) {
    if (!state.tokenClient) return Promise.reject(new Error("Google 로그인 모듈을 아직 불러오지 못했어요."));
    if (state.pendingToken) return state.pendingToken;
    state.pendingToken = new Promise((resolve, reject) => {
      state.tokenClient.callback = (resp) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        if (!google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
          return reject(new Error("드라이브 권한을 허용해야 사용할 수 있어요. 다시 로그인해서 ‘Google Drive 파일 보기, 수정, 생성, 삭제’ 항목에 체크해 주세요."));
        }
        state.token = resp.access_token;
        state.tokenExpiresAt = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
        resolve(state.token);
      };
      state.tokenClient.error_callback = (err) => {
        const type = err && err.type;
        reject(new Error(
          type === "popup_closed" ? "로그인 창이 닫혔어요." + (CFG.SIGNUP_NOTICE ? " ‘액세스 차단됨(403)’이 보였다면 아직 사용 신청이 안 된 계정이에요." : "") :
          type === "popup_failed_to_open" ? "로그인 창이 차단됐어요. 주소창의 팝업 차단을 풀어 주세요." :
          "로그인에 실패했어요."
        ));
      };
      state.tokenClient.requestAccessToken({ prompt, login_hint: state.user ? state.user.emailAddress : undefined });
    }).finally(() => {
      state.pendingToken = null;
    });
    return state.pendingToken;
  }

  // 사용자가 '멈추기'/'그만두기'를 눌러 재로그인 대기를 취소했을 때
  class StopError extends Error {}

  const tokenRemaining = () => (state.token ? state.tokenExpiresAt - Date.now() : 0);
  const tokenFresh = () => tokenRemaining() > 120000; // 만료 2분 전부터는 갱신 대상

  // 팝업은 사용자가 방금 클릭한 직후에만 열 수 있어요 (그 밖에는 브라우저가 차단).
  const hasUserActivation = () =>
    !!(navigator.userActivation && navigator.userActivation.isActive);

  async function ensureToken() {
    if (tokenFresh()) return state.token;
    if (state.pendingToken) {
      try { return await state.pendingToken; } catch (_) { /* 아래에서 버튼으로 재시도 */ }
    } else if (hasUserActivation()) {
      try { return await requestToken(""); } catch (_) { /* 팝업 차단 등 → 버튼으로 */ }
    }
    if (tokenFresh()) return state.token;
    // 장시간 작업 중 만료: 자동 팝업은 차단되므로 작업을 멈추고 버튼 클릭을 기다립니다.
    return waitForReauth();
  }

  // 클릭 직후(팝업 허용 시점)에 남은 시간이 짧으면 미리 새 토큰을 받아 둡니다.
  function refreshIfShort(minMs = 30 * 60 * 1000) {
    if (tokenRemaining() < minMs && state.tokenClient && !state.pendingToken) {
      requestToken("").catch(() => { /* 실패해도 작업 중 버튼으로 다시 시도 */ });
    }
  }

  const ORIGINAL_TITLE = document.title;

  function waitForReauth() {
    if (state.reauth) return state.reauth.promise;
    const r = {};
    r.promise = new Promise((resolve, reject) => { r.resolve = resolve; r.reject = reject; });
    state.reauth = r;
    showError($("reauth-error"), "");
    $("btn-reauth").disabled = false;
    $("btn-reauth-cancel").disabled = false;
    $("reauth").hidden = false;
    document.title = `⏸ 로그인 연장 필요 · ${ORIGINAL_TITLE}`;
    if (state.running) $("run-status").textContent = "로그인 연장을 기다리는 중이에요…";
    $("btn-reauth").focus();
    return r.promise;
  }

  function finishReauth(fn) {
    const r = state.reauth;
    if (!r) return;
    state.reauth = null;
    $("reauth").hidden = true;
    document.title = ORIGINAL_TITLE;
    fn(r);
  }

  function onReauthClick() {
    const btn = $("btn-reauth");
    btn.disabled = true;
    // 클릭 핸들러 안에서 바로 호출해야 팝업이 차단되지 않아요.
    requestToken("")
      .then((tok) => finishReauth((r) => r.resolve(tok)))
      .catch((e) => {
        showError($("reauth-error"), `${e.message} 다시 눌러 주세요.`);
        btn.disabled = false;
      });
  }

  function cancelReauth() {
    finishReauth((r) => r.reject(new StopError("로그인 연장을 취소했어요.")));
  }

  // ------------------------------------------------------------------
  // Drive API 호출 (재시도 포함)
  // ------------------------------------------------------------------
  class ApiError extends Error {
    constructor(status, reason, message) {
      super(message);
      this.status = status;
      this.reason = reason;
    }
  }

  async function api(method, path, { params = {}, body } = {}) {
    const url = new URL(DRIVE + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    let refreshed = false;
    for (let attempt = 1; ; attempt++) {
      const token = await ensureToken();
      let res;
      try {
        res = await fetch(url, {
          method,
          headers: Object.assign(
            { Authorization: `Bearer ${token}` },
            body ? { "Content-Type": "application/json" } : {}
          ),
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (netErr) {
        if (attempt >= CFG.MAX_RETRIES) throw new ApiError(0, "network", "네트워크 연결을 확인해 주세요.");
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      if (res.ok) return res.status === 204 ? {} : res.json();

      let payload = {};
      try { payload = await res.json(); } catch (_) { /* 본문 없음 */ }
      const err = payload.error || {};
      const reason = (err.errors && err.errors[0] && err.errors[0].reason) || "";
      const message = err.message || res.statusText;

      if (res.status === 401 && !refreshed) {
        refreshed = true;
        state.token = null;
        continue;
      }
      const retryable =
        res.status === 429 || res.status >= 500 ||
        (res.status === 403 && RATE_LIMIT_REASONS.includes(reason));
      if (retryable && attempt < CFG.MAX_RETRIES) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      throw new ApiError(res.status, reason, message);
    }
  }

  async function listAll(q) {
    const out = [];
    let pageToken;
    do {
      const r = await api("GET", "/files", {
        params: {
          q, pageSize: 1000, pageToken,
          fields: `nextPageToken,files(${FILE_FIELDS})`,
          supportsAllDrives: true, includeItemsFromAllDrives: true,
        },
      });
      out.push(...(r.files || []));
      pageToken = r.nextPageToken;
    } while (pageToken);
    return out;
  }

  // ------------------------------------------------------------------
  // 수집
  // ------------------------------------------------------------------
  function attachPaths(files, rootId) {
    const byId = new Map(files.map((f) => [f.id, f]));
    const cache = new Map();
    const pathOf = (f, depth = 0) => {
      if (cache.has(f.id)) return cache.get(f.id);
      const parent = f.parents && f.parents[0];
      let p;
      if (!parent || parent === rootId || depth > 50) p = "";
      else if (byId.has(parent)) {
        const pp = pathOf(byId.get(parent), depth + 1);
        p = pp ? `${pp}/${byId.get(parent).name}` : byId.get(parent).name;
      } else p = "…";
      cache.set(f.id, p);
      return p;
    };
    files.forEach((f) => { if (f._path === undefined) f._path = pathOf(f); });
  }

  async function collectOwned(onProgress) {
    const [root, files] = await Promise.all([
      api("GET", "/files/root", { params: { fields: "id" } }),
      listAll("'me' in owners and trashed = false"),
    ]);
    onProgress(files.length);
    attachPaths(files, root.id);
    return files;
  }

  async function collectFolder(rootId, onProgress) {
    const root = await api("GET", `/files/${encodeURIComponent(rootId)}`, {
      params: { fields: FILE_FIELDS, supportsAllDrives: true },
    });
    if (root.mimeType !== FOLDER_MIME) throw new Error("폴더 주소가 아니에요. 폴더를 열었을 때의 주소를 붙여넣어 주세요.");
    if (root.driveId) throw new Error("공유 드라이브 폴더는 소유권을 넘길 수 없어요.");

    const files = [];
    const seen = new Set([root.id]);
    if (root.ownedByMe) { root._path = ""; files.push(root); }
    const queue = [{ id: root.id, path: root.name }];
    let scanned = 1;
    while (queue.length) {
      const { id, path } = queue.shift();
      const children = await listAll(`'${id}' in parents and trashed = false`);
      for (const c of children) {
        if (seen.has(c.id) || c.driveId) continue;
        seen.add(c.id);
        scanned++;
        c._path = path;
        if (c.ownedByMe) files.push(c);
        if (c.mimeType === FOLDER_MIME) queue.push({ id: c.id, path: `${path}/${c.name}` });
      }
      onProgress(scanned);
    }
    return files;
  }

  function parseFolderId(input) {
    const s = input.trim();
    if (!s) return null;
    const m = s.match(/\/folders\/([A-Za-z0-9_-]+)/) || s.match(/[?&]id=([A-Za-z0-9_-]+)/);
    if (m) return m[1];
    if (/^[A-Za-z0-9_-]{10,}$/.test(s)) return s;
    return null;
  }

  // ------------------------------------------------------------------
  // 소유권 이전
  // ------------------------------------------------------------------
  async function transferOne(item, target) {
    const perms = await api("GET", `/files/${item.id}/permissions`, {
      params: { fields: "permissions(id,emailAddress,role,type)", supportsAllDrives: true },
    });
    const existing = (perms.permissions || []).find(
      (p) => (p.emailAddress || "").toLowerCase() === target
    );
    if (existing && existing.role === "owner") return "skipped";
    if (existing) {
      await api("PATCH", `/files/${item.id}/permissions/${existing.id}`, {
        params: { transferOwnership: true, supportsAllDrives: true },
        body: { role: "owner" },
      });
    } else {
      await api("POST", `/files/${item.id}/permissions`, {
        params: {
          transferOwnership: true, supportsAllDrives: true,
          sendNotificationEmail: true, moveToNewOwnersRoot: false,
        },
        body: { type: "user", role: "owner", emailAddress: target },
      });
    }
    return "success";
  }

  function friendlyError(e) {
    if (!(e instanceof ApiError)) return e.message || String(e);
    if (e.status === 403 && /consent|transfer/i.test(e.message))
      return "이 파일은 소유권을 넘길 수 없어요. (권한 또는 정책 제한)";
    if (e.status === 403) return "권한이 없어요. 내가 소유한 파일인지 확인해 주세요.";
    if (e.status === 404) return "파일을 찾을 수 없어요. (삭제되었거나 이동됨)";
    if (e.status === 400) return `요청이 거절됐어요: ${e.message}`;
    return `${e.status || ""} ${e.message}`.trim();
  }

  // ------------------------------------------------------------------
  // 화면
  // ------------------------------------------------------------------
  const TYPE_LABELS = {
    "application/vnd.google-apps.folder": "📁 폴더",
    "application/vnd.google-apps.document": "📄 문서",
    "application/vnd.google-apps.spreadsheet": "📊 스프레드시트",
    "application/vnd.google-apps.presentation": "📽 프레젠테이션",
    "application/vnd.google-apps.form": "📝 설문지",
    "application/vnd.google-apps.drawing": "🖌 드로잉",
    "application/vnd.google-apps.shortcut": "↪ 바로가기",
    "application/vnd.google-apps.site": "🌐 사이트",
    "application/pdf": "📕 PDF",
  };
  function typeLabel(mime) {
    if (TYPE_LABELS[mime]) return TYPE_LABELS[mime];
    if (mime.startsWith("image/")) return "🖼 이미지";
    if (mime.startsWith("video/")) return "🎞 동영상";
    if (mime.startsWith("audio/")) return "🎵 오디오";
    return "📎 파일";
  }

  function setEnabled(sectionId, on) {
    const sec = $(sectionId);
    sec.setAttribute("aria-disabled", on ? "false" : "true");
    sec.querySelectorAll("input, button").forEach((el) => { el.disabled = !on; });
  }

  function showError(el, msg) {
    el.textContent = msg || "";
    el.hidden = !msg;
  }

  function validTarget() {
    const v = $("target-email").value.trim().toLowerCase();
    if (!v) return showError($("target-error"), "받을 분 이메일을 입력해 주세요."), null;
    if (!/^[^\s@]+@[^\s@]+$/.test(v)) return showError($("target-error"), "이메일 형식이 올바르지 않아요."), null;
    if (!v.endsWith("@" + CFG.ALLOWED_DOMAIN))
      return showError($("target-error"), `@${CFG.ALLOWED_DOMAIN} 계정에만 넘길 수 있어요.`), null;
    if (state.user && v === state.user.emailAddress.toLowerCase())
      return showError($("target-error"), "본인에게는 넘길 수 없어요."), null;
    showError($("target-error"), "");
    return v;
  }

  async function onLogin() {
    const btn = $("btn-login");
    btn.disabled = true;
    try {
      await requestToken("consent");
      const about = await api("GET", "/about", { params: { fields: "user(displayName,emailAddress)" } });
      const email = (about.user.emailAddress || "").toLowerCase();
      if (!email.endsWith("@" + CFG.ALLOWED_DOMAIN)) {
        revoke();
        throw new Error(`@${CFG.ALLOWED_DOMAIN} 학교 계정으로 로그인해 주세요. (현재: ${email})`);
      }
      state.user = about.user;
      $("user-name").textContent = about.user.displayName || "";
      $("user-email").textContent = about.user.emailAddress;
      $("login-area").hidden = true;
      $("user-area").hidden = false;
      setEnabled("step-setup", true);
      $("target-email").focus();
    } catch (e) {
      alert(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  function revoke() {
    if (state.token && window.google) google.accounts.oauth2.revoke(state.token, () => {});
    state.token = null;
    state.tokenExpiresAt = 0;
  }

  function onLogout() {
    if (state.running) return;
    revoke();
    state.user = null;
    state.items = [];
    $("login-area").hidden = false;
    $("user-area").hidden = true;
    $("step-review").hidden = true;
    $("step-run").hidden = true;
    setEnabled("step-setup", false);
  }

  async function onScan() {
    const target = validTarget();
    if (!target) return;
    let folderId = null;
    if (document.querySelector('input[name="scope"]:checked').value === "folder") {
      folderId = parseFolderId($("folder-url").value);
      if (!folderId) return showError($("folder-error"), "폴더 주소를 확인해 주세요.");
    }
    showError($("folder-error"), "");
    state.target = target;

    $("step-review").hidden = false;
    $("step-run").hidden = true;
    $("review-body").hidden = true;
    $("scan-status").className = "status";
    $("scan-status").textContent = "파일을 찾는 중이에요…";
    setEnabled("step-setup", false);
    try {
      const progress = (n) => { $("scan-status").textContent = `파일을 찾는 중이에요… (${n}개 확인)`; };
      const files = folderId ? await collectFolder(folderId, progress) : await collectOwned(progress);
      const items = files.filter((f) => !f.driveId && f.ownedByMe !== false);
      // 폴더 먼저, 그다음 경로·이름 순
      items.sort((a, b) =>
        (b.mimeType === FOLDER_MIME) - (a.mimeType === FOLDER_MIME) ||
        (a._path || "").localeCompare(b._path || "", "ko") ||
        a.name.localeCompare(b.name, "ko"));
      state.items = items;
      state.selected = new Set(items.map((f) => f.id));
      if (!items.length) {
        $("scan-status").textContent = "넘길 수 있는 파일이 없어요. (내가 소유한 파일이 없거나 모두 공유 드라이브에 있어요)";
      } else {
        $("scan-status").textContent = `내가 소유한 항목 ${items.length.toLocaleString()}개를 찾았어요. 받는 분: ${target}`;
        $("filter").value = "";
        renderRows();
        $("review-body").hidden = false;
      }
    } catch (e) {
      $("scan-status").className = "status status-error";
      $("scan-status").textContent = e instanceof StopError
        ? "목록 찾기를 그만뒀어요. 다시 하려면 ‘넘길 파일 찾아보기’를 눌러 주세요."
        : "목록을 불러오지 못했어요: " + friendlyError(e);
    } finally {
      setEnabled("step-setup", true);
      syncScope();
    }
  }

  function renderRows() {
    const q = $("filter").value.trim().toLowerCase();
    const rows = state.items.filter((f) => !q || f.name.toLowerCase().includes(q));
    const MAX = 2000;
    const frag = document.createDocumentFragment();
    rows.slice(0, MAX).forEach((f) => {
      const tr = document.createElement("tr");
      const td0 = document.createElement("td");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = state.selected.has(f.id);
      cb.dataset.id = f.id;
      td0.appendChild(cb);
      const td1 = document.createElement("td");
      td1.textContent = f.name;
      const td2 = document.createElement("td");
      td2.textContent = typeLabel(f.mimeType);
      td2.className = "c-type";
      const td3 = document.createElement("td");
      td3.textContent = f._path || "내 드라이브";
      td3.className = "c-path muted";
      tr.append(td0, td1, td2, td3);
      frag.appendChild(tr);
    });
    if (rows.length > MAX) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 4;
      td.className = "muted";
      td.textContent = `… 외 ${(rows.length - MAX).toLocaleString()}개 (검색으로 좁혀 보세요)`;
      tr.appendChild(td);
      frag.appendChild(tr);
    }
    $("file-rows").replaceChildren(frag);
    updateCount();
  }

  function updateCount() {
    const n = state.selected.size;
    $("selected-count").textContent = `${n.toLocaleString()} / ${state.items.length.toLocaleString()}개 선택`;
    $("check-all").checked = n === state.items.length;
    $("check-all").indeterminate = n > 0 && n < state.items.length;
    $("btn-transfer").disabled = n === 0 || state.running;
  }

  // 실행이 끝나면 넘긴(성공·건너뜀) 항목은 목록에서 빼고, 남은 항목으로 다시 넘길 수 있게 합니다.
  function pruneTransferred() {
    const doneIds = new Set(state.results.filter((r) => r.status !== "error").map((r) => r.file_id));
    state.items = state.items.filter((f) => !doneIds.has(f.id));
    state.selected = new Set([...state.selected].filter((id) => !doneIds.has(id)));
    const left = state.items.length;
    $("scan-status").className = "status";
    if (left) {
      $("scan-status").textContent =
        `아직 넘기지 않은 항목 ${left.toLocaleString()}개가 남아 있어요. 골라서 다시 넘길 수 있어요. 받는 분: ${state.target}`;
      $("review-body").hidden = false;
      renderRows();
    } else {
      $("scan-status").textContent =
        "목록의 항목을 모두 넘겼어요. 다른 파일을 넘기려면 ‘넘길 파일 찾아보기’를 다시 눌러 주세요.";
      $("review-body").hidden = true;
    }
  }

  function onTransferClick() {
    const n = state.selected.size;
    $("confirm-text").textContent =
      `${n.toLocaleString()}개 항목의 소유권을 ${state.target} 님께 넘깁니다. 넘긴 뒤에는 받는 분만 되돌려 줄 수 있어요.`;
    $("confirm-email").value = "";
    $("confirm-ok").disabled = true;
    $("confirm-dialog").returnValue = "";
    $("confirm-dialog").showModal();
    $("confirm-email").focus();
  }

  async function runTransfer(items) {
    state.running = true;
    state.stopRequested = false;
    $("step-run").hidden = false;
    $("step-run").scrollIntoView({ behavior: "smooth", block: "start" });
    $("btn-stop").hidden = false;
    $("btn-stop").disabled = false;
    $("btn-download").hidden = true;
    $("btn-retry").hidden = true;
    $("btn-transfer").disabled = true;
    setEnabled("step-setup", false);
    $("btn-logout").disabled = true;
    $("run-status").className = "status";

    const counts = { success: 0, skipped: 0, error: 0 };
    const renderStats = (done) => {
      $("stat-success").textContent = counts.success;
      $("stat-skipped").textContent = counts.skipped;
      $("stat-error").textContent = counts.error;
      $("progress-bar").style.width = `${(done / items.length) * 100}%`;
    };
    renderStats(0);

    const warnUnload = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warnUnload);

    let done = 0;
    for (const item of items) {
      if (state.stopRequested) break;
      $("run-status").textContent = `(${done + 1}/${items.length}) ${item.name}`;
      let status, message = "";
      try {
        status = await transferOne(item, state.target);
        if (status === "skipped") message = "이미 받는 분이 소유자예요";
      } catch (e) {
        if (e instanceof StopError) break; // 처리하지 않은 항목은 기록하지 않음
        status = "error";
        message = friendlyError(e);
      }
      counts[status]++;
      state.results.push({
        timestamp: new Date().toLocaleString("sv-SE"), // 2026-12-03 10:30:00 (현지 시간)
        file_id: item.id, name: item.name, mime_type: item.mimeType,
        path: item._path || "내 드라이브", old_owner: state.user.emailAddress,
        new_owner: state.target, status, error_message: message, _item: item,
      });
      done++;
      renderStats(done);
      if (CFG.API_SLEEP_MS > 0) await sleep(CFG.API_SLEEP_MS);
    }

    window.removeEventListener("beforeunload", warnUnload);
    state.running = false;
    $("btn-stop").hidden = true;
    $("btn-download").hidden = false;
    $("btn-logout").disabled = false;
    setEnabled("step-setup", true);
    syncScope();
    pruneTransferred();

    const stopped = done < items.length;
    $("run-status").className = stopped ? "status status-warn" : counts.error ? "status status-error" : "status status-ok";
    $("run-status").textContent = stopped
      ? `멈췄어요. ${done}/${items.length}개 처리했어요.`
      : counts.error
        ? `끝났어요. ${counts.error}개는 넘기지 못했어요.`
        : "모두 넘겼어요! 🎉";

    const failed = latestFailures();
    $("btn-retry").hidden = failed.length === 0;
    const list = $("error-list");
    list.replaceChildren(...failed.map((r) => {
      const li = document.createElement("li");
      li.textContent = `${r.name} — ${r.error_message}`;
      return li;
    }));
    $("error-details").hidden = failed.length === 0;
  }

  function latestFailures() {
    const last = new Map();
    state.results.forEach((r) => last.set(r.file_id, r));
    return [...last.values()].filter((r) => r.status === "error");
  }

  function downloadCsv() {
    const cols = ["timestamp", "file_id", "name", "mime_type", "path", "old_owner", "new_owner", "status", "error_message"];
    const esc = (v) => {
      const s = String(v ?? "");
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [cols.join(",")].concat(state.results.map((r) => cols.map((c) => esc(r[c])).join(",")));
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    const ts = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    a.href = URL.createObjectURL(blob);
    a.download = `ownership_transfer_${ts}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function syncScope() {
    const folder = document.querySelector('input[name="scope"]:checked').value === "folder";
    $("folder-field").hidden = !folder;
  }

  // ------------------------------------------------------------------
  // 이벤트 연결
  // ------------------------------------------------------------------
  function init() {
    document.querySelectorAll(".domain").forEach((el) => { el.textContent = CFG.ALLOWED_DOMAIN; });
    $("target-email").placeholder = `example@${CFG.ALLOWED_DOMAIN}`;
    $("btn-login").disabled = true;
    setEnabled("step-setup", false);
    if (clientIdMissing()) $("config-warning").hidden = false;
    if (CFG.SIGNUP_NOTICE) {
      $("signup-notice").textContent = CFG.SIGNUP_NOTICE;
      $("signup-notice").hidden = false;
    }
    if (window.google && window.google.accounts) window.onGisLoaded();

    $("btn-login").addEventListener("click", onLogin);
    $("btn-logout").addEventListener("click", onLogout);
    document.querySelectorAll('input[name="scope"]').forEach((r) => r.addEventListener("change", syncScope));
    $("target-email").addEventListener("input", () => showError($("target-error"), ""));
    $("btn-scan").addEventListener("click", onScan);
    $("filter").addEventListener("input", renderRows);
    $("check-all").addEventListener("change", (e) => {
      state.selected = e.target.checked ? new Set(state.items.map((f) => f.id)) : new Set();
      renderRows();
    });
    $("file-rows").addEventListener("change", (e) => {
      const id = e.target.dataset && e.target.dataset.id;
      if (!id) return;
      if (e.target.checked) state.selected.add(id); else state.selected.delete(id);
      updateCount();
    });
    $("btn-transfer").addEventListener("click", onTransferClick);
    $("confirm-email").addEventListener("input", (e) => {
      $("confirm-ok").disabled = e.target.value.trim().toLowerCase() !== state.target;
    });
    $("confirm-dialog").addEventListener("close", () => {
      if ($("confirm-dialog").returnValue !== "ok") return;
      state.results = [];
      runTransfer(state.items.filter((f) => state.selected.has(f.id)));
    });
    // '넘기기' 클릭 직후(팝업 허용 시점)에 토큰을 미리 갱신해 장시간 작업 중 만료를 줄입니다.
    $("confirm-ok").addEventListener("click", () => refreshIfShort());
    $("btn-stop").addEventListener("click", () => {
      state.stopRequested = true;
      $("btn-stop").disabled = true;
      $("run-status").textContent = "지금 처리 중인 항목까지만 하고 멈출게요…";
      cancelReauth();
    });
    $("btn-reauth").addEventListener("click", onReauthClick);
    $("btn-reauth-cancel").addEventListener("click", () => {
      if (state.running) {
        state.stopRequested = true;
        $("btn-stop").disabled = true;
      }
      cancelReauth();
    });
    $("btn-download").addEventListener("click", downloadCsv);
    $("btn-retry").addEventListener("click", () => {
      refreshIfShort();
      runTransfer(latestFailures().map((r) => r._item));
    });
  }

  document.addEventListener("DOMContentLoaded", init);

  // 테스트용 노출
  window.__app = { parseFolderId, attachPaths, state, ensureToken };
})();
