import express from "express";
import fetch from "node-fetch";
import dotenv from "dotenv";
import https from "https";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const dotenvPath = path.join(__dirname, ".env");

const dotenvResult = dotenv.config({
  path: dotenvPath,
  override: true,
});

const app = express();
const didomiAgent = new https.Agent({
  family: 4,
  keepAlive: true,
});
const staticRoot = __dirname;
let cachedAccessToken = null;
let cachedAccessTokenExpMs = 0;

function sendHtmlFile(res, filename) {
  const filePath = path.join(staticRoot, filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send(`Missing file: ${filename}`);
  }
  return res.sendFile(filePath);
}

function maskSecret(value) {
  if (!value) {
    return "(missing)";
  }
  if (value.length <= 8) {
    return `${value.slice(0, 2)}***`;
  }
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

function isJwtLike(token) {
  return typeof token === "string" && token.split(".").length === 3;
}

function decodeJwtPayload(token) {
  if (!isJwtLike(token)) return null;
  const payload = token.split(".")[1];
  try {
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const json = Buffer.from(padded, "base64").toString("utf8");
    return JSON.parse(json);
  } catch (error) {
    return null;
  }
}

function getJwtExpMs(token) {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return 0;
  return Number(payload.exp) * 1000;
}

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());

function assertDidomiEnv() {
  if (!process.env.DIDOMI_PRIVATE_KEY || !process.env.DIDOMI_PRIVATE_SECRET || !process.env.DIDOMI_ORG_ID) {
    const error = new Error("Missing DIDOMI_PRIVATE_KEY, DIDOMI_PRIVATE_SECRET, or DIDOMI_ORG_ID in environment");
    error.statusCode = 500;
    throw error;
  }
}

async function createDidomiAccessToken() {
  assertDidomiEnv();
  const now = Date.now();
  if (cachedAccessToken && cachedAccessTokenExpMs - 60000 > now) {
    return cachedAccessToken;
  }

  const sessionResp = await fetch("https://api.didomi.io/v1/sessions", {
    method: "POST",
    agent: didomiAgent,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "api-key",
      key: process.env.DIDOMI_PRIVATE_KEY,
      secret: process.env.DIDOMI_PRIVATE_SECRET,
    }),
  });

  const sessionData = await sessionResp.json();
  if (!sessionResp.ok || !sessionData?.access_token) {
    const error = new Error("Failed to create Didomi session");
    error.statusCode = sessionResp.status || 502;
    error.details = sessionData;
    throw error;
  }

  cachedAccessToken = sessionData.access_token;
  cachedAccessTokenExpMs = getJwtExpMs(sessionData.access_token) || (Date.now() + 55 * 60 * 1000);
  return cachedAccessToken;
}

async function callDidomiApi({ path: apiPath, method = "GET", body, accessToken }) {
  const resp = await fetch(`https://api.didomi.io${apiPath}`, {
    method,
    agent: didomiAgent,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const data = await resp.json();
  if (!resp.ok) {
    const error = new Error(`Didomi API call failed: ${method} ${apiPath}`);
    error.statusCode = resp.status || 502;
    error.details = data;
    throw error;
  }

  return data;
}

// Removed Privacy Center helpers (OTP/DSAR) since PMP flow only needs auth-token.

async function ensureDidomiConsentUser({ accessToken, userId }) {
  const userPath = `/consents/users/${encodeURIComponent(userId)}?organization_id=${encodeURIComponent(process.env.DIDOMI_ORG_ID)}&$by_organization_user_id=true&$merge_users=true`;

  const lookupResp = await fetch(`https://api.didomi.io${userPath}`, {
    method: "GET",
    agent: didomiAgent,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (lookupResp.ok) {
    return await lookupResp.json();
  }

  const lookupData = await lookupResp.json();
  if (lookupResp.status !== 404) {
    const error = new Error(`Didomi user lookup failed: GET ${userPath}`);
    error.statusCode = lookupResp.status || 502;
    error.details = lookupData;
    throw error;
  }

  return await callDidomiApi({
    path: `/consents/users?organization_id=${encodeURIComponent(process.env.DIDOMI_ORG_ID)}`,
    method: "POST",
    accessToken,
    body: {
      organization_user_id: userId,
      metadata: {
        source: "pmp",
      },
    },
  });
}

app.post("/didomi/auth-token", async (req, res) => {
  try {
    const { userId } = req.body;
    if (!userId) {
      return res.status(400).json({ error: "userId is required" });
    }
    const accessToken = await createDidomiAccessToken();
    await ensureDidomiConsentUser({
      accessToken,
      userId,
    });

    // PMP backend: exchange the access_token for an id_token bound to the current end user.
    const tokenData = await callDidomiApi({
      path: `/consents/tokens?organization_id=${encodeURIComponent(process.env.DIDOMI_ORG_ID)}`,
      method: "POST",
      accessToken,
      body: {
        organization_id: process.env.DIDOMI_ORG_ID,
        organization_user_id: userId,
      },
    });

    console.log("Didomi /consents/tokens response:", tokenData);
    if (!isJwtLike(tokenData.id_token)) {
      return res.status(502).json({
        error: "Didomi returned id_token but it is not a JWT-like token",
        details: tokenData,
        hint: "Check DIDOMI_ORG_ID and confirm you are using the correct server-auth token flow for this widget.",
      });
    }

    res.json(tokenData);
  } catch (error) {
    console.error("Didomi auth-token error:", {
      message: error?.message,
      type: error?.type,
      code: error?.code,
      errno: error?.errno,
      stack: error?.stack,
      cause: error?.cause,
    });
    res.status(error?.statusCode || 500).json({
      error: error?.message || "Unknown server error",
      details: error?.details || null,
      type: error?.type || null,
      code: error?.code || null,
      errno: error?.errno || null,
    });
  }
});

app.get("/", (req, res) => {
  const host = req.hostname?.toLowerCase() || "";

  if (host === "site2.localhost") {
    return sendHtmlFile(res, "site2.html");
  }

  if (host === "pmp.localhost") {
    return sendHtmlFile(res, "pmp.html");
  }

  return sendHtmlFile(res, "index.html");
});

app.use(express.static(staticRoot));

app.listen(3000, "0.0.0.0", () => {
  console.log("Didomi auth server listening on http://localhost:3000");
  console.log("Local host aliases:");
  console.log(" - Base site: http://localhost:3000");
  console.log(" - Sub-site:   http://site2.localhost:3000");
  console.log(" - PMP page:   http://pmp.localhost:3000");
  console.log("dotenv load status:", {
    path: dotenvPath,
    loaded: !dotenvResult.error,
    error: dotenvResult.error?.message || null,
  });
  console.log("Loaded Didomi env:", {
    DIDOMI_PRIVATE_KEY: process.env.DIDOMI_PRIVATE_KEY || "(missing)",
    DIDOMI_PRIVATE_SECRET: maskSecret(process.env.DIDOMI_PRIVATE_SECRET),
    DIDOMI_ORG_ID: process.env.DIDOMI_ORG_ID || "(missing)",
  });
});
