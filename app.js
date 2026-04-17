const config = window.siteConfig;

const elements = {
  sdkPill: document.getElementById("sdk-pill"),
  didomiObject: document.getElementById("didomi-object"),
  didomiConfig: document.getElementById("didomi-config"),
  remoteConfig: document.getElementById("didomi-remote-config"),
  consentApi: document.getElementById("consent-string"),
  debugLog: document.getElementById("debug-log"),
  openPreferences: document.getElementById("open-preferences"),
  refreshStatus: document.getElementById("refresh-status"),
  loginUserId: document.getElementById("login-user-id"),
  loginUser: document.getElementById("login-user"),
  loginStatus: document.getElementById("login-status"),
  openPmpPage: document.getElementById("open-pmp-page"),
};

function normalizeUserId(value) {
  return value.trim().toLowerCase();
}

function getStoredUserId() {
  return window.localStorage.getItem(config.pmp.userStorageKey) || "";
}

function setPill(element, text, className) {
  if (!element) return;
  element.textContent = text;
  element.className = `pill ${className}`;
}

function writeText(element, text) {
  if (element) {
    element.textContent = text;
  }
}

function safeStringify(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch (error) {
    return `Could not stringify value: ${error.message}`;
  }
}

function syncLoginUi() {
  const storedUserId = getStoredUserId();
  elements.loginUserId.value = storedUserId;

  if (storedUserId) {
    setPill(elements.loginStatus, `Da dang nhap: ${storedUserId}`, "pill-ok");
    elements.openPmpPage?.removeAttribute("hidden");
    return;
  }

  setPill(elements.loginStatus, "Chua dang nhap", "pill-waiting");
  elements.openPmpPage?.setAttribute("hidden", "");
}

function loginUser() {
  const userId = normalizeUserId(elements.loginUserId.value || "");

  if (!userId) {
    window.alert("Vui long nhap email hoac user ID.");
    syncLoginUi();
    return;
  }

  window.localStorage.setItem(config.pmp.userStorageKey, userId);
  setPill(elements.loginStatus, `Da dang nhap: ${userId}`, "pill-ok");
  elements.openPmpPage?.removeAttribute("hidden");
}

function getDidomiSnapshot() {
  return {
    didomi: window.Didomi,
    config: window.didomiConfig,
    remoteConfig: window.didomiRemoteConfig,
  };
}

function renderStatus() {
  const snapshot = getDidomiSnapshot();

  writeText(elements.didomiObject, snapshot.didomi ? "Loaded" : "Not found");
  writeText(elements.didomiConfig, snapshot.config ? "Present" : "Missing");
  writeText(elements.remoteConfig, snapshot.remoteConfig ? "Present" : "Missing");
  writeText(
    elements.consentApi,
    typeof snapshot.didomi?.getUserConsentStatusForPurpose === "function" ? "Purpose API available" : "Unknown"
  );

  setPill(
    elements.sdkPill,
    snapshot.didomi ? "SDK detected" : "SDK not detected",
    snapshot.didomi ? "pill-ok" : "pill-error"
  );

  elements.debugLog.textContent = [
    `[${new Date().toLocaleString()}] Didomi diagnostics`,
    "",
    `window.Didomi present: ${Boolean(snapshot.didomi)}`,
    `window.didomiConfig present: ${Boolean(snapshot.config)}`,
    `window.didomiRemoteConfig present: ${Boolean(snapshot.remoteConfig)}`,
    "",
    "window.didomiConfig:",
    safeStringify(snapshot.config),
    "",
    "window.didomiRemoteConfig:",
    safeStringify(snapshot.remoteConfig),
  ].join("\n");
}

function openConsentUi(DidomiInstance = window.Didomi) {
  if (DidomiInstance?.notice?.show && typeof DidomiInstance.notice.show === "function") {
    DidomiInstance.notice.show();
    return true;
  }

  if (DidomiInstance?.preferences?.show && typeof DidomiInstance.preferences.show === "function") {
    DidomiInstance.preferences.show("purposes");
    return true;
  }

  return false;
}

async function ensureConsentUiVisible(DidomiInstance = window.Didomi) {
  for (const waitMs of [0, 300, 800, 1500, 2500]) {
    if (waitMs) {
      await new Promise((resolve) => window.setTimeout(resolve, waitMs));
    }

    if (openConsentUi(DidomiInstance)) {
      return;
    }
  }
}

async function requestDidomiToken(userId) {
  const response = await fetch("http://localhost:3000/didomi/auth-token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.id_token) {
    const message = data?.error || `HTTP ${response.status}`;
    const error = new Error(`Khong lay duoc token Didomi: ${message}`);
    error.details = data;
    throw error;
  }

  return data.id_token;
}

async function openPmpPage() {
  const userId = normalizeUserId(elements.loginUserId.value || getStoredUserId());

  if (!userId) {
    window.alert("Vui long dang nhap truoc khi mo PMP form.");
    return;
  }

  window.localStorage.setItem(config.pmp.userStorageKey, userId);
  setPill(elements.loginStatus, "Dang xac thuc...", "pill-waiting");

  try {
    const token = await requestDidomiToken(userId);
    window.localStorage.setItem(config.pmp.tokenStorageKey, token);
    setPill(elements.loginStatus, `Da xac thuc: ${userId}`, "pill-ok");
    window.location.href = config.pmp.path;
  } catch (error) {
    setPill(elements.loginStatus, "Xac thuc that bai", "pill-error");
    window.alert(error.message || "Khong lay duoc token Didomi.");
  }
}

elements.loginUser?.addEventListener("click", loginUser);
elements.openPmpPage?.addEventListener("click", openPmpPage);
elements.openPreferences?.addEventListener("click", () => openConsentUi());
elements.refreshStatus?.addEventListener("click", renderStatus);

window.addEventListener("load", () => {
  syncLoginUi();
  renderStatus();
});

window.didomiOnReady = window.didomiOnReady || [];
window.didomiOnReady.push((Didomi) => {
  renderStatus();
  ensureConsentUiVisible(Didomi);
});
