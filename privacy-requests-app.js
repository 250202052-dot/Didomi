const ids = {
  createRequest: document.getElementById("create-request"),
  listRequests: document.getElementById("list-requests"),
  updateRequest: document.getElementById("update-request"),
  requestPill: document.getElementById("request-pill"),
  requestOutput: document.getElementById("request-output"),
  organizationUserId: document.getElementById("organization-user-id"),
  requestEmail: document.getElementById("request-email"),
  userRightId: document.getElementById("user-right-id"),
  requestStatus: document.getElementById("request-status"),
  userCountry: document.getElementById("user-country"),
  sourceCountry: document.getElementById("source-country"),
  userJson: document.getElementById("user-json"),
  requestId: document.getElementById("request-id"),
  updateStatus: document.getElementById("update-status"),
  downloadLink: document.getElementById("download-link"),
  dsarName: document.getElementById("dsar-name"),
  dsarPhone: document.getElementById("dsar-phone"),
  dsarDetails: document.getElementById("dsar-details"),
  dsarAck: document.getElementById("dsar-ack"),
};

const dsarRightsSelector = "input[name='dsar-rights']:checked";

function setPill(label, className) {
  ids.requestPill.textContent = label;
  ids.requestPill.className = `pill ${className}`;
}

function writeOutput(title, payload) {
  ids.requestOutput.textContent = [
    `[${new Date().toLocaleString()}] ${title}`,
    "",
    typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
  ].join("\n");
}

function readOptionalJson(text) {
  if (!text.trim()) {
    return null;
  }

  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Additional user JSON must be a JSON object.");
  }
  return parsed;
}

async function parseError(response) {
  try {
    return await response.json();
  } catch (error) {
    return { error: `Could not parse error body: ${error.message}` };
  }
}

async function callApi(url, options) {
  const response = await fetch(url, options);
  const data = response.ok ? await response.json() : await parseError(response);

  if (!response.ok) {
    const error = new Error(`HTTP ${response.status}`);
    error.payload = data;
    throw error;
  }

  return data;
}

function getCreatePayload() {
  const email = ids.requestEmail?.value?.trim() || "";
  const dsarName = ids.dsarName?.value?.trim() || "";
  const dsarPhone = ids.dsarPhone?.value?.trim() || "";
  const dsarDetails = ids.dsarDetails?.value?.trim() || "";
  const dsarAck = ids.dsarAck ? ids.dsarAck.checked : true;
  const rights = Array.from(document.querySelectorAll(dsarRightsSelector)).map((input) => input.value);

  const organization_user_id = (email || dsarPhone || ids.organizationUserId.value || "").trim();
  const user_right_id = rights[0] || ids.userRightId.value;
  const status = ids.requestStatus.value || "verified";
  const user_country = ids.userCountry.value.trim();
  const source_country = ids.sourceCountry.value.trim();
  const user = readOptionalJson(ids.userJson.value || "");

  if (!organization_user_id) {
    throw new Error("organization_user_id is required.");
  }
  if (!user_right_id) {
    throw new Error("Vui lòng chọn ít nhất 1 quyền cần thực hiện.");
  }
  if (ids.dsarAck && !dsarAck) {
    throw new Error("Vui lòng xác nhận thông tin cung cấp là chính xác.");
  }
  if (ids.dsarDetails && !dsarDetails) {
    throw new Error("Vui lòng mô tả chi tiết yêu cầu.");
  }

  return {
    organization_user_id,
    user_right_id,
    status,
    ...(email ? { email } : {}),
    ...(user_country ? { user_country } : {}),
    ...(source_country ? { source_country } : {}),
    ...(user ? { user } : {}),
    ...(dsarName || dsarPhone || rights.length || dsarDetails
      ? {
        metadata: {
          name: dsarName,
          phone: dsarPhone,
          requested_rights: rights,
          details: dsarDetails,
        },
      }
      : {}),
  };
}

async function handleCreateRequest() {
  setPill("Creating...", "pill-waiting");

  try {
    const payload = getCreatePayload();
    const data = await callApi("http://localhost:3000/didomi/privacy-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (data?.id) {
      ids.requestId.value = data.id;
    }

    setPill("Created", "pill-ok");
    writeOutput("Create Request", data);
  } catch (error) {
    setPill("Create failed", "pill-error");
    writeOutput("Create Request Failed", error.payload || error.message);
  }
}

async function handleListRequests() {
  setPill("Loading...", "pill-waiting");

  try {
    const data = await callApi("http://localhost:3000/didomi/privacy-requests", {
      method: "GET",
    });
    setPill("Loaded", "pill-ok");
    writeOutput("List Requests", data);
  } catch (error) {
    setPill("List failed", "pill-error");
    writeOutput("List Requests Failed", error.payload || error.message);
  }
}

async function handleUpdateRequest() {
  const requestId = ids.requestId.value.trim();
  if (!requestId) {
    setPill("Missing requestId", "pill-error");
    writeOutput("Update Request Failed", "requestId is required.");
    return;
  }

  setPill("Updating...", "pill-waiting");

  try {
    const data = await callApi(`http://localhost:3000/didomi/privacy-requests/${encodeURIComponent(requestId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: ids.updateStatus.value,
        ...(ids.downloadLink.value.trim() ? { download_link: ids.downloadLink.value.trim() } : {}),
      }),
    });
    setPill("Updated", "pill-ok");
    writeOutput("Update Request", data);
  } catch (error) {
    setPill("Update failed", "pill-error");
    writeOutput("Update Request Failed", error.payload || error.message);
  }
}

if (ids.createRequest) {
  ids.createRequest.addEventListener("click", handleCreateRequest);
}
if (ids.listRequests) {
  ids.listRequests.addEventListener("click", handleListRequests);
}
if (ids.updateRequest) {
  ids.updateRequest.addEventListener("click", handleUpdateRequest);
}
