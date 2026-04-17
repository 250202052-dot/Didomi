import { useEffect, useState } from "react";

// ID script loader Didomi để tránh chèn SDK nhiều lần.
const DIDOMI_SCRIPT_ID = "didomi-sdk-loader";
// Container ID của headless widget đã cấu hình trên Didomi.
const WIDGET_ID = "ReEeQGGQ";

// Danh sách các lựa chọn PMP được map sẵn sang purpose/preference/value của Didomi.
const RIGHTS = [
  { label: "rut lai su dong y", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "fExE3bt6" },
  { label: "xoa/huy/khu nhan dang du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "yKtyrLfU" },
  { label: "han che xu ly du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "AkYRWiEQ" },
  { label: "tu choi xu ly du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "DwdqgAdm" },
  { label: "truy cap du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "fYXAWQ3m" },
  { label: "chinh sua du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "fMX3qTmr" },
  { label: "cung cap du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "PceCD9GK" },
  { label: "chuyen giao du lieu", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "UnxtBRnb" },
  { label: "khieu nai", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "wxMP9XTG" },
  { label: "boi thuong thiet hai", purposeId: "yeucauth-T2CDEdeC", preferenceId: "bCezfRzN", valueId: "V9ghJpA4" },
];

function loadDidomiSdk() {
  if (document.getElementById(DIDOMI_SCRIPT_ID)) {
    return;
  }

  const script = document.createElement("script");
  script.id = DIDOMI_SCRIPT_ID;
  script.type = "text/javascript";
  script.async = true;
  script.charset = "utf-8";
  script.src = "https://sdk.privacy-center.org/v2/loader.js";
  document.head.appendChild(script);
}

// Giải mã phần payload của JWT để đọc thời gian hết hạn token ở phía frontend.
function decodeJwtPayload(token) {
  if (typeof token !== "string" || token.split(".").length !== 3) return null;
  try {
    const payload = token.split(".")[1];
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

// Kiểm tra didomi_auth_token còn hạn hay không để quyết định reuse hay xin token mới.
function isTokenValid(token) {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  return payload.exp * 1000 - 60000 > Date.now();
}

// Chờ DidomiWidgets sẵn sàng trước khi gọi updateToken hoặc bắn event vào widget.
function waitForDidomiWidgets(timeoutMs = 12000) {
  if (window.DidomiWidgets?.updateToken) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      reject(new Error("DidomiWidgets not ready"));
    }, timeoutMs);

    window.didomiWidgetsOnReady = window.didomiWidgetsOnReady || [];
    window.didomiWidgetsOnReady.push(() => {
      window.clearTimeout(timeout);
      resolve();
    });
  });
}

// Gọi backend để đổi userId thành id_token dùng cho PMP ở frontend.
async function requestDidomiToken(userId) {
  const response = await fetch(`${window.location.origin}/didomi/auth-token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.id_token) {
    const message = data?.error || `HTTP ${response.status}`;
    throw new Error(`Unable to get Didomi token: ${message}`);
  }

  return data.id_token;
}

// Bọc việc dispatch CustomEvent để gửi lệnh vào headless widget của Didomi.
function dispatchDidomiEvent(target, name, detail) {
  target?.dispatchEvent(
    new CustomEvent(name, {
      detail,
      bubbles: true,
      composed: true,
    })
  );
}

// Gom các checkbox đã chọn thành payload preference theo đúng format Didomi mong đợi.
function buildPreferenceUpdates(selectedRights) {
  const selected = RIGHTS.filter((item) => selectedRights.includes(item.valueId));
  const grouped = new Map();

  selected.forEach((item) => {
    const key = `${item.purposeId}::${item.preferenceId}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        purposeId: item.purposeId,
        preferenceId: item.preferenceId,
        values: new Set(),
      });
    }
    grouped.get(key).values.add(item.valueId);
  });

  return Array.from(grouped.values()).map((entry) => ({
    purposeId: entry.purposeId,
    preferenceId: entry.preferenceId,
    value: Array.from(entry.values).join(","),
  }));
}

export default function PmpReact(props) {
  // State quản lý toàn bộ dữ liệu form PMP phía frontend.
  const [form, setForm] = useState({
    fullName: "",
    phone: "",
    email: "",
    description: "",
    ack: false,
    rights: [],
  });
  // State dùng để hiển thị trạng thái submit hoặc lỗi cho người dùng.
  const [status, setStatus] = useState("");

  // Gắn didomiConfig lên window theo đúng public API key truyền từ ngoài vào component.
  useEffect(() => {
    const apiKey = props.DIDOMI_PUBLIC_APIKEY;
    if (!apiKey) {
      return;
    }

    window.didomiConfig = {
      apiKey: apiKey,
      app: {
        apiKey: apiKey,
      },
      components: {
        version: 2,
      },
      widgets: [],
      user: {
        shouldReadTokenFromLocalStorage: true,
      },
    };
  }, [props.DIDOMI_PUBLIC_APIKEY]);

  // Sau khi có config thì mới load SDK Didomi.
  useEffect(() => {
    if (!props.DIDOMI_PUBLIC_APIKEY) {
      return;
    }

    loadDidomiSdk();
  }, [props.DIDOMI_PUBLIC_APIKEY]);

  // Cập nhật các field text/checkbox cơ bản của form.
  function updateField(field, value) {
    setForm((current) => ({
      ...current,
      [field]: value,
    }));
  }

  // Toggle danh sách quyền được chọn trong form PMP.
  function toggleRight(valueId) {
    setForm((current) => ({
      ...current,
      rights: current.rights.includes(valueId)
        ? current.rights.filter((item) => item !== valueId)
        : [...current.rights, valueId],
    }));
  }

  // Đảm bảo frontend luôn có id_token hợp lệ trước khi gửi consent vào Didomi.
  async function ensureAuthToken() {
    const userId = form.email.trim().toLowerCase();
    if (!userId) {
      throw new Error("Please enter email to authenticate.");
    }

    await waitForDidomiWidgets();
    const cachedToken = window.localStorage.getItem("didomi_auth_token");
    if (cachedToken && isTokenValid(cachedToken)) {
      window.DidomiWidgets?.updateToken?.(cachedToken);
      return;
    }

    const token = await requestDidomiToken(userId);
    window.localStorage.setItem("didomi_auth_token", token);
    window.DidomiWidgets?.updateToken?.(token);
  }

  // Validate form, cập nhật pending consents và yêu cầu Didomi lưu request PMP.
  async function handleSubmit() {
    if (!form.email.trim()) {
      setStatus("Please enter email.");
      return;
    }

    if (!form.ack) {
      setStatus("Please confirm the declaration first.");
      return;
    }

    if (!form.rights.length) {
      setStatus("Please select at least one request.");
      return;
    }

    try {
      setStatus("Submitting...");
      await ensureAuthToken();

      const pendingReceiver = document.getElementById("pending-receiver");
      const updates = buildPreferenceUpdates(form.rights);
      const purposeIds = [...new Set(updates.map((item) => item.purposeId))];

      // Bật purpose ở mức true trước khi set giá trị preference tương ứng.
      purposeIds.forEach((purposeId) => {
        dispatchDidomiEvent(pendingReceiver, "didomi:set-pending-consents", {
          purposeId,
          value: true,
        });
      });

      // Gửi từng preference/value vào pending consent của widget headless.
      updates.forEach((update) => {
        dispatchDidomiEvent(pendingReceiver, "didomi:set-pending-consents", update);
      });

      // Lưu request PMP và đẩy metadata của form vào event metadata trên Didomi.
      dispatchDidomiEvent(pendingReceiver, "didomi:save-pending-consents", {
        metadata: {
          source: "pmp",
          full_name: form.fullName.trim(),
          phone: form.phone.trim(),
          description: form.description.trim(),
        },
      });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <>
      <section className="dsar-card" id="widget-section">
        <header className="dsar-header">
          <span className="dsar-brand">HDBank</span>
          <h1>Phieu yeu cau thuc hien quyen chu the du lieu</h1>
        </header>

        <div className="dsar-form">
          <div className="dsar-field">
            <label htmlFor="pmp-name">Ho va ten</label>
            <input id="pmp-name" type="text" value={form.fullName} onChange={(e) => updateField("fullName", e.target.value)} />
          </div>

          <div className="dsar-field">
            <label htmlFor="pmp-phone">So dien thoai</label>
            <input id="pmp-phone" type="tel" value={form.phone} onChange={(e) => updateField("phone", e.target.value)} />
          </div>

          <div className="dsar-field">
            <label htmlFor="pmp-email">Email / Username</label>
            <input id="pmp-email" type="email" value={form.email} onChange={(e) => updateField("email", e.target.value)} />
          </div>

          <div className="dsar-field">
            <label htmlFor="pmp-description">Mo ta chi tiet</label>
            <textarea id="pmp-description" value={form.description} onChange={(e) => updateField("description", e.target.value)} />
          </div>

          <div className="dsar-field">
            <p className="dsar-label">Yeu cau thuc hien</p>
            <div className="dsar-checkbox-grid">
              {RIGHTS.map((item) => (
                <label key={item.valueId}>
                  <input
                    type="checkbox"
                    checked={form.rights.includes(item.valueId)}
                    onChange={() => toggleRight(item.valueId)}
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </div>

          <div className="dsar-field dsar-consent">
            <label>
              <input
                id="pmp-ack"
                type="checkbox"
                checked={form.ack}
                onChange={(e) => updateField("ack", e.target.checked)}
              />
              Toi dong y rang noi dung neu tren dung su that.
            </label>
          </div>

          <div className="pmp-actions">
            <button id="submit-request" className="dsar-submit" type="button" onClick={handleSubmit}>
              Gui yeu cau
            </button>
          </div>

          <p id="request-status" className="pmp-status">{status}</p>
        </div>
      </section>

      <div style={{ display: "none" }}>
        <didomi-container-headless id={WIDGET_ID}>
          <didomi-consent-asked container-id={WIDGET_ID}></didomi-consent-asked>
          <didomi-pending-consent-receiver container-id={WIDGET_ID} id="pending-receiver"></didomi-pending-consent-receiver>
        </didomi-container-headless>
      </div>
    </>
  );
}
