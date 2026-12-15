// src/index.ts
import { resolveCredentialRef } from "@deepseek-ai/dsh-credentials";

// src/config.ts
import { RetryPolicySchema } from "@deepseek-ai/dsh-llm";
import z from "@deepseek-ai/schemastery";
var DEFAULT_MAX_CONCURRENCY = 10;
var ModelPricingSchema = z.object({
  inputPer1M: z.number().min(0),
  cacheReadPer1M: z.number().min(0),
  cacheWritePer1M: z.number().min(0),
  outputPer1M: z.number().min(0),
  currency: z.string()
});
var ProtocolSchema = z.union([
  z.const("openai-completions"),
  z.const("anthropic-messages"),
  z.const("openai-responses")
]);
var ModelConfigSchema = z.object({
  id: z.string().required(),
  name: z.string(),
  protocol: ProtocolSchema,
  contextWindow: z.number().min(1024),
  maxTokens: z.number().min(1),
  supportsImages: z.boolean(),
  reasoningEfforts: z.array(z.string()),
  pricing: ModelPricingSchema
});
var SubscriptionConfigSchema = z.object({
  id: z.string().required(),
  name: z.string().default("OpenDesign Subscription"),
  enabled: z.boolean().default(true),
  apiKeyRef: z.string().required(),
  baseUrl: z.string(),
  protocol: ProtocolSchema,
  weight: z.number().min(0).max(1e4).default(100),
  maxConcurrency: z.number().min(1).max(1e3),
  workspaceId: z.string(),
  sessionTokenRef: z.string(),
  quotaUrl: z.string(),
  quotaAuthHeader: z.string(),
  models: z.array(ModelConfigSchema)
});
var DEFAULT_OPENDESIGN_MODELS = [
  {
    id: "deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    contextWindow: 1048e3,
    maxTokens: 128e3,
    supportsImages: true,
    reasoningEfforts: ["off", "low", "medium", "high", "max"]
  },
  {
    // Eco shares flash's window, output cap, and effort ladder but trades reasoning depth
    // for latency. Without this entry the model still resolves (it has fallback pricing),
    // yet `defaultMaxTokens` stays undefined and no `max_tokens` is sent upstream.
    id: "deepseek-v4.1-flash-eco",
    name: "DeepSeek V4.1 Flash Eco",
    contextWindow: 1048e3,
    maxTokens: 128e3,
    supportsImages: true,
    reasoningEfforts: ["off", "low", "medium", "high", "max"]
  },
  {
    id: "claude-sonnet-4-5",
    name: "Claude Sonnet 4.5",
    protocol: "anthropic-messages",
    contextWindow: 2e5,
    maxTokens: 16384,
    supportsImages: true,
    reasoningEfforts: ["off", "low", "medium", "high"]
  },
  {
    id: "gpt-5",
    name: "GPT-5",
    protocol: "openai-responses",
    contextWindow: 272e3,
    maxTokens: 32768,
    supportsImages: true,
    reasoningEfforts: ["low", "medium", "high"]
  }
];
var FALLBACK_MODEL_PRICING = {
  "deepseek-v4.1-flash": { inputPer1M: 0.3, cacheReadPer1M: 6e-3, cacheWritePer1M: 0.3, outputPer1M: 1.2, currency: "USD" },
  "deepseek-v4.1-flash-eco": { inputPer1M: 0.3, cacheReadPer1M: 6e-3, cacheWritePer1M: 0.3, outputPer1M: 1.2, currency: "USD" },
  "claude-haiku-5.5": { inputPer1M: 0.1, cacheReadPer1M: 0.01, cacheWritePer1M: 0.125, outputPer1M: 0.5, currency: "USD" },
  "claude-sonnet-4-5": { inputPer1M: 3, cacheReadPer1M: 0.3, cacheWritePer1M: 3.75, outputPer1M: 15, currency: "USD" },
  "gpt-5": { inputPer1M: 1.25, cacheReadPer1M: 0.125, cacheWritePer1M: 1.25, outputPer1M: 10, currency: "USD" }
};
var MODEL_FAMILY_DEFAULTS = [
  {
    pattern: /^deepseek-v4\.1-flash(?:$|-)/i,
    defaults: {
      contextWindow: 1048e3,
      maxTokens: 128e3,
      supportsImages: true,
      reasoningEfforts: ["off", "low", "medium", "high", "max"]
    }
  },
  {
    pattern: /^deepseek-v4(?:$|[.-])/i,
    defaults: {
      contextWindow: 1048e3,
      maxTokens: 128e3,
      supportsImages: true,
      reasoningEfforts: ["off", "low", "medium", "high", "max"]
    }
  },
  {
    pattern: /^deepseek-(?:v3|r1|chat|reasoner)(?:$|[.-])/i,
    defaults: {
      contextWindow: 131072,
      maxTokens: 65536,
      reasoningEfforts: ["off", "low", "medium", "high", "max"]
    }
  },
  {
    pattern: /^claude-sonnet-4(?:$|[.-])/i,
    defaults: {
      protocol: "anthropic-messages",
      contextWindow: 2e5,
      maxTokens: 16384,
      supportsImages: true,
      reasoningEfforts: ["off", "low", "medium", "high"]
    }
  },
  {
    pattern: /^claude-haiku-5(?:$|[.-])/i,
    defaults: {
      contextWindow: 2e5,
      maxTokens: 16384,
      supportsImages: true,
      reasoningEfforts: ["off", "low", "medium", "high", "max"]
    }
  },
  {
    pattern: /^gpt-5(?:$|[.-])/i,
    defaults: {
      protocol: "openai-responses",
      contextWindow: 272e3,
      maxTokens: 32768,
      supportsImages: true,
      reasoningEfforts: ["low", "medium", "high"]
    }
  }
];
function fillMissingMetadata(base, source) {
  if (!source) return base;
  return {
    protocol: base.protocol ?? source.protocol,
    contextWindow: base.contextWindow ?? source.contextWindow,
    maxTokens: base.maxTokens ?? source.maxTokens,
    supportsImages: base.supportsImages ?? source.supportsImages,
    reasoningEfforts: base.reasoningEfforts ?? source.reasoningEfforts,
    pricing: base.pricing ?? source.pricing
  };
}
function findPrefixMatch(modelIdLower, entries) {
  let best;
  for (const entry of entries) {
    const candidate = entry.id.toLowerCase();
    if (modelIdLower.startsWith(`${candidate}-`)) {
      if (!best || candidate.length > best.id.length) best = entry;
    }
  }
  return best;
}
function lookupFallbackModelMetadata(modelId, configuredDefaults = []) {
  const trimmed = modelId.trim();
  if (!trimmed) return void 0;
  const lower = trimmed.toLowerCase();
  let acc = {};
  const exactConfigured = configuredDefaults.find((m) => m.id.toLowerCase() === lower);
  acc = fillMissingMetadata(acc, exactConfigured);
  const prefixConfigured = findPrefixMatch(lower, configuredDefaults);
  acc = fillMissingMetadata(acc, prefixConfigured);
  const exactBuiltin = DEFAULT_OPENDESIGN_MODELS.find((m) => m.id.toLowerCase() === lower);
  acc = fillMissingMetadata(acc, exactBuiltin);
  const prefixBuiltin = findPrefixMatch(lower, DEFAULT_OPENDESIGN_MODELS);
  acc = fillMissingMetadata(acc, prefixBuiltin);
  const family = MODEL_FAMILY_DEFAULTS.find((rule) => rule.pattern.test(trimmed));
  acc = fillMissingMetadata(acc, family?.defaults);
  if (acc.protocol === void 0 && acc.contextWindow === void 0 && acc.maxTokens === void 0 && acc.supportsImages === void 0 && acc.reasoningEfforts === void 0 && acc.pricing === void 0) {
    return void 0;
  }
  return acc;
}
function lookupFallbackPricing(modelId) {
  if (!modelId) return void 0;
  const direct = FALLBACK_MODEL_PRICING[modelId];
  if (direct) return direct;
  const lower = modelId.toLowerCase();
  for (const [id, pricing] of Object.entries(FALLBACK_MODEL_PRICING)) {
    if (id.toLowerCase() === lower) return pricing;
  }
  let bestPrefix;
  for (const [id, pricing] of Object.entries(FALLBACK_MODEL_PRICING)) {
    const idLower = id.toLowerCase();
    if (lower.startsWith(`${idLower}-`)) {
      if (!bestPrefix || idLower.length > bestPrefix.len) {
        bestPrefix = { len: idLower.length, pricing };
      }
    }
  }
  return bestPrefix?.pricing;
}
var Config = z.object({
  providerName: z.string().default("OpenDesign").volatile(),
  defaultBaseUrl: z.string().default("https://amr-link.open-design.ai/v1").volatile(),
  defaultProtocol: ProtocolSchema.default("openai-completions").volatile(),
  quotaApiBaseUrl: z.string().default("https://amr-api.open-design.ai").volatile(),
  cacheTtlMs: z.number().min(5e3).default(3e5).volatile(),
  cooldownBaseMs: z.number().min(1e3).default(6e4).volatile(),
  cooldownMaxMs: z.number().min(5e3).default(9e5).volatile(),
  quotaPollIntervalMs: z.number().min(1e4).default(12e4).volatile(),
  subagentPriorityDispatch: z.boolean().default(true).volatile(),
  retryPolicy: RetryPolicySchema.volatile(),
  usageTrackingEnabled: z.boolean().default(true).volatile(),
  usageLogDir: z.string().default("").volatile(),
  usageRetentionDays: z.number().min(0).default(30).volatile(),
  usageMaxRecords: z.number().min(100).default(1e4).volatile(),
  defaultModels: z.array(ModelConfigSchema).default(DEFAULT_OPENDESIGN_MODELS).volatile(),
  subscriptions: z.array(SubscriptionConfigSchema).default([]).volatile()
});
function unwrapVolatile(value) {
  if (value !== null && typeof value === "object" && "get" in value && typeof value.get === "function") {
    return value.get();
  }
  return value;
}
function readPluginOptions(config) {
  const c = config;
  return {
    providerName: unwrapVolatile(c.providerName),
    defaultBaseUrl: unwrapVolatile(c.defaultBaseUrl),
    defaultProtocol: unwrapVolatile(c.defaultProtocol),
    quotaApiBaseUrl: unwrapVolatile(c.quotaApiBaseUrl),
    cacheTtlMs: unwrapVolatile(c.cacheTtlMs),
    cooldownBaseMs: unwrapVolatile(c.cooldownBaseMs),
    cooldownMaxMs: unwrapVolatile(c.cooldownMaxMs),
    quotaPollIntervalMs: unwrapVolatile(c.quotaPollIntervalMs),
    subagentPriorityDispatch: unwrapVolatile(c.subagentPriorityDispatch) ?? true,
    retryPolicy: unwrapVolatile(c.retryPolicy),
    usageTrackingEnabled: unwrapVolatile(c.usageTrackingEnabled) ?? true,
    usageLogDir: unwrapVolatile(c.usageLogDir) ?? "",
    usageRetentionDays: unwrapVolatile(c.usageRetentionDays) ?? 30,
    usageMaxRecords: unwrapVolatile(c.usageMaxRecords) ?? 1e4,
    defaultModels: unwrapVolatile(c.defaultModels) ?? DEFAULT_OPENDESIGN_MODELS,
    subscriptions: unwrapVolatile(c.subscriptions) ?? []
  };
}
function normalizeBaseUrl(url) {
  return url.trim().replace(/\/+$/, "");
}
function resolveSubscriptionBaseUrl(sub, options) {
  return normalizeBaseUrl(sub.baseUrl?.trim() ? sub.baseUrl : options.defaultBaseUrl);
}
function resolveSubscriptionMaxConcurrency(sub) {
  const raw = sub.maxConcurrency;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
    return Math.min(1e3, Math.floor(raw));
  }
  return DEFAULT_MAX_CONCURRENCY;
}
function resolveProtocolForRequest(sub, modelId, options) {
  const subModel = sub.models?.find((m) => m.id === modelId);
  if (subModel?.protocol) return subModel.protocol;
  if (sub.protocol) return sub.protocol;
  const globalModel = options.defaultModels.find((m) => m.id === modelId);
  if (globalModel?.protocol) return globalModel.protocol;
  return options.defaultProtocol;
}

// src/http-client.ts
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
var MAX_REDIRECTS = 5;
var DEFAULT_FOLLOW_STATUSES = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
function toHeaderRecord(headers) {
  const out = {};
  if (!headers) return out;
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      if (value === void 0 || value === null) continue;
      out[key.toLowerCase()] = String(value);
    }
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value === void 0 || value === null) continue;
    out[key.toLowerCase()] = String(value);
  }
  return out;
}
function createHeaders(raw) {
  const normalized = /* @__PURE__ */ new Map();
  for (const [key, value] of Object.entries(raw)) {
    if (value === void 0) continue;
    normalized.set(key.toLowerCase(), Array.isArray(value) ? value.join(", ") : String(value));
  }
  const entries = () => normalized.entries();
  return {
    get: (name2) => normalized.get(String(name2).toLowerCase()) ?? null,
    has: (name2) => normalized.has(String(name2).toLowerCase()),
    forEach: (callback) => {
      for (const [key, value] of normalized) callback(value, key);
    },
    entries,
    keys: () => normalized.keys(),
    values: () => normalized.values(),
    [Symbol.iterator]: entries,
    toJSON: () => Object.fromEntries(normalized)
  };
}
function decodeBody(stream, encoding) {
  const normalized = (encoding ?? "").trim().toLowerCase();
  if (normalized === "gzip" || normalized === "x-gzip") return stream.pipe(createGunzip());
  if (normalized === "deflate") return stream.pipe(createInflate());
  if (normalized === "br") return stream.pipe(createBrotliDecompress());
  return stream;
}
async function readAll(stream) {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
function requestOnce(url, init) {
  const transport = url.protocol === "http:" ? http : https;
  const headers = toHeaderRecord(init.headers);
  const body = init.body;
  if (body !== void 0 && body !== null) {
    const buffer = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
    if (headers["content-length"] === void 0) headers["content-length"] = String(buffer.length);
    return new Promise((resolve, reject) => {
      const req = transport.request(
        url,
        { method: init.method ?? "POST", headers, signal: init.signal },
        (res) => resolve({ response: res, stream: decodeBody(res, res.headers["content-encoding"]) })
      );
      req.on("error", reject);
      req.end(buffer);
    });
  }
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      { method: init.method ?? "GET", headers, signal: init.signal },
      (res) => resolve({ response: res, stream: decodeBody(res, res.headers["content-encoding"]) })
    );
    req.on("error", reject);
    req.end();
  });
}
function buildResponse(url, response, stream) {
  const status = response.statusCode ?? 0;
  const headers = createHeaders(response.headers);
  let buffered;
  let webBody = null;
  const readBuffer = async () => {
    if (!buffered) buffered = await readAll(stream);
    return buffered;
  };
  const result = {
    ok: status >= 200 && status < 300,
    status,
    statusText: response.statusMessage ?? "",
    url: url.toString(),
    redirected: false,
    headers,
    text: async () => (await readBuffer()).toString("utf8"),
    json: async () => JSON.parse((await readBuffer()).toString("utf8")),
    arrayBuffer: async () => {
      const buffer = await readBuffer();
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    }
  };
  Object.defineProperty(result, "body", {
    enumerable: true,
    configurable: true,
    get: () => {
      if (!webBody) webBody = Readable.toWeb(stream);
      return webBody;
    }
  });
  return result;
}
var directFetch = async function directFetchImpl(input, init = {}) {
  const redirectMode = init.redirect ?? "follow";
  let url = typeof input === "string" ? new URL(input) : new URL(input.toString());
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  for (let hop = 0; ; hop += 1) {
    const { response, stream } = await requestOnce(url, { ...init, method, body });
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (redirectMode === "follow" && location && DEFAULT_FOLLOW_STATUSES.has(status) && hop < MAX_REDIRECTS) {
      stream.resume();
      if (status === 303 || (status === 301 || status === 302) && method === "POST") {
        method = "GET";
        body = null;
      }
      url = new URL(location, url);
      continue;
    }
    if (redirectMode === "error" && location && DEFAULT_FOLLOW_STATUSES.has(status)) {
      stream.resume();
      throw new Error(`unexpected redirect to ${location}`);
    }
    return buildResponse(url, response, stream);
  }
};
function resolveDirectFetch(impl) {
  if (impl) return impl;
  return directFetch;
}

// src/quota.ts
function clampRatio(value) {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
}
var QUOTA_FETCH_TIMEOUT_MS = 1e4;
var QUOTA_FETCH_RETRIES = 2;
var QUOTA_RETRY_BASE_DELAY_MS = 400;
var TRANSIENT_ERROR_CODES = /* @__PURE__ */ new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_FAIL",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET"
]);
function isTransientNetworkError(error) {
  const err = error;
  if (!err) return false;
  const code = typeof err.code === "string" ? err.code : void 0;
  const causeCode = typeof err.cause?.code === "string" ? err.cause.code : void 0;
  if (code && TRANSIENT_ERROR_CODES.has(code) || causeCode && TRANSIENT_ERROR_CODES.has(causeCode)) return true;
  const message = typeof err.message === "string" ? err.message : "";
  return /getaddrinfo|EAI_AGAIN|ECONNRESET|socket hang up|timed out/i.test(message);
}
function combineSignals(timeoutMs, parent) {
  const controller = new AbortController();
  let onParentAbort;
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason);
    } else {
      onParentAbort = () => controller.abort(parent.reason);
      parent.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`Quota request timed out after ${timeoutMs}ms`));
  }, Math.max(100, timeoutMs));
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parent && onParentAbort) parent.removeEventListener("abort", onParentAbort);
    }
  };
}
function asRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
function pickNumber(obj, keys) {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim() !== "") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return void 0;
}
function pickString(obj, keys) {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim() !== "") return val.trim();
  }
  return void 0;
}
function parseTimestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1e12 ? value * 1e3 : value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const asNum = Number(value);
    if (Number.isFinite(asNum)) {
      return asNum < 1e12 ? asNum * 1e3 : asNum;
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return void 0;
}
function formatWindowLabel(win) {
  const explicit = pickString(win, ["label", "name", "window", "period"]);
  if (explicit) return explicit;
  const durationSeconds = pickNumber(win, ["durationSeconds", "windowSeconds"]);
  if (durationSeconds !== void 0 && durationSeconds > 0) {
    if (durationSeconds % 86400 === 0) return `${durationSeconds / 86400}d`;
    if (durationSeconds % 3600 === 0) return `${durationSeconds / 3600}h`;
    return `${Math.round(durationSeconds / 60)}m`;
  }
  return "window";
}
function formatSessionCookieHeader(token) {
  const trimmed = token.trim();
  if (/^(?:__Secure-)?better-auth\.session_token=/i.test(trimmed) || trimmed.includes(";")) {
    return trimmed;
  }
  const encoded = trimmed.includes("%") ? trimmed : encodeURIComponent(trimmed);
  return `__Secure-better-auth.session_token=${encoded}`;
}
function parseWindowEntries(windowsRaw) {
  if (!Array.isArray(windowsRaw)) return [];
  const out = [];
  for (const item of windowsRaw) {
    const win = asRecord(item);
    if (!win) continue;
    const durationSeconds = pickNumber(win, ["durationSeconds", "windowSeconds"]);
    const limitCredits = pickNumber(win, ["limitCredits", "limit", "total", "max"]);
    const usedCredits = pickNumber(win, ["usedCredits", "used", "consumed"]);
    let remainingCredits = pickNumber(win, ["remainingCredits", "remaining", "available"]);
    if (remainingCredits === void 0 && limitCredits !== void 0 && usedCredits !== void 0) {
      remainingCredits = Math.max(0, limitCredits - usedCredits);
    }
    let ratio = pickNumber(win, ["remainingRatio", "remaining_ratio"]);
    if (ratio !== void 0 && ratio > 1 && ratio <= 100) ratio = ratio / 100;
    if (ratio === void 0 && remainingCredits !== void 0 && limitCredits !== void 0 && limitCredits > 0) {
      ratio = remainingCredits / limitCredits;
    }
    if (ratio === void 0) continue;
    const resetsAt = parseTimestampMs(win.resetsAt ?? win.resetAt ?? win.reset_at);
    out.push({
      label: formatWindowLabel(win),
      ...durationSeconds !== void 0 ? { durationSeconds } : {},
      remainingRatio: clampRatio(ratio),
      ...remainingCredits !== void 0 ? { remainingCredits } : {},
      ...limitCredits !== void 0 ? { limitCredits } : {},
      ...resetsAt !== void 0 ? { resetsAt } : {}
    });
  }
  return out;
}
function parseRemoteQuotaPayload(subscriptionId, walletPayload, preflightPayload, now) {
  const walletRoot = asRecord(walletPayload);
  const walletData = asRecord(walletRoot?.data) ?? walletRoot;
  const preflightRoot = asRecord(preflightPayload);
  const preflightData = asRecord(preflightRoot?.data) ?? preflightRoot;
  const combined = {
    ...walletData,
    ...preflightData
  };
  const balanceUsd = pickNumber(combined, ["balanceUsd", "walletBalanceUsd"]);
  const codingPlan = asRecord(combined.codingPlan);
  const planTier = codingPlan ? pickString(codingPlan, ["tier", "plan", "name"]) : void 0;
  const codingPlanEligible = codingPlan?.eligible === true;
  const codingWindows = parseWindowEntries(codingPlan?.windows);
  const genericWindows = codingWindows.length > 0 ? codingWindows : parseWindowEntries(combined.windows ?? combined.quotas ?? combined.limits);
  let remainingAmount = pickNumber(combined, [
    "remaining",
    "remainingBalance",
    "remainingCredits",
    "available",
    "availableCredits",
    "balance",
    "credits",
    "walletBalance"
  ]);
  let limitAmount = pickNumber(combined, [
    "limit",
    "total",
    "totalCredits",
    "quota",
    "planLimit",
    "monthlyLimit",
    "allowance"
  ]);
  const usedAmount = pickNumber(combined, ["used", "consumed", "usage", "spent"]);
  if (remainingAmount === void 0 && limitAmount !== void 0 && usedAmount !== void 0) {
    remainingAmount = Math.max(0, limitAmount - usedAmount);
  }
  if (limitAmount === void 0 && remainingAmount !== void 0 && usedAmount !== void 0) {
    limitAmount = Math.max(remainingAmount, remainingAmount + usedAmount);
  }
  let ratio = pickNumber(combined, ["remainingRatio", "remaining_ratio", "ratio"]);
  if (ratio !== void 0 && ratio > 1 && ratio <= 100) {
    ratio = ratio / 100;
  }
  let windowLabel;
  let resetAt;
  if (genericWindows.length > 0) {
    let tightest = genericWindows[0];
    for (const w of genericWindows) {
      if (w.remainingRatio < tightest.remainingRatio) tightest = w;
    }
    windowLabel = tightest.label;
    resetAt = tightest.resetsAt;
    ratio = ratio === void 0 ? tightest.remainingRatio : Math.min(clampRatio(ratio), tightest.remainingRatio);
    if (codingPlanEligible && remainingAmount === void 0 && tightest.remainingCredits !== void 0) {
      remainingAmount = tightest.remainingCredits;
      limitAmount = tightest.limitCredits;
    }
  }
  if (ratio === void 0) {
    if (remainingAmount !== void 0 && limitAmount !== void 0 && limitAmount > 0) {
      ratio = remainingAmount / limitAmount;
    } else if (balanceUsd !== void 0) {
      ratio = balanceUsd > 0 ? 1 : 0;
    } else if (remainingAmount !== void 0) {
      ratio = remainingAmount > 0 ? 1 : 0;
    } else {
      ratio = 1;
    }
  }
  if (combined.allowed === false || combined.exhausted === true) {
    if (!codingPlanEligible || genericWindows.every((w) => w.remainingRatio <= 0)) {
      ratio = 0;
    }
  }
  const currency = pickString(combined, ["currency", "unit"]) ?? (balanceUsd !== void 0 && !codingPlanEligible ? "USD" : void 0);
  if (resetAt === void 0) {
    resetAt = parseTimestampMs(combined.resetsAt ?? combined.resetAt ?? combined.reset_at);
  }
  return {
    subscriptionId,
    status: "ok",
    remainingRatio: clampRatio(ratio),
    ...remainingAmount === void 0 ? {} : { remainingAmount },
    ...limitAmount === void 0 ? {} : { limitAmount },
    ...currency === void 0 ? {} : { currency },
    ...planTier === void 0 ? {} : { planTier },
    ...balanceUsd === void 0 ? {} : { balanceUsd },
    ...genericWindows.length > 0 ? { windows: genericWindows } : {},
    ...windowLabel === void 0 ? {} : { windowLabel },
    ...resetAt === void 0 ? {} : { resetAt },
    lastUpdatedAt: now,
    source: "remote"
  };
}
var QuotaManager = class {
  snapshots = /* @__PURE__ */ new Map();
  resolveSecret;
  fetchImpl;
  now;
  timeoutMs;
  retries;
  constructor(options) {
    this.resolveSecret = options.resolveSecret;
    this.fetchImpl = resolveDirectFetch(options.fetchImpl);
    this.now = options.now ?? (() => Date.now());
    this.timeoutMs = options.timeoutMs ?? QUOTA_FETCH_TIMEOUT_MS;
    this.retries = Math.max(0, options.retries ?? QUOTA_FETCH_RETRIES);
  }
  /**
   * Account API call with a hard per-attempt timeout and retries for transient
   * transport failures. Without this a single `getaddrinfo ENOTFOUND` blanked
   * the quota panel for a full poll interval and, worse, wrote `error` into the
   * snapshot that gets stamped onto every usage record.
   */
  async fetchWithRetry(url, headers, signal) {
    let lastError;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      if (signal?.aborted) throw signal.reason ?? new Error("Quota request aborted");
      const { signal: attemptSignal, cleanup } = combineSignals(this.timeoutMs, signal);
      try {
        return await this.fetchImpl(url, { headers, signal: attemptSignal });
      } catch (error) {
        lastError = error;
        if (signal?.aborted) throw error;
        if (attempt >= this.retries || !isTransientNetworkError(error)) throw error;
        const delay = QUOTA_RETRY_BASE_DELAY_MS * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, delay));
      } finally {
        cleanup();
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
  getSnapshot(subscriptionId) {
    return this.snapshots.get(subscriptionId) ?? {
      subscriptionId,
      status: "unconfigured",
      remainingRatio: 1,
      source: "none"
    };
  }
  getAllSnapshots(subscriptions) {
    return subscriptions.map((sub) => this.getSnapshot(sub.id));
  }
  setSnapshot(snapshot) {
    this.snapshots.set(snapshot.subscriptionId, snapshot);
  }
  observeResponseHeaders(subscriptionId, headers) {
    const remainingStr = headers.get("x-ratelimit-remaining-requests") ?? headers.get("x-ratelimit-remaining-tokens") ?? headers.get("anthropic-ratelimit-tokens-remaining");
    const limitStr = headers.get("x-ratelimit-limit-requests") ?? headers.get("x-ratelimit-limit-tokens") ?? headers.get("anthropic-ratelimit-tokens-limit");
    if (!remainingStr || !limitStr) return;
    const remaining = Number(remainingStr);
    const limit = Number(limitStr);
    if (!Number.isFinite(remaining) || !Number.isFinite(limit) || limit <= 0) return;
    const existing = this.snapshots.get(subscriptionId);
    if (existing?.source === "remote" && existing.status === "ok") {
      if (remaining > 0) return;
    }
    this.snapshots.set(subscriptionId, {
      subscriptionId,
      status: "ok",
      remainingRatio: clampRatio(remaining / limit),
      remainingAmount: remaining,
      limitAmount: limit,
      lastUpdatedAt: this.now(),
      source: "headers"
    });
  }
  async refreshAll(options, signal) {
    const tasks = options.subscriptions.filter((sub) => sub.enabled).map((sub) => this.refreshOne(sub, options, signal));
    return Promise.all(tasks);
  }
  async refreshOne(sub, options, signal) {
    const now = this.now();
    const hasCustomUrl = Boolean(sub.quotaUrl?.trim());
    const hasWorkspace = Boolean(sub.workspaceId?.trim());
    const hasTokenRef = Boolean(sub.sessionTokenRef?.trim());
    if (!hasCustomUrl && (!hasWorkspace || !hasTokenRef)) {
      const existing = this.snapshots.get(sub.id);
      const fallback = existing?.source === "headers" ? existing : {
        subscriptionId: sub.id,
        status: "unconfigured",
        remainingRatio: 1,
        lastUpdatedAt: now,
        source: "none"
      };
      this.snapshots.set(sub.id, fallback);
      return fallback;
    }
    const token = hasTokenRef && sub.sessionTokenRef ? await this.resolveSecret(sub.sessionTokenRef) : await this.resolveSecret(sub.apiKeyRef);
    if (!token) {
      const snap = {
        subscriptionId: sub.id,
        status: "auth_error",
        remainingRatio: 1,
        lastUpdatedAt: now,
        source: "none",
        error: hasTokenRef ? `Missing session token credential "${sub.sessionTokenRef}"` : `Missing credential "${sub.apiKeyRef}"`
      };
      this.snapshots.set(sub.id, snap);
      return snap;
    }
    const headers = { accept: "application/json" };
    if (sub.quotaAuthHeader?.trim()) {
      const headerName = sub.quotaAuthHeader.trim();
      headers[headerName] = headerName.toLowerCase() === "authorization" && !token.startsWith("Bearer ") ? `Bearer ${token}` : token;
    } else if (hasTokenRef) {
      headers.cookie = formatSessionCookieHeader(token);
    } else {
      headers.authorization = `Bearer ${token}`;
    }
    try {
      if (hasCustomUrl && sub.quotaUrl) {
        const res = await this.fetchWithRetry(sub.quotaUrl.trim(), headers, signal);
        if (res.status === 401 || res.status === 403) {
          const snap3 = {
            subscriptionId: sub.id,
            status: "auth_error",
            remainingRatio: 1,
            lastUpdatedAt: now,
            source: "none",
            error: `HTTP ${res.status} from quota endpoint`
          };
          this.snapshots.set(sub.id, snap3);
          return snap3;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
        }
        const payload = await res.json();
        const snap2 = parseRemoteQuotaPayload(sub.id, payload, void 0, now);
        this.snapshots.set(sub.id, snap2);
        return snap2;
      }
      const apiBase = normalizeBaseUrl(options.quotaApiBaseUrl);
      const wsId = encodeURIComponent(sub.workspaceId.trim());
      const [walletRes, preflightRes] = await Promise.all([
        this.fetchWithRetry(`${apiBase}/api/v1/workspaces/${wsId}/wallet/balance`, headers, signal),
        this.fetchWithRetry(`${apiBase}/api/v1/workspaces/${wsId}/billing/preflight`, headers, signal).catch(() => void 0)
      ]);
      if (walletRes.status === 401 || walletRes.status === 403) {
        const snap2 = {
          subscriptionId: sub.id,
          status: "auth_error",
          remainingRatio: 1,
          lastUpdatedAt: now,
          source: "none",
          error: `HTTP ${walletRes.status}: session token rejected by OpenDesign account API`
        };
        this.snapshots.set(sub.id, snap2);
        return snap2;
      }
      if (!walletRes.ok) {
        throw new Error(`HTTP ${walletRes.status} from wallet/balance`);
      }
      const walletPayload = await walletRes.json();
      const preflightPayload = preflightRes?.ok ? await preflightRes.json() : void 0;
      const snap = parseRemoteQuotaPayload(sub.id, walletPayload, preflightPayload, now);
      this.snapshots.set(sub.id, snap);
      return snap;
    } catch (error) {
      const previous = this.snapshots.get(sub.id);
      const fallbackRatio = previous?.status === "ok" ? previous.remainingRatio : 0;
      const snap = {
        subscriptionId: sub.id,
        status: "error",
        remainingRatio: fallbackRatio,
        ...previous?.remainingAmount === void 0 ? {} : { remainingAmount: previous.remainingAmount },
        ...previous?.limitAmount === void 0 ? {} : { limitAmount: previous.limitAmount },
        ...previous?.planTier === void 0 ? {} : { planTier: previous.planTier },
        ...previous?.balanceUsd === void 0 ? {} : { balanceUsd: previous.balanceUsd },
        ...previous?.windows === void 0 ? {} : { windows: previous.windows },
        lastUpdatedAt: now,
        source: previous?.source ?? "none",
        error: error instanceof Error ? error.message : String(error)
      };
      this.snapshots.set(sub.id, snap);
      return snap;
    }
  }
};

// src/router.ts
import { createHash } from "node:crypto";
var SUBAGENT_PURPOSE_RE = /(?:sub[-_]?agent|child[-_]?agent|delegate|worker|spawn|background|auxiliary|helper|agent[-_]?task)/i;
var BACKGROUND_AUXILIARY_PURPOSE_RE = /(?:^|[-_\s])(?:memory|timeline|session[-_]?title|title|summary|summarize|compaction|compact|auto[-_]?review|embedding|indexing)(?:[-_\s]|$)/i;
function isBackgroundAuxiliaryPurpose(purpose) {
  if (typeof purpose !== "string") return false;
  const trimmed = purpose.trim();
  if (trimmed === "") return false;
  return BACKGROUND_AUXILIARY_PURPOSE_RE.test(trimmed);
}
function isSubagentRequest(request, hasActiveSiblingForSession = false) {
  const purpose = typeof request.purpose === "string" ? request.purpose.trim() : "";
  if (purpose !== "" && isBackgroundAuxiliaryPurpose(purpose)) return false;
  if (hasActiveSiblingForSession) return true;
  return purpose !== "" && SUBAGENT_PURPOSE_RE.test(purpose);
}
function auxiliaryAffinitySlot(purpose, baseKey, prefixHash) {
  return `aux:${purpose.trim()}::${baseKey}::${prefixHash}`;
}
function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== void 0).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}
function toolsFingerprint(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return "";
  const hash = createHash("sha256");
  for (const tool of tools) {
    const name2 = typeof tool?.name === "string" ? tool.name : "";
    const description = typeof tool?.description === "string" ? tool.description : "";
    hash.update("tool:").update(name2).update("\0");
    hash.update(tool?.deferLoading === true ? "deferred" : "eager").update("\0");
    hash.update(description).update("\0");
    hash.update(stableStringify(tool?.parameters ?? {})).update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}
var TRANSIENT_STATUS_CODES = /* @__PURE__ */ new Set([408, 502, 503, 504]);
var MAX_AFFINITY_ENTRIES = 512;
var TRANSIENT_FAILURE_RE = /(?:ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|socket hang up|upstream[-_ ]?reset|tunnel|\b50[234]\b)/i;
var HARD_FAILURE_STATUS_CODES = /* @__PURE__ */ new Set([401, 402, 403]);
function isTransientFailureSignal(failure) {
  if (failure.transient === true) return true;
  if (failure.statusCode !== void 0 && TRANSIENT_STATUS_CODES.has(failure.statusCode)) return true;
  if (typeof failure.message === "string" && TRANSIENT_FAILURE_RE.test(failure.message)) return true;
  return false;
}
function isHardSubscriptionFailure(failure) {
  return failure.statusCode !== void 0 && HARD_FAILURE_STATUS_CODES.has(failure.statusCode);
}
function stableTextOfContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    const b = block;
    if (b.type === "text" && typeof b.text === "string") {
      parts.push(b.text);
    } else if (b.type === "image") {
      parts.push("[image]");
    } else if (b.type === "file") {
      parts.push("[file]");
    }
  }
  return parts.join("\n");
}
function computePrefixHash(options) {
  const hash = createHash("sha256");
  if (options.system) {
    hash.update("sys:").update(options.system.slice(0, 2048)).update("\0");
  }
  const leading = options.messages.slice(0, 2);
  for (const msg of leading) {
    hash.update(msg.role).update(":").update(stableTextOfContent(msg.content).slice(0, 1024)).update("\0");
  }
  const toolsHash = toolsFingerprint(options.tools);
  if (toolsHash !== "") hash.update("tools:").update(toolsHash).update("\0");
  return hash.digest("hex").slice(0, 24);
}
function sessionRoutingKey(options, prefixHash) {
  const scope = options.sessionId ? `s:${options.sessionId}` : `p:${prefixHash}`;
  return `${scope}::${options.model}`;
}
function affinitySlotForKey(request, baseKey, prefixHash) {
  const purpose = typeof request.purpose === "string" ? request.purpose.trim() : "";
  if (purpose === "" || !isBackgroundAuxiliaryPurpose(purpose)) return baseKey;
  return auxiliaryAffinitySlot(purpose, baseKey, prefixHash);
}
var SubscriptionRouter = class {
  quotaManager;
  now;
  random;
  affinity = /* @__PURE__ */ new Map();
  stats = /* @__PURE__ */ new Map();
  activeSessions = /* @__PURE__ */ new Map();
  capacityWaiters = /* @__PURE__ */ new Set();
  constructor(options) {
    this.quotaManager = options.quotaManager;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? (() => Math.random());
  }
  getStats(subscriptionId) {
    let entry = this.stats.get(subscriptionId);
    if (!entry) {
      entry = {
        subscriptionId,
        requests: 0,
        activeRequests: 0,
        failures: 0,
        consecutiveFailures: 0,
        cooldownUntil: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        inputTokens: 0,
        outputTokens: 0
      };
      this.stats.set(subscriptionId, entry);
    }
    return entry;
  }
  activeAffinityCount(now = this.now()) {
    this.pruneExpiredAffinity(now);
    return this.affinity.size;
  }
  activeAffinityCountFor(subscriptionId, now = this.now()) {
    this.pruneExpiredAffinity(now);
    let count = 0;
    for (const entry of this.affinity.values()) {
      if (entry.subscriptionId === subscriptionId) count += 1;
    }
    return count;
  }
  activeConcurrencyFor(subscriptionId) {
    return this.getStats(subscriptionId).activeRequests;
  }
  hasActiveSession(sessionId) {
    return (this.activeSessions.get(sessionId) ?? 0) > 0;
  }
  beginRequest(subscriptionId, sessionId, purpose) {
    const stat = this.getStats(subscriptionId);
    stat.activeRequests += 1;
    if (sessionId && !isBackgroundAuxiliaryPurpose(purpose)) {
      this.activeSessions.set(sessionId, (this.activeSessions.get(sessionId) ?? 0) + 1);
    }
    return stat.activeRequests;
  }
  endRequest(subscriptionId, sessionId, purpose) {
    const stat = this.getStats(subscriptionId);
    stat.activeRequests = Math.max(0, stat.activeRequests - 1);
    if (sessionId && !isBackgroundAuxiliaryPurpose(purpose)) {
      const next = (this.activeSessions.get(sessionId) ?? 0) - 1;
      if (next <= 0) this.activeSessions.delete(sessionId);
      else this.activeSessions.set(sessionId, next);
    }
    for (const wake of Array.from(this.capacityWaiters)) {
      wake();
    }
    return stat.activeRequests;
  }
  hasAvailableCapacity(options, excludeIds) {
    const candidates = this.evaluateCandidates(options, excludeIds);
    const healthy = candidates.filter((c) => !c.inCooldown && c.effectiveWeight > 0);
    if (healthy.length === 0) return true;
    return healthy.some((c) => c.activeConcurrency < c.maxConcurrency);
  }
  waitForAvailableCapacity(options, excludeIds, timeoutMs, signal) {
    if (this.hasAvailableCapacity(options, excludeIds)) return Promise.resolve(true);
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (available) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.capacityWaiters.delete(onSlotFreed);
        signal?.removeEventListener("abort", onAbort);
        resolve(available);
      };
      const onSlotFreed = () => {
        if (this.hasAvailableCapacity(options, excludeIds)) {
          finish(true);
        }
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(this.hasAvailableCapacity(options, excludeIds)), Math.max(0, timeoutMs));
      timer.unref?.();
      this.capacityWaiters.add(onSlotFreed);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  pruneExpiredAffinity(now) {
    for (const [key, entry] of this.affinity) {
      if (entry.expiresAt <= now) this.affinity.delete(key);
    }
  }
  /**
   * Keep the affinity map bounded. Expired pins go first (they are worthless anyway); if the
   * map is still over the cap, the least-recently-used pins are evicted. O(n) on an overflow
   * only — the common path is a single size comparison.
   */
  enforceAffinityLimit(now) {
    if (this.affinity.size <= MAX_AFFINITY_ENTRIES) return;
    this.pruneExpiredAffinity(now);
    if (this.affinity.size <= MAX_AFFINITY_ENTRIES) return;
    const overflow = this.affinity.size - MAX_AFFINITY_ENTRIES;
    const oldest = [...this.affinity.values()].sort((a, b) => a.lastUsedAt - b.lastUsedAt).slice(0, overflow);
    for (const entry of oldest) this.affinity.delete(entry.key);
  }
  evaluateCandidates(options, excludeIds) {
    const now = this.now();
    return options.subscriptions.filter((sub) => sub.enabled && !excludeIds?.has(sub.id)).map((sub) => {
      const quota = this.quotaManager.getSnapshot(sub.id);
      const stat = this.getStats(sub.id);
      const cooldownRemainingMs = Math.max(0, stat.cooldownUntil - now);
      const inCooldown = cooldownRemainingMs > 0;
      const ratio = quota.status === "ok" ? quota.remainingRatio : 1;
      const effectiveWeight = inCooldown || ratio <= 0 ? 0 : Math.max(0, sub.weight) * ratio;
      const maxConcurrency = resolveSubscriptionMaxConcurrency(sub);
      const freeSlots = Math.max(0, maxConcurrency - stat.activeRequests);
      const freeRatio = maxConcurrency > 0 ? freeSlots / maxConcurrency : 0;
      const dispatchPriority = effectiveWeight * freeRatio;
      return {
        subscription: sub,
        quota,
        effectiveWeight,
        dispatchPriority,
        inCooldown,
        cooldownRemainingMs,
        activeConcurrency: stat.activeRequests,
        maxConcurrency
      };
    });
  }
  selectSubscription(request, options, excludeIds) {
    const now = this.now();
    this.pruneExpiredAffinity(now);
    const prefixHash = computePrefixHash(request);
    const sessionKey = affinitySlotForKey(request, sessionRoutingKey(request, prefixHash), prefixHash);
    const candidates = this.evaluateCandidates(options, excludeIds);
    if (candidates.length === 0) return void 0;
    const weighted = candidates.filter((c) => c.effectiveWeight > 0);
    const availableWeighted = weighted.filter((c) => c.activeConcurrency < c.maxConcurrency);
    const sessionIdStr = request.sessionId ? String(request.sessionId) : void 0;
    const hasActiveSibling = sessionIdStr ? this.hasActiveSession(sessionIdStr) : false;
    const subagentPriorityEnabled = options.subagentPriorityDispatch !== false;
    const isSubagent = subagentPriorityEnabled && isSubagentRequest(request, hasActiveSibling);
    const pinned = this.affinity.get(sessionKey);
    if (pinned && pinned.expiresAt > now && pinned.prefixHash === prefixHash && !excludeIds?.has(pinned.subscriptionId)) {
      const pinnedCandidate = candidates.find((c) => c.subscription.id === pinned.subscriptionId);
      const pinnedHasCapacity = pinnedCandidate ? pinnedCandidate.activeConcurrency < pinnedCandidate.maxConcurrency || availableWeighted.length === 0 : false;
      if (pinnedCandidate && !pinnedCandidate.inCooldown && pinnedCandidate.effectiveWeight > 0 && pinnedHasCapacity) {
        return {
          subscription: pinnedCandidate.subscription,
          reason: "cache-hit",
          sessionKey,
          prefixHash,
          effectiveWeight: pinnedCandidate.effectiveWeight
        };
      }
    }
    if (isSubagent && weighted.length > 0) {
      const pool2 = availableWeighted.length > 0 ? [...availableWeighted] : [...weighted];
      pool2.sort((a, b) => {
        if (b.dispatchPriority !== a.dispatchPriority) return b.dispatchPriority - a.dispatchPriority;
        const utilA = a.maxConcurrency > 0 ? a.activeConcurrency / a.maxConcurrency : 1;
        const utilB = b.maxConcurrency > 0 ? b.activeConcurrency / b.maxConcurrency : 1;
        if (utilA !== utilB) return utilA - utilB;
        return b.effectiveWeight - a.effectiveWeight;
      });
      const chosen = pool2[0];
      return {
        subscription: chosen.subscription,
        reason: "subagent-priority",
        sessionKey,
        prefixHash,
        effectiveWeight: chosen.effectiveWeight
      };
    }
    const weightedPool = availableWeighted.length > 0 ? availableWeighted : weighted;
    if (weightedPool.length > 0) {
      const useDispatchPriority = availableWeighted.length > 0;
      const scoreOf = (item) => useDispatchPriority ? item.dispatchPriority : item.effectiveWeight;
      const totalWeight = weightedPool.reduce((sum, item) => sum + scoreOf(item), 0);
      let threshold = this.random() * totalWeight;
      let chosen = weightedPool[weightedPool.length - 1];
      for (const candidate of weightedPool) {
        threshold -= scoreOf(candidate);
        if (threshold <= 0) {
          chosen = candidate;
          break;
        }
      }
      return {
        subscription: chosen.subscription,
        reason: "weighted-quota",
        sessionKey,
        prefixHash,
        effectiveWeight: chosen.effectiveWeight
      };
    }
    const nonExhausted = candidates.filter((c) => !(c.quota.status === "ok" && c.quota.remainingRatio <= 0));
    const pool = nonExhausted.length > 0 ? nonExhausted : candidates;
    pool.sort((a, b) => a.cooldownRemainingMs - b.cooldownRemainingMs || b.subscription.weight - a.subscription.weight);
    const fallback = pool[0];
    return {
      subscription: fallback.subscription,
      reason: "failover-fallback",
      sessionKey,
      prefixHash,
      effectiveWeight: fallback.effectiveWeight
    };
  }
  recordAttempt(subscriptionId) {
    const stat = this.getStats(subscriptionId);
    stat.requests += 1;
  }
  recordSuccess(subscriptionId, sessionKey, model, prefixHash, options, usage) {
    const now = this.now();
    const stat = this.getStats(subscriptionId);
    stat.consecutiveFailures = 0;
    stat.cooldownUntil = 0;
    stat.lastError = void 0;
    if (usage) {
      stat.inputTokens += usage.inputTokens;
      stat.outputTokens += usage.outputTokens;
      stat.cacheReadTokens += usage.cacheReadTokens ?? 0;
      stat.cacheWriteTokens += usage.cacheWriteTokens ?? 0;
    }
    const existing = this.affinity.get(sessionKey);
    if (existing && existing.subscriptionId === subscriptionId && existing.prefixHash === prefixHash) {
      existing.lastUsedAt = now;
      existing.expiresAt = now + options.cacheTtlMs;
      existing.hitCount += 1;
    } else {
      this.affinity.set(sessionKey, {
        key: sessionKey,
        subscriptionId,
        model,
        prefixHash,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: now + options.cacheTtlMs,
        hitCount: 1
      });
    }
    this.enforceAffinityLimit(now);
  }
  recordFailure(subscriptionId, message, options, retryAfterMs, status, failure) {
    const now = this.now();
    const stat = this.getStats(subscriptionId);
    stat.failures += 1;
    stat.consecutiveFailures += 1;
    stat.lastError = message;
    const exponential = options.cooldownBaseMs * Math.pow(2, Math.min(4, stat.consecutiveFailures - 1));
    const baseCooldown = retryAfterMs !== void 0 && retryAfterMs > 0 ? retryAfterMs : status === 401 || status === 403 ? options.cooldownMaxMs : exponential;
    const duration = Math.min(options.cooldownMaxMs, Math.max(1e3, baseCooldown));
    stat.cooldownUntil = now + duration;
    const signal = {
      ...failure,
      ...status !== void 0 ? { statusCode: failure?.statusCode ?? status } : {},
      message
    };
    const longCooldown = duration >= options.cooldownMaxMs;
    if (isTransientFailureSignal(signal) && !isHardSubscriptionFailure(signal) && !longCooldown) {
      const failedKey = failure?.sessionKey;
      if (failedKey) this.affinity.delete(failedKey);
      return;
    }
    for (const [key, entry] of this.affinity) {
      if (entry.subscriptionId === subscriptionId) {
        this.affinity.delete(key);
      }
    }
  }
  clearCooldown(subscriptionId) {
    const stat = this.getStats(subscriptionId);
    stat.consecutiveFailures = 0;
    stat.cooldownUntil = 0;
    stat.lastError = void 0;
  }
};

// src/adapter.ts
import { randomUUID } from "node:crypto";
import {
  LlmAdapter,
  LlmError as LlmError5,
  resolveRetryPolicy
} from "@deepseek-ai/dsh-llm";

// src/protocols/images.ts
import {
  offloadedImageText,
  requestImageHandleText
} from "@deepseek-ai/dsh-llm";
var DEFAULT_MAX_IMAGE_EDGE = 2048;
var MAX_REQUEST_IMAGE_BYTES = 35e5;
function resolveAccess(attachments, mapHostPath, ref) {
  if (!attachments?.imageHostPath || !mapHostPath) return void 0;
  let hostPath;
  try {
    hostPath = attachments.imageHostPath(ref);
  } catch {
    return void 0;
  }
  if (hostPath === void 0) return void 0;
  const readonlyPath = mapHostPath(hostPath);
  return readonlyPath === void 0 ? void 0 : { readonlyPath };
}
function buildImageTarget(ref, overrideTarget) {
  if (overrideTarget) return overrideTarget(ref);
  const rawBytes = typeof ref.bytes === "number" && Number.isFinite(ref.bytes) && ref.bytes > 0 ? ref.bytes : MAX_REQUEST_IMAGE_BYTES;
  const cappedBytes = Math.min(rawBytes, MAX_REQUEST_IMAGE_BYTES);
  return {
    width: ref.width ?? DEFAULT_MAX_IMAGE_EDGE,
    height: ref.height ?? DEFAULT_MAX_IMAGE_EDGE,
    maxImageBytes: cappedBytes,
    imageTargetBytes: cappedBytes
  };
}
async function resolveRequestImages(params) {
  const { messages, attachments, mapHostPath, getTarget, signal, onWarn } = params;
  const retained = /* @__PURE__ */ new Map();
  for (const msg of messages) {
    for (const block of msg.content) {
      if (block.type === "image" && block.offloaded !== true) {
        const id = String(block.attachment.attachmentId);
        if (!retained.has(id)) {
          retained.set(id, block.attachment);
        }
      }
    }
  }
  const images = /* @__PURE__ */ new Map();
  if (retained.size > 0) {
    if (!attachments) {
      onWarn?.("Image attachment(s) present in request, but dsh attachments service is unavailable; sending fallback placeholders.");
    } else {
      for (const [id, ref] of retained.entries()) {
        if (signal?.aborted) {
          throw new DOMException("Request aborted", "AbortError");
        }
        try {
          const target = buildImageTarget(ref, getTarget);
          const version = await attachments.readImageRequest(
            ref,
            target,
            signal
          );
          const base64 = Buffer.from(version.data).toString("base64");
          const access = resolveAccess(attachments, mapHostPath, ref);
          const handleText = requestImageHandleText(ref, version, access);
          images.set(id, {
            base64,
            mediaType: version.mediaType,
            width: version.width,
            height: version.height,
            bytes: version.bytes,
            handleText
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          const msg = error instanceof Error ? error.message : String(error);
          onWarn?.(`Failed to read image attachment ${id}: ${msg}`);
        }
      }
    }
  }
  return {
    images,
    offloadedText: (block) => offloadedImageText(
      block.attachment,
      resolveAccess(attachments, mapHostPath, block.attachment)
    )
  };
}
function fallbackImagePlaceholder(block, imageCtx) {
  if (block.offloaded === true) {
    return imageCtx ? imageCtx.offloadedText(block) : offloadedImageText(block.attachment);
  }
  return `[image unavailable: ${block.attachment.attachmentId}]`;
}

// src/protocols/discovery.ts
import { attributionHeaders } from "@deepseek-ai/dsh-llm";
var PROVIDER_ID = "opendesign";
var DEFAULT_REASONING_EFFORTS = ["off", "low", "medium", "high", "max"];
var MODEL_DISCOVERY_TIMEOUT_MS = 1e4;
function createTimeoutSignal(timeoutMs, parentSignal) {
  const controller = new AbortController();
  let onParentAbort;
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      onParentAbort = () => controller.abort(parentSignal.reason);
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`Model discovery timed out after ${timeoutMs}ms`));
  }, Math.max(100, timeoutMs));
  timer.unref?.();
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal && onParentAbort) {
        parentSignal.removeEventListener("abort", onParentAbort);
      }
    }
  };
}
function parseFiniteNum(val) {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return void 0;
}
function pickPositiveInt(...values) {
  for (const val of values) {
    const n = parseFiniteNum(val);
    if (n !== void 0 && n > 0) {
      const floored = Math.floor(n);
      if (floored > 0) return floored;
    }
  }
  return void 0;
}
function parseRemotePricing(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const obj = raw;
  const pickPer1M = (per1MKeys, perTokenKeys) => {
    for (const k of per1MKeys) {
      const n = parseFiniteNum(obj[k]);
      if (n !== void 0) return n;
    }
    for (const k of perTokenKeys) {
      const n = parseFiniteNum(obj[k]);
      if (n !== void 0) {
        return n < 0.05 ? Number((n * 1e6).toPrecision(8)) : n;
      }
    }
    return void 0;
  };
  const inputPer1M = pickPer1M(["input_per_1m", "inputPer1M", "prompt_per_1m", "input"], ["prompt", "input_token", "inputTokens"]);
  const outputPer1M = pickPer1M(["output_per_1m", "outputPer1M", "completion_per_1m", "output"], ["completion", "output_token", "outputTokens"]);
  const cacheReadPer1M = pickPer1M(
    ["cache_read_per_1m", "cacheReadPer1M", "cached_input_per_1m", "cacheRead"],
    ["input_cache_read", "cache_read", "cached_prompt"]
  );
  const cacheWritePer1M = pickPer1M(
    ["cache_write_per_1m", "cacheWritePer1M", "cache_creation_per_1m", "cacheWrite"],
    ["input_cache_write", "cache_write", "cache_creation"]
  );
  const currency = typeof obj.currency === "string" && obj.currency.trim() !== "" ? obj.currency.trim() : void 0;
  if (inputPer1M === void 0 && outputPer1M === void 0 && cacheReadPer1M === void 0 && cacheWritePer1M === void 0) {
    return void 0;
  }
  return {
    ...inputPer1M !== void 0 ? { inputPer1M } : {},
    ...cacheReadPer1M !== void 0 ? { cacheReadPer1M } : {},
    ...cacheWritePer1M !== void 0 ? { cacheWritePer1M } : {},
    ...outputPer1M !== void 0 ? { outputPer1M } : {},
    ...currency ? { currency } : {}
  };
}
var KNOWN_MULTIMODAL_PATTERNS = [
  /^deepseek-v4\b/,
  /^claude-(?:3|4|sonnet|opus|haiku)\b/,
  /^gpt-(?:4o|4\.1|4-vision|4-turbo|5)\b/,
  /^o[134](?:$|[-._])/,
  /^gemini-(?!.*embedding)/,
  /^qwen.*-vl\b/,
  /^glm-4(?:\.5)?v\b/,
  /^kimi-vl\b/,
  /^pixtral\b/,
  /^llava\b/,
  /^internvl\b/,
  /^minicpm-v\b/,
  /^step-1v\b/,
  /^doubao.*vision\b/,
  /^grok-(?:2-vision|3|4)\b/
];
function toInputModalities(supportsImages) {
  if (supportsImages === true) return ["text", "image"];
  if (supportsImages === false) return ["text"];
  return void 0;
}
function isKnownMultimodalModelId(modelId) {
  const trimmed = modelId.trim().toLowerCase();
  if (!trimmed) return false;
  const slashIdx = trimmed.lastIndexOf("/");
  const normalized = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  if (/^o1-mini\b/.test(normalized)) return false;
  return KNOWN_MULTIMODAL_PATTERNS.some((pattern) => pattern.test(normalized));
}
function hasImageKeyword(value) {
  return value.includes("image") || value.includes("vision") || value.includes("multimodal");
}
function inspectModalityValue(val) {
  if (val === void 0 || val === null) return void 0;
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const inputSide = val.split("->")[0].trim().toLowerCase();
    if (!inputSide) return void 0;
    if (hasImageKeyword(inputSide)) return true;
    if (inputSide.includes("text")) return false;
    return void 0;
  }
  if (Array.isArray(val)) {
    const items = val.filter((entry) => typeof entry === "string").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
    if (items.length === 0) return void 0;
    if (items.some(hasImageKeyword)) return true;
    return false;
  }
  if (typeof val === "object") {
    const obj = val;
    let sawFalse = false;
    for (const nestedKey of ["input", "input_modalities"]) {
      const res = inspectModalityValue(obj[nestedKey]);
      if (res === true) return true;
      if (res === false) sawFalse = true;
    }
    for (const boolKey of [
      "image",
      "images",
      "input_image",
      "vision",
      "supports_images",
      "supports_vision",
      "multimodal"
    ]) {
      if (typeof obj[boolKey] === "boolean") {
        if (obj[boolKey] === true) return true;
        sawFalse = true;
      }
    }
    return sawFalse ? false : void 0;
  }
  return void 0;
}
function detectRemoteSupportsImages(item, modelId) {
  const candidates = [
    item.supports_images,
    item.supports_vision,
    item.vision,
    item.multimodal,
    item.metadata?.supports_images,
    item.metadata?.supports_vision,
    item.metadata?.vision,
    item.metadata?.multimodal,
    item.architecture?.input_modalities,
    item.architecture?.modality,
    item.input_modalities,
    item.modalities,
    item.supported_modalities,
    item.capabilities,
    item.metadata?.input_modalities,
    item.metadata?.modalities,
    item.metadata?.capabilities
  ];
  let sawFalse = false;
  for (const candidate of candidates) {
    const detected = inspectModalityValue(candidate);
    if (detected === true) return true;
    if (detected === false) sawFalse = true;
  }
  if (isKnownMultimodalModelId(modelId)) return true;
  if (sawFalse) return false;
  return void 0;
}
function toLlmModelInfo(entry) {
  const inputModalities = toInputModalities(entry.supportsImages);
  return {
    provider: PROVIDER_ID,
    id: entry.id,
    name: entry.name ?? entry.id,
    ...inputModalities ? { inputModalities: [...inputModalities] } : {}
  };
}
async function fetchSubscriptionModelsDetailed(sub, options, resolveSecret, fetchImpl = resolveDirectFetch(), signal, timeoutMs = MODEL_DISCOVERY_TIMEOUT_MS) {
  const apiKey = await resolveSecret(sub.apiKeyRef);
  if (!apiKey) {
    return { subscriptionId: sub.id, ok: false, models: [], error: "Missing API key" };
  }
  const baseUrl = resolveSubscriptionBaseUrl(sub, options);
  const headers = {
    ...attributionHeaders(),
    accept: "application/json",
    authorization: `Bearer ${apiKey}`,
    "x-api-key": apiKey
  };
  const { signal: timedSignal, cleanup } = createTimeoutSignal(timeoutMs, signal);
  try {
    const res = await fetchImpl(`${baseUrl}/models`, { headers, signal: timedSignal });
    if (!res.ok) {
      return { subscriptionId: sub.id, ok: false, models: [], error: `HTTP ${res.status}` };
    }
    const payload = await res.json();
    if (!Array.isArray(payload?.data)) {
      return { subscriptionId: sub.id, ok: false, models: [], error: "Invalid /models payload" };
    }
    const models = payload.data.filter((item) => {
      if (typeof item.id !== "string" || item.id.trim() === "") return false;
      if (item.enabled === false) return false;
      const outs = item.architecture?.output_modalities;
      if (Array.isArray(outs) && outs.length > 0 && !outs.includes("text")) return false;
      return true;
    }).map((item) => {
      const id = item.id.trim();
      const contextWindow = pickPositiveInt(
        item.metadata?.context_limit,
        item.metadata?.context_window,
        item.metadata?.context_length,
        item.context_window,
        item.contextWindow,
        item.context_length,
        item.max_context_length,
        item.max_context_tokens,
        item.max_input_tokens,
        item.input_token_limit,
        item.top_provider?.context_length,
        item.limits?.context,
        item.limits?.context_window,
        item.limits?.max_input_tokens,
        item.metadata?.context_budget
      );
      const maxTokens = pickPositiveInt(
        item.metadata?.output_budget,
        item.metadata?.max_output_tokens,
        item.max_output_tokens,
        item.max_completion_tokens,
        item.max_tokens,
        item.output_token_limit,
        item.top_provider?.max_completion_tokens,
        item.limits?.output,
        item.limits?.max_output_tokens
      );
      const supportsImages = detectRemoteSupportsImages(item, id);
      const pricing = parseRemotePricing(item.pricing);
      return {
        id,
        name: item.display_name ?? item.name ?? id,
        ...contextWindow !== void 0 ? { contextWindow } : {},
        ...maxTokens !== void 0 ? { maxTokens } : {},
        ...supportsImages !== void 0 ? { supportsImages } : {},
        reasoningEfforts: [...DEFAULT_REASONING_EFFORTS],
        ...pricing ? { pricing } : {}
      };
    });
    if (models.length === 0) {
      return { subscriptionId: sub.id, ok: false, models: [], error: "Empty /models response" };
    }
    return { subscriptionId: sub.id, ok: true, models };
  } catch (err) {
    return {
      subscriptionId: sub.id,
      ok: false,
      models: [],
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    cleanup();
  }
}
async function discoverUnifiedModels(options, resolveSecret, fetchImpl = resolveDirectFetch(), signal, previousRemoteBySub, timeoutMs = MODEL_DISCOVERY_TIMEOUT_MS) {
  const merged = /* @__PURE__ */ new Map();
  const mergeEntry = (base, override) => ({
    ...base,
    ...override,
    name: override.name ?? base.name,
    protocol: override.protocol ?? base.protocol,
    contextWindow: override.contextWindow ?? base.contextWindow,
    maxTokens: override.maxTokens ?? base.maxTokens,
    supportsImages: override.supportsImages ?? base.supportsImages,
    reasoningEfforts: override.reasoningEfforts ?? base.reasoningEfforts,
    pricing: override.pricing ?? base.pricing
  });
  const upsert = (entry) => {
    const existing = merged.get(entry.id);
    merged.set(entry.id, existing ? mergeEntry(existing, entry) : { ...entry });
  };
  const upsertDefaults = (entry) => {
    const existing = merged.get(entry.id);
    merged.set(entry.id, existing ? mergeEntry(entry, existing) : { ...entry });
  };
  const enabledSubs = options.subscriptions.filter((s) => s.enabled);
  const remoteResults = await Promise.all(
    enabledSubs.map((sub) => fetchSubscriptionModelsDetailed(sub, options, resolveSecret, fetchImpl, signal, timeoutMs))
  );
  let remoteSuccessCount = 0;
  for (let i = 0; i < enabledSubs.length; i += 1) {
    const sub = enabledSubs[i];
    const result = remoteResults[i];
    if (result.ok && result.models.length > 0) {
      remoteSuccessCount += 1;
      for (const item of result.models) upsert(item);
    } else {
      const prev = previousRemoteBySub?.get(sub.id);
      if (prev && prev.length > 0) {
        for (const item of prev) upsert(item);
      }
    }
  }
  for (const sub of enabledSubs) {
    for (const item of sub.models ?? []) upsert(item);
  }
  for (const item of options.defaultModels) upsertDefaults(item);
  for (const [id, entry] of merged.entries()) {
    const fallback = lookupFallbackModelMetadata(id, options.defaultModels);
    if (!fallback) continue;
    merged.set(id, {
      ...entry,
      protocol: entry.protocol ?? fallback.protocol,
      contextWindow: entry.contextWindow ?? fallback.contextWindow,
      maxTokens: entry.maxTokens ?? fallback.maxTokens,
      supportsImages: entry.supportsImages ?? fallback.supportsImages,
      reasoningEfforts: entry.reasoningEfforts ?? fallback.reasoningEfforts,
      pricing: entry.pricing ?? fallback.pricing
    });
  }
  const models = [...merged.values()].map(toLlmModelInfo);
  return {
    models,
    metadataById: merged,
    remoteSuccessCount,
    enabledSubscriptionCount: enabledSubs.length,
    remoteResults
  };
}

// src/protocols/openai-completions.ts
import {
  attributionHeaders as attributionHeaders2,
  LlmError as LlmError2
} from "@deepseek-ai/dsh-llm";

// src/protocols/sse.ts
import { LlmError } from "@deepseek-ai/dsh-llm";
async function* parseSseStream(body, signal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName;
  let dataLines = [];
  const flush = () => {
    if (dataLines.length === 0) {
      eventName = void 0;
      return void 0;
    }
    const ev = {
      ...eventName ? { event: eventName } : {},
      data: dataLines.join("\n")
    };
    eventName = void 0;
    dataLines = [];
    return ev;
  };
  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        let line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (line === "") {
          const ev = flush();
          if (ev) yield ev;
          continue;
        }
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        let val = colon === -1 ? "" : line.slice(colon + 1);
        if (val.startsWith(" ")) val = val.slice(1);
        if (field === "event") eventName = val;
        else if (field === "data") dataLines.push(val);
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      for (const rawLine of buffer.split(/\r?\n/)) {
        if (rawLine === "") {
          const ev = flush();
          if (ev) yield ev;
        } else if (rawLine.startsWith("data:")) {
          let val = rawLine.slice(5);
          if (val.startsWith(" ")) val = val.slice(1);
          dataLines.push(val);
        }
      }
    }
    const last = flush();
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}
function parseRetryAfterMs(headers) {
  const retryAfterMs = headers.get("retry-after-ms");
  if (retryAfterMs) {
    const num = Number(retryAfterMs);
    if (Number.isFinite(num) && num > 0) return num;
  }
  const retryAfter = headers.get("retry-after");
  if (!retryAfter) return void 0;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1e3;
  const dateMs = Date.parse(retryAfter);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return delta;
  }
  return void 0;
}
function mapHttpFailureCode(status) {
  if (status === 401 || status === 403) return "AUTH";
  if (status === 429) return "RATE_LIMIT";
  if (status === 402) return "QUOTA_EXCEEDED";
  if (status === 413) return "CONTEXT_LENGTH_EXCEEDED";
  if (status >= 500) return "SERVER_ERROR";
  return "PROVIDER_ERROR";
}
async function throwHttpLlmError(res, label) {
  const retryAfterMs = parseRetryAfterMs(res.headers);
  let detail = `${res.status} ${res.statusText}`.trim();
  try {
    const text = await res.text();
    if (text) {
      try {
        const json = JSON.parse(text);
        const msg = typeof json.error === "string" ? json.error : json.error?.message ?? json.message;
        if (msg) detail = `${res.status}: ${msg}`;
      } catch {
        detail = `${res.status}: ${text.slice(0, 300)}`;
      }
    }
  } catch {
  }
  const code = mapHttpFailureCode(res.status);
  throw new LlmError(`${label} failed (${detail})`, code, {
    status: res.status,
    ...retryAfterMs === void 0 ? {} : { providerRetryAfterMs: retryAfterMs }
  });
}
function flattenText(blocks) {
  const parts = [];
  for (const block of blocks) {
    if (block.type === "text") parts.push(block.text);
  }
  return parts.join("\n");
}
function collectSystemText(options) {
  const parts = [];
  if (options.system?.trim()) parts.push(options.system);
  for (const msg of options.messages) {
    if (msg.role === "system") {
      const txt = flattenText(msg.content);
      if (txt) parts.push(txt);
    }
  }
  return parts.length > 0 ? parts.join("\n\n") : void 0;
}
function parseCostNum(value) {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return void 0;
}
function extractUsageCost(usageObj, requestId) {
  if (!usageObj || typeof usageObj !== "object" || Array.isArray(usageObj)) {
    return requestId ? { requestId } : void 0;
  }
  const u = usageObj;
  const details = u.cost_details && typeof u.cost_details === "object" && !Array.isArray(u.cost_details) ? u.cost_details : void 0;
  const cost = parseCostNum(u.cost) ?? parseCostNum(u.total_cost) ?? parseCostNum(u.credits_used) ?? parseCostNum(details?.upstream_inference_cost) ?? parseCostNum(details?.total_cost);
  const input = parseCostNum(details?.input_cost ?? details?.upstream_inference_prompt_cost);
  const output = parseCostNum(details?.output_cost ?? details?.upstream_inference_completions_cost);
  const cacheRead = parseCostNum(details?.cache_read_cost);
  const cacheWrite = parseCostNum(details?.cache_write_cost);
  const currency = typeof u.currency === "string" && u.currency.trim() !== "" ? u.currency.trim() : void 0;
  const hasBreakdown = input !== void 0 || output !== void 0 || cacheRead !== void 0 || cacheWrite !== void 0;
  if (cost === void 0 && !hasBreakdown && !requestId) return void 0;
  return {
    ...cost !== void 0 ? { cost } : {},
    ...currency ? { currency } : {},
    ...requestId ? { requestId } : {},
    ...hasBreakdown ? {
      costBreakdown: {
        ...input !== void 0 ? { input } : {},
        ...cacheRead !== void 0 ? { cacheRead } : {},
        ...cacheWrite !== void 0 ? { cacheWrite } : {},
        ...output !== void 0 ? { output } : {}
      }
    } : {}
  };
}
function extractHeaderMeta(headers) {
  const cost = parseCostNum(headers.get("x-cost")) ?? parseCostNum(headers.get("x-usage-cost")) ?? parseCostNum(headers.get("x-request-cost")) ?? parseCostNum(headers.get("x-credits-used")) ?? parseCostNum(headers.get("x-opendesign-cost"));
  const currency = headers.get("x-cost-currency")?.trim() || void 0;
  const requestId = headers.get("x-request-id")?.trim() || headers.get("request-id")?.trim() || void 0;
  if (cost === void 0 && !requestId) return void 0;
  return {
    ...cost !== void 0 ? { cost } : {},
    ...currency ? { currency } : {},
    ...requestId ? { requestId } : {}
  };
}
function isRetryableFailoverError(error) {
  if (error instanceof LlmError) {
    const status = error.failure.status;
    if (status === 429 || status === 401 || status === 402 || status === 403) return true;
    if (status !== void 0 && status >= 500) return true;
    return error.failure.code === "RATE_LIMIT" || error.failure.code === "AUTH";
  }
  if (error instanceof DOMException && error.name === "AbortError") return false;
  return true;
}
var MAX_TRANSIENT_RETRY_DELAY_MS = 1e4;
var DEFAULT_PROXY_RESET_RETRY_DELAY_MS = 1200;
var DEFAULT_NETWORK_RESET_RETRY_DELAY_MS = 1e3;
var PROBE_DELAY_RE = /next\s+probe\s*\+\s*(\d+(?:\.\d+)?)\s*(ms|s)\b/i;
var PROXY_TRANSIENT_RE = /\b(?:acp-proxy|upstream-reset|upstream\s+reset|circuit\s+open|bad\s+gateway|gateway\s+timeout)\b/i;
var CONCURRENCY_TRANSIENT_RE = /(?:concurren|parallel|too\s+many\s+(?:active|in-?flight|concurrent)\s+(?:requests|sessions))/i;
var NETWORK_RESET_RE = /\b(?:fetch\s+failed|econnreset|etimedout|epipe|socket\s+hang\s+up|other\s+side\s+closed|connection\s+reset)\b/i;
function extractTransientRetryDelayMs(error) {
  if (error instanceof DOMException && error.name === "AbortError") return void 0;
  if (error instanceof LlmError) {
    if (error.failure.code === "ABORTED") return void 0;
    const msg = error.message || "";
    const probeMatch = PROBE_DELAY_RE.exec(msg);
    if (probeMatch) {
      const rawValue = Number(probeMatch[1]);
      if (Number.isFinite(rawValue) && rawValue >= 0) {
        const unit = probeMatch[2]?.toLowerCase();
        const baseMs = unit === "ms" ? rawValue : rawValue * 1e3;
        return Math.min(MAX_TRANSIENT_RETRY_DELAY_MS, Math.max(300, Math.round(baseMs) + 200));
      }
    }
    const status = error.failure.status;
    if (status === 429 && CONCURRENCY_TRANSIENT_RE.test(msg)) {
      const retryAfter = error.failure.providerRetryAfterMs;
      if (retryAfter !== void 0 && retryAfter > 0 && retryAfter <= MAX_TRANSIENT_RETRY_DELAY_MS) {
        return Math.min(MAX_TRANSIENT_RETRY_DELAY_MS, Math.max(300, retryAfter + 100));
      }
      return 1500;
    }
    if (status === 502 || status === 503 || status === 504) {
      const retryAfter = error.failure.providerRetryAfterMs;
      if (retryAfter !== void 0 && retryAfter > 0 && retryAfter <= MAX_TRANSIENT_RETRY_DELAY_MS) {
        return Math.min(MAX_TRANSIENT_RETRY_DELAY_MS, Math.max(300, retryAfter + 100));
      }
      if (status === 503 || PROXY_TRANSIENT_RE.test(msg)) {
        return DEFAULT_PROXY_RESET_RETRY_DELAY_MS;
      }
    }
    return void 0;
  }
  if (error instanceof Error) {
    const causeMsg = error.cause instanceof Error ? error.cause.message : "";
    const combined = `${error.message} ${causeMsg}`;
    if (NETWORK_RESET_RE.test(combined)) {
      return DEFAULT_NETWORK_RESET_RETRY_DELAY_MS;
    }
  }
  return void 0;
}
function abortableSleep(ms, signal) {
  if (signal?.aborted) {
    return Promise.reject(new LlmError("Request aborted", "ABORTED"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new LlmError("Request aborted", "ABORTED"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, Math.max(0, ms));
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// src/protocols/openai-completions.ts
var PROMPT_CACHE_KEY_PREFIX = "dsh";
var promptCacheKeyUnsupportedBaseUrls = /* @__PURE__ */ new Set();
function baseUrlKey(baseUrl) {
  return baseUrl.trim().replace(/\/+$/, "").toLowerCase();
}
function isPromptCacheKeyUnsupported(baseUrl) {
  return promptCacheKeyUnsupportedBaseUrls.has(baseUrlKey(baseUrl));
}
function markPromptCacheKeyUnsupported(baseUrl) {
  promptCacheKeyUnsupportedBaseUrls.add(baseUrlKey(baseUrl));
}
function buildPromptCacheKey(sessionId, purpose) {
  const session = typeof sessionId === "string" ? sessionId.trim() : "";
  if (session === "") return void 0;
  const suffix = typeof purpose === "string" ? purpose.trim() : "";
  return suffix === "" ? `${PROMPT_CACHE_KEY_PREFIX}:${session}` : `${PROMPT_CACHE_KEY_PREFIX}:${session}:${suffix}`;
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
var CIRCULAR_MARKER = "[circular]";
function canonicalizeJson(value, ancestors) {
  const seen = ancestors ?? /* @__PURE__ */ new WeakSet();
  if (Array.isArray(value)) {
    if (seen.has(value)) return CIRCULAR_MARKER;
    seen.add(value);
    const out2 = value.map((item) => canonicalizeJson(item, seen));
    seen.delete(value);
    return out2;
  }
  if (!isPlainObject(value)) return value;
  if (seen.has(value)) return CIRCULAR_MARKER;
  seen.add(value);
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = canonicalizeJson(value[key], seen);
  seen.delete(value);
  return out;
}
function toolNameOf(tool) {
  if (typeof tool.name === "string") return tool.name;
  const nested = tool.function?.name;
  return typeof nested === "string" ? nested : "";
}
function replaysReasoningContent(model) {
  return typeof model === "string" && model.trim().toLowerCase().startsWith("deepseek-");
}
function buildToolEntries(tools) {
  const entries = tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: canonicalizeJson(t.parameters)
    }
  }));
  return entries.sort((a, b) => {
    const left = toolNameOf(a.function);
    const right = toolNameOf(b.function);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}
var UNSUPPORTED_FIELD_HINT_RE = /(?:unrecogni[sz]ed|unsupported|not\s+supported|unknown|extra|unexpected|not\s+permitted|not\s+allowed)/i;
var BAD_VALUE_HINT_RE = /(?:invalid|\bexpected\s|must\s+be|should\s+be|too\s+long|max(?:imum)?\s+length|exceed(?:s|ed)?|out\s+of\s+range|unexpected\s+value)/i;
function isPromptCacheKeyRejection(status, bodyText) {
  if (status !== 400) return false;
  if (!/prompt_cache_key/i.test(bodyText)) return false;
  if (BAD_VALUE_HINT_RE.test(bodyText)) return false;
  return UNSUPPORTED_FIELD_HINT_RE.test(bodyText);
}
function usageFromRecord(u) {
  const promptTokens = u.prompt_tokens ?? 0;
  const detailedCached = u.prompt_tokens_details?.cached_tokens;
  const nativeHit = u.prompt_cache_hit_tokens;
  const reportedCached = Math.max(0, detailedCached ?? nativeHit ?? 0);
  const cached = promptTokens > 0 ? Math.min(reportedCached, promptTokens) : reportedCached;
  const uncachedInput = detailedCached !== void 0 ? Math.max(0, promptTokens - cached) : u.prompt_cache_miss_tokens !== void 0 ? Math.max(0, u.prompt_cache_miss_tokens) : Math.max(0, promptTokens - cached);
  const outputTokens = u.completion_tokens ?? 0;
  const reasoningTokens = u.completion_tokens_details?.reasoning_tokens;
  return {
    inputTokens: uncachedInput,
    outputTokens,
    ...u.total_tokens !== void 0 ? { totalTokens: u.total_tokens } : {},
    ...cached > 0 ? { cacheReadTokens: cached } : {},
    ...reasoningTokens !== void 0 ? { reasoningTokens } : {}
  };
}
function projectMessages(options, resolvedImages, replayReasoning = replaysReasoningContent(options.model)) {
  const out = [];
  let pendingToolImageParts = [];
  const flushToolImages = () => {
    if (pendingToolImageParts.length > 0) {
      out.push({ role: "user", content: pendingToolImageParts });
      pendingToolImageParts = [];
    }
  };
  if (options.system?.trim()) {
    out.push({ role: "system", content: options.system });
  }
  for (const msg of options.messages) {
    if (msg.role !== "tool") {
      flushToolImages();
    }
    if (msg.role === "system") {
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      if (text) out.push({ role: "system", content: text });
      continue;
    }
    if (msg.role === "developer") {
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      if (text) out.push({ role: "developer", content: text });
      continue;
    }
    if (msg.role === "user") {
      const textOnly = msg.content.every((b) => b.type === "text");
      if (textOnly) {
        const text = msg.content.map((b) => b.text).join("\n");
        out.push({ role: "user", content: text });
      } else {
        const parts = [];
        for (const block of msg.content) {
          if (block.type === "text") parts.push({ type: "text", text: block.text });
          else if (block.type === "file") parts.push({ type: "text", text: `[file: ${block.attachment.name}]` });
          else if (block.type === "image") {
            const img = block.offloaded !== true ? resolvedImages?.images.get(String(block.attachment.attachmentId)) : void 0;
            if (img) {
              parts.push({ type: "text", text: img.handleText });
              parts.push({
                type: "image_url",
                image_url: { url: `data:${img.mediaType};base64,${img.base64}` }
              });
            } else {
              parts.push({ type: "text", text: fallbackImagePlaceholder(block, resolvedImages) });
            }
          }
        }
        out.push({ role: "user", content: parts });
      }
      continue;
    }
    if (msg.role === "assistant") {
      const texts = [];
      const reasonings = [];
      const toolCalls = [];
      for (const block of msg.content) {
        if (block.type === "text") texts.push(block.text);
        else if (block.type === "reasoning") reasonings.push(block.text);
        else if (block.type === "tool-call") {
          toolCalls.push({
            id: block.id,
            type: "function",
            function: { name: block.name, arguments: block.arguments }
          });
        }
      }
      const entry = {
        role: "assistant",
        content: texts.length > 0 ? texts.join("") : null
      };
      const reasoningText = reasonings.join("");
      if (reasoningText.trim() !== "" && replayReasoning) {
        entry.reasoning_content = reasoningText;
      }
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      out.push(entry);
      continue;
    }
    if (msg.role === "tool") {
      const textParts = [];
      for (const block of msg.content) {
        if (block.type === "text") {
          textParts.push(block.text);
        } else if (block.type === "file") {
          textParts.push(`[file: ${block.attachment.name}]`);
        } else if (block.type === "image") {
          const img = block.offloaded !== true ? resolvedImages?.images.get(String(block.attachment.attachmentId)) : void 0;
          if (img) {
            textParts.push(img.handleText);
            pendingToolImageParts.push({ type: "text", text: img.handleText });
            pendingToolImageParts.push({
              type: "image_url",
              image_url: { url: `data:${img.mediaType};base64,${img.base64}` }
            });
          } else {
            textParts.push(fallbackImagePlaceholder(block, resolvedImages));
          }
        }
      }
      out.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        content: textParts.join("\n")
      });
    }
  }
  flushToolImages();
  return out;
}
async function* streamOpenAiCompletions(ctx) {
  const fetchFn = ctx.fetchImpl ?? fetch;
  const endpoint = `${ctx.baseUrl}/chat/completions`;
  const isDeepSeekModel = replaysReasoningContent(ctx.model);
  const rawEffort = ctx.options.reasoningEffort ? String(ctx.options.reasoningEffort).trim().toLowerCase() : void 0;
  const body = {
    model: ctx.model,
    messages: projectMessages(ctx.options, ctx.resolvedImages, isDeepSeekModel),
    stream: true,
    stream_options: { include_usage: true }
  };
  if (ctx.options.maxTokens !== void 0) body.max_tokens = ctx.options.maxTokens;
  if (ctx.options.stop && ctx.options.stop.length > 0) body.stop = ctx.options.stop;
  if (isDeepSeekModel) {
    if (rawEffort === "off") {
      body.thinking = { type: "disabled" };
      if (ctx.options.temperature !== void 0) body.temperature = ctx.options.temperature;
    } else if (rawEffort) {
      const normalizedEffort = rawEffort === "xhigh" || rawEffort === "max" || rawEffort === "ultra" ? "max" : rawEffort === "minimal" || rawEffort === "low" ? "low" : "high";
      body.reasoning_effort = normalizedEffort;
    }
  } else {
    if (ctx.options.temperature !== void 0) body.temperature = ctx.options.temperature;
    if (ctx.options.reasoningEffort && ctx.options.reasoningEffort !== "off") {
      body.reasoning_effort = ctx.options.reasoningEffort;
    }
  }
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = buildToolEntries(ctx.options.tools);
  }
  const cacheKey = buildPromptCacheKey(
    ctx.options.sessionId ? String(ctx.options.sessionId) : void 0,
    ctx.options.purpose ? String(ctx.options.purpose) : void 0
  );
  const sendCacheKey = cacheKey !== void 0 && !isPromptCacheKeyUnsupported(ctx.baseUrl);
  if (sendCacheKey) body.prompt_cache_key = cacheKey;
  const post = (payload) => fetchFn(endpoint, {
    method: "POST",
    headers: {
      ...attributionHeaders2(),
      "content-type": "application/json",
      authorization: `Bearer ${ctx.apiKey}`
    },
    body: JSON.stringify(payload),
    signal: ctx.options.signal
  });
  let res = await post(body);
  if (!res.ok && sendCacheKey && res.status === 400) {
    const rejectionText = await res.clone().text().catch(() => "");
    if (isPromptCacheKeyRejection(res.status, rejectionText)) {
      markPromptCacheKeyUnsupported(ctx.baseUrl);
      await res.body?.cancel().catch(() => void 0);
      const stripped = { ...body };
      delete stripped.prompt_cache_key;
      res = await post(stripped);
    }
  }
  ctx.onHeaders?.(res.headers);
  if (!res.ok) await throwHttpLlmError(res, "OpenDesign (openai-completions)");
  if (!res.body) throw new LlmError2("Empty response body from OpenDesign", "PROVIDER_ERROR");
  let nextIndex = 0;
  let textIndex;
  let textAcc = "";
  let reasoningIndex;
  let reasoningAcc = "";
  const toolCalls = /* @__PURE__ */ new Map();
  let sawToolCall = false;
  let finishReason = "stop";
  let usage;
  const closeOpenBlocks = function* () {
    if (reasoningIndex !== void 0) {
      yield { type: "block-end", index: reasoningIndex, block: { type: "reasoning", text: reasoningAcc } };
      reasoningIndex = void 0;
    }
    if (textIndex !== void 0) {
      yield { type: "block-end", index: textIndex, block: { type: "text", text: textAcc } };
      textIndex = void 0;
    }
    for (const tc of toolCalls.values()) {
      yield {
        type: "block-end",
        index: tc.blockIndex,
        block: { type: "tool-call", id: tc.id, name: tc.name, arguments: tc.args }
      };
    }
    toolCalls.clear();
  };
  for await (const ev of parseSseStream(res.body, ctx.options.signal)) {
    if (ev.data === "[DONE]") break;
    let parsed;
    try {
      parsed = JSON.parse(ev.data);
    } catch {
      continue;
    }
    if (parsed.usage) {
      usage = usageFromRecord(parsed.usage);
      const costMeta = extractUsageCost(parsed.usage, typeof parsed.id === "string" ? parsed.id : void 0);
      if (costMeta) ctx.onCost?.(costMeta);
    } else if (typeof parsed.id === "string" && parsed.id) {
      ctx.onCost?.({ requestId: parsed.id });
    }
    const choice = parsed.choices?.[0];
    if (!choice) continue;
    if (choice.finish_reason === "length") finishReason = "max-tokens";
    else if (choice.finish_reason === "tool_calls") finishReason = "tool-calls";
    else if (choice.finish_reason === "stop") finishReason = "stop";
    const delta = choice.delta;
    if (!delta) continue;
    const reasoningDelta = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoningDelta === "string" && reasoningDelta.length > 0) {
      if (reasoningIndex === void 0) {
        reasoningIndex = nextIndex++;
        reasoningAcc = "";
        yield { type: "block-start", index: reasoningIndex, blockType: "reasoning" };
      }
      reasoningAcc += reasoningDelta;
      yield { type: "reasoning-delta", index: reasoningIndex, text: reasoningDelta };
    }
    if (typeof delta.content === "string" && delta.content.length > 0) {
      if (reasoningIndex !== void 0) {
        yield { type: "block-end", index: reasoningIndex, block: { type: "reasoning", text: reasoningAcc } };
        reasoningIndex = void 0;
      }
      if (textIndex === void 0) {
        textIndex = nextIndex++;
        textAcc = "";
        yield { type: "block-start", index: textIndex, blockType: "text" };
      }
      textAcc += delta.content;
      yield { type: "text-delta", index: textIndex, text: delta.content };
    }
    if (Array.isArray(delta.tool_calls)) {
      if (reasoningIndex !== void 0) {
        yield { type: "block-end", index: reasoningIndex, block: { type: "reasoning", text: reasoningAcc } };
        reasoningIndex = void 0;
      }
      if (textIndex !== void 0) {
        yield { type: "block-end", index: textIndex, block: { type: "text", text: textAcc } };
        textIndex = void 0;
      }
      for (const tcDelta of delta.tool_calls) {
        const slot = tcDelta.index ?? 0;
        let entry = toolCalls.get(slot);
        if (!entry) {
          sawToolCall = true;
          const blockIndex = nextIndex++;
          const id = tcDelta.id ?? `call_${slot}_${blockIndex}`;
          const name2 = tcDelta.function?.name ?? "";
          entry = { blockIndex, id, name: name2, args: "" };
          toolCalls.set(slot, entry);
          yield { type: "block-start", index: blockIndex, blockType: "tool-call" };
        }
        if (tcDelta.function?.name && !entry.name) {
          entry.name = tcDelta.function.name;
        }
        const argsDelta = tcDelta.function?.arguments ?? "";
        if (argsDelta.length > 0 || tcDelta.function?.name) {
          entry.args += argsDelta;
          yield {
            type: "tool-call-delta",
            index: entry.blockIndex,
            id: entry.id,
            ...tcDelta.function?.name ? { name: tcDelta.function.name } : {},
            argumentsDelta: argsDelta
          };
        }
      }
    }
  }
  yield* closeOpenBlocks();
  if (sawToolCall && finishReason === "stop") finishReason = "tool-calls";
  if (usage) yield { type: "usage", usage };
  yield { type: "finish", reason: { kind: finishReason } };
}

// src/protocols/openai-responses.ts
import {
  attributionHeaders as attributionHeaders3,
  LlmError as LlmError3
} from "@deepseek-ai/dsh-llm";
function projectResponsesInput(options, resolvedImages) {
  const input = [];
  const hasResolvedImage = (content) => content.some(
    (b) => b.type === "image" && b.offloaded !== true && resolvedImages?.images.has(String(b.attachment.attachmentId))
  );
  const buildMultimodalParts = (content) => {
    const parts = [];
    for (const b of content) {
      if (b.type === "text") {
        parts.push({ type: "input_text", text: b.text });
      } else if (b.type === "file") {
        parts.push({ type: "input_text", text: `[file: ${b.attachment.name}]` });
      } else if (b.type === "image") {
        const img = b.offloaded !== true ? resolvedImages?.images.get(String(b.attachment.attachmentId)) : void 0;
        if (img) {
          parts.push({ type: "input_text", text: img.handleText });
          parts.push({
            type: "input_image",
            image_url: `data:${img.mediaType};base64,${img.base64}`
          });
        } else {
          parts.push({ type: "input_text", text: fallbackImagePlaceholder(b, resolvedImages) });
        }
      }
    }
    return parts;
  };
  for (const msg of options.messages) {
    if (msg.role === "system") continue;
    if (msg.role === "developer" || msg.role === "user") {
      if (hasResolvedImage(msg.content)) {
        input.push({ role: msg.role, content: buildMultimodalParts(msg.content) });
      } else {
        const text = msg.content.map((b) => {
          if (b.type === "text") return b.text;
          if (b.type === "file") return `[file: ${b.attachment.name}]`;
          if (b.type === "image") return fallbackImagePlaceholder(b, resolvedImages);
          return "";
        }).filter(Boolean).join("\n");
        input.push({ role: msg.role, content: text });
      }
      continue;
    }
    if (msg.role === "assistant") {
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      if (text) {
        input.push({ role: "assistant", content: text });
      }
      for (const block of msg.content) {
        if (block.type === "tool-call") {
          input.push({
            type: "function_call",
            call_id: block.id,
            name: block.name,
            arguments: block.arguments
          });
        }
      }
      continue;
    }
    if (msg.role === "tool") {
      if (hasResolvedImage(msg.content)) {
        input.push({
          type: "function_call_output",
          call_id: msg.toolCallId,
          output: buildMultimodalParts(msg.content)
        });
      } else {
        const text = msg.content.map((b) => {
          if (b.type === "text") return b.text;
          if (b.type === "file") return `[file: ${b.attachment.name}]`;
          if (b.type === "image") return fallbackImagePlaceholder(b, resolvedImages);
          return "";
        }).filter(Boolean).join("\n");
        input.push({
          type: "function_call_output",
          call_id: msg.toolCallId,
          output: text
        });
      }
    }
  }
  return input;
}
async function* streamOpenAiResponses(ctx) {
  const fetchFn = ctx.fetchImpl ?? fetch;
  const endpoint = `${ctx.baseUrl}/responses`;
  const instructions = collectSystemText(ctx.options);
  const body = {
    model: ctx.model,
    input: projectResponsesInput(ctx.options, ctx.resolvedImages),
    stream: true
  };
  if (instructions) body.instructions = instructions;
  if (ctx.options.maxTokens !== void 0) body.max_output_tokens = ctx.options.maxTokens;
  if (ctx.options.temperature !== void 0) body.temperature = ctx.options.temperature;
  if (ctx.options.reasoningEffort && ctx.options.reasoningEffort !== "off") {
    body.reasoning = { effort: ctx.options.reasoningEffort };
  }
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = ctx.options.tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }));
  }
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      ...attributionHeaders3(),
      "content-type": "application/json",
      authorization: `Bearer ${ctx.apiKey}`
    },
    body: JSON.stringify(body),
    signal: ctx.options.signal
  });
  ctx.onHeaders?.(res.headers);
  if (!res.ok) await throwHttpLlmError(res, "OpenDesign (openai-responses)");
  if (!res.body) throw new LlmError3("Empty response body from OpenDesign", "PROVIDER_ERROR");
  let nextIndex = 0;
  let textIndex;
  let textAcc = "";
  let reasoningIndex;
  let reasoningAcc = "";
  const toolCalls = /* @__PURE__ */ new Map();
  let sawToolCall = false;
  let finishReason = "stop";
  let usage;
  for await (const ev of parseSseStream(res.body, ctx.options.signal)) {
    if (ev.data === "[DONE]") break;
    let parsed;
    try {
      parsed = JSON.parse(ev.data);
    } catch {
      continue;
    }
    const type = typeof parsed.type === "string" ? parsed.type : ev.event;
    if (type === "response.output_text.delta" && typeof parsed.delta === "string") {
      if (reasoningIndex !== void 0) {
        yield { type: "block-end", index: reasoningIndex, block: { type: "reasoning", text: reasoningAcc } };
        reasoningIndex = void 0;
      }
      if (textIndex === void 0) {
        textIndex = nextIndex++;
        yield { type: "block-start", index: textIndex, blockType: "text" };
      }
      textAcc += parsed.delta;
      yield { type: "text-delta", index: textIndex, text: parsed.delta };
    } else if (type === "response.reasoning_summary_text.delta" && typeof parsed.delta === "string") {
      if (reasoningIndex === void 0) {
        reasoningIndex = nextIndex++;
        yield { type: "block-start", index: reasoningIndex, blockType: "reasoning" };
      }
      reasoningAcc += parsed.delta;
      yield { type: "reasoning-delta", index: reasoningIndex, text: parsed.delta };
    } else if (type === "response.output_item.added") {
      const item = parsed.item;
      if (item?.type === "function_call") {
        sawToolCall = true;
        const itemId = item.id ?? item.call_id ?? `fc_${nextIndex}`;
        const callId = item.call_id ?? itemId;
        const blockIndex = nextIndex++;
        const name2 = item.name ?? "";
        toolCalls.set(itemId, { blockIndex, id: callId, name: name2, args: "" });
        yield { type: "block-start", index: blockIndex, blockType: "tool-call" };
        if (name2) {
          yield { type: "tool-call-delta", index: blockIndex, id: callId, name: name2, argumentsDelta: "" };
        }
      }
    } else if (type === "response.function_call_arguments.delta") {
      const itemId = typeof parsed.item_id === "string" ? parsed.item_id : "";
      const delta = typeof parsed.delta === "string" ? parsed.delta : "";
      let tc = toolCalls.get(itemId);
      if (!tc) {
        sawToolCall = true;
        const blockIndex = nextIndex++;
        const callId = itemId || `fc_${blockIndex}`;
        tc = { blockIndex, id: callId, name: "", args: "" };
        toolCalls.set(itemId || String(blockIndex), tc);
        yield { type: "block-start", index: blockIndex, blockType: "tool-call" };
      }
      tc.args += delta;
      yield { type: "tool-call-delta", index: tc.blockIndex, id: tc.id, argumentsDelta: delta };
    } else if (type === "response.completed" || type === "response.incomplete") {
      const resp = parsed.response;
      if (resp?.incomplete_details?.reason === "max_output_tokens") {
        finishReason = "max-tokens";
      } else if (sawToolCall) {
        finishReason = "tool-calls";
      }
      if (resp?.usage) {
        const inputRaw = resp.usage.input_tokens ?? 0;
        const cached = resp.usage.input_tokens_details?.cached_tokens ?? 0;
        usage = {
          inputTokens: Math.max(0, inputRaw - cached),
          outputTokens: resp.usage.output_tokens ?? 0,
          ...resp.usage.total_tokens !== void 0 ? { totalTokens: resp.usage.total_tokens } : {},
          ...cached > 0 ? { cacheReadTokens: cached } : {},
          ...resp.usage.output_tokens_details?.reasoning_tokens !== void 0 ? { reasoningTokens: resp.usage.output_tokens_details.reasoning_tokens } : {}
        };
        const costMeta = extractUsageCost(resp.usage, typeof resp.id === "string" ? resp.id : void 0);
        if (costMeta) ctx.onCost?.(costMeta);
      } else if (typeof resp?.id === "string" && resp.id) {
        ctx.onCost?.({ requestId: resp.id });
      }
    } else if (type === "response.failed" || type === "error") {
      const errObj = parsed.error;
      throw new LlmError3(errObj?.message ?? "Responses stream failed", "PROVIDER_ERROR");
    }
  }
  if (reasoningIndex !== void 0) {
    yield { type: "block-end", index: reasoningIndex, block: { type: "reasoning", text: reasoningAcc } };
  }
  if (textIndex !== void 0) {
    yield { type: "block-end", index: textIndex, block: { type: "text", text: textAcc } };
  }
  for (const tc of toolCalls.values()) {
    yield {
      type: "block-end",
      index: tc.blockIndex,
      block: { type: "tool-call", id: tc.id, name: tc.name, arguments: tc.args }
    };
  }
  if (usage) yield { type: "usage", usage };
  yield { type: "finish", reason: { kind: finishReason } };
}

// src/protocols/anthropic-messages.ts
import {
  attributionHeaders as attributionHeaders4,
  LlmError as LlmError4
} from "@deepseek-ai/dsh-llm";
function resolveAnthropicMessagesUrl(baseUrl) {
  const trimmed = baseUrl.replace(/\/+$/, "");
  if (trimmed.endsWith("/v1")) return `${trimmed}/messages`;
  return `${trimmed}/v1/messages`;
}
function projectAnthropicMessages(options, resolvedImages) {
  const out = [];
  const appendImageBlocks = (target, b) => {
    if (b.offloaded !== true) {
      const img = resolvedImages?.images.get(String(b.attachment.attachmentId));
      if (img) {
        target.push({ type: "text", text: img.handleText });
        target.push({
          type: "image",
          source: {
            type: "base64",
            media_type: img.mediaType,
            data: img.base64
          }
        });
        return;
      }
    }
    target.push({ type: "text", text: fallbackImagePlaceholder(b, resolvedImages) });
  };
  for (const msg of options.messages) {
    if (msg.role === "system") continue;
    if (msg.role === "user" || msg.role === "developer") {
      const blocks = [];
      for (const b of msg.content) {
        if (b.type === "text") blocks.push({ type: "text", text: b.text });
        else if (b.type === "file") blocks.push({ type: "text", text: `[file: ${b.attachment.name}]` });
        else if (b.type === "image") appendImageBlocks(blocks, b);
      }
      if (blocks.length > 0) {
        const prev = out[out.length - 1];
        if (prev?.role === "user" && Array.isArray(prev.content)) {
          prev.content.push(...blocks);
        } else {
          out.push({ role: "user", content: blocks });
        }
      }
      continue;
    }
    if (msg.role === "assistant") {
      const blocks = [];
      for (const b of msg.content) {
        if (b.type === "text") blocks.push({ type: "text", text: b.text });
        else if (b.type === "reasoning") {
          continue;
        } else if (b.type === "tool-call") {
          let inputObj = {};
          try {
            inputObj = b.arguments ? JSON.parse(b.arguments) : {};
          } catch {
            inputObj = { raw: b.arguments };
          }
          blocks.push({
            type: "tool_use",
            id: b.id,
            name: b.name,
            input: inputObj
          });
        }
      }
      if (blocks.length > 0) out.push({ role: "assistant", content: blocks });
      continue;
    }
    if (msg.role === "tool") {
      const hasImage = msg.content.some((b) => b.type === "image");
      let toolContent;
      if (!hasImage) {
        toolContent = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      } else {
        const toolBlocks = [];
        for (const b of msg.content) {
          if (b.type === "text") toolBlocks.push({ type: "text", text: b.text });
          else if (b.type === "file") toolBlocks.push({ type: "text", text: `[file: ${b.attachment.name}]` });
          else if (b.type === "image") appendImageBlocks(toolBlocks, b);
        }
        toolContent = toolBlocks;
      }
      const block = {
        type: "tool_result",
        tool_use_id: msg.toolCallId,
        content: toolContent,
        ...msg.isError ? { is_error: true } : {}
      };
      const prev = out[out.length - 1];
      if (prev?.role === "user" && Array.isArray(prev.content)) {
        prev.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
    }
  }
  if (out.length >= 2) {
    const target = out[out.length - 2];
    if (target && Array.isArray(target.content) && target.content.length > 0) {
      const lastBlock = target.content[target.content.length - 1];
      lastBlock.cache_control = { type: "ephemeral" };
    }
  }
  return out;
}
async function* streamAnthropicMessages(ctx) {
  const fetchFn = ctx.fetchImpl ?? fetch;
  const endpoint = resolveAnthropicMessagesUrl(ctx.baseUrl);
  const systemText = collectSystemText(ctx.options);
  const thinkingBudgets = {
    low: 2048,
    medium: 8192,
    high: 16384,
    max: 32768
  };
  const thinkingBudget = ctx.options.reasoningEffort && ctx.options.reasoningEffort !== "off" ? thinkingBudgets[ctx.options.reasoningEffort] ?? 8192 : void 0;
  const baseMaxTokens = ctx.options.maxTokens ?? 8192;
  const maxTokens = thinkingBudget !== void 0 && baseMaxTokens <= thinkingBudget ? thinkingBudget + 4096 : baseMaxTokens;
  const body = {
    model: ctx.model,
    max_tokens: maxTokens,
    messages: projectAnthropicMessages(ctx.options, ctx.resolvedImages),
    stream: true
  };
  if (thinkingBudget !== void 0) {
    body.thinking = { type: "enabled", budget_tokens: thinkingBudget };
  }
  if (systemText) {
    body.system = [{ type: "text", text: systemText, cache_control: { type: "ephemeral" } }];
  }
  if (ctx.options.temperature !== void 0) body.temperature = ctx.options.temperature;
  if (ctx.options.stop && ctx.options.stop.length > 0) body.stop_sequences = ctx.options.stop;
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = ctx.options.tools.map((t, idx, arr) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
      ...idx === arr.length - 1 ? { cache_control: { type: "ephemeral" } } : {}
    }));
  }
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      ...attributionHeaders4(),
      "content-type": "application/json",
      "x-api-key": ctx.apiKey,
      authorization: `Bearer ${ctx.apiKey}`,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify(body),
    signal: ctx.options.signal
  });
  ctx.onHeaders?.(res.headers);
  if (!res.ok) await throwHttpLlmError(res, "OpenDesign (anthropic-messages)");
  if (!res.body) throw new LlmError4("Empty response body from OpenDesign", "PROVIDER_ERROR");
  const activeBlocks = /* @__PURE__ */ new Map();
  let finishReason = "stop";
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  for await (const ev of parseSseStream(res.body, ctx.options.signal)) {
    if (ev.data === "[DONE]") break;
    let parsed;
    try {
      parsed = JSON.parse(ev.data);
    } catch {
      continue;
    }
    const type = typeof parsed.type === "string" ? parsed.type : ev.event;
    if (type === "message_start") {
      const msg = parsed.message;
      if (msg?.usage) {
        inputTokens = msg.usage.input_tokens ?? 0;
        outputTokens = msg.usage.output_tokens ?? 0;
        cacheReadTokens = msg.usage.cache_read_input_tokens ?? 0;
        cacheWriteTokens = msg.usage.cache_creation_input_tokens ?? 0;
        const costMeta = extractUsageCost(msg.usage, typeof msg.id === "string" ? msg.id : void 0);
        if (costMeta) ctx.onCost?.(costMeta);
      } else if (typeof msg?.id === "string" && msg.id) {
        ctx.onCost?.({ requestId: msg.id });
      }
    } else if (type === "content_block_start") {
      const index = typeof parsed.index === "number" ? parsed.index : 0;
      const cb = parsed.content_block;
      if (cb?.type === "thinking") {
        activeBlocks.set(index, { kind: "thinking", text: "", args: "" });
        yield { type: "block-start", index, blockType: "reasoning" };
      } else if (cb?.type === "tool_use") {
        const id = cb.id ?? `tool_${index}`;
        const name2 = cb.name ?? "";
        activeBlocks.set(index, { kind: "tool_use", text: "", id, name: name2, args: "" });
        yield { type: "block-start", index, blockType: "tool-call" };
        if (name2) yield { type: "tool-call-delta", index, id, name: name2, argumentsDelta: "" };
      } else {
        activeBlocks.set(index, { kind: "text", text: "", args: "" });
        yield { type: "block-start", index, blockType: "text" };
      }
    } else if (type === "content_block_delta") {
      const index = typeof parsed.index === "number" ? parsed.index : 0;
      const delta = parsed.delta;
      const state = activeBlocks.get(index);
      if (!state || !delta) continue;
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        state.text += delta.text;
        yield { type: "text-delta", index, text: delta.text };
      } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
        state.text += delta.thinking;
        yield { type: "reasoning-delta", index, text: delta.thinking };
      } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string" && state.id) {
        state.args += delta.partial_json;
        yield { type: "tool-call-delta", index, id: state.id, argumentsDelta: delta.partial_json };
      }
    } else if (type === "content_block_stop") {
      const index = typeof parsed.index === "number" ? parsed.index : 0;
      const state = activeBlocks.get(index);
      if (!state) continue;
      activeBlocks.delete(index);
      if (state.kind === "thinking") {
        yield { type: "block-end", index, block: { type: "reasoning", text: state.text } };
      } else if (state.kind === "tool_use" && state.id) {
        yield {
          type: "block-end",
          index,
          block: { type: "tool-call", id: state.id, name: state.name ?? "", arguments: state.args || "{}" }
        };
      } else {
        yield { type: "block-end", index, block: { type: "text", text: state.text } };
      }
    } else if (type === "message_delta") {
      const delta = parsed.delta;
      if (delta?.stop_reason === "tool_use") finishReason = "tool-calls";
      else if (delta?.stop_reason === "max_tokens") finishReason = "max-tokens";
      else if (delta?.stop_reason === "end_turn") finishReason = "stop";
      const u = parsed.usage;
      if (u?.output_tokens !== void 0) outputTokens = u.output_tokens;
      if (u?.input_tokens !== void 0) inputTokens = u.input_tokens;
      if (u?.cache_read_input_tokens !== void 0) cacheReadTokens = u.cache_read_input_tokens;
      if (u?.cache_creation_input_tokens !== void 0) cacheWriteTokens = u.cache_creation_input_tokens;
      const costMeta = extractUsageCost(u);
      if (costMeta) ctx.onCost?.(costMeta);
    } else if (type === "error") {
      const errObj = parsed.error;
      throw new LlmError4(errObj?.message ?? "Anthropic stream error", "PROVIDER_ERROR");
    }
  }
  const usage = {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    ...cacheReadTokens > 0 ? { cacheReadTokens } : {},
    ...cacheWriteTokens > 0 ? { cacheWriteTokens } : {}
  };
  yield { type: "usage", usage };
  yield { type: "finish", reason: { kind: finishReason } };
}

// src/usage-store.ts
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
var MS_PER_DAY = 864e5;
function roundUsd(value) {
  return Number(value.toFixed(8));
}
function asNonNegNum(val) {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return void 0;
}
function asSignedAbsUsd(val) {
  if (typeof val === "number" && Number.isFinite(val)) return Math.abs(val);
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n)) return Math.abs(n);
  }
  return void 0;
}
function calculateCost(usage, pricing, upstream) {
  if (upstream?.cost !== void 0 && Number.isFinite(upstream.cost)) {
    const bd = upstream.costBreakdown;
    return {
      ...bd?.input !== void 0 ? { input: roundUsd(bd.input) } : {},
      ...bd?.cacheRead !== void 0 ? { cacheRead: roundUsd(bd.cacheRead) } : {},
      ...bd?.cacheWrite !== void 0 ? { cacheWrite: roundUsd(bd.cacheWrite) } : {},
      ...bd?.output !== void 0 ? { output: roundUsd(bd.output) } : {},
      total: roundUsd(upstream.cost),
      currency: upstream.currency ?? pricing?.currency ?? "USD",
      source: "actual"
    };
  }
  if (pricing && (pricing.inputPer1M !== void 0 || pricing.cacheReadPer1M !== void 0 || pricing.cacheWritePer1M !== void 0 || pricing.outputPer1M !== void 0)) {
    const inputRate = pricing.inputPer1M ?? 0;
    const cacheReadRate = pricing.cacheReadPer1M ?? inputRate;
    const cacheWriteRate = pricing.cacheWritePer1M ?? inputRate;
    const outputRate = pricing.outputPer1M ?? 0;
    const inputCost = usage.inputTokens / 1e6 * inputRate;
    const cacheReadCost = usage.cacheReadTokens / 1e6 * cacheReadRate;
    const cacheWriteCost = usage.cacheWriteTokens / 1e6 * cacheWriteRate;
    const outputCost = usage.outputTokens / 1e6 * outputRate;
    const total = inputCost + cacheReadCost + cacheWriteCost + outputCost;
    return {
      input: roundUsd(inputCost),
      cacheRead: roundUsd(cacheReadCost),
      cacheWrite: roundUsd(cacheWriteCost),
      output: roundUsd(outputCost),
      total: roundUsd(total),
      currency: pricing.currency ?? "USD",
      source: "estimated"
    };
  }
  return {
    total: 0,
    currency: "USD",
    source: "unknown"
  };
}
function parseRemoteBillingUsagePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { entries: [], hasMore: false };
  }
  const root = payload;
  const rawEntries = Array.isArray(root.entries) ? root.entries : Array.isArray(root.data) ? root.data : [];
  const entries = [];
  for (const item of rawEntries) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id) continue;
    const type = typeof obj.type === "string" ? obj.type.trim() : "model_usage";
    const model = typeof obj.model === "string" && obj.model.trim() || typeof obj.runtime === "string" && obj.runtime.trim() || typeof obj.detail === "string" && obj.detail.trim() || "";
    if (!model) continue;
    const timeStr = typeof obj.consumedAt === "string" ? obj.consumedAt : typeof obj.createdAt === "string" ? obj.createdAt : "";
    const createdAt = timeStr ? Date.parse(timeStr) : NaN;
    if (!Number.isFinite(createdAt)) continue;
    const inputTokens = asNonNegNum(obj.inputTokens) ?? 0;
    const outputTokens = asNonNegNum(obj.outputTokens) ?? 0;
    const cacheReadTokens = asNonNegNum(obj.cacheReadTokens) ?? 0;
    const cacheWriteTokens = asNonNegNum(obj.cacheWriteTokens) ?? 0;
    const listChargedUsd = asNonNegNum(obj.listChargedUsd) ?? asSignedAbsUsd(obj.amountUsd) ?? 0;
    const walletChargedUsd = asSignedAbsUsd(obj.amountUsd) ?? 0;
    const usageType = typeof obj.usageType === "string" && obj.usageType.trim() !== "" ? obj.usageType.trim() : void 0;
    let planContributionUsd;
    let planMultiplier;
    if (obj.designPlanContribution && typeof obj.designPlanContribution === "object" && !Array.isArray(obj.designPlanContribution)) {
      const contrib = obj.designPlanContribution;
      planContributionUsd = asNonNegNum(contrib.amountUsd);
      planMultiplier = asNonNegNum(contrib.multiplier);
    }
    let unitPrices;
    if (obj.unitPrices && typeof obj.unitPrices === "object" && !Array.isArray(obj.unitPrices)) {
      const up = obj.unitPrices;
      const inputPer1M = asNonNegNum(up.input);
      const outputPer1M = asNonNegNum(up.output);
      const cacheReadPer1M = asNonNegNum(up.cacheRead);
      const cacheWritePer1M = asNonNegNum(up.cacheWrite);
      if (inputPer1M !== void 0 || outputPer1M !== void 0 || cacheReadPer1M !== void 0 || cacheWritePer1M !== void 0) {
        unitPrices = {
          ...inputPer1M !== void 0 ? { inputPer1M } : {},
          ...cacheReadPer1M !== void 0 ? { cacheReadPer1M } : {},
          ...cacheWritePer1M !== void 0 ? { cacheWritePer1M } : {},
          ...outputPer1M !== void 0 ? { outputPer1M } : {},
          currency: "USD"
        };
      }
    }
    entries.push({
      id,
      type,
      model,
      createdAt,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      listChargedUsd,
      walletChargedUsd,
      ...planContributionUsd !== void 0 ? { planContributionUsd } : {},
      ...planMultiplier !== void 0 ? { planMultiplier } : {},
      ...usageType ? { usageType } : {},
      ...unitPrices ? { unitPrices } : {}
    });
  }
  return {
    entries,
    ...typeof root.nextCursor === "string" && root.nextCursor ? { nextCursor: root.nextCursor } : {},
    hasMore: root.hasMore === true
  };
}
function snapshotQuotaAtCall(snap) {
  return {
    status: snap.status,
    source: snap.source,
    remainingRatio: snap.remainingRatio,
    ...snap.remainingAmount !== void 0 ? { remainingAmount: snap.remainingAmount } : {},
    ...snap.limitAmount !== void 0 ? { limitAmount: snap.limitAmount } : {},
    ...snap.balanceUsd !== void 0 ? { balanceUsd: snap.balanceUsd } : {},
    ...snap.currency !== void 0 ? { currency: snap.currency } : {},
    ...snap.planTier !== void 0 ? { planTier: snap.planTier } : {},
    ...snap.windowLabel !== void 0 ? { windowLabel: snap.windowLabel } : {}
  };
}
function resolveSessionGroup(sessionId, purpose) {
  const trimmedSession = sessionId?.trim();
  if (trimmedSession) {
    return { sessionGroup: trimmedSession, isUnassignedSession: false };
  }
  const trimmedPurpose = purpose?.trim();
  return {
    sessionGroup: trimmedPurpose ? `aux:${trimmedPurpose}` : "unassigned",
    isUnassignedSession: true
  };
}
function csvCell(val) {
  if (val === void 0 || val === null) return "";
  const str = String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function expandHomeDir(p) {
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return join(homedir(), p.slice(2));
  }
  return p;
}
function createMetricsAccumulator(currency = "USD") {
  return {
    firstSeenAt: 0,
    lastSeenAt: 0,
    requests: 0,
    successes: 0,
    failures: 0,
    aborts: 0,
    models: /* @__PURE__ */ new Set(),
    subscriptions: /* @__PURE__ */ new Set(),
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    totalCost: 0,
    walletChargedUsd: 0,
    planContributionUsd: 0,
    reconciledCost: 0,
    actualCost: 0,
    estimatedCost: 0,
    currency
  };
}
function accumulateMetricRecord(acc, r) {
  if (acc.requests === 0) {
    acc.firstSeenAt = r.timestamp;
    acc.lastSeenAt = r.timestamp;
    if (r.cost.currency) acc.currency = r.cost.currency;
  } else {
    acc.firstSeenAt = Math.min(acc.firstSeenAt, r.timestamp);
    acc.lastSeenAt = Math.max(acc.lastSeenAt, r.timestamp);
  }
  acc.requests += 1;
  if (r.status === "success") acc.successes += 1;
  else if (r.status === "error") acc.failures += 1;
  else acc.aborts += 1;
  acc.models.add(r.model);
  acc.subscriptions.add(r.subscriptionName || r.subscriptionId);
  acc.inputTokens += r.usage.inputTokens;
  acc.cacheReadTokens += r.usage.cacheReadTokens;
  acc.cacheWriteTokens += r.usage.cacheWriteTokens;
  acc.outputTokens += r.usage.outputTokens;
  acc.reasoningTokens += r.usage.reasoningTokens;
  acc.totalTokens += r.usage.totalTokens;
  acc.totalCost += r.cost.total;
  acc.walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === "reconciled" ? 0 : r.cost.total);
  acc.planContributionUsd += r.cost.planContributionUsd ?? 0;
  if (r.cost.source === "reconciled") acc.reconciledCost += r.cost.total;
  else if (r.cost.source === "actual") acc.actualCost += r.cost.total;
  else if (r.cost.source === "estimated") acc.estimatedCost += r.cost.total;
}
function finalizeMetrics(acc) {
  const prompt = acc.inputTokens + acc.cacheReadTokens + acc.cacheWriteTokens;
  return {
    firstSeenAt: acc.firstSeenAt,
    lastSeenAt: acc.lastSeenAt,
    requests: acc.requests,
    successes: acc.successes,
    failures: acc.failures,
    aborts: acc.aborts,
    models: [...acc.models],
    subscriptions: [...acc.subscriptions],
    inputTokens: acc.inputTokens,
    cacheReadTokens: acc.cacheReadTokens,
    cacheWriteTokens: acc.cacheWriteTokens,
    outputTokens: acc.outputTokens,
    reasoningTokens: acc.reasoningTokens,
    totalTokens: acc.totalTokens,
    cacheHitRatio: prompt > 0 ? acc.cacheReadTokens / prompt : 0,
    totalCost: roundUsd(acc.totalCost),
    walletChargedUsd: roundUsd(acc.walletChargedUsd),
    planContributionUsd: roundUsd(acc.planContributionUsd),
    reconciledCost: roundUsd(acc.reconciledCost),
    actualCost: roundUsd(acc.actualCost),
    estimatedCost: roundUsd(acc.estimatedCost),
    currency: acc.currency
  };
}
var UsageStore = class {
  getOptions;
  explicitLogFilePath;
  now;
  onLog;
  resolveSessionMetadataFn;
  resolveSessionMetadataSyncFn;
  getFallbackPricingFn;
  records = [];
  learnedPricing = /* @__PURE__ */ new Map();
  sessionMetaCache = /* @__PURE__ */ new Map();
  writeQueue = Promise.resolve();
  constructor(options) {
    this.getOptions = options.getOptions;
    this.explicitLogFilePath = options.logFilePath;
    this.now = options.now ?? (() => Date.now());
    this.onLog = options.onLog;
    this.resolveSessionMetadataFn = options.resolveSessionMetadata;
    this.resolveSessionMetadataSyncFn = options.resolveSessionMetadataSync;
    this.getFallbackPricingFn = options.getFallbackPricing;
  }
  invalidateSessionMetadata(sessionId) {
    if (sessionId) {
      this.sessionMetaCache.delete(sessionId);
    } else {
      this.sessionMetaCache.clear();
    }
  }
  getMetaSync(sessionId) {
    if (!sessionId) return void 0;
    const live = this.resolveSessionMetadataSyncFn?.(sessionId);
    if (live) {
      this.sessionMetaCache.set(sessionId, live);
      return live;
    }
    return this.sessionMetaCache.get(sessionId);
  }
  async resolveMetadataForRecords(records = this.records) {
    if (!this.resolveSessionMetadataFn) return;
    const sessionIds = /* @__PURE__ */ new Set();
    for (const r of records) {
      if (r.sessionId) sessionIds.add(r.sessionId);
      if (r.rootSessionId) sessionIds.add(r.rootSessionId);
      if (r.parentSessionId) sessionIds.add(r.parentSessionId);
    }
    if (sessionIds.size === 0) return;
    const resolveManyIds = async (ids) => {
      const discoveredRoots = [];
      await Promise.all(
        [...ids].map(async (id) => {
          const meta = await Promise.resolve(this.resolveSessionMetadataFn(id)).catch(() => void 0);
          if (meta) {
            this.sessionMetaCache.set(id, meta);
            if (meta.rootSessionId && !sessionIds.has(meta.rootSessionId)) {
              discoveredRoots.push(meta.rootSessionId);
            }
          }
        })
      );
      return discoveredRoots;
    };
    const extraRoots = await resolveManyIds(sessionIds);
    if (extraRoots.length > 0) {
      const uniqueExtra = [...new Set(extraRoots)];
      for (const id of uniqueExtra) sessionIds.add(id);
      await resolveManyIds(uniqueExtra);
    }
    for (let i = 0; i < records.length; i += 1) {
      const r = records[i];
      if (!r.sessionId) continue;
      const meta = this.sessionMetaCache.get(r.sessionId);
      if (!meta) continue;
      const rootMeta = meta.rootSessionId ? this.sessionMetaCache.get(meta.rootSessionId) : void 0;
      const nextParent = r.parentSessionId ?? meta.parentSessionId;
      const nextRoot = r.rootSessionId ?? meta.rootSessionId;
      const nextOrigin = r.sessionOrigin ?? meta.sessionOrigin;
      const nextDepth = r.delegationDepth ?? meta.delegationDepth;
      const nextSubName = meta.subagentName ?? r.subagentName;
      const nextSubLabel = meta.subagentLabel ?? r.subagentLabel;
      const nextSubMode = meta.subagentMode ?? r.subagentMode;
      const nextTitle = meta.sessionTitle ?? r.sessionTitle;
      const nextWsId = meta.workspaceId ?? rootMeta?.workspaceId ?? r.workspaceId;
      const nextWsTitle = meta.workspaceTitle ?? rootMeta?.workspaceTitle ?? r.workspaceTitle;
      if (nextParent !== r.parentSessionId || nextRoot !== r.rootSessionId || nextOrigin !== r.sessionOrigin || nextDepth !== r.delegationDepth || nextSubName !== r.subagentName || nextSubLabel !== r.subagentLabel || nextSubMode !== r.subagentMode || nextTitle !== r.sessionTitle || nextWsId !== r.workspaceId || nextWsTitle !== r.workspaceTitle) {
        records[i] = {
          ...r,
          ...nextParent !== void 0 ? { parentSessionId: nextParent } : {},
          ...nextRoot !== void 0 ? { rootSessionId: nextRoot } : {},
          ...nextOrigin !== void 0 ? { sessionOrigin: nextOrigin } : {},
          ...nextDepth !== void 0 ? { delegationDepth: nextDepth } : {},
          ...nextSubName !== void 0 ? { subagentName: nextSubName } : {},
          ...nextSubLabel !== void 0 ? { subagentLabel: nextSubLabel } : {},
          ...nextSubMode !== void 0 ? { subagentMode: nextSubMode } : {},
          ...nextTitle !== void 0 ? { sessionTitle: nextTitle } : {},
          ...nextWsId !== void 0 ? { workspaceId: nextWsId } : {},
          ...nextWsTitle !== void 0 ? { workspaceTitle: nextWsTitle } : {}
        };
      }
    }
  }
  resolveLogFilePath() {
    if (this.explicitLogFilePath) return this.explicitLogFilePath;
    const customDir = this.getOptions().usageLogDir?.trim();
    if (customDir) {
      return join(expandHomeDir(customDir), "records.jsonl");
    }
    return join(homedir(), ".dsh", "opendesign-usage", "records.jsonl");
  }
  /**
   * Sidecar holding prices learned from remote billing reconciliation. It lives
   * next to `records.jsonl` so a single usage directory stays self-contained.
   */
  resolvePricingFilePath() {
    return join(dirname(this.resolveLogFilePath()), "pricing.json");
  }
  getLearnedPricing(modelId) {
    return this.learnedPricing.get(modelId);
  }
  learnPricing(modelId, pricing) {
    const existing = this.learnedPricing.get(modelId);
    if (existing && existing.inputPer1M === pricing.inputPer1M && existing.cacheReadPer1M === pricing.cacheReadPer1M && existing.cacheWritePer1M === pricing.cacheWritePer1M && existing.outputPer1M === pricing.outputPer1M && existing.currency === pricing.currency) {
      return false;
    }
    this.learnedPricing.set(modelId, pricing);
    void this.persistLearnedPricing().catch((error) => {
      this.onLog?.("warn", `failed to persist learned pricing: ${error instanceof Error ? error.message : String(error)}`);
    });
    return true;
  }
  /**
   * Price for a model: learned from billing first (authoritative), then the
   * static list-price table. Returns undefined when neither is available.
   */
  resolvePricing(modelId) {
    if (!modelId) return void 0;
    return this.learnedPricing.get(modelId) ?? this.getFallbackPricingFn?.(modelId);
  }
  async persistLearnedPricing() {
    const filePath = this.resolvePricingFilePath();
    const payload = {
      version: 1,
      updatedAt: this.now(),
      models: Object.fromEntries(this.learnedPricing.entries())
    };
    await this.enqueueWrite(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.tmp`;
      await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}
`, "utf8");
      await rename(tmpPath, filePath);
    });
  }
  async loadLearnedPricing() {
    let raw;
    try {
      raw = await readFile(this.resolvePricingFilePath(), "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    try {
      const parsed = JSON.parse(raw);
      for (const [modelId, pricing] of Object.entries(parsed.models ?? {})) {
        if (pricing && (pricing.inputPer1M !== void 0 || pricing.cacheReadPer1M !== void 0 || pricing.cacheWritePer1M !== void 0 || pricing.outputPer1M !== void 0)) {
          this.learnedPricing.set(modelId, pricing);
        }
      }
    } catch {
    }
  }
  /**
   * Reprice historical records that were written before any price was known.
   * Records already carrying a reconciled or actual cost keep their figures.
   * Returns the number of records whose cost changed.
   */
  repriceUnknownRecords() {
    let changed = 0;
    const next = [];
    for (const rec of this.records) {
      if (rec.cost.source !== "unknown" || rec.status !== "success") {
        next.push(rec);
        continue;
      }
      const pricing = this.resolvePricing(rec.model);
      if (!pricing) {
        next.push(rec);
        continue;
      }
      const repriced = calculateCost(rec.usage, pricing);
      if (repriced.source === "unknown") {
        next.push(rec);
        continue;
      }
      next.push({ ...rec, cost: repriced });
      changed += 1;
    }
    if (changed > 0) this.records = next;
    return changed;
  }
  enqueueWrite(task) {
    this.writeQueue = this.writeQueue.then(task, task);
    return this.writeQueue;
  }
  /** Await every queued disk write. Used by tests and shutdown paths. */
  async flushWrites() {
    await this.writeQueue.catch(() => void 0);
  }
  pruneInMemory(now = this.now()) {
    const opts = this.getOptions();
    const retentionDays = opts.usageRetentionDays ?? 30;
    const maxRecords = Math.max(100, opts.usageMaxRecords ?? 1e4);
    const beforeLen = this.records.length;
    if (retentionDays > 0) {
      const cutoff = now - retentionDays * MS_PER_DAY;
      this.records = this.records.filter((r) => r.timestamp >= cutoff);
    }
    if (this.records.length > maxRecords) {
      this.records = this.records.slice(this.records.length - maxRecords);
    }
    return this.records.length !== beforeLen;
  }
  async rewriteFileAtomic() {
    const filePath = this.resolveLogFilePath();
    await mkdir(dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    const content = this.records.length > 0 ? `${this.records.map((r) => JSON.stringify(r)).join("\n")}
` : "";
    await writeFile(tmpPath, content, "utf8");
    await rename(tmpPath, filePath);
  }
  async load() {
    await this.loadLearnedPricing().catch(() => void 0);
    const filePath = this.resolveLogFilePath();
    let raw;
    try {
      raw = await readFile(filePath, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") {
        this.records = [];
        return;
      }
      throw error;
    }
    const loaded = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed.id === "string" && typeof parsed.timestamp === "number") {
          loaded.push(parsed);
        }
      } catch {
      }
    }
    loaded.sort((a, b) => a.timestamp - b.timestamp);
    this.records = loaded;
    const repriced = this.repriceUnknownRecords();
    const pruned = this.pruneInMemory();
    if (pruned || repriced > 0) {
      await this.enqueueWrite(() => this.rewriteFileAtomic());
      if (repriced > 0) {
        this.onLog?.("info", `repriced ${repriced} historical usage records with known model prices`);
      }
    }
  }
  async record(entry) {
    const opts = this.getOptions();
    if (opts.usageTrackingEnabled === false) return;
    this.records.push(entry);
    const maxRecords = Math.max(100, opts.usageMaxRecords ?? 1e4);
    const retentionDays = opts.usageRetentionDays ?? 30;
    const needsRetentionPrune = retentionDays > 0 && this.records.length > 0 && this.records[0].timestamp < this.now() - retentionDays * MS_PER_DAY;
    const needsCompaction = this.records.length > Math.ceil(maxRecords * 1.1) || needsRetentionPrune;
    if (needsCompaction) {
      this.pruneInMemory();
      await this.enqueueWrite(() => this.rewriteFileAtomic());
      return;
    }
    const filePath = this.resolveLogFilePath();
    const line = `${JSON.stringify(entry)}
`;
    await this.enqueueWrite(async () => {
      await mkdir(dirname(filePath), { recursive: true });
      await appendFile(filePath, line, "utf8");
    });
  }
  async reconcileRemoteEntries(subscriptionId, entries) {
    let learnedModels = 0;
    for (const entry of entries) {
      if (entry.unitPrices && this.learnPricing(entry.model, entry.unitPrices)) {
        learnedModels += 1;
      }
    }
    const alreadyMatchedRemoteIds = /* @__PURE__ */ new Set();
    for (const rec of this.records) {
      if (rec.cost.remoteUsageId) alreadyMatchedRemoteIds.add(rec.cost.remoteUsageId);
    }
    let matched = 0;
    for (const entry of entries) {
      if (entry.type !== "model_usage") continue;
      if (alreadyMatchedRemoteIds.has(entry.id)) continue;
      const entryUuid = entry.id.startsWith("workspace-usage:") ? entry.id.slice("workspace-usage:".length) : entry.id;
      let candidate = this.records.find(
        (r) => r.subscriptionId === subscriptionId && r.status === "success" && r.cost.source !== "reconciled" && r.providerRequestId !== void 0 && (r.providerRequestId === entryUuid || r.providerRequestId === entry.id)
      );
      if (!candidate) {
        let bestDelta = Infinity;
        for (const r of this.records) {
          if (r.subscriptionId !== subscriptionId || r.status !== "success") continue;
          if (r.cost.source === "reconciled") continue;
          if (r.model !== entry.model) continue;
          const deltaMs = Math.abs(entry.createdAt - r.timestamp);
          if (deltaMs > 18e4) continue;
          const localTotalInput = r.usage.inputTokens + r.usage.cacheReadTokens;
          const tokenMatch = localTotalInput === entry.inputTokens && r.usage.outputTokens === entry.outputTokens && r.usage.cacheReadTokens === entry.cacheReadTokens || r.usage.inputTokens === entry.inputTokens && r.usage.outputTokens === entry.outputTokens && r.usage.cacheReadTokens === entry.cacheReadTokens;
          if (!tokenMatch) continue;
          if (deltaMs < bestDelta) {
            bestDelta = deltaMs;
            candidate = r;
          }
        }
      }
      if (candidate) {
        const uncachedCost = entry.unitPrices?.inputPer1M !== void 0 ? roundUsd(candidate.usage.inputTokens / 1e6 * entry.unitPrices.inputPer1M) : candidate.cost.input;
        const cacheReadCost = entry.unitPrices?.cacheReadPer1M !== void 0 ? roundUsd(candidate.usage.cacheReadTokens / 1e6 * entry.unitPrices.cacheReadPer1M) : candidate.cost.cacheRead;
        const cacheWriteCost = entry.unitPrices?.cacheWritePer1M !== void 0 ? roundUsd(candidate.usage.cacheWriteTokens / 1e6 * entry.unitPrices.cacheWritePer1M) : candidate.cost.cacheWrite;
        const outputCost = entry.unitPrices?.outputPer1M !== void 0 ? roundUsd(candidate.usage.outputTokens / 1e6 * entry.unitPrices.outputPer1M) : candidate.cost.output;
        candidate.cost = {
          ...uncachedCost !== void 0 ? { input: uncachedCost } : {},
          ...cacheReadCost !== void 0 ? { cacheRead: cacheReadCost } : {},
          ...cacheWriteCost !== void 0 ? { cacheWrite: cacheWriteCost } : {},
          ...outputCost !== void 0 ? { output: outputCost } : {},
          total: roundUsd(entry.listChargedUsd),
          currency: "USD",
          source: "reconciled",
          walletChargedUsd: roundUsd(entry.walletChargedUsd),
          ...entry.planContributionUsd !== void 0 ? { planContributionUsd: roundUsd(entry.planContributionUsd) } : {},
          ...entry.planMultiplier !== void 0 ? { planMultiplier: entry.planMultiplier } : {},
          ...entry.usageType ? { usageType: entry.usageType } : {},
          remoteUsageId: entry.id
        };
        alreadyMatchedRemoteIds.add(entry.id);
        matched += 1;
      }
    }
    const repriced = this.repriceUnknownRecords();
    if (matched > 0 || repriced > 0) {
      await this.enqueueWrite(() => this.rewriteFileAtomic());
    }
    return { matched, learnedModels };
  }
  async syncSubscriptionBilling(sub, options, resolveSecret, fetchImpl = resolveDirectFetch(), limit = 50, signal) {
    const wsId = sub.workspaceId?.trim();
    const tokenRef = sub.sessionTokenRef?.trim();
    if (!wsId || !tokenRef) {
      return { fetched: 0, matched: 0, learnedModels: 0 };
    }
    const token = await resolveSecret(tokenRef);
    if (!token) {
      return { fetched: 0, matched: 0, learnedModels: 0, error: `Missing session token "${tokenRef}"` };
    }
    const apiBase = normalizeBaseUrl(options.quotaApiBaseUrl);
    const url = `${apiBase}/api/v1/workspaces/${encodeURIComponent(wsId)}/billing/usage?limit=${Math.max(1, Math.min(100, limit))}`;
    try {
      const res = await fetchImpl(url, {
        headers: {
          accept: "application/json",
          cookie: formatSessionCookieHeader(token),
          "x-vela-workspace-id": wsId
        },
        signal
      });
      if (!res.ok) {
        return { fetched: 0, matched: 0, learnedModels: 0, error: `HTTP ${res.status} from billing/usage` };
      }
      const payload = await res.json();
      const { entries } = parseRemoteBillingUsagePayload(payload);
      const { matched, learnedModels } = await this.reconcileRemoteEntries(sub.id, entries);
      return { fetched: entries.length, matched, learnedModels };
    } catch (error) {
      return {
        fetched: 0,
        matched: 0,
        learnedModels: 0,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }
  async syncAllBilling(options, resolveSecret, fetchImpl = resolveDirectFetch(), limit = 50, signal) {
    const eligible = options.subscriptions.filter(
      (s) => s.enabled && Boolean(s.workspaceId?.trim()) && Boolean(s.sessionTokenRef?.trim())
    );
    if (eligible.length === 0) {
      return { syncedSubscriptions: 0, fetchedEntries: 0, matchedRecords: 0, learnedModels: 0, errors: [] };
    }
    const results = await Promise.all(
      eligible.map(async (sub) => ({
        sub,
        res: await this.syncSubscriptionBilling(sub, options, resolveSecret, fetchImpl, limit, signal)
      }))
    );
    let fetchedEntries = 0;
    let matchedRecords = 0;
    let learnedModels = 0;
    const errors = [];
    for (const item of results) {
      fetchedEntries += item.res.fetched;
      matchedRecords += item.res.matched;
      learnedModels += item.res.learnedModels;
      if (item.res.error) {
        errors.push(`${item.sub.name}: ${item.res.error}`);
      }
    }
    if (matchedRecords > 0 || learnedModels > 0) {
      this.onLog?.("info", `Billing sync: matched=${matchedRecords}, learnedModels=${learnedModels}`);
    }
    return {
      syncedSubscriptions: eligible.length,
      fetchedEntries,
      matchedRecords,
      learnedModels,
      errors
    };
  }
  enrichRecord(r) {
    if (!r.sessionId) return r;
    const meta = this.getMetaSync(r.sessionId);
    const rootId = r.rootSessionId ?? meta?.rootSessionId;
    const rootMeta = rootId ? this.getMetaSync(rootId) : void 0;
    if (!meta && !rootMeta) return r;
    const parentSessionId = r.parentSessionId ?? meta?.parentSessionId;
    const rootSessionId = rootId;
    const sessionOrigin = r.sessionOrigin ?? meta?.sessionOrigin;
    const delegationDepth = r.delegationDepth ?? meta?.delegationDepth;
    const subagentName = meta?.subagentName ?? r.subagentName;
    const subagentLabel = meta?.subagentLabel ?? r.subagentLabel;
    const subagentMode = meta?.subagentMode ?? r.subagentMode;
    const sessionTitle = meta?.sessionTitle ?? r.sessionTitle;
    const workspaceId = meta?.workspaceId ?? rootMeta?.workspaceId ?? r.workspaceId;
    const workspaceTitle = meta?.workspaceTitle ?? rootMeta?.workspaceTitle ?? r.workspaceTitle;
    return {
      ...r,
      ...parentSessionId !== void 0 ? { parentSessionId } : {},
      ...rootSessionId !== void 0 ? { rootSessionId } : {},
      ...sessionOrigin !== void 0 ? { sessionOrigin } : {},
      ...delegationDepth !== void 0 ? { delegationDepth } : {},
      ...subagentName !== void 0 ? { subagentName } : {},
      ...subagentLabel !== void 0 ? { subagentLabel } : {},
      ...subagentMode !== void 0 ? { subagentMode } : {},
      ...sessionTitle !== void 0 ? { sessionTitle } : {},
      ...workspaceId !== void 0 ? { workspaceId } : {},
      ...workspaceTitle !== void 0 ? { workspaceTitle } : {}
    };
  }
  isSubagentRecord(r) {
    if (r.isUnassignedSession) return false;
    if (r.sessionOrigin === "subagent") return true;
    if (r.sessionOrigin === "side") return false;
    if (r.rootSessionId && r.sessionId && r.rootSessionId !== r.sessionId) return true;
    if (r.parentSessionId) return true;
    return false;
  }
  resolveRootGroup(r) {
    if (r.isUnassignedSession) return r.sessionGroup;
    if (this.isSubagentRecord(r)) {
      return r.rootSessionId ?? r.parentSessionId ?? r.sessionGroup;
    }
    return r.sessionId ?? r.sessionGroup;
  }
  filterRecords(filter) {
    const f = filter ?? {};
    const includeUnassigned = f.includeUnassigned !== false;
    const needle = f.search?.trim().toLowerCase();
    const result = [];
    for (const raw of this.records) {
      if (f.from !== void 0 && raw.timestamp < f.from) continue;
      if (f.to !== void 0 && raw.timestamp > f.to) continue;
      if (f.subscriptionId && raw.subscriptionId !== f.subscriptionId) continue;
      if (f.model && raw.model !== f.model) continue;
      if (f.status && raw.status !== f.status) continue;
      if (!includeUnassigned && raw.isUnassignedSession) continue;
      const r = this.enrichRecord(raw);
      if (f.sessionGroup) {
        const rootGroup = this.resolveRootGroup(r);
        if (r.sessionGroup !== f.sessionGroup && rootGroup !== f.sessionGroup) continue;
      }
      if (needle) {
        const rootId = this.resolveRootGroup(r);
        const rootMeta = !r.isUnassignedSession ? this.getMetaSync(rootId) : void 0;
        const hay = [
          r.sessionGroup,
          r.sessionId ?? "",
          r.rootSessionId ?? "",
          r.parentSessionId ?? "",
          r.sessionTitle ?? "",
          rootMeta?.sessionTitle ?? "",
          r.workspaceTitle ?? "",
          rootMeta?.workspaceTitle ?? "",
          r.subagentName ?? "",
          r.subagentLabel ?? "",
          r.model,
          r.subscriptionName,
          r.subscriptionId,
          r.purpose ?? ""
        ].join(" ").toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      result.push(r);
    }
    return result;
  }
  async queryAsync(filter) {
    await this.resolveMetadataForRecords();
    return this.query(filter);
  }
  query(filter) {
    const filtered = this.filterRecords(filter);
    const sortedDesc = [...filtered].sort((a, b) => b.timestamp - a.timestamp);
    let successes = 0;
    let failures = 0;
    let aborts = 0;
    let inputTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let outputTokens = 0;
    let reasoningTokens = 0;
    let totalTokens = 0;
    let totalCost = 0;
    let walletChargedUsd = 0;
    let planContributionUsd = 0;
    let reconciledCost = 0;
    let actualCost = 0;
    let estimatedCost = 0;
    const sessionMap = /* @__PURE__ */ new Map();
    const subMap = /* @__PURE__ */ new Map();
    const modelMap = /* @__PURE__ */ new Map();
    for (const r of filtered) {
      if (r.status === "success") successes += 1;
      else if (r.status === "error") failures += 1;
      else aborts += 1;
      inputTokens += r.usage.inputTokens;
      cacheReadTokens += r.usage.cacheReadTokens;
      cacheWriteTokens += r.usage.cacheWriteTokens;
      outputTokens += r.usage.outputTokens;
      reasoningTokens += r.usage.reasoningTokens;
      totalTokens += r.usage.totalTokens;
      totalCost += r.cost.total;
      walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === "reconciled" ? 0 : r.cost.total);
      planContributionUsd += r.cost.planContributionUsd ?? 0;
      if (r.cost.source === "reconciled") reconciledCost += r.cost.total;
      else if (r.cost.source === "actual") actualCost += r.cost.total;
      else if (r.cost.source === "estimated") estimatedCost += r.cost.total;
      const isChild = this.isSubagentRecord(r);
      const rootGroup = this.resolveRootGroup(r);
      const rootSessionId = r.isUnassignedSession ? void 0 : rootGroup;
      let s = sessionMap.get(rootGroup);
      if (!s) {
        s = {
          sessionGroup: rootGroup,
          sessionId: r.isUnassignedSession ? r.sessionId : rootGroup,
          ...rootSessionId ? { rootSessionId } : {},
          isUnassignedSession: r.isUnassignedSession,
          ...!isChild && r.purpose ? { purpose: r.purpose } : {},
          total: createMetricsAccumulator(r.cost.currency || "USD"),
          own: createMetricsAccumulator(r.cost.currency || "USD"),
          children: /* @__PURE__ */ new Map()
        };
        sessionMap.set(rootGroup, s);
      }
      if (!s.fallbackWorkspaceId && r.workspaceId) s.fallbackWorkspaceId = r.workspaceId;
      if (!s.fallbackWorkspaceTitle && r.workspaceTitle) s.fallbackWorkspaceTitle = r.workspaceTitle;
      accumulateMetricRecord(s.total, r);
      if (!isChild) {
        if (!s.mainSessionTitle && r.sessionTitle) s.mainSessionTitle = r.sessionTitle;
        if (!s.purpose && r.purpose) s.purpose = r.purpose;
        accumulateMetricRecord(s.own, r);
      } else {
        const childId = r.sessionId ?? r.sessionGroup;
        let child = s.children.get(childId);
        if (!child) {
          child = {
            sessionId: childId,
            sessionGroup: r.sessionGroup,
            parentSessionId: r.parentSessionId,
            rootSessionId: r.rootSessionId ?? rootSessionId,
            delegationDepth: r.delegationDepth,
            subagentName: r.subagentName,
            subagentLabel: r.subagentLabel,
            subagentMode: r.subagentMode,
            sessionTitle: r.sessionTitle,
            metrics: createMetricsAccumulator(r.cost.currency || "USD")
          };
          s.children.set(childId, child);
        } else {
          if (!child.parentSessionId && r.parentSessionId) child.parentSessionId = r.parentSessionId;
          if (child.delegationDepth === void 0 && r.delegationDepth !== void 0) {
            child.delegationDepth = r.delegationDepth;
          }
          if (!child.subagentName && r.subagentName) child.subagentName = r.subagentName;
          if (!child.subagentLabel && r.subagentLabel) child.subagentLabel = r.subagentLabel;
          if (!child.subagentMode && r.subagentMode) child.subagentMode = r.subagentMode;
          if (!child.sessionTitle && r.sessionTitle) child.sessionTitle = r.sessionTitle;
        }
        accumulateMetricRecord(child.metrics, r);
      }
      let sub = subMap.get(r.subscriptionId);
      if (!sub) {
        sub = {
          subscriptionId: r.subscriptionId,
          subscriptionName: r.subscriptionName || r.subscriptionId,
          requests: 0,
          successes: 0,
          failures: 0,
          aborts: 0,
          models: /* @__PURE__ */ new Set(),
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          totalCost: 0,
          walletChargedUsd: 0,
          planContributionUsd: 0,
          currency: r.cost.currency || "USD"
        };
        subMap.set(r.subscriptionId, sub);
      }
      sub.requests += 1;
      if (r.status === "success") sub.successes += 1;
      else if (r.status === "error") sub.failures += 1;
      else sub.aborts += 1;
      sub.models.add(r.model);
      sub.inputTokens += r.usage.inputTokens;
      sub.cacheReadTokens += r.usage.cacheReadTokens;
      sub.cacheWriteTokens += r.usage.cacheWriteTokens;
      sub.outputTokens += r.usage.outputTokens;
      sub.reasoningTokens += r.usage.reasoningTokens;
      sub.totalTokens += r.usage.totalTokens;
      sub.totalCost += r.cost.total;
      sub.walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === "reconciled" ? 0 : r.cost.total);
      sub.planContributionUsd += r.cost.planContributionUsd ?? 0;
      let m = modelMap.get(r.model);
      if (!m) {
        m = {
          model: r.model,
          requests: 0,
          successes: 0,
          failures: 0,
          aborts: 0,
          subscriptions: /* @__PURE__ */ new Set(),
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          totalCost: 0,
          walletChargedUsd: 0,
          planContributionUsd: 0,
          currency: r.cost.currency || "USD"
        };
        modelMap.set(r.model, m);
      }
      m.requests += 1;
      if (r.status === "success") m.successes += 1;
      else if (r.status === "error") m.failures += 1;
      else m.aborts += 1;
      m.subscriptions.add(r.subscriptionName || r.subscriptionId);
      m.inputTokens += r.usage.inputTokens;
      m.cacheReadTokens += r.usage.cacheReadTokens;
      m.cacheWriteTokens += r.usage.cacheWriteTokens;
      m.outputTokens += r.usage.outputTokens;
      m.reasoningTokens += r.usage.reasoningTokens;
      m.totalTokens += r.usage.totalTokens;
      m.totalCost += r.cost.total;
      m.walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === "reconciled" ? 0 : r.cost.total);
      m.planContributionUsd += r.cost.planContributionUsd ?? 0;
    }
    const totalPrompt = inputTokens + cacheReadTokens + cacheWriteTokens;
    const bySession = [...sessionMap.values()].map((s) => {
      const rootMeta = !s.isUnassignedSession ? this.getMetaSync(s.rootSessionId ?? s.sessionId) : void 0;
      const sessionTitle = rootMeta?.sessionTitle ?? s.mainSessionTitle;
      const workspaceId = rootMeta?.workspaceId ?? s.fallbackWorkspaceId;
      const workspaceTitle = rootMeta?.workspaceTitle ?? s.fallbackWorkspaceTitle;
      const canOpen = !s.isUnassignedSession && Boolean(s.sessionId) && (rootMeta?.canOpen ?? true);
      const children = [...s.children.values()].map((c) => {
        const childMeta = this.getMetaSync(c.sessionId);
        const childName = childMeta?.subagentName ?? c.subagentName;
        const childLabel = childMeta?.subagentLabel ?? c.subagentLabel;
        const childMode = childMeta?.subagentMode ?? c.subagentMode;
        const childTitle = childMeta?.sessionTitle ?? c.sessionTitle;
        const childCanOpen = childMeta?.canOpen ?? childMode !== "external";
        return {
          sessionId: c.sessionId,
          sessionGroup: c.sessionGroup,
          ...childMeta?.parentSessionId ?? c.parentSessionId ? { parentSessionId: childMeta?.parentSessionId ?? c.parentSessionId } : {},
          ...childMeta?.rootSessionId ?? c.rootSessionId ? { rootSessionId: childMeta?.rootSessionId ?? c.rootSessionId } : {},
          ...(childMeta?.delegationDepth ?? c.delegationDepth) !== void 0 ? { delegationDepth: childMeta?.delegationDepth ?? c.delegationDepth } : {},
          ...childName ? { subagentName: childName } : {},
          ...childLabel ? { subagentLabel: childLabel } : {},
          ...childMode ? { subagentMode: childMode } : {},
          ...childTitle ? { sessionTitle: childTitle } : {},
          canOpen: childCanOpen,
          ...finalizeMetrics(c.metrics)
        };
      }).sort((a, b) => a.firstSeenAt - b.firstSeenAt || (a.delegationDepth ?? 0) - (b.delegationDepth ?? 0) || a.sessionId.localeCompare(b.sessionId));
      return {
        sessionGroup: s.sessionGroup,
        ...s.sessionId ? { sessionId: s.sessionId } : {},
        ...s.rootSessionId ? { rootSessionId: s.rootSessionId } : {},
        isUnassignedSession: s.isUnassignedSession,
        ...s.purpose ? { purpose: s.purpose } : {},
        ...sessionTitle ? { sessionTitle } : {},
        ...workspaceId ? { workspaceId } : {},
        ...workspaceTitle ? { workspaceTitle } : {},
        canOpen,
        own: finalizeMetrics(s.own),
        children,
        ...finalizeMetrics(s.total)
      };
    }).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    const bySubscription = [...subMap.values()].map((s) => {
      const prompt = s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens;
      return {
        subscriptionId: s.subscriptionId,
        subscriptionName: s.subscriptionName,
        requests: s.requests,
        successes: s.successes,
        failures: s.failures,
        aborts: s.aborts,
        models: [...s.models],
        inputTokens: s.inputTokens,
        cacheReadTokens: s.cacheReadTokens,
        cacheWriteTokens: s.cacheWriteTokens,
        outputTokens: s.outputTokens,
        reasoningTokens: s.reasoningTokens,
        totalTokens: s.totalTokens,
        cacheHitRatio: prompt > 0 ? s.cacheReadTokens / prompt : 0,
        totalCost: roundUsd(s.totalCost),
        walletChargedUsd: roundUsd(s.walletChargedUsd),
        planContributionUsd: roundUsd(s.planContributionUsd),
        currency: s.currency
      };
    }).sort((a, b) => b.totalCost - a.totalCost || b.requests - a.requests);
    const byModel = [...modelMap.values()].map((m) => {
      const prompt = m.inputTokens + m.cacheReadTokens + m.cacheWriteTokens;
      return {
        model: m.model,
        requests: m.requests,
        successes: m.successes,
        failures: m.failures,
        aborts: m.aborts,
        subscriptions: [...m.subscriptions],
        inputTokens: m.inputTokens,
        cacheReadTokens: m.cacheReadTokens,
        cacheWriteTokens: m.cacheWriteTokens,
        outputTokens: m.outputTokens,
        reasoningTokens: m.reasoningTokens,
        totalTokens: m.totalTokens,
        cacheHitRatio: prompt > 0 ? m.cacheReadTokens / prompt : 0,
        totalCost: roundUsd(m.totalCost),
        walletChargedUsd: roundUsd(m.walletChargedUsd),
        planContributionUsd: roundUsd(m.planContributionUsd),
        currency: m.currency
      };
    }).sort((a, b) => b.totalCost - a.totalCost || b.requests - a.requests);
    const offset = Math.max(0, filter?.offset ?? 0);
    const limit = Math.max(1, Math.min(500, filter?.limit ?? 100));
    return {
      totalRecordsInStore: this.records.length,
      filteredCount: filtered.length,
      totals: {
        requests: filtered.length,
        successes,
        failures,
        aborts,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        reasoningTokens,
        totalTokens,
        cacheHitRatio: totalPrompt > 0 ? cacheReadTokens / totalPrompt : 0,
        totalCost: roundUsd(totalCost),
        walletChargedUsd: roundUsd(walletChargedUsd),
        planContributionUsd: roundUsd(planContributionUsd),
        reconciledCost: roundUsd(reconciledCost),
        actualCost: roundUsd(actualCost),
        estimatedCost: roundUsd(estimatedCost),
        currency: "USD",
        sessionCount: bySession.length
      },
      bySession,
      bySubscription,
      byModel,
      records: sortedDesc.slice(offset, offset + limit),
      learnedModels: Object.fromEntries(this.learnedPricing.entries())
    };
  }
  async getSessionRecordsAsync(sessionGroupOrId, options) {
    await this.resolveMetadataForRecords();
    return this.getSessionRecords(sessionGroupOrId, options);
  }
  getSessionRecords(sessionGroupOrId, options) {
    const base = this.filterRecords({
      from: options?.from,
      to: options?.to,
      subscriptionId: options?.subscriptionId,
      model: options?.model,
      status: options?.status,
      search: options?.search,
      includeUnassigned: true
    });
    const matched = base.filter((r) => {
      if (options?.sessionId) {
        return r.sessionId === options.sessionId;
      }
      if (options?.includeChildren) {
        return this.resolveRootGroup(r) === sessionGroupOrId || r.sessionGroup === sessionGroupOrId;
      }
      return r.sessionGroup === sessionGroupOrId;
    });
    return matched.sort((a, b) => b.timestamp - a.timestamp);
  }
  async exportRecordsAsync(format, filter) {
    await this.resolveMetadataForRecords();
    return this.exportRecords(format, filter);
  }
  exportRecords(format, filter) {
    const sorted = this.filterRecords(filter).sort((a, b) => b.timestamp - a.timestamp);
    if (format === "json") {
      return JSON.stringify(sorted, null, 2);
    }
    const headers = [
      "timestamp",
      "id",
      "sessionGroup",
      "sessionId",
      "rootSessionId",
      "parentSessionId",
      "sessionOrigin",
      "sessionTitle",
      "workspaceTitle",
      "subagentName",
      "subagentLabel",
      "purpose",
      "subscriptionId",
      "subscriptionName",
      "model",
      "reasoningEffort",
      "protocol",
      "routingReason",
      "attempt",
      "isFailover",
      "status",
      "httpStatus",
      "durationMs",
      "ttftMs",
      "inputTokens",
      "cacheReadTokens",
      "cacheWriteTokens",
      "outputTokens",
      "reasoningTokens",
      "totalTokens",
      "cacheHitRatio",
      "costTotal",
      "costSource",
      "costCurrency",
      "walletChargedUsd",
      "planContributionUsd",
      "usageType",
      "quotaPlanTier",
      "quotaRemainingRatio",
      "quotaBalanceUsd",
      "error"
    ];
    const lines = [headers.join(",")];
    for (const r of sorted) {
      lines.push([
        new Date(r.timestamp).toISOString(),
        r.id,
        r.sessionGroup,
        r.sessionId ?? "",
        r.rootSessionId ?? "",
        r.parentSessionId ?? "",
        r.sessionOrigin ?? "",
        r.sessionTitle ?? "",
        r.workspaceTitle ?? "",
        r.subagentName ?? "",
        r.subagentLabel ?? "",
        r.purpose ?? "",
        r.subscriptionId,
        r.subscriptionName,
        r.model,
        r.reasoningEffort ?? "",
        r.protocol,
        r.routingReason,
        r.attempt,
        r.isFailover,
        r.status,
        r.httpStatus ?? "",
        r.durationMs,
        r.ttftMs ?? "",
        r.usage.inputTokens,
        r.usage.cacheReadTokens,
        r.usage.cacheWriteTokens,
        r.usage.outputTokens,
        r.usage.reasoningTokens,
        r.usage.totalTokens,
        r.usage.cacheHitRatio.toFixed(4),
        r.cost.total,
        r.cost.source,
        r.cost.currency,
        r.cost.walletChargedUsd ?? "",
        r.cost.planContributionUsd ?? "",
        r.cost.usageType ?? "",
        r.quotaAtCall.planTier ?? "",
        r.quotaAtCall.remainingRatio,
        r.quotaAtCall.balanceUsd ?? "",
        r.error ?? ""
      ].map(csvCell).join(","));
    }
    return `\uFEFF${lines.join("\r\n")}\r
`;
  }
  async clear(filter) {
    const beforeCount = this.records.length;
    if (!filter || filter.before === void 0 && !filter.sessionGroup) {
      this.records = [];
    } else {
      this.records = this.records.filter((r) => {
        if (filter.sessionGroup && r.sessionGroup === filter.sessionGroup) return false;
        if (filter.before !== void 0 && r.timestamp < filter.before) return false;
        return true;
      });
    }
    await this.enqueueWrite(() => this.rewriteFileAtomic());
    return {
      removed: beforeCount - this.records.length,
      remaining: this.records.length
    };
  }
};

// src/adapter.ts
var DEFAULT_CATALOG_CACHE_TTL_MS = 5 * 6e4;
var FAILURE_RETRY_COOLDOWN_MS = 1e4;
var DEFAULT_MAX_TRANSIENT_RETRIES = 2;
function isTransientAdapterFailure(error, statusCode, aborted) {
  if (aborted) return false;
  if (statusCode === 401 || statusCode === 402 || statusCode === 403) return false;
  if (statusCode === 408 || statusCode === 502 || statusCode === 503 || statusCode === 504) return true;
  const message = error instanceof Error ? error.message : String(error);
  if (isTransientFailureSignal({ message, ...statusCode !== void 0 ? { statusCode } : {} })) return true;
  return statusCode !== 429 && extractTransientRetryDelayMs(error) !== void 0;
}
function normalizeModelId(model) {
  const trimmed = model.trim();
  const prefix = `${PROVIDER_ID}/`;
  if (trimmed.length <= prefix.length) return trimmed;
  if (!trimmed.toLowerCase().startsWith(prefix)) return trimmed;
  const bare = trimmed.slice(prefix.length);
  return bare === "" ? trimmed : bare;
}
function computeCatalogSignature(models, metadataById) {
  return JSON.stringify(models.map((m) => {
    const meta = metadataById.get(m.id);
    return {
      id: m.id,
      name: m.name,
      inputModalities: m.inputModalities,
      contextWindow: meta?.contextWindow,
      maxTokens: meta?.maxTokens
    };
  }));
}
var OpenDesignLlmAdapter = class extends LlmAdapter {
  deps;
  catalogCacheTtlMs;
  discoveryTimeoutMs;
  now;
  cachedModels = [];
  cachedMeta = /* @__PURE__ */ new Map();
  lastGoodRemoteBySub = /* @__PURE__ */ new Map();
  lastRemoteErrors = /* @__PURE__ */ new Map();
  hasRemoteCatalog = false;
  cacheFetchedAt = 0;
  lastAttemptAt = 0;
  catalogSignature = "";
  inflightDiscovery;
  warnedMissingMaxTokens = /* @__PURE__ */ new Set();
  constructor(deps) {
    super();
    this.deps = deps;
    this.catalogCacheTtlMs = Math.max(1e3, deps.catalogCacheTtlMs ?? DEFAULT_CATALOG_CACHE_TTL_MS);
    this.discoveryTimeoutMs = Math.max(100, deps.discoveryTimeoutMs ?? MODEL_DISCOVERY_TIMEOUT_MS);
    this.now = deps.now ?? (() => Date.now());
  }
  invalidateModelCache() {
    this.cacheFetchedAt = 0;
    this.lastAttemptAt = 0;
  }
  /**
   * Per-subscription model-discovery failures from the most recent attempt.
   * Used by the HTTP API to surface "refresh did nothing" instead of silently
   * returning the built-in default catalog.
   */
  catalogDiagnostics() {
    return {
      hasRemoteCatalog: this.hasRemoteCatalog,
      lastAttemptAt: this.lastAttemptAt,
      cachedModelCount: this.cachedModels.length,
      errors: this.lastRemoteErrors
    };
  }
  providerInfo(provider) {
    const options = this.deps.getOptions();
    return {
      id: provider,
      name: provider === PROVIDER_ID ? options.providerName || "OpenDesign" : provider
    };
  }
  /**
   * Provider-owned model-request retry policy. `undefined` keeps the runtime's
   * normal policy (five retries); `mode: 'always'` retries every failure until
   * success, cancellation, or disposal. An unusable configuration degrades to
   * the runtime default instead of failing provider registration.
   */
  providerRetryPolicy(_provider) {
    try {
      const configured = this.deps.getOptions().retryPolicy;
      return configured === void 0 ? void 0 : resolveRetryPolicy(configured, "opendesign: provider retryPolicy");
    } catch (error) {
      this.deps.onLog?.("warn", `invalid retryPolicy ignored: ${error instanceof Error ? error.message : String(error)}`);
      return void 0;
    }
  }
  async runDiscovery(emitOnChange) {
    if (!this.inflightDiscovery) {
      this.inflightDiscovery = (async () => {
        try {
          const options = this.deps.getOptions();
          const enabledIds = new Set(options.subscriptions.filter((s) => s.enabled).map((s) => s.id));
          for (const key of this.lastGoodRemoteBySub.keys()) {
            if (!enabledIds.has(key)) this.lastGoodRemoteBySub.delete(key);
          }
          const result = await discoverUnifiedModels(
            options,
            this.deps.resolveSecret,
            this.deps.fetchImpl,
            void 0,
            this.lastGoodRemoteBySub,
            this.discoveryTimeoutMs
          );
          const now = this.now();
          this.lastAttemptAt = now;
          for (const res of result.remoteResults) {
            if (res.ok && res.models.length > 0) {
              this.lastGoodRemoteBySub.set(res.subscriptionId, res.models);
              this.lastRemoteErrors.delete(res.subscriptionId);
            } else if (res.error) {
              this.lastRemoteErrors.set(res.subscriptionId, res.error);
              this.deps.onLog?.("warn", `Model discovery failed for subscription=${res.subscriptionId}: ${res.error}`);
            } else {
              this.lastRemoteErrors.delete(res.subscriptionId);
            }
          }
          if (result.enabledSubscriptionCount === 0) {
            this.cachedModels = result.models;
            this.cachedMeta = result.metadataById;
            this.hasRemoteCatalog = false;
            this.cacheFetchedAt = now;
          } else if (result.remoteSuccessCount > 0) {
            this.cachedModels = result.models;
            this.cachedMeta = result.metadataById;
            this.hasRemoteCatalog = true;
            this.cacheFetchedAt = now;
          } else {
            if (this.hasRemoteCatalog && this.cachedModels.length > 0) {
              if (result.models.length > 0) {
                this.cachedModels = result.models;
                this.cachedMeta = result.metadataById;
              }
            } else {
              this.cachedModels = result.models;
              this.cachedMeta = result.metadataById;
            }
          }
          const nextSignature = computeCatalogSignature(this.cachedModels, this.cachedMeta);
          for (const [id, meta] of this.cachedMeta.entries()) {
            if (meta.maxTokens !== void 0) {
              this.warnedMissingMaxTokens.delete(id);
            } else if (!this.warnedMissingMaxTokens.has(id)) {
              this.warnedMissingMaxTokens.add(id);
              this.deps.onLog?.(
                "warn",
                `Model "${id}" has no maxTokens from remote /models or family defaults; upstream default cap will apply`
              );
            }
          }
          if (emitOnChange && this.catalogSignature !== "" && nextSignature !== this.catalogSignature) {
            this.deps.onModelsUpdated?.();
          }
          this.catalogSignature = nextSignature;
        } finally {
          this.inflightDiscovery = void 0;
        }
      })();
    }
    await this.inflightDiscovery;
  }
  async ensureCatalog(force = false) {
    const now = this.now();
    if (!force && this.cacheFetchedAt > 0 && now - this.cacheFetchedAt < this.catalogCacheTtlMs) {
      return;
    }
    const enabledCount = this.deps.getOptions().subscriptions.filter((s) => s.enabled).length;
    if (!force && enabledCount > 0 && this.hasRemoteCatalog && this.cachedModels.length > 0) {
      if (!this.inflightDiscovery && (this.cacheFetchedAt === 0 || now - this.lastAttemptAt >= FAILURE_RETRY_COOLDOWN_MS)) {
        void this.runDiscovery(true).catch(() => void 0);
      }
      return;
    }
    if (!force && enabledCount > 0 && this.cachedModels.length > 0 && now - this.lastAttemptAt < FAILURE_RETRY_COOLDOWN_MS) {
      return;
    }
    await this.runDiscovery(force);
  }
  async listModels(provider) {
    if (provider !== PROVIDER_ID) return [];
    await this.ensureCatalog(false);
    return this.cachedModels;
  }
  async refreshModels(_signal) {
    await this.runDiscovery(true);
    return this.cachedModels;
  }
  async resolveModel(provider, model, _signal) {
    await this.ensureCatalog(false);
    const modelId = normalizeModelId(model);
    const options = this.deps.getOptions();
    const baseMeta = this.cachedMeta.get(modelId) ?? options.defaultModels.find((m) => m.id === modelId) ?? options.subscriptions.flatMap((s) => s.models ?? []).find((m) => m.id === modelId);
    const fallbackMeta = lookupFallbackModelMetadata(modelId, options.defaultModels);
    const meta = baseMeta || fallbackMeta ? {
      id: modelId,
      ...baseMeta ?? {},
      protocol: baseMeta?.protocol ?? fallbackMeta?.protocol,
      contextWindow: baseMeta?.contextWindow ?? fallbackMeta?.contextWindow,
      maxTokens: baseMeta?.maxTokens ?? fallbackMeta?.maxTokens,
      supportsImages: baseMeta?.supportsImages ?? fallbackMeta?.supportsImages,
      reasoningEfforts: baseMeta?.reasoningEfforts ?? fallbackMeta?.reasoningEfforts,
      pricing: baseMeta?.pricing ?? fallbackMeta?.pricing
    } : void 0;
    const efforts = meta?.reasoningEfforts ?? DEFAULT_REASONING_EFFORTS;
    const effortLabels = {
      off: "Off",
      low: "Low",
      medium: "Medium",
      high: "High",
      max: "Max"
    };
    const isDeepSeek = modelId.toLowerCase().startsWith("deepseek-");
    const defaultEffort = isDeepSeek && efforts.includes("max") ? "max" : efforts.includes("high") ? "high" : efforts.length > 0 ? efforts[0] : void 0;
    const supportsImages = meta?.supportsImages ?? (isKnownMultimodalModelId(modelId) ? true : void 0);
    const inputModalities = toInputModalities(supportsImages);
    const resolved = {
      provider,
      // The runtime validates `resolved.id === model` verbatim (dsh-llm
      // `normalizeModelInfo` → INVALID_MODEL_INFO), so echo the caller's exact string
      // and keep the bare id internal. Stripping here would reject any caller that
      // still passes `opendesign/<model>`.
      id: model,
      name: meta?.name ?? modelId,
      ...meta?.contextWindow !== void 0 ? { context: { contextWindow: meta.contextWindow } } : {},
      ...meta?.maxTokens !== void 0 ? { defaultMaxTokens: meta.maxTokens } : {},
      ...inputModalities ? { inputModalities: [...inputModalities] } : {},
      ...efforts.length > 0 ? {
        reasoning: {
          efforts: efforts.map((e) => ({
            id: e,
            name: effortLabels[e] ?? e
          })),
          ...defaultEffort !== void 0 ? { defaultEffort } : {}
        }
      } : {}
    };
    return resolved;
  }
  imageRequestTarget(_provider, _model, image) {
    const rawBytes = typeof image.bytes === "number" && Number.isFinite(image.bytes) && image.bytes > 0 ? image.bytes : MAX_REQUEST_IMAGE_BYTES;
    const cappedBytes = Math.min(rawBytes, MAX_REQUEST_IMAGE_BYTES);
    return {
      width: image.width,
      height: image.height,
      maxImageBytes: cappedBytes,
      imageTargetBytes: cappedBytes
    };
  }
  getModelPricing(modelId, options) {
    for (const sub of options.subscriptions) {
      const m = sub.models?.find((item) => item.id === modelId);
      if (m?.pricing) return m.pricing;
    }
    const def = options.defaultModels.find((item) => item.id === modelId);
    if (def?.pricing) return def.pricing;
    const learned = this.deps.usageStore?.getLearnedPricing(modelId);
    if (learned) return learned;
    return this.cachedMeta.get(modelId)?.pricing ?? lookupFallbackPricing(modelId);
  }
  streamProtocol(protocol, baseUrl, apiKey, options, subscriptionId, resolvedImages, onCost, onHeaderMeta) {
    const ctx = {
      baseUrl,
      apiKey,
      model: options.model,
      options,
      resolvedImages,
      fetchImpl: this.deps.fetchImpl,
      onHeaders: (headers) => {
        this.deps.quotaManager.observeResponseHeaders(subscriptionId, headers);
        const headerMeta = extractHeaderMeta(headers);
        if (headerMeta) onHeaderMeta?.(headerMeta);
        const retryMs = parseRetryAfterMs(headers);
        if (retryMs !== void 0) {
          this.deps.onLog?.("info", `Observed Retry-After=${retryMs}ms on ${subscriptionId}`);
        }
      },
      onCost
    };
    switch (protocol) {
      case "anthropic-messages":
        return streamAnthropicMessages(ctx);
      case "openai-responses":
        return streamOpenAiResponses(ctx);
      case "openai-completions":
      default:
        return streamOpenAiCompletions(ctx);
    }
  }
  async *stream(rawOptions) {
    const normalizedModel = normalizeModelId(rawOptions.model);
    const options = normalizedModel === rawOptions.model ? rawOptions : { ...rawOptions, model: normalizedModel };
    const pluginOptions = this.deps.getOptions();
    const enabledCount = pluginOptions.subscriptions.filter((s) => s.enabled).length;
    if (enabledCount === 0) {
      throw new LlmError5(
        "No enabled OpenDesign subscriptions configured. Open Settings -> OpenDesign (or Plugins -> OpenDesign) to add an API key subscription.",
        "MISSING_CREDENTIAL"
      );
    }
    const resolvedImages = await resolveRequestImages({
      messages: options.messages,
      attachments: this.deps.getAttachments?.(),
      mapHostPath: this.deps.mapHostPath,
      getTarget: (ref) => this.imageRequestTarget(options.provider, options.model, ref),
      signal: options.signal,
      onWarn: (msg) => this.deps.onLog?.("warn", msg)
    });
    const maxTransientRetries = Math.max(0, this.deps.maxTransientRetries ?? DEFAULT_MAX_TRANSIENT_RETRIES);
    const sleep = this.deps.sleepImpl ?? abortableSleep;
    const excluded = /* @__PURE__ */ new Set();
    let lastError;
    let totalAttempt = 0;
    let transientRetriesUsed = 0;
    while (true) {
      if (options.signal?.aborted) {
        throw new LlmError5("Request aborted", "ABORTED");
      }
      if (!this.deps.router.hasAvailableCapacity(pluginOptions, excluded)) {
        this.deps.onLog?.("info", "All healthy OpenDesign subscriptions are at max concurrency; waiting for a free slot");
        await this.deps.router.waitForAvailableCapacity(pluginOptions, excluded, 15e3, options.signal);
        if (options.signal?.aborted) {
          throw new LlmError5("Request aborted", "ABORTED");
        }
      }
      const selection = this.deps.router.selectSubscription(options, pluginOptions, excluded);
      if (!selection) {
        const retryDelayMs = transientRetriesUsed < maxTransientRetries ? extractTransientRetryDelayMs(lastError) : void 0;
        if (retryDelayMs !== void 0 && !options.signal?.aborted) {
          transientRetriesUsed += 1;
          this.deps.onLog?.(
            "warn",
            `Transient upstream/proxy error across all subscriptions; retrying in ${retryDelayMs}ms (retry ${transientRetriesUsed}/${maxTransientRetries})`
          );
          await sleep(retryDelayMs, options.signal);
          excluded.clear();
          continue;
        }
        break;
      }
      const { subscription, sessionKey, prefixHash, reason } = selection;
      excluded.add(subscription.id);
      totalAttempt += 1;
      const currentAttempt = totalAttempt;
      this.deps.router.recordAttempt(subscription.id);
      const startedAt = Date.now();
      const protocol = resolveProtocolForRequest(subscription, options.model, pluginOptions);
      const sessionIdStr = options.sessionId ? String(options.sessionId) : void 0;
      const initialSessionCtx = sessionIdStr ? this.deps.resolveSessionContext?.(sessionIdStr) : void 0;
      const { sessionGroup, isUnassignedSession } = resolveSessionGroup(
        sessionIdStr,
        options.purpose ? String(options.purpose) : void 0
      );
      let firstTokenAt;
      let observedUsage;
      let upstreamCost;
      let providerRequestId;
      let recorded = false;
      const emitUsageRecord = (status, httpStatus, errorMsg) => {
        if (recorded || !this.deps.usageStore) return;
        recorded = true;
        const latestSessionCtx = sessionIdStr ? this.deps.resolveSessionContext?.(sessionIdStr) ?? initialSessionCtx : void 0;
        const sessionCtx = latestSessionCtx ?? initialSessionCtx;
        const finishedAt = Date.now();
        const inputTokens = observedUsage?.inputTokens ?? 0;
        const cacheReadTokens = observedUsage?.cacheReadTokens ?? 0;
        const cacheWriteTokens = observedUsage?.cacheWriteTokens ?? 0;
        const outputTokens = observedUsage?.outputTokens ?? 0;
        const reasoningTokens = observedUsage?.reasoningTokens ?? 0;
        const totalTokens = observedUsage?.totalTokens ?? inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens;
        const promptTotal = inputTokens + cacheReadTokens + cacheWriteTokens;
        const metrics = {
          inputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          outputTokens,
          reasoningTokens,
          totalTokens,
          cacheHitRatio: promptTotal > 0 ? cacheReadTokens / promptTotal : 0
        };
        const pricing = status === "success" ? this.getModelPricing(options.model, pluginOptions) : void 0;
        const effectiveUpstream = status === "success" ? upstreamCost : upstreamCost?.cost !== void 0 ? upstreamCost : void 0;
        const cost = calculateCost(metrics, pricing, effectiveUpstream);
        const record = {
          id: randomUUID(),
          timestamp: startedAt,
          ...sessionIdStr ? { sessionId: sessionIdStr } : {},
          sessionGroup,
          isUnassignedSession,
          ...sessionCtx?.parentSessionId ? { parentSessionId: sessionCtx.parentSessionId } : {},
          ...sessionCtx?.rootSessionId ? { rootSessionId: sessionCtx.rootSessionId } : {},
          ...sessionCtx?.sessionOrigin ? { sessionOrigin: sessionCtx.sessionOrigin } : {},
          ...sessionCtx?.delegationDepth !== void 0 ? { delegationDepth: sessionCtx.delegationDepth } : {},
          ...sessionCtx?.subagentName ? { subagentName: sessionCtx.subagentName } : {},
          ...sessionCtx?.subagentLabel ? { subagentLabel: sessionCtx.subagentLabel } : {},
          ...sessionCtx?.subagentMode ? { subagentMode: sessionCtx.subagentMode } : {},
          ...sessionCtx?.sessionTitle ? { sessionTitle: sessionCtx.sessionTitle } : {},
          ...sessionCtx?.workspaceId ? { workspaceId: sessionCtx.workspaceId } : {},
          ...sessionCtx?.workspaceTitle ? { workspaceTitle: sessionCtx.workspaceTitle } : {},
          ...options.purpose ? { purpose: String(options.purpose) } : {},
          ...providerRequestId ? { providerRequestId } : {},
          subscriptionId: subscription.id,
          subscriptionName: subscription.name || subscription.id,
          model: options.model,
          ...options.reasoningEffort ? { reasoningEffort: String(options.reasoningEffort) } : {},
          protocol,
          routingReason: reason,
          attempt: currentAttempt,
          isFailover: currentAttempt > 1,
          status,
          ...httpStatus !== void 0 ? { httpStatus } : {},
          ...errorMsg ? { error: errorMsg.slice(0, 500) } : {},
          durationMs: Math.max(0, finishedAt - startedAt),
          ...firstTokenAt !== void 0 ? { ttftMs: Math.max(0, firstTokenAt - startedAt) } : {},
          usage: metrics,
          cost,
          quotaAtCall: snapshotQuotaAtCall(this.deps.quotaManager.getSnapshot(subscription.id))
        };
        void this.deps.usageStore.record(record).catch((err) => {
          this.deps.onLog?.("warn", `Failed to persist usage record: ${err instanceof Error ? err.message : String(err)}`);
        });
      };
      const apiKey = await this.deps.resolveSecret(subscription.apiKeyRef);
      if (!apiKey) {
        const msg = `Missing credential "${subscription.apiKeyRef}"`;
        this.deps.router.recordFailure(
          subscription.id,
          msg,
          pluginOptions,
          void 0,
          401,
          // A missing credential is a subscription-level fault: pass the failing slot and
          // status so the router takes its hard-failure path (purge every pin of this
          // subscription) instead of guessing from the message text alone.
          { sessionKey, statusCode: 401 }
        );
        emitUsageRecord("error", 401, msg);
        lastError = new LlmError5(
          `Missing API key for OpenDesign subscription "${subscription.name}" (ref: ${subscription.apiKeyRef})`,
          "MISSING_CREDENTIAL"
        );
        continue;
      }
      const baseUrl = resolveSubscriptionBaseUrl(subscription, pluginOptions);
      this.deps.onLog?.(
        "info",
        `Routing model=${options.model} via sub=${subscription.id} (${reason}, protocol=${protocol})`
      );
      let emittedOutput = false;
      let finishedOk = false;
      const mergeUpstreamMeta = (meta) => {
        if (meta.requestId && !providerRequestId) providerRequestId = meta.requestId;
        if (meta.cost !== void 0 || meta.costBreakdown) {
          upstreamCost = {
            ...upstreamCost,
            ...meta,
            ...meta.costBreakdown ? { costBreakdown: { ...upstreamCost?.costBreakdown, ...meta.costBreakdown } } : {}
          };
        }
      };
      const activeSessionId = options.sessionId ? String(options.sessionId) : void 0;
      const activePurpose = options.purpose ? String(options.purpose) : void 0;
      this.deps.router.beginRequest(subscription.id, activeSessionId, activePurpose);
      try {
        for await (const chunk of this.streamProtocol(
          protocol,
          baseUrl,
          apiKey,
          options,
          subscription.id,
          resolvedImages,
          mergeUpstreamMeta,
          mergeUpstreamMeta
        )) {
          if (chunk.type === "usage") {
            observedUsage = chunk.usage;
          } else if (chunk.type === "finish") {
            if (chunk.reason.kind === "error" || chunk.reason.kind === "aborted") {
              throw LlmError5.fromFailure(chunk.reason.failure);
            }
            finishedOk = true;
          } else {
            if (firstTokenAt === void 0) firstTokenAt = Date.now();
            emittedOutput = true;
          }
          yield chunk;
        }
        if (finishedOk) {
          this.deps.router.recordSuccess(
            subscription.id,
            sessionKey,
            options.model,
            prefixHash,
            pluginOptions,
            observedUsage
          );
          emitUsageRecord("success");
        }
        return;
      } catch (error) {
        lastError = error;
        const retryAfterMs = error instanceof LlmError5 ? error.failure.providerRetryAfterMs : void 0;
        const status = error instanceof LlmError5 ? error.failure.status : void 0;
        const message = error instanceof Error ? error.message : String(error);
        const isAbort = options.signal?.aborted || error instanceof LlmError5 && error.failure.code === "ABORTED" || error instanceof DOMException && error.name === "AbortError";
        const transientDelayMs = !emittedOutput ? extractTransientRetryDelayMs(error) : void 0;
        const effectiveRetryAfterMs = retryAfterMs ?? transientDelayMs;
        if (!isAbort) {
          const failure = {
            sessionKey,
            ...status !== void 0 ? { statusCode: status } : {},
            ...isTransientAdapterFailure(error, status, isAbort) ? { transient: true } : {}
          };
          this.deps.router.recordFailure(
            subscription.id,
            message,
            pluginOptions,
            effectiveRetryAfterMs,
            status,
            failure
          );
        }
        emitUsageRecord(isAbort ? "aborted" : "error", status, message);
        if (!isAbort && !emittedOutput && isRetryableFailoverError(error)) {
          if (excluded.size < enabledCount) {
            this.deps.onLog?.(
              "warn",
              `Failover from subscription=${subscription.id} after error (${message}); trying next weighted subscription`
            );
            continue;
          }
          if (transientDelayMs !== void 0 && transientRetriesUsed < maxTransientRetries && !options.signal?.aborted) {
            continue;
          }
        }
        throw error;
      } finally {
        this.deps.router.endRequest(subscription.id, activeSessionId, activePurpose);
        if (!recorded && !finishedOk) {
          emitUsageRecord("aborted", void 0, "Stream cancelled by caller");
        }
      }
    }
    if (lastError instanceof Error) throw lastError;
    throw new LlmError5("All OpenDesign subscriptions failed", "PROVIDER_ERROR");
  }
};

// src/http-api.ts
import { attributionHeaders as attributionHeaders5 } from "@deepseek-ai/dsh-llm";

// src/config-transfer.ts
var CONFIG_EXPORT_FORMAT = "dsh-opendesign-config";
var CONFIG_EXPORT_VERSION = 1;
var VALID_PROTOCOLS = /* @__PURE__ */ new Set([
  "openai-completions",
  "anthropic-messages",
  "openai-responses"
]);
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function nonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : void 0;
}
function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function sanitizeProtocol(value) {
  return typeof value === "string" && VALID_PROTOCOLS.has(value) ? value : void 0;
}
function sanitizeModels(raw) {
  if (!Array.isArray(raw)) return void 0;
  const result = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = nonEmptyString(item.id);
    if (!id) continue;
    const entry = { id };
    const name2 = nonEmptyString(item.name);
    if (name2) entry.name = name2;
    const protocol = sanitizeProtocol(item.protocol);
    if (protocol) entry.protocol = protocol;
    const contextWindow = finiteNumber(item.contextWindow);
    if (contextWindow !== void 0 && contextWindow >= 1024) entry.contextWindow = contextWindow;
    const maxTokens = finiteNumber(item.maxTokens);
    if (maxTokens !== void 0 && maxTokens >= 1) entry.maxTokens = maxTokens;
    if (typeof item.supportsImages === "boolean") entry.supportsImages = item.supportsImages;
    if (Array.isArray(item.reasoningEfforts)) {
      const efforts = item.reasoningEfforts.filter((e) => typeof e === "string" && e.trim() !== "");
      if (efforts.length > 0) entry.reasoningEfforts = efforts;
    }
    if (isRecord(item.pricing)) {
      const p = item.pricing;
      entry.pricing = {
        ...finiteNumber(p.inputPer1M) !== void 0 ? { inputPer1M: Math.max(0, finiteNumber(p.inputPer1M)) } : {},
        ...finiteNumber(p.cacheReadPer1M) !== void 0 ? { cacheReadPer1M: Math.max(0, finiteNumber(p.cacheReadPer1M)) } : {},
        ...finiteNumber(p.cacheWritePer1M) !== void 0 ? { cacheWritePer1M: Math.max(0, finiteNumber(p.cacheWritePer1M)) } : {},
        ...finiteNumber(p.outputPer1M) !== void 0 ? { outputPer1M: Math.max(0, finiteNumber(p.outputPer1M)) } : {},
        ...nonEmptyString(p.currency) ? { currency: nonEmptyString(p.currency) } : {}
      };
    }
    result.push(entry);
  }
  return result;
}
function makeSafeRefBase(id) {
  const cleaned = id.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase();
  return `OPENDESIGN_${cleaned || "SUB"}`;
}
async function buildConfigExportBundle(options, resolveSecret) {
  const refs = /* @__PURE__ */ new Set();
  for (const sub of options.subscriptions) {
    if (sub.apiKeyRef?.trim()) refs.add(sub.apiKeyRef.trim());
    if (sub.sessionTokenRef?.trim()) refs.add(sub.sessionTokenRef.trim());
  }
  const credentials = {};
  await Promise.all(
    Array.from(refs).map(async (ref) => {
      const val = await resolveSecret(ref);
      if (typeof val === "string" && val.trim() !== "") {
        credentials[ref] = val;
      }
    })
  );
  return {
    format: CONFIG_EXPORT_FORMAT,
    version: CONFIG_EXPORT_VERSION,
    exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
    config: structuredClone(options),
    credentials
  };
}
function parseConfigImportBundle(input, fallbackDefaults) {
  let root = input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) throw new Error("Config file is empty");
    root = JSON.parse(trimmed);
  }
  if (!isRecord(root)) {
    throw new Error("Config file must contain a JSON object");
  }
  let rawConfig;
  let rawCredentials = {};
  if ("config" in root && isRecord(root.config)) {
    if ("format" in root && root.format !== void 0 && root.format !== CONFIG_EXPORT_FORMAT) {
      throw new Error(`Unsupported config format: ${String(root.format)}`);
    }
    rawConfig = root.config;
    if (isRecord(root.credentials)) {
      rawCredentials = root.credentials;
    }
  } else if ("subscriptions" in root || "providerName" in root || "defaultBaseUrl" in root) {
    rawConfig = root;
    if (isRecord(root.credentials)) {
      rawCredentials = root.credentials;
    }
  } else {
    throw new Error('Invalid config file: missing "config" or "subscriptions"');
  }
  const credentials = {};
  for (const [ref, val] of Object.entries(rawCredentials)) {
    const cleanRef = ref.trim();
    if (cleanRef && typeof val === "string" && val.trim() !== "") {
      credentials[cleanRef] = val;
    }
  }
  const rawSubs = Array.isArray(rawConfig.subscriptions) ? rawConfig.subscriptions : [];
  const seenIds = /* @__PURE__ */ new Set();
  const subscriptions = [];
  for (let i = 0; i < rawSubs.length; i++) {
    const item = rawSubs[i];
    if (!isRecord(item)) continue;
    let id = nonEmptyString(item.id) ?? `sub-${i + 1}`;
    while (seenIds.has(id)) {
      id = `${id}-${i + 1}`;
    }
    seenIds.add(id);
    const refBase = makeSafeRefBase(id);
    const apiKeyRef = nonEmptyString(item.apiKeyRef) ?? `${refBase}_KEY`;
    const inlineApiKey = nonEmptyString(item.apiKey);
    if (inlineApiKey && !credentials[apiKeyRef]) {
      credentials[apiKeyRef] = inlineApiKey;
    }
    const inlineSessionToken = nonEmptyString(item.sessionToken);
    let sessionTokenRef = nonEmptyString(item.sessionTokenRef);
    if (inlineSessionToken) {
      sessionTokenRef = sessionTokenRef ?? `${refBase}_SESSION`;
      if (!credentials[sessionTokenRef]) {
        credentials[sessionTokenRef] = inlineSessionToken;
      }
    }
    const weightRaw = finiteNumber(item.weight);
    const weight = weightRaw !== void 0 ? Math.min(1e4, Math.max(0, weightRaw)) : 100;
    const maxConcurrencyRaw = finiteNumber(item.maxConcurrency);
    const maxConcurrency = maxConcurrencyRaw !== void 0 ? Math.min(1e3, Math.max(1, Math.floor(maxConcurrencyRaw))) : void 0;
    const protocol = sanitizeProtocol(item.protocol);
    const models = sanitizeModels(item.models);
    subscriptions.push({
      id,
      name: nonEmptyString(item.name) ?? id,
      enabled: typeof item.enabled === "boolean" ? item.enabled : true,
      apiKeyRef,
      weight,
      ...maxConcurrency !== void 0 ? { maxConcurrency } : {},
      ...nonEmptyString(item.baseUrl) ? { baseUrl: nonEmptyString(item.baseUrl) } : {},
      ...protocol ? { protocol } : {},
      ...nonEmptyString(item.workspaceId) ? { workspaceId: nonEmptyString(item.workspaceId) } : {},
      ...sessionTokenRef ? { sessionTokenRef } : {},
      ...nonEmptyString(item.quotaUrl) ? { quotaUrl: nonEmptyString(item.quotaUrl) } : {},
      ...nonEmptyString(item.quotaAuthHeader) ? { quotaAuthHeader: nonEmptyString(item.quotaAuthHeader) } : {},
      ...models ? { models } : {}
    });
  }
  const defaultModels = sanitizeModels(rawConfig.defaultModels) ?? fallbackDefaults?.defaultModels ?? DEFAULT_OPENDESIGN_MODELS;
  const config = {
    providerName: nonEmptyString(rawConfig.providerName) ?? fallbackDefaults?.providerName ?? "OpenDesign",
    defaultBaseUrl: nonEmptyString(rawConfig.defaultBaseUrl) ?? fallbackDefaults?.defaultBaseUrl ?? "https://amr-link.open-design.ai/v1",
    defaultProtocol: sanitizeProtocol(rawConfig.defaultProtocol) ?? fallbackDefaults?.defaultProtocol ?? "openai-completions",
    quotaApiBaseUrl: nonEmptyString(rawConfig.quotaApiBaseUrl) ?? fallbackDefaults?.quotaApiBaseUrl ?? "https://amr-api.open-design.ai",
    cacheTtlMs: Math.max(5e3, finiteNumber(rawConfig.cacheTtlMs) ?? fallbackDefaults?.cacheTtlMs ?? 3e5),
    cooldownBaseMs: Math.max(1e3, finiteNumber(rawConfig.cooldownBaseMs) ?? fallbackDefaults?.cooldownBaseMs ?? 6e4),
    cooldownMaxMs: Math.max(5e3, finiteNumber(rawConfig.cooldownMaxMs) ?? fallbackDefaults?.cooldownMaxMs ?? 9e5),
    quotaPollIntervalMs: Math.max(1e4, finiteNumber(rawConfig.quotaPollIntervalMs) ?? fallbackDefaults?.quotaPollIntervalMs ?? 12e4),
    ...typeof rawConfig.subagentPriorityDispatch === "boolean" ? { subagentPriorityDispatch: rawConfig.subagentPriorityDispatch } : fallbackDefaults?.subagentPriorityDispatch !== void 0 ? { subagentPriorityDispatch: fallbackDefaults.subagentPriorityDispatch } : {},
    usageTrackingEnabled: typeof rawConfig.usageTrackingEnabled === "boolean" ? rawConfig.usageTrackingEnabled : fallbackDefaults?.usageTrackingEnabled ?? true,
    usageLogDir: typeof rawConfig.usageLogDir === "string" ? rawConfig.usageLogDir.trim() : fallbackDefaults?.usageLogDir ?? "",
    usageRetentionDays: Math.max(0, finiteNumber(rawConfig.usageRetentionDays) ?? fallbackDefaults?.usageRetentionDays ?? 30),
    usageMaxRecords: Math.max(100, finiteNumber(rawConfig.usageMaxRecords) ?? fallbackDefaults?.usageMaxRecords ?? 1e4),
    defaultModels,
    subscriptions
  };
  return { config, credentials };
}

// src/quota-import.ts
var SESSION_COOKIE_NAMES = [
  "__Secure-better-auth.session_token",
  "better-auth.session_token",
  "session_token"
];
function unquoteShellToken(token) {
  if (token.startsWith("$'") && token.endsWith("'") && token.length >= 3) {
    return token.slice(2, -1).replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "	").replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  }
  if (token.startsWith("'") && token.endsWith("'") && token.length >= 2) {
    return token.slice(1, -1);
  }
  if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
    return token.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return token;
}
function tokenizeCurl(input) {
  const normalized = input.replace(/\\\r?\n/g, " ");
  const tokens = [];
  let i = 0;
  while (i < normalized.length) {
    while (i < normalized.length && /\s/.test(normalized[i])) i += 1;
    if (i >= normalized.length) break;
    let buf = "";
    if (normalized.startsWith("$'", i)) {
      let j = i + 2;
      while (j < normalized.length) {
        if (normalized[j] === "\\" && j + 1 < normalized.length) {
          j += 2;
          continue;
        }
        if (normalized[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      tokens.push(unquoteShellToken(normalized.slice(i, j)));
      i = j;
      continue;
    }
    while (i < normalized.length && !/\s/.test(normalized[i])) {
      const ch = normalized[i];
      if (ch === "'" || ch === '"') {
        const quote = ch;
        let j = i + 1;
        while (j < normalized.length) {
          if (quote === '"' && normalized[j] === "\\" && j + 1 < normalized.length) {
            j += 2;
            continue;
          }
          if (normalized[j] === quote) {
            j += 1;
            break;
          }
          j += 1;
        }
        buf += unquoteShellToken(normalized.slice(i, j));
        i = j;
      } else if (ch === "\\" && i + 1 < normalized.length) {
        buf += normalized[i + 1];
        i += 2;
      } else {
        buf += ch;
        i += 1;
      }
    }
    if (buf.length > 0) tokens.push(buf);
  }
  return tokens;
}
function extractSessionFromCookieString(cookieStr) {
  const pairs = cookieStr.split(";").map((part) => part.trim()).filter(Boolean);
  for (const name2 of SESSION_COOKIE_NAMES) {
    for (const pair of pairs) {
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (k === name2 && v) {
        return decodeURIComponentIfSafe(v);
      }
    }
  }
  if (pairs.some((p) => p.includes("="))) {
    return cookieStr.trim();
  }
  return void 0;
}
function decodeURIComponentIfSafe(value) {
  try {
    return value.includes("%") ? decodeURIComponent(value) : value;
  } catch {
    return value;
  }
}
function extractWorkspaceFromUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const match = /\/workspaces\/([^/?#\s]+)/.exec(parsed.pathname);
    const apiBase = parsed.origin.includes("open-design.ai") ? parsed.origin.replace("://open-design.ai", "://amr-api.open-design.ai") : parsed.origin;
    return {
      ...match?.[1] ? { workspaceId: decodeURIComponentIfSafe(match[1]) } : {},
      apiBase
    };
  } catch {
    return {};
  }
}
function parseQuotaImportInput(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return { sourceFormat: "empty" };
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const obj = JSON.parse(trimmed);
      const sessionToken = typeof obj.sessionToken === "string" ? obj.sessionToken.trim() : typeof obj.token === "string" ? obj.token.trim() : typeof obj.cookie === "string" ? extractSessionFromCookieString(obj.cookie) : void 0;
      const workspaceId = typeof obj.workspaceId === "string" ? obj.workspaceId.trim() : void 0;
      const quotaUrl = typeof obj.quotaUrl === "string" ? obj.quotaUrl.trim() : void 0;
      return {
        ...sessionToken ? { sessionToken } : {},
        ...workspaceId ? { workspaceId } : {},
        ...quotaUrl ? { quotaUrl } : {},
        sourceFormat: "json"
      };
    } catch {
    }
  }
  if (/^curl(?:\.exe)?\s+/i.test(trimmed)) {
    const tokens = tokenizeCurl(trimmed);
    let cookieValue;
    let bearerValue;
    let urlValue;
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if ((tok === "-H" || tok === "--header") && i + 1 < tokens.length) {
        const header = tokens[i + 1];
        i += 1;
        const colon = header.indexOf(":");
        if (colon !== -1) {
          const name2 = header.slice(0, colon).trim().toLowerCase();
          const val = header.slice(colon + 1).trim();
          if (name2 === "cookie") cookieValue = val;
          else if (name2 === "authorization" && /^bearer\s+/i.test(val)) {
            bearerValue = val.replace(/^bearer\s+/i, "").trim();
          }
        }
      } else if ((tok === "-b" || tok === "--cookie") && i + 1 < tokens.length) {
        cookieValue = tokens[i + 1];
        i += 1;
      } else if (/^https?:\/\//i.test(tok) && !urlValue) {
        urlValue = tok;
      }
    }
    const sessionToken = (cookieValue ? extractSessionFromCookieString(cookieValue) : void 0) ?? bearerValue;
    const urlInfo = urlValue ? extractWorkspaceFromUrl(urlValue) : {};
    return {
      ...sessionToken ? { sessionToken } : {},
      ...urlInfo.workspaceId ? { workspaceId: urlInfo.workspaceId } : {},
      ...urlInfo.apiBase ? { quotaApiBaseUrl: urlInfo.apiBase } : {},
      sourceFormat: "curl"
    };
  }
  const withoutHeaderPrefix = trimmed.replace(/^cookie:\s*/i, "");
  if (withoutHeaderPrefix.includes("=")) {
    const sessionToken = extractSessionFromCookieString(withoutHeaderPrefix);
    if (sessionToken) {
      return { sessionToken, sourceFormat: "cookie" };
    }
  }
  return {
    sessionToken: trimmed,
    sourceFormat: "token"
  };
}
function collectWorkspacesFromPayload(payload, out) {
  if (!payload || typeof payload !== "object") return;
  if (Array.isArray(payload)) {
    for (const item of payload) collectWorkspacesFromPayload(item, out);
    return;
  }
  const obj = payload;
  if (typeof obj.workspaceId === "string" && obj.workspaceId.trim() !== "" && ("workspaceName" in obj || "isDefault" in obj || "role" in obj || "lifecycleState" in obj)) {
    const id = obj.workspaceId.trim();
    const name2 = typeof obj.workspaceName === "string" ? obj.workspaceName.trim() : void 0;
    const isDefault = obj.isDefault === true;
    if (!out.has(id)) out.set(id, { id, ...name2 ? { name: name2 } : {}, ...isDefault ? { isDefault } : {} });
  }
  if (typeof obj.id === "string" && obj.id.trim() !== "" && ("slug" in obj || "role" in obj || "plan" in obj || "tier" in obj || "workspaceName" in obj || "name" in obj)) {
    const id = obj.id.trim();
    const name2 = typeof obj.name === "string" ? obj.name.trim() : typeof obj.workspaceName === "string" ? obj.workspaceName.trim() : void 0;
    const isDefault = obj.isDefault === true;
    if (!out.has(id)) out.set(id, { id, ...name2 ? { name: name2 } : {}, ...isDefault ? { isDefault } : {} });
  }
  for (const key of ["workspaceId", "defaultWorkspaceId", "activeWorkspaceId"]) {
    const val = obj[key];
    if (typeof val === "string" && val.trim() !== "" && !out.has(val.trim())) {
      out.set(val.trim(), { id: val.trim() });
    }
  }
  for (const nestedKey of ["data", "workspaces", "items", "workspace", "activeWorkspace", "user", "session"]) {
    if (nestedKey in obj && obj[nestedKey] && typeof obj[nestedKey] === "object") {
      collectWorkspacesFromPayload(obj[nestedKey], out);
    }
  }
}
async function discoverWorkspaces(apiBase, sessionToken, fetchImpl = resolveDirectFetch(), signal) {
  const base = normalizeBaseUrl(apiBase || "https://amr-api.open-design.ai");
  const headers = {
    accept: "application/json",
    cookie: formatSessionCookieHeader(sessionToken)
  };
  const candidatePaths = [
    "/api/v1/workspaces",
    "/api/v1/me",
    "/api/auth/get-session"
  ];
  const found = /* @__PURE__ */ new Map();
  for (const path of candidatePaths) {
    try {
      const res = await fetchImpl(`${base}${path}`, { headers, signal });
      if (!res.ok) continue;
      const payload = await res.json().catch(() => void 0);
      collectWorkspacesFromPayload(payload, found);
      if (found.size > 0) break;
    } catch {
    }
  }
  return [...found.values()].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
}

// src/http-api.ts
async function readJsonBody(request) {
  const raw = (await request.text()).trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("JSON body must be an object");
  }
  return parsed;
}
function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}
function optionalNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : void 0;
}
function parseUsageQueryFilter(request) {
  const url = new URL(request.url, "http://localhost");
  const sp = url.searchParams;
  const num = (key) => {
    const raw = sp.get(key);
    if (!raw) return void 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : void 0;
  };
  const statusRaw = sp.get("status");
  const status = statusRaw === "success" || statusRaw === "error" || statusRaw === "aborted" ? statusRaw : void 0;
  const includeUnassignedRaw = sp.get("includeUnassigned");
  const includeUnassigned = includeUnassignedRaw === "false" || includeUnassignedRaw === "0" ? false : true;
  return {
    ...num("from") !== void 0 ? { from: num("from") } : {},
    ...num("to") !== void 0 ? { to: num("to") } : {},
    ...optionalNonEmptyString(sp.get("subscriptionId")) ? { subscriptionId: sp.get("subscriptionId").trim() } : {},
    ...optionalNonEmptyString(sp.get("model")) ? { model: sp.get("model").trim() } : {},
    ...optionalNonEmptyString(sp.get("sessionGroup")) ? { sessionGroup: sp.get("sessionGroup").trim() } : {},
    ...status ? { status } : {},
    includeUnassigned,
    ...optionalNonEmptyString(sp.get("search")) ? { search: sp.get("search").trim() } : {},
    ...num("limit") !== void 0 ? { limit: num("limit") } : {},
    ...num("offset") !== void 0 ? { offset: num("offset") } : {}
  };
}
async function buildStatusPayload(deps) {
  const options = deps.getOptions();
  const hasCredsService = Boolean(deps.ctx.get("credentials"));
  if (hasCredsService) {
    const staleMissing = options.subscriptions.filter((sub) => {
      if (!sub.enabled) return false;
      const wantsQuota = Boolean(sub.quotaUrl?.trim() || sub.workspaceId?.trim() && sub.sessionTokenRef?.trim());
      if (!wantsQuota) return false;
      const snap = deps.quotaManager.getSnapshot(sub.id);
      return snap.lastUpdatedAt === void 0 || snap.status === "auth_error" && snap.error?.startsWith("Missing ");
    });
    if (staleMissing.length > 0) {
      await Promise.all(staleMissing.map((sub) => deps.quotaManager.refreshOne(sub, options).catch(() => void 0)));
    }
  }
  const candidates = deps.router.evaluateCandidates(options);
  const models = await deps.adapter.listModels("opendesign").catch(() => []);
  const subscriptions = await Promise.all(
    options.subscriptions.map(async (sub) => {
      const candidate = candidates.find((c) => c.subscription.id === sub.id);
      const quota = deps.quotaManager.getSnapshot(sub.id);
      const stat = deps.router.getStats(sub.id);
      const apiKeyDesc = sub.apiKeyRef ? await deps.describeSecret(sub.apiKeyRef) : { configured: false };
      const tokenDesc = sub.sessionTokenRef ? await deps.describeSecret(sub.sessionTokenRef) : { configured: false };
      const totalPromptTokens = stat.inputTokens + stat.cacheReadTokens + stat.cacheWriteTokens;
      const cacheHitRatio = totalPromptTokens > 0 ? stat.cacheReadTokens / totalPromptTokens : 0;
      return {
        id: sub.id,
        name: sub.name,
        enabled: sub.enabled,
        weight: sub.weight,
        effectiveWeight: candidate?.effectiveWeight ?? 0,
        baseUrl: resolveSubscriptionBaseUrl(sub, options),
        protocol: sub.protocol ?? options.defaultProtocol,
        apiKeyRef: sub.apiKeyRef,
        apiKeyConfigured: apiKeyDesc.configured,
        ...apiKeyDesc.preview ? { apiKeyPreview: apiKeyDesc.preview } : {},
        ...sub.workspaceId ? { workspaceId: sub.workspaceId } : {},
        ...sub.sessionTokenRef ? { sessionTokenRef: sub.sessionTokenRef } : {},
        sessionTokenConfigured: tokenDesc.configured,
        ...sub.quotaUrl ? { quotaUrl: sub.quotaUrl } : {},
        quota,
        inCooldown: candidate?.inCooldown ?? false,
        cooldownRemainingMs: candidate?.cooldownRemainingMs ?? 0,
        pinnedSessions: deps.router.activeAffinityCountFor(sub.id),
        activeConcurrency: deps.router.activeConcurrencyFor(sub.id),
        maxConcurrency: resolveSubscriptionMaxConcurrency(sub),
        stats: {
          requests: stat.requests,
          failures: stat.failures,
          consecutiveFailures: stat.consecutiveFailures,
          ...stat.lastError ? { lastError: stat.lastError } : {},
          cacheReadTokens: stat.cacheReadTokens,
          cacheWriteTokens: stat.cacheWriteTokens,
          inputTokens: stat.inputTokens,
          outputTokens: stat.outputTokens,
          cacheHitRatio
        }
      };
    })
  );
  return {
    providerId: "opendesign",
    providerName: options.providerName || "OpenDesign",
    cacheTtlMs: options.cacheTtlMs,
    activeAffinityCount: deps.router.activeAffinityCount(),
    models,
    subscriptions,
    diagnostics: buildCatalogDiagnostics(deps),
    warnings: collectWarnings(options, models, subscriptions, deps)
  };
}
function buildCatalogDiagnostics(deps) {
  const raw = deps.adapter.catalogDiagnostics();
  return {
    hasRemoteCatalog: raw.hasRemoteCatalog,
    lastAttemptAt: raw.lastAttemptAt,
    cachedModelCount: raw.cachedModelCount,
    discoveryErrors: Object.fromEntries(raw.errors)
  };
}
function collectWarnings(options, models, subscriptions, deps) {
  const warnings = [];
  const enabled = subscriptions.filter((sub) => sub.enabled);
  for (const sub of enabled) {
    const discoveryError = deps.adapter.catalogDiagnostics().errors.get(sub.id);
    if (discoveryError) warnings.push(`${sub.name}: /models \u8BF7\u6C42\u5931\u8D25 \u2014 ${discoveryError}`);
    const quota = sub.quota;
    if (quota.status === "error" || quota.status === "auth_error") {
      warnings.push(`${sub.name}: \u989D\u5EA6\u83B7\u53D6\u5931\u8D25 \u2014 ${quota.error ?? quota.status}`);
    }
  }
  if (models.length === 0) {
    warnings.push("\u5F53\u524D\u6CA1\u6709\u4EFB\u4F55\u53EF\u7528\u6A21\u578B\uFF1A\u8BF7\u68C0\u67E5 API Key\u3001Base URL \u4E0E\u51FA\u7F51\u8FDE\u901A\u6027");
  } else if (enabled.length > 0 && !deps.adapter.catalogDiagnostics().hasRemoteCatalog) {
    warnings.push(`\u4EC5\u663E\u793A ${models.length} \u4E2A\u5185\u7F6E\u9ED8\u8BA4\u6A21\u578B\uFF0C\u8FDC\u7AEF\u76EE\u5F55\u672A\u6210\u529F\u52A0\u8F7D`);
  }
  if (options.subscriptions.every((sub) => !sub.enabled)) {
    warnings.push("\u6240\u6709\u8BA2\u9605\u5747\u5DF2\u505C\u7528");
  }
  return warnings;
}
function registerHttpApi(deps) {
  const connection = deps.ctx.get("connection");
  if (!connection) return () => {
  };
  const wrap = (handler) => async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      return jsonResponse(500, {
        error: error instanceof Error ? error.message : String(error)
      });
    }
  };
  const disposers = [
    connection.fetch.register({
      path: "/api/opendesign.status",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: wrap(async () => jsonResponse(200, await buildStatusPayload(deps)))
    }),
    connection.fetch.register({
      path: "/api/opendesign.refresh",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request);
        const subId = optionalNonEmptyString(body.subscriptionId);
        const options = deps.getOptions();
        if (subId) {
          const sub = options.subscriptions.find((s) => s.id === subId);
          if (!sub) return jsonResponse(404, { error: `Subscription "${subId}" not found` });
          deps.router.clearCooldown(sub.id);
          await deps.quotaManager.refreshOne(sub, options);
        } else {
          for (const sub of options.subscriptions) {
            deps.router.clearCooldown(sub.id);
          }
          await deps.quotaManager.refreshAll(options);
        }
        deps.adapter.invalidateModelCache();
        await deps.adapter.refreshModels();
        deps.ctx.emit("llm/models-updated", "opendesign");
        return jsonResponse(200, await buildStatusPayload(deps));
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.clear-cooldown",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request);
        const subId = optionalNonEmptyString(body.subscriptionId);
        if (!subId) return jsonResponse(400, { error: "subscriptionId is required" });
        deps.router.clearCooldown(subId);
        return jsonResponse(200, await buildStatusPayload(deps));
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.credentials",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request);
        const ref = optionalNonEmptyString(body.ref) ?? "";
        const value = optionalNonEmptyString(body.value) ?? "";
        if (!ref) return jsonResponse(400, { error: "ref is required" });
        if (!value) {
          await deps.unsetSecret(ref);
        } else {
          await deps.setSecret(ref, value);
        }
        deps.adapter.invalidateModelCache();
        void deps.adapter.refreshModels().catch(() => void 0);
        return jsonResponse(200, { ok: true, ref, configured: Boolean(value) });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.test",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request);
        const options = deps.getOptions();
        const subId = optionalNonEmptyString(body.subscriptionId);
        const savedSub = subId ? options.subscriptions.find((s) => s.id === subId) : void 0;
        const draftApiKey = optionalNonEmptyString(body.apiKey);
        const draftSessionToken = optionalNonEmptyString(body.sessionToken);
        const apiKeyRef = optionalNonEmptyString(body.apiKeyRef) ?? savedSub?.apiKeyRef;
        const baseUrl = normalizeBaseUrl(
          optionalNonEmptyString(body.baseUrl) ?? (savedSub ? resolveSubscriptionBaseUrl(savedSub, options) : options.defaultBaseUrl)
        );
        const apiKey = draftApiKey ?? (apiKeyRef ? await deps.resolveSecret(apiKeyRef) : void 0);
        if (!apiKey) {
          return jsonResponse(400, {
            ok: false,
            error: apiKeyRef ? `API key "${apiKeyRef}" is not configured yet \u2014 enter an API key first` : "Enter an API key first"
          });
        }
        const modelsRes = await resolveDirectFetch()(`${baseUrl}/models`, {
          headers: {
            ...attributionHeaders5(),
            accept: "application/json",
            authorization: `Bearer ${apiKey}`,
            "x-api-key": apiKey
          }
        });
        let upstreamError;
        let modelCount = 0;
        if (!modelsRes.ok) {
          const errText = await modelsRes.text().catch(() => "");
          upstreamError = `HTTP ${modelsRes.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`;
        } else {
          const data = await modelsRes.json().catch(() => void 0);
          modelCount = Array.isArray(data?.data) ? data.data.length : 0;
        }
        const testSub = {
          id: savedSub?.id ?? subId ?? "draft-test",
          name: savedSub?.name ?? "Draft",
          enabled: true,
          apiKeyRef: apiKeyRef ?? "__draft__",
          baseUrl,
          weight: savedSub?.weight ?? 100,
          workspaceId: optionalNonEmptyString(body.workspaceId) ?? savedSub?.workspaceId,
          sessionTokenRef: optionalNonEmptyString(body.sessionTokenRef) ?? savedSub?.sessionTokenRef,
          quotaUrl: optionalNonEmptyString(body.quotaUrl) ?? savedSub?.quotaUrl
        };
        let quotaSnap;
        if (draftSessionToken) {
          const tempQm = new QuotaManager({
            resolveSecret: async (ref) => {
              if (ref === testSub.sessionTokenRef || ref === testSub.apiKeyRef) return draftSessionToken;
              return deps.resolveSecret(ref);
            }
          });
          quotaSnap = await tempQm.refreshOne(testSub, options);
        } else if (savedSub) {
          quotaSnap = await deps.quotaManager.refreshOne(testSub, options);
        } else {
          quotaSnap = {
            subscriptionId: testSub.id,
            status: "unconfigured",
            remainingRatio: 1,
            source: "none"
          };
        }
        return jsonResponse(200, {
          ok: modelsRes.ok,
          inferenceStatus: modelsRes.status,
          modelCount,
          ...upstreamError ? { error: upstreamError } : {},
          quota: quotaSnap
        });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.quota-import",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request);
        const raw = typeof body.raw === "string" ? body.raw : "";
        const parsed = parseQuotaImportInput(raw);
        if (!parsed.sessionToken) {
          return jsonResponse(400, {
            ok: false,
            error: "No session token or cookie found. In open-design.ai DevTools Network tab, right-click any API request -> Copy as cURL, then click import."
          });
        }
        const options = deps.getOptions();
        const subId = optionalNonEmptyString(body.subscriptionId) ?? "sub";
        const savedSub = options.subscriptions.find((s) => s.id === subId);
        const tokenRef = optionalNonEmptyString(body.sessionTokenRef) ?? savedSub?.sessionTokenRef ?? `OPENDESIGN_${subId.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase()}_SESSION`;
        await deps.setSecret(tokenRef, parsed.sessionToken);
        const apiBase = normalizeBaseUrl(
          optionalNonEmptyString(body.quotaApiBaseUrl) ?? parsed.quotaApiBaseUrl ?? options.quotaApiBaseUrl
        );
        const workspaces = await discoverWorkspaces(apiBase, parsed.sessionToken);
        const resolvedWorkspaceId = parsed.workspaceId ?? optionalNonEmptyString(body.workspaceId) ?? savedSub?.workspaceId ?? workspaces[0]?.id;
        let quota;
        if (resolvedWorkspaceId || parsed.quotaUrl) {
          const probeSub = {
            id: subId,
            name: savedSub?.name ?? subId,
            enabled: true,
            apiKeyRef: savedSub?.apiKeyRef ?? tokenRef,
            weight: savedSub?.weight ?? 100,
            ...resolvedWorkspaceId ? { workspaceId: resolvedWorkspaceId } : {},
            sessionTokenRef: tokenRef,
            ...parsed.quotaUrl ? { quotaUrl: parsed.quotaUrl } : {}
          };
          quota = await deps.quotaManager.refreshOne(probeSub, {
            ...options,
            quotaApiBaseUrl: apiBase
          });
        }
        return jsonResponse(200, {
          ok: true,
          sourceFormat: parsed.sourceFormat,
          sessionTokenRef: tokenRef,
          ...resolvedWorkspaceId ? { workspaceId: resolvedWorkspaceId } : {},
          ...parsed.quotaUrl ? { quotaUrl: parsed.quotaUrl } : {},
          workspaces,
          ...quota ? { quota } : {}
        });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.usage",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: "Usage store not initialized" });
        const filter = parseUsageQueryFilter(request);
        return jsonResponse(200, await deps.usageStore.queryAsync(filter));
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.usage.session",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: "Usage store not initialized" });
        const url = new URL(request.url, "http://localhost");
        const sessionGroup = optionalNonEmptyString(url.searchParams.get("sessionGroup"));
        const sessionId = optionalNonEmptyString(url.searchParams.get("sessionId"));
        const target = sessionGroup ?? sessionId;
        if (!target) return jsonResponse(400, { error: "sessionGroup or sessionId is required" });
        const includeChildrenRaw = url.searchParams.get("includeChildren");
        const includeChildren = includeChildrenRaw === "true" || includeChildrenRaw === "1" ? true : includeChildrenRaw === "false" || includeChildrenRaw === "0" ? false : void 0;
        const filter = parseUsageQueryFilter(request);
        return jsonResponse(200, {
          sessionGroup: target,
          ...sessionId ? { sessionId } : {},
          records: await deps.usageStore.getSessionRecordsAsync(target, {
            from: filter.from,
            to: filter.to,
            subscriptionId: filter.subscriptionId,
            model: filter.model,
            status: filter.status,
            search: filter.search,
            ...sessionId ? { sessionId } : {},
            ...includeChildren !== void 0 ? { includeChildren } : {}
          })
        });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.usage.export",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: "Usage store not initialized" });
        const url = new URL(request.url, "http://localhost");
        const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
        const filter = parseUsageQueryFilter(request);
        const content = await deps.usageStore.exportRecordsAsync(format, filter);
        const dateTag = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
        return new Response(content, {
          status: 200,
          headers: {
            "content-type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="opendesign-usage-${dateTag}.${format}"`,
            "cache-control": "no-store"
          }
        });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.usage.clear",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: "Usage store not initialized" });
        const body = await readJsonBody(request);
        const before = typeof body.before === "number" && Number.isFinite(body.before) ? body.before : void 0;
        const sessionGroup = optionalNonEmptyString(body.sessionGroup);
        const result = await deps.usageStore.clear(
          before !== void 0 || sessionGroup ? { before, sessionGroup } : void 0
        );
        return jsonResponse(200, { ok: true, ...result });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.usage.sync",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: "Usage store not initialized" });
        const body = await readJsonBody(request);
        const subId = optionalNonEmptyString(body.subscriptionId);
        const options = deps.getOptions();
        if (subId) {
          const sub = options.subscriptions.find((s) => s.id === subId);
          if (!sub) return jsonResponse(404, { error: `Subscription "${subId}" not found` });
          const res = await deps.usageStore.syncSubscriptionBilling(sub, options, deps.resolveSecret);
          return jsonResponse(200, {
            ok: !res.error,
            syncedSubscriptions: 1,
            fetchedEntries: res.fetched,
            matchedRecords: res.matched,
            learnedModels: res.learnedModels,
            errors: res.error ? [res.error] : []
          });
        }
        const result = await deps.usageStore.syncAllBilling(options, deps.resolveSecret);
        return jsonResponse(200, { ok: true, ...result });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.config.export",
      methods: ["GET"],
      requestBody: "buffered",
      fetch: wrap(async () => {
        const bundle = await buildConfigExportBundle(deps.getOptions(), deps.resolveSecret);
        const dateTag = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
        return new Response(JSON.stringify(bundle, null, 2), {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="opendesign-config-${dateTag}.json"`,
            "cache-control": "no-store"
          }
        });
      })
    }),
    connection.fetch.register({
      path: "/api/opendesign.config.import",
      methods: ["POST"],
      requestBody: "buffered",
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request);
        let parsed;
        try {
          parsed = parseConfigImportBundle(body, deps.getOptions());
        } catch (error) {
          return jsonResponse(400, {
            ok: false,
            error: error instanceof Error ? error.message : String(error)
          });
        }
        const credentialEntries = Object.entries(parsed.credentials);
        for (const [ref, value] of credentialEntries) {
          await deps.setSecret(ref, value);
        }
        deps.adapter.invalidateModelCache();
        return jsonResponse(200, {
          ok: true,
          config: parsed.config,
          subscriptionCount: parsed.config.subscriptions.length,
          credentialCount: credentialEntries.length
        });
      })
    })
  ];
  return () => {
    for (const dispose of disposers) void dispose();
  };
}

// src/session-meta.ts
import { basename } from "node:path";
var MAX_ANCESTOR_DEPTH = 32;
function normalizeNonEmpty(value) {
  if (typeof value !== "string") return void 0;
  const trimmed = value.trim();
  return trimmed ? trimmed : void 0;
}
function extractTitleValue(value) {
  if (typeof value === "string") return normalizeNonEmpty(value);
  if (value && typeof value === "object") {
    return normalizeNonEmpty(value.title);
  }
  return void 0;
}
function fallbackWorkspaceTitleFromCwd(cwd) {
  const trimmed = normalizeNonEmpty(cwd);
  if (!trimmed) return void 0;
  if (trimmed === "/") return "/";
  const cleaned = trimmed.replace(/[\\/]+$/, "");
  if (!cleaned) return "/";
  const base = basename(cleaned);
  return base || cleaned;
}
function normalizeSubagentMode(value) {
  if (value === "one-shot" || value === "continuable" || value === "external" || value === "unknown") {
    return value;
  }
  return void 0;
}
var SessionMetadataResolver = class {
  host;
  coldHeaders = /* @__PURE__ */ new Map();
  coldTitles = /* @__PURE__ */ new Map();
  coldSubagentInfo = /* @__PURE__ */ new Map();
  coldCatalogs = /* @__PURE__ */ new Map();
  resolvedWorkspaceByPath = /* @__PURE__ */ new Map();
  inflight = /* @__PURE__ */ new Map();
  constructor(host) {
    this.host = host;
  }
  onSessionTitleUpdated(sessionId, title) {
    const id = normalizeNonEmpty(sessionId);
    if (!id) return;
    const normalized = normalizeNonEmpty(title);
    if (normalized !== void 0) {
      this.coldTitles.set(id, normalized);
    } else {
      this.coldTitles.delete(id);
    }
  }
  onSubagentStart(info) {
    if (info.id) this.invalidateSession(info.id);
    if (info.parentSessionId) {
      this.coldCatalogs.delete(info.parentSessionId);
    }
  }
  invalidateSession(sessionId) {
    const id = normalizeNonEmpty(sessionId);
    if (!id) return;
    this.coldHeaders.delete(id);
    this.coldTitles.delete(id);
    this.coldSubagentInfo.delete(id);
    this.coldCatalogs.delete(id);
  }
  invalidateWorkspaces() {
    this.resolvedWorkspaceByPath.clear();
  }
  readHotTitle(session) {
    const projTitle = extractTitleValue(this.host.getSessionProjections?.()?.snapshot(session, ["title"]).values?.title);
    if (projTitle) return projTitle;
    const svcTitle = this.host.getSessionTitle?.()?.get(session)?.title;
    return normalizeNonEmpty(svcTitle);
  }
  readHotSubagentInfo(session) {
    const projections = this.host.getSessionProjections?.();
    const subagentVal = projections?.snapshot(session, ["subagent"]).values?.subagent;
    let label = normalizeNonEmpty(subagentVal?.label);
    let mode = normalizeSubagentMode(subagentVal?.mode);
    let name2;
    const parentId = normalizeNonEmpty(session.header.parentSession);
    if (parentId) {
      const parent = this.host.getSessions?.()?.get(parentId);
      if (parent) {
        const catalog = projections?.snapshot(parent, ["subagentCatalog"]).values?.subagentCatalog;
        const entry = catalog?.find((item) => item.id === session.id);
        if (entry) {
          name2 = normalizeNonEmpty(entry.name);
          if (!label) label = normalizeNonEmpty(entry.label);
          if (!mode) mode = normalizeSubagentMode(entry.mode);
        }
      } else {
        const cachedCat = this.coldCatalogs.get(parentId)?.get(session.id);
        if (cachedCat) {
          name2 = cachedCat.name;
          if (!label) label = cachedCat.label;
          if (!mode) mode = cachedCat.mode;
        }
      }
    }
    return { label, mode, name: name2 };
  }
  resolveWorkspaceSync(rootSessionId, cwd) {
    const registry = this.host.getWorkspaceRegistry?.();
    if (registry) {
      const workspaces = registry.list();
      const matched = workspaces.find((ws) => ws.sessionIds.includes(rootSessionId));
      if (matched) {
        return { workspaceId: matched.id, workspaceTitle: matched.title };
      }
      const normCwd = normalizeNonEmpty(cwd);
      if (normCwd) {
        const cachedByPath = this.resolvedWorkspaceByPath.get(normCwd);
        if (cachedByPath) {
          return { workspaceId: cachedByPath.workspaceId, workspaceTitle: cachedByPath.workspaceTitle };
        }
        const byPath = workspaces.find((ws) => ws.path === normCwd);
        if (byPath) {
          return { workspaceId: byPath.id, workspaceTitle: byPath.title };
        }
      }
    }
    const fallbackTitle = fallbackWorkspaceTitleFromCwd(cwd);
    return fallbackTitle ? { workspaceTitle: fallbackTitle } : {};
  }
  async resolveWorkspaceAsync(rootSessionId, cwd) {
    const sync = this.resolveWorkspaceSync(rootSessionId, cwd);
    if (sync.workspaceId) return sync;
    const registry = this.host.getWorkspaceRegistry?.();
    const normCwd = normalizeNonEmpty(cwd);
    if (registry?.resolveByPath && normCwd && !this.resolvedWorkspaceByPath.has(normCwd)) {
      const resolved = await registry.resolveByPath(normCwd).catch(() => void 0);
      if (resolved) {
        const entry = { workspaceId: resolved.id, workspaceTitle: resolved.title };
        this.resolvedWorkspaceByPath.set(normCwd, entry);
        return entry;
      }
      this.resolvedWorkspaceByPath.set(normCwd, null);
    }
    return sync;
  }
  isArchived(sessionId, rootSessionId) {
    const archived = this.host.getWorkspaceRegistry?.()?.archivedSessionIds;
    if (!archived || archived.length === 0) return false;
    return archived.includes(sessionId) || rootSessionId !== void 0 && archived.includes(rootSessionId);
  }
  traceHotRoot(session) {
    const sessions = this.host.getSessions?.();
    let currentId = session.id;
    let currentHeader = session.header;
    let cwd = normalizeNonEmpty(currentHeader.cwd);
    if (currentHeader.origin !== "subagent") {
      return { rootSessionId: session.id, ...cwd ? { cwd } : {} };
    }
    const visited = /* @__PURE__ */ new Set([session.id]);
    let steps = 0;
    while (currentHeader?.origin === "subagent" && steps < MAX_ANCESTOR_DEPTH) {
      steps += 1;
      const parentId = normalizeNonEmpty(currentHeader.parentSession);
      if (!parentId || visited.has(parentId)) break;
      visited.add(parentId);
      currentId = parentId;
      const parentHot = sessions?.get(parentId);
      const parentHeader = parentHot?.header ?? this.coldHeaders.get(parentId)?.header;
      if (!parentHeader) break;
      currentHeader = parentHeader;
      if (!cwd) cwd = normalizeNonEmpty(parentHeader.cwd);
    }
    return { rootSessionId: currentId, ...cwd ? { cwd } : {} };
  }
  resolveSync(sessionId) {
    const id = normalizeNonEmpty(sessionId);
    if (!id) return void 0;
    const session = this.host.getSessions?.()?.get(id);
    if (session) {
      const header2 = session.header;
      const origin2 = normalizeNonEmpty(header2.origin);
      const parentSessionId2 = normalizeNonEmpty(header2.parentSession);
      const { rootSessionId: rootSessionId2, cwd: cwd2 } = this.traceHotRoot(session);
      const sessionTitle2 = this.readHotTitle(session);
      const isSubagent = origin2 === "subagent";
      const subagentInfo = isSubagent || parentSessionId2 ? this.readHotSubagentInfo(session) : {};
      const workspace2 = this.resolveWorkspaceSync(rootSessionId2, cwd2);
      const archived2 = this.isArchived(id, rootSessionId2);
      const canOpen2 = !archived2 && subagentInfo.mode !== "external";
      if (sessionTitle2) this.coldTitles.set(id, sessionTitle2);
      this.coldHeaders.set(id, { header: header2, exists: true });
      if (subagentInfo.label !== void 0 || subagentInfo.mode !== void 0) {
        this.coldSubagentInfo.set(id, {
          ...subagentInfo.label !== void 0 ? { label: subagentInfo.label } : {},
          ...subagentInfo.mode !== void 0 ? { mode: subagentInfo.mode } : {}
        });
      }
      return {
        sessionId: id,
        ...parentSessionId2 ? { parentSessionId: parentSessionId2 } : {},
        rootSessionId: rootSessionId2,
        ...origin2 ? { sessionOrigin: origin2 } : {},
        ...typeof header2.delegationDepth === "number" ? { delegationDepth: header2.delegationDepth } : {},
        ...subagentInfo.name ? { subagentName: subagentInfo.name } : {},
        ...subagentInfo.label ? { subagentLabel: subagentInfo.label } : {},
        ...subagentInfo.mode ? { subagentMode: subagentInfo.mode } : {},
        ...sessionTitle2 ? { sessionTitle: sessionTitle2 } : {},
        ...workspace2.workspaceId ? { workspaceId: workspace2.workspaceId } : {},
        ...workspace2.workspaceTitle ? { workspaceTitle: workspace2.workspaceTitle } : {},
        ...cwd2 ? { cwd: cwd2 } : {},
        exists: true,
        archived: archived2,
        canOpen: canOpen2
      };
    }
    const cachedHeader = this.coldHeaders.get(id);
    if (!cachedHeader) return void 0;
    const header = cachedHeader.header;
    if (!header) {
      return {
        sessionId: id,
        exists: cachedHeader.exists,
        archived: this.isArchived(id),
        canOpen: false
      };
    }
    const origin = normalizeNonEmpty(header.origin);
    const parentSessionId = normalizeNonEmpty(header.parentSession);
    let rootSessionId = id;
    let cwd = normalizeNonEmpty(header.cwd);
    if (origin === "subagent") {
      const visited = /* @__PURE__ */ new Set([id]);
      let curHeader = header;
      let steps = 0;
      while (curHeader?.origin === "subagent" && steps < MAX_ANCESTOR_DEPTH) {
        steps += 1;
        const pId = normalizeNonEmpty(curHeader.parentSession);
        if (!pId || visited.has(pId)) break;
        visited.add(pId);
        rootSessionId = pId;
        const pHeader = this.host.getSessions?.()?.get(pId)?.header ?? this.coldHeaders.get(pId)?.header;
        if (!pHeader) break;
        curHeader = pHeader;
        if (!cwd) cwd = normalizeNonEmpty(pHeader.cwd);
      }
    }
    const sessionTitle = this.coldTitles.get(id);
    const subInfo = this.coldSubagentInfo.get(id);
    const catInfo = parentSessionId ? this.coldCatalogs.get(parentSessionId)?.get(id) : void 0;
    const subagentName = catInfo?.name;
    const subagentLabel = subInfo?.label ?? catInfo?.label;
    const subagentMode = subInfo?.mode ?? catInfo?.mode;
    const workspace = this.resolveWorkspaceSync(rootSessionId, cwd);
    const archived = this.isArchived(id, rootSessionId);
    const canOpen = cachedHeader.exists && !archived && subagentMode !== "external";
    return {
      sessionId: id,
      ...parentSessionId ? { parentSessionId } : {},
      rootSessionId,
      ...origin ? { sessionOrigin: origin } : {},
      ...typeof header.delegationDepth === "number" ? { delegationDepth: header.delegationDepth } : {},
      ...subagentName ? { subagentName } : {},
      ...subagentLabel ? { subagentLabel } : {},
      ...subagentMode ? { subagentMode } : {},
      ...sessionTitle ? { sessionTitle } : {},
      ...workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {},
      ...workspace.workspaceTitle ? { workspaceTitle: workspace.workspaceTitle } : {},
      ...cwd ? { cwd } : {},
      exists: cachedHeader.exists,
      archived,
      canOpen
    };
  }
  async resolveAsync(sessionId) {
    const id = normalizeNonEmpty(sessionId);
    if (!id) return void 0;
    const hot = this.host.getSessions?.()?.get(id);
    if (hot) {
      const syncMeta = this.resolveSync(id);
      if (!syncMeta) return void 0;
      if (syncMeta.sessionOrigin === "subagent" && syncMeta.parentSessionId) {
        const parentMeta = await this.resolveInternal(syncMeta.parentSessionId, /* @__PURE__ */ new Set([id]));
        const effectiveRoot = parentMeta?.rootSessionId ?? syncMeta.rootSessionId ?? id;
        const effectiveCwd = syncMeta.cwd ?? parentMeta?.cwd;
        const ws = await this.resolveWorkspaceAsync(effectiveRoot, effectiveCwd);
        const catalogEntry = this.coldCatalogs.get(syncMeta.parentSessionId)?.get(id);
        const subagentName = syncMeta.subagentName ?? catalogEntry?.name;
        const subagentLabel = syncMeta.subagentLabel ?? catalogEntry?.label;
        const subagentMode = syncMeta.subagentMode ?? catalogEntry?.mode;
        const archived = this.isArchived(id, effectiveRoot);
        return {
          ...syncMeta,
          rootSessionId: effectiveRoot,
          ...effectiveCwd ? { cwd: effectiveCwd } : {},
          ...subagentName ? { subagentName } : {},
          ...subagentLabel ? { subagentLabel } : {},
          ...subagentMode ? { subagentMode } : {},
          ...ws.workspaceId ? { workspaceId: ws.workspaceId } : {},
          ...ws.workspaceTitle ? { workspaceTitle: ws.workspaceTitle } : {},
          archived,
          canOpen: !archived && subagentMode !== "external"
        };
      }
      if (!syncMeta.workspaceId && syncMeta.cwd) {
        const ws = await this.resolveWorkspaceAsync(syncMeta.rootSessionId ?? id, syncMeta.cwd);
        return {
          ...syncMeta,
          ...ws.workspaceId ? { workspaceId: ws.workspaceId } : {},
          ...ws.workspaceTitle ? { workspaceTitle: ws.workspaceTitle } : {}
        };
      }
      return syncMeta;
    }
    return this.resolveInternal(id, /* @__PURE__ */ new Set());
  }
  async resolveInternal(id, visited) {
    if (visited.has(id) || visited.size >= MAX_ANCESTOR_DEPTH) return void 0;
    visited.add(id);
    const existingInflight = this.inflight.get(id);
    if (existingInflight) return existingInflight;
    const promise = this.resolveColdUncachedOrCached(id, visited).finally(() => {
      if (this.inflight.get(id) === promise) {
        this.inflight.delete(id);
      }
    });
    this.inflight.set(id, promise);
    return promise;
  }
  async ensureColdHeader(id) {
    const hot = this.host.getSessions?.()?.get(id);
    if (hot) {
      const entry = { header: hot.header, exists: true };
      this.coldHeaders.set(id, entry);
      return entry;
    }
    const cached = this.coldHeaders.get(id);
    if (cached !== void 0) return cached;
    const persistence = this.host.getSessionPersistence?.();
    if (persistence) {
      const snap = await persistence.stat(id).catch(() => void 0);
      const entry = snap ? { header: snap.header, exists: true } : { exists: false };
      this.coldHeaders.set(id, entry);
      return entry;
    }
    const query = this.host.getSessionQuery?.();
    if (query?.readTitleSnapshot) {
      const res = await query.readTitleSnapshot(id).catch(() => void 0);
      if (res?.header) {
        const entry = { header: res.header, exists: true };
        this.coldHeaders.set(id, entry);
        const title = normalizeNonEmpty(res.title?.title);
        if (title) this.coldTitles.set(id, title);
        return entry;
      }
    }
    return void 0;
  }
  async ensureColdTitle(id, header) {
    const hot = this.host.getSessions?.()?.get(id);
    if (hot) {
      const title2 = this.readHotTitle(hot);
      if (title2) this.coldTitles.set(id, title2);
      return title2;
    }
    if (this.coldTitles.has(id)) {
      return this.coldTitles.get(id);
    }
    let title;
    const projCache = this.host.getSessionProjectionCache?.();
    if (header && projCache) {
      title = extractTitleValue(projCache.cachedSnapshot(header, ["title"])?.values?.title) ?? extractTitleValue(projCache.cachedPredecessorTitle?.(header)?.values?.title);
    }
    if (!title) {
      const query = this.host.getSessionQuery?.();
      if (query?.readTitle) {
        const snap = await query.readTitle(id).catch(() => void 0);
        title = normalizeNonEmpty(snap?.title);
      }
    }
    this.coldTitles.set(id, title);
    return title;
  }
  async ensureColdSubagentInfo(id, header) {
    const cached = this.coldSubagentInfo.get(id);
    if (cached !== void 0) return cached;
    const projCache = this.host.getSessionProjectionCache?.();
    const cachedSubagent = projCache?.cachedSnapshot(header, ["subagent"])?.values?.subagent;
    if (cachedSubagent !== void 0) {
      const info = {
        ...normalizeNonEmpty(cachedSubagent?.label) ? { label: normalizeNonEmpty(cachedSubagent?.label) } : {},
        ...normalizeSubagentMode(cachedSubagent?.mode) ? { mode: normalizeSubagentMode(cachedSubagent?.mode) } : {}
      };
      this.coldSubagentInfo.set(id, info);
      return info;
    }
    const query = this.host.getSessionQuery?.();
    if (query?.observeSession) {
      const obs = await query.observeSession(id, { projectionMode: "all" }).catch(() => void 0);
      if (obs) {
        try {
          const val = obs.projections?.values?.subagent;
          const info = {
            ...normalizeNonEmpty(val?.label) ? { label: normalizeNonEmpty(val?.label) } : {},
            ...normalizeSubagentMode(val?.mode) ? { mode: normalizeSubagentMode(val?.mode) } : {}
          };
          this.coldSubagentInfo.set(id, info);
          return info;
        } finally {
          obs[Symbol.dispose]?.();
        }
      }
    }
    const empty = {};
    this.coldSubagentInfo.set(id, empty);
    return empty;
  }
  async ensureParentCatalog(parentId, parentHeader) {
    const hotParent = this.host.getSessions?.()?.get(parentId);
    if (hotParent) {
      const entries2 = this.host.getSessionProjections?.()?.snapshot(hotParent, ["subagentCatalog"]).values?.subagentCatalog;
      if (entries2) {
        const map2 = /* @__PURE__ */ new Map();
        for (const entry of entries2) {
          map2.set(entry.id, {
            ...normalizeNonEmpty(entry.name) ? { name: normalizeNonEmpty(entry.name) } : {},
            ...normalizeNonEmpty(entry.label) ? { label: normalizeNonEmpty(entry.label) } : {},
            ...normalizeSubagentMode(entry.mode) ? { mode: normalizeSubagentMode(entry.mode) } : {}
          });
        }
        return map2;
      }
    }
    const cached = this.coldCatalogs.get(parentId);
    if (cached !== void 0) return cached;
    const projCache = this.host.getSessionProjectionCache?.();
    const resolvedHeader = parentHeader ?? (await this.ensureColdHeader(parentId))?.header;
    let entries = resolvedHeader ? projCache?.cachedSnapshot(resolvedHeader, ["subagentCatalog"])?.values?.subagentCatalog : void 0;
    if (!entries) {
      const query = this.host.getSessionQuery?.();
      if (query?.observeSession) {
        const obs = await query.observeSession(parentId, { projectionMode: "all" }).catch(() => void 0);
        if (obs) {
          try {
            entries = obs.projections?.values?.subagentCatalog;
          } finally {
            obs[Symbol.dispose]?.();
          }
        }
      }
    }
    const map = /* @__PURE__ */ new Map();
    if (entries) {
      for (const entry of entries) {
        map.set(entry.id, {
          ...normalizeNonEmpty(entry.name) ? { name: normalizeNonEmpty(entry.name) } : {},
          ...normalizeNonEmpty(entry.label) ? { label: normalizeNonEmpty(entry.label) } : {},
          ...normalizeSubagentMode(entry.mode) ? { mode: normalizeSubagentMode(entry.mode) } : {}
        });
      }
    }
    this.coldCatalogs.set(parentId, map);
    return map;
  }
  async resolveColdUncachedOrCached(id, visited) {
    const headerRecord = await this.ensureColdHeader(id);
    if (!headerRecord) return void 0;
    if (!headerRecord.exists || !headerRecord.header) {
      return {
        sessionId: id,
        exists: false,
        archived: this.isArchived(id),
        canOpen: false
      };
    }
    const header = headerRecord.header;
    const origin = normalizeNonEmpty(header.origin);
    const parentSessionId = normalizeNonEmpty(header.parentSession);
    const isSubagent = origin === "subagent";
    const sessionTitle = await this.ensureColdTitle(id, header);
    let subagentName;
    let subagentLabel;
    let subagentMode;
    let rootSessionId = id;
    let cwd = normalizeNonEmpty(header.cwd);
    if (isSubagent || parentSessionId) {
      const desc = await this.ensureColdSubagentInfo(id, header);
      subagentLabel = desc.label;
      subagentMode = desc.mode;
      if (parentSessionId) {
        const parentMeta = await this.resolveInternal(parentSessionId, visited);
        const parentHeader = this.coldHeaders.get(parentSessionId)?.header;
        const catalog = await this.ensureParentCatalog(parentSessionId, parentHeader);
        const catEntry = catalog?.get(id);
        if (catEntry) {
          subagentName = catEntry.name;
          if (!subagentLabel) subagentLabel = catEntry.label;
          if (!subagentMode) subagentMode = catEntry.mode;
        }
        if (isSubagent) {
          rootSessionId = parentMeta?.rootSessionId ?? parentSessionId;
        }
        if (!cwd) cwd = parentMeta?.cwd;
      }
    }
    const workspace = await this.resolveWorkspaceAsync(rootSessionId, cwd);
    const archived = this.isArchived(id, rootSessionId);
    const canOpen = headerRecord.exists && !archived && subagentMode !== "external";
    return {
      sessionId: id,
      ...parentSessionId ? { parentSessionId } : {},
      rootSessionId,
      ...origin ? { sessionOrigin: origin } : {},
      ...typeof header.delegationDepth === "number" ? { delegationDepth: header.delegationDepth } : {},
      ...subagentName ? { subagentName } : {},
      ...subagentLabel ? { subagentLabel } : {},
      ...subagentMode ? { subagentMode } : {},
      ...sessionTitle ? { sessionTitle } : {},
      ...workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {},
      ...workspace.workspaceTitle ? { workspaceTitle: workspace.workspaceTitle } : {},
      ...cwd ? { cwd } : {},
      exists: true,
      archived,
      canOpen
    };
  }
  async resolveMany(sessionIds) {
    const unique = /* @__PURE__ */ new Set();
    for (const raw of sessionIds) {
      const id = normalizeNonEmpty(raw);
      if (id) unique.add(id);
    }
    const entries = await Promise.all(
      [...unique].map(async (id) => [id, await this.resolveAsync(id)])
    );
    const result = /* @__PURE__ */ new Map();
    for (const [id, meta] of entries) {
      if (meta) result.set(id, meta);
    }
    return result;
  }
};
function createSessionMetadataResolver(ctx) {
  const getService = (name2) => ctx.get(name2);
  const resolver = new SessionMetadataResolver({
    getSessions: () => getService("sessions"),
    getSessionTitle: () => getService("sessionTitle"),
    getSessionProjections: () => getService("sessionProjections"),
    getSessionProjectionCache: () => getService("sessionProjectionCache"),
    getSessionQuery: () => getService("sessionQuery"),
    getSessionPersistence: () => getService("sessionPersistence"),
    getWorkspaceRegistry: () => getService("workspaceRegistry")
  });
  const onEvent = ctx.on.bind(ctx);
  onEvent("session/event", (sessionArg, eventArg) => {
    const session = sessionArg;
    const event = eventArg;
    if (!session?.id || !event?.type) return;
    if (event.type === "session/title") {
      resolver.onSessionTitleUpdated(session.id, event.data?.title);
    } else if (event.type === "subagent/descriptor" || event.type === "subagent/catalog") {
      resolver.invalidateSession(session.id);
    }
  });
  onEvent("subagent/start", (infoArg) => {
    const info = infoArg;
    if (info) resolver.onSubagentStart(info);
  });
  onEvent("domain/changed", (changeArg) => {
    const change = changeArg;
    if (change?.domain === "workspace") {
      resolver.invalidateWorkspaces();
    }
  });
  return resolver;
}

// src/index.ts
var name = "opendesign-subscriptions";
var inject = ["llm"];
function apply(ctx, config) {
  const settingsNs = ctx.fiber.entry?.options.id ?? name;
  const getOptions = () => readPluginOptions(config);
  const toRef = (ref) => ref;
  const resolveSecret = async (ref) => {
    if (!ref.trim()) return void 0;
    try {
      return await resolveCredentialRef(ctx, toRef(ref.trim()));
    } catch {
      return void 0;
    }
  };
  const describeSecret = async (ref) => {
    const creds = ctx.get("credentials");
    if (creds && ref.trim()) {
      try {
        const info = await creds.describe(toRef(ref.trim()));
        return {
          configured: info.configured,
          ...info.masked ? { preview: info.masked } : {}
        };
      } catch {
      }
    }
    const val = await resolveSecret(ref);
    if (!val) return { configured: false };
    const preview = val.length <= 8 ? "\u2022\u2022\u2022\u2022" : `${val.slice(0, 4)}\u2026${val.slice(-4)}`;
    return { configured: true, preview };
  };
  const setSecret = async (ref, value) => {
    const creds = ctx.get("credentials");
    if (!creds) throw new Error("dsh credentials service is not available");
    await creds.set(toRef(ref.trim()), value);
  };
  const unsetSecret = async (ref) => {
    const creds = ctx.get("credentials");
    if (!creds) return;
    await creds.unset(toRef(ref.trim()));
  };
  const quotaManager = new QuotaManager({ resolveSecret });
  const router = new SubscriptionRouter({ quotaManager });
  const sessionMeta = createSessionMetadataResolver(ctx);
  const usageStore = new UsageStore({
    getOptions,
    getFallbackPricing: (modelId) => lookupFallbackPricing(modelId),
    resolveSessionMetadata: (sessionId) => sessionMeta.resolveAsync(sessionId),
    resolveSessionMetadataSync: (sessionId) => sessionMeta.resolveSync(sessionId),
    onLog: (level, message) => {
      if (level === "warn") ctx.logger.warn(`[opendesign] ${message}`);
      else ctx.logger.info(`[opendesign] ${message}`);
    }
  });
  void usageStore.load().catch((error) => {
    ctx.logger.warn("[opendesign] failed to load usage history", error);
  });
  const adapter = new OpenDesignLlmAdapter({
    getOptions,
    resolveSecret,
    quotaManager,
    router,
    usageStore,
    resolveSessionContext: (sessionId) => sessionMeta.resolveSync(sessionId),
    getAttachments: () => ctx.get("attachments"),
    mapHostPath: (hostPath) => {
      const fs = ctx.get("fs");
      return fs?.processPathFromHostPath?.(hostPath);
    },
    onLog: (level, message) => {
      if (level === "warn") ctx.logger.warn(`[opendesign] ${message}`);
      else ctx.logger.info(`[opendesign] ${message}`);
    },
    onModelsUpdated: () => ctx.emit("llm/models-updated", PROVIDER_ID)
  });
  ctx.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
  });
  const registration = ctx.llm.registerAdapter([PROVIDER_ID], adapter);
  let registeredRetryPolicy = adapter.providerRetryPolicy(PROVIDER_ID);
  ctx.llm.registerConfigurableProviders([
    {
      provider: PROVIDER_ID,
      displayName: getOptions().providerName || "OpenDesign",
      settingsNs,
      settingsPath: []
    }
  ]);
  ctx.inject(["connection"], (connCtx) => {
    connCtx.effect(
      () => registerHttpApi({
        ctx: connCtx,
        getOptions,
        quotaManager,
        router,
        adapter,
        usageStore,
        describeSecret,
        resolveSecret,
        setSecret,
        unsetSecret
      }),
      "opendesign-subscriptions: http-api"
    );
  });
  let pollTimer;
  const runQuotaRefresh = async () => {
    try {
      const opts = getOptions();
      await quotaManager.refreshAll(opts);
      await adapter.refreshModels().catch(() => void 0);
      await usageStore.syncAllBilling(opts, resolveSecret).catch(() => void 0);
    } catch (error) {
      ctx.logger.warn("[opendesign] periodic quota refresh failed", error);
    }
  };
  const schedulePolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    const intervalMs = Math.max(1e4, getOptions().quotaPollIntervalMs);
    pollTimer = setInterval(() => {
      if (ctx.get("credentials")) void runQuotaRefresh();
    }, intervalMs);
    pollTimer.unref?.();
  };
  ctx.inject(["credentials"], (credCtx) => {
    void runQuotaRefresh();
    credCtx.on("credentials/reference-updated", (ref) => {
      const subs = getOptions().subscriptions;
      if (subs.some((s) => s.apiKeyRef === ref || s.sessionTokenRef === ref)) {
        adapter.invalidateModelCache();
        void runQuotaRefresh();
      }
    });
  });
  ctx.effect(() => {
    schedulePolling();
    return () => {
      if (pollTimer) clearInterval(pollTimer);
    };
  }, "opendesign-subscriptions: quota-poller");
  ctx.on("loader/volatile-update", () => {
    const nextRetryPolicy = adapter.providerRetryPolicy(PROVIDER_ID);
    if (!sameRetryPolicy(nextRetryPolicy, registeredRetryPolicy)) {
      registration.replace([PROVIDER_ID]);
      registeredRetryPolicy = nextRetryPolicy;
    }
    adapter.invalidateModelCache();
    ctx.emit("llm/models-updated", PROVIDER_ID);
    void runQuotaRefresh();
  });
}
function sameRetryPolicy(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
export {
  CONFIG_EXPORT_FORMAT,
  CONFIG_EXPORT_VERSION,
  Config,
  DEFAULT_MAX_CONCURRENCY,
  DEFAULT_OPENDESIGN_MODELS,
  FALLBACK_MODEL_PRICING,
  OpenDesignLlmAdapter,
  PROVIDER_ID,
  QuotaManager,
  SessionMetadataResolver,
  SubscriptionRouter,
  UsageStore,
  apply,
  buildConfigExportBundle,
  calculateCost,
  computePrefixHash,
  createSessionMetadataResolver,
  fallbackWorkspaceTitleFromCwd,
  inject,
  isSubagentRequest,
  lookupFallbackPricing,
  name,
  parseConfigImportBundle,
  parseRemoteBillingUsagePayload,
  parseRemoteQuotaPayload,
  resolveSubscriptionMaxConcurrency,
  sessionRoutingKey
};
//# sourceMappingURL=index.js.map
