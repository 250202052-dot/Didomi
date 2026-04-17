const ui = {
  widgetSection: document.getElementById("widget-section"),
  submit: document.getElementById("submit-request"),
  status: document.getElementById("request-status"),
  name: document.getElementById("pmp-name"),
  phone: document.getElementById("pmp-phone"),
  email: document.getElementById("pmp-email"),
  description: document.getElementById("pmp-description"),
  ack: document.getElementById("pmp-ack"),
};

const didomiBridge = {
  pendingReceiver: document.getElementById("pending-receiver"),
};

function setStatus(text, color = "#6d6158") {
  if (!ui.status) return;
  ui.status.textContent = text;
  ui.status.style.color = color;
}

function dispatchDidomiEvent(target, name, detail) {
  if (!target) return;
  target.dispatchEvent(new CustomEvent(name, {
    detail,
    bubbles: true,
    composed: true,
  }));
}

function delay(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function decodeJwtPayload(token) {
  if (typeof token !== "string" || token.split(".").length !== 3) return null;
  try {
    const payload = token.split(".")[1];
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const json = atob(padded);
    return JSON.parse(json);
  } catch (error) {
    return null;
  }
}

function isTokenValid(token) {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return Boolean(token);
  const expMs = Number(payload.exp) * 1000;
  return expMs - 60000 > Date.now();
}

function isDidomiWidgetsReady() {
  return Boolean(window.DidomiWidgets?.updateToken);
}

const didomiReadyPromise = new Promise((resolve) => {
  if (isDidomiWidgetsReady()) {
    resolve();
    return;
  }
  window.didomiWidgetsOnReady = window.didomiWidgetsOnReady || [];
  window.didomiWidgetsOnReady.push(resolve);
});

async function waitForDidomiWidgets(timeoutMs = 12000) {
  if (isDidomiWidgetsReady()) {
    return;
  }
  await Promise.race([
    didomiReadyPromise,
    delay(timeoutMs).then(() => {
      throw new Error("DidomiWidgets chưa sẵn sàng.");
    }),
  ]);
}

async function requestDidomiToken(userId) {
  const response = await fetch(`${window.location.origin}/didomi/auth-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.id_token) {
    const message = data?.error || `HTTP ${response.status}`;
    const error = new Error(`Không lấy được token Didomi: ${message}`);
    error.details = data;
    throw error;
  }

  return data.id_token;
}

async function ensureAuthToken() {
  const email = ui.email?.value?.trim().toLowerCase();
  if (!email) {
    throw new Error("Vui lòng nhập email để xác thực.");
  }

  await waitForDidomiWidgets();
  const cachedToken = window.localStorage.getItem("didomi_auth_token");
  if (cachedToken && isTokenValid(cachedToken)) {
    // console.log("[PMP] Reusing valid didomi_auth_token from localStorage");
    if (window.DidomiWidgets?.updateToken) {
      window.DidomiWidgets.updateToken(cachedToken);
    }
    return;
  }

  // console.log("[PMP] Requesting new didomi_auth_token from backend");
  const token = await requestDidomiToken(email);
  window.localStorage.setItem("didomi_auth_token", token);

  if (window.DidomiWidgets?.updateToken) {
    window.DidomiWidgets.updateToken(token);
  }
}

function validateForm() {
  if (ui.ack && !ui.ack.checked) {
    throw new Error("Vui lòng xác nhận thông tin cung cấp là chính xác.");
  }

  const selectedRights = Array.from(document.querySelectorAll("input[name='dsar-rights']:checked"));
  if (!selectedRights.length) {
    throw new Error("Vui lòng chọn ít nhất 1 yêu cầu.");
  }
}

function buildRequestMetadata() {
  return {
    source: "pmp",
    full_name: ui.name?.value?.trim() || "",
    phone: ui.phone?.value?.trim() || "",
    description: ui.description?.value?.trim() || "",
  };
}

function buildDidomiDebugSnapshot() {
  const userId = ui.email?.value?.trim().toLowerCase() || "";
  const eventMetadata = buildRequestMetadata();

  return {
    currentFormValues: {
      full_name: ui.name?.value?.trim() || "",
      phone: ui.phone?.value?.trim() || "",
      email: userId,
      description: ui.description?.value?.trim() || "",
    },
    authTokenRequest: {
      endpoint: `${window.location.origin}/didomi/auth-token`,
      body: {
        userId,
      },
    },
    savePendingConsentsEvent: {
      eventName: "didomi:save-pending-consents",
      detail: {
        metadata: eventMetadata,
      },
    },
    expectedDidomiStorage: {
      event_metadata: eventMetadata,
      user_metadata: "Not used in current flow",
      user_record_metadata: "Only source:pmp may exist if the user was created by backend",
    },
  };
}

window.pmpDebug = {
  inspect() {
    const snapshot = buildDidomiDebugSnapshot();
    console.log("[PMP Debug] Snapshot:", snapshot);
    return snapshot;
  },
};

function collectPreferenceUpdates() {
  const checked = Array.from(document.querySelectorAll("input[name='dsar-rights']:checked"));
  const grouped = new Map();

  checked.forEach((input) => {
    const purposeId = input.dataset.purposeId;
    const preferenceId = input.dataset.preferenceId;
    const valueId = input.dataset.valueId;

    if (!purposeId || !preferenceId || !valueId) return;

    const key = `${purposeId}::${preferenceId}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        purposeId,
        preferenceId,
        values: new Set(),
      });
    }

    grouped.get(key).values.add(valueId);
  });

  return Array.from(grouped.values()).map((item) => ({
    purposeId: item.purposeId,
    preferenceId: item.preferenceId,
    value: Array.from(item.values).join(","),
  }));
}

async function submitRequest() {
  validateForm();
  setStatus("Đang gửi yêu cầu...", "#8a5a00");

  try {
    await ensureAuthToken();

    const preferenceUpdates = collectPreferenceUpdates();
    if (!preferenceUpdates.length) {
      throw new Error("Không tìm thấy preference nào để gửi.");
    }

    const purposeIds = [...new Set(preferenceUpdates.map((x) => x.purposeId))];
    const debugPayload = {
      purposes: Object.fromEntries(purposeIds.map((id) => [id, true])),
      preferences: preferenceUpdates.reduce((acc, item) => {
        if (!acc[item.purposeId]) acc[item.purposeId] = {};
        acc[item.purposeId][item.preferenceId] = item.value;
        return acc;
      }, {}),
    };
    // console.log("[PMP] Payload sent to Didomi:", debugPayload);

    // 1) bật purpose
    purposeIds.forEach((purposeId) => {
      // console.log("[PMP] didomi:set-pending-consents (purpose)", { purposeId, value: true });
      dispatchDidomiEvent(
        didomiBridge.pendingReceiver,
        "didomi:set-pending-consents",
        {
          purposeId,
          value: true,
        }
      );
    });

    // 2) gửi preference values
    preferenceUpdates.forEach((update) => {
      // console.log("[PMP] didomi:set-pending-consents (preference)", update);
      dispatchDidomiEvent(
        didomiBridge.pendingReceiver,
        "didomi:set-pending-consents",
        update
      );
    });

    // 3) save
    dispatchDidomiEvent(
      didomiBridge.pendingReceiver,
      "didomi:save-pending-consents",
      {
        metadata: buildRequestMetadata(),
      }
    );
    // console.log("[PMP] didomi:save-pending-consents dispatched");

    // Fallback: nếu không có phản hồi, báo lỗi rõ ràng.
    window.setTimeout(() => {
      if (ui.status && ui.status.textContent?.includes("Đang gửi")) {
        setStatus("Không nhận được phản hồi từ Didomi. Vui lòng kiểm tra kết nối hoặc token.", "#8c2f1e");
      }
    }, 8000);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), "#8c2f1e");
  }
}

ui.submit?.addEventListener("click", () => {
  try {
    submitRequest();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error), "#8c2f1e");
  }
});


document.addEventListener("didomi:save-pending-consents-loading", () => {
  setStatus("Đang lưu consent...", "#8a5a00");
});

document.addEventListener("didomi:save-pending-consents-success", () => {
  setStatus("Đã ghi nhận yêu cầu và lưu consent.", "#26734d");
});

document.addEventListener("didomi:save-pending-consents-error", (event) => {
  const detail = event?.detail ? JSON.stringify(event.detail) : "Không rõ nguyên nhân";
  setStatus(`Lưu consent thất bại: ${detail}`, "#8c2f1e");
});


