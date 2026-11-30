// src/index.ts
import { resolveCredentialRef } from "@deepseek-ai/dsh-credentials";

// src/config.ts
import z from "@deepseek-ai/schemastery";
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
  reasoningEfforts: z.array(z.string())
});
var SubscriptionConfigSchema = z.object({
  id: z.string().required(),
  name: z.string().default("OpenDesign Subscription"),
  enabled: z.boolean().default(true),
  apiKeyRef: z.string().required(),
  baseUrl: z.string(),
  protocol: ProtocolSchema,
  weight: z.number().min(0).max(1e4).default(100),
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
    contextWindow: 131072,
    maxTokens: 16384,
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
var Config = z.object({
  providerName: z.string().default("OpenDesign").volatile(),
  defaultBaseUrl: z.string().default("https://amr-link.open-design.ai/v1").volatile(),
  defaultProtocol: ProtocolSchema.default("openai-completions").volatile(),
  quotaApiBaseUrl: z.string().default("https://amr-api.open-design.ai").volatile(),
  cacheTtlMs: z.number().min(5e3).default(3e5).volatile(),
  cooldownBaseMs: z.number().min(1e3).default(6e4).volatile(),
  cooldownMaxMs: z.number().min(5e3).default(9e5).volatile(),
  quotaPollIntervalMs: z.number().min(1e4).default(12e4).volatile(),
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
function resolveProtocolForRequest(sub, modelId, options) {
  const subModel = sub.models?.find((m) => m.id === modelId);
  if (subModel?.protocol) return subModel.protocol;
  if (sub.protocol) return sub.protocol;
  const globalModel = options.defaultModels.find((m) => m.id === modelId);
  if (globalModel?.protocol) return globalModel.protocol;
  return options.defaultProtocol;
}

// src/quota.ts
function clampRatio(value) {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0, Math.min(1, value));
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
  constructor(options) {
    this.resolveSecret = options.resolveSecret;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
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
        const res = await this.fetchImpl(sub.quotaUrl.trim(), { headers, signal });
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
        this.fetchImpl(`${apiBase}/api/v1/workspaces/${wsId}/wallet/balance`, { headers, signal }),
        this.fetchImpl(`${apiBase}/api/v1/workspaces/${wsId}/billing/preflight`, { headers, signal }).catch(() => void 0)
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
      const snap = {
        subscriptionId: sub.id,
        status: "error",
        remainingRatio: previous?.remainingRatio ?? 1,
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
  return hash.digest("hex").slice(0, 24);
}
function sessionRoutingKey(options, prefixHash) {
  const scope = options.sessionId ? `s:${options.sessionId}` : `p:${prefixHash}`;
  return `${scope}::${options.model}`;
}
var SubscriptionRouter = class {
  quotaManager;
  now;
  random;
  affinity = /* @__PURE__ */ new Map();
  stats = /* @__PURE__ */ new Map();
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
  pruneExpiredAffinity(now) {
    for (const [key, entry] of this.affinity) {
      if (entry.expiresAt <= now) this.affinity.delete(key);
    }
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
      return {
        subscription: sub,
        quota,
        effectiveWeight,
        inCooldown,
        cooldownRemainingMs
      };
    });
  }
  selectSubscription(request, options, excludeIds) {
    const now = this.now();
    this.pruneExpiredAffinity(now);
    const prefixHash = computePrefixHash(request);
    const sessionKey = sessionRoutingKey(request, prefixHash);
    const candidates = this.evaluateCandidates(options, excludeIds);
    if (candidates.length === 0) return void 0;
    const pinned = this.affinity.get(sessionKey);
    if (pinned && pinned.expiresAt > now && pinned.prefixHash === prefixHash && !excludeIds?.has(pinned.subscriptionId)) {
      const pinnedCandidate = candidates.find((c) => c.subscription.id === pinned.subscriptionId);
      if (pinnedCandidate && !pinnedCandidate.inCooldown && pinnedCandidate.effectiveWeight > 0) {
        return {
          subscription: pinnedCandidate.subscription,
          reason: "cache-hit",
          sessionKey,
          prefixHash,
          effectiveWeight: pinnedCandidate.effectiveWeight
        };
      }
    }
    const weighted = candidates.filter((c) => c.effectiveWeight > 0);
    if (weighted.length > 0) {
      const totalWeight = weighted.reduce((sum, item) => sum + item.effectiveWeight, 0);
      let threshold = this.random() * totalWeight;
      let chosen = weighted[weighted.length - 1];
      for (const candidate of weighted) {
        threshold -= candidate.effectiveWeight;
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
  }
  recordFailure(subscriptionId, message, options, retryAfterMs, status) {
    const now = this.now();
    const stat = this.getStats(subscriptionId);
    stat.failures += 1;
    stat.consecutiveFailures += 1;
    stat.lastError = message;
    const exponential = options.cooldownBaseMs * Math.pow(2, Math.min(4, stat.consecutiveFailures - 1));
    const baseCooldown = retryAfterMs !== void 0 && retryAfterMs > 0 ? retryAfterMs : status === 401 || status === 403 ? options.cooldownMaxMs : exponential;
    const duration = Math.min(options.cooldownMaxMs, Math.max(1e3, baseCooldown));
    stat.cooldownUntil = now + duration;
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
import {
  LlmAdapter,
  LlmError as LlmError5
} from "@deepseek-ai/dsh-llm";

// src/protocols/discovery.ts
import { attributionHeaders } from "@deepseek-ai/dsh-llm";
var PROVIDER_ID = "opendesign";
var DEFAULT_REASONING_EFFORTS = ["off", "low", "medium", "high", "max"];
function toLlmModelInfo(entry) {
  return {
    provider: PROVIDER_ID,
    id: entry.id,
    name: entry.name ?? entry.id,
    inputModalities: entry.supportsImages ? ["text", "image"] : ["text"]
  };
}
async function fetchSubscriptionModels(sub, options, resolveSecret, fetchImpl = fetch, signal) {
  const apiKey = await resolveSecret(sub.apiKeyRef);
  if (!apiKey) return [];
  const baseUrl = resolveSubscriptionBaseUrl(sub, options);
  const headers = {
    ...attributionHeaders(),
    accept: "application/json",
    authorization: `Bearer ${apiKey}`,
    "x-api-key": apiKey
  };
  try {
    const res = await fetchImpl(`${baseUrl}/models`, { headers, signal });
    if (!res.ok) return [];
    const payload = await res.json();
    if (!Array.isArray(payload.data)) return [];
    return payload.data.filter((item) => {
      if (typeof item.id !== "string" || item.id.trim() === "") return false;
      if (item.enabled === false) return false;
      const outs = item.architecture?.output_modalities;
      if (Array.isArray(outs) && outs.length > 0 && !outs.includes("text")) return false;
      return true;
    }).map((item) => {
      const contextWindow = item.metadata?.context_limit ?? item.metadata?.context_budget ?? item.context_length;
      const maxTokens = item.metadata?.output_budget ?? item.max_tokens;
      const inputs = item.architecture?.input_modalities;
      const supportsImages = Array.isArray(inputs) && inputs.includes("image");
      return {
        id: item.id.trim(),
        name: item.display_name ?? item.name ?? item.id.trim(),
        ...typeof contextWindow === "number" ? { contextWindow } : {},
        ...typeof maxTokens === "number" ? { maxTokens } : {},
        supportsImages,
        reasoningEfforts: [...DEFAULT_REASONING_EFFORTS]
      };
    });
  } catch {
    return [];
  }
}
async function discoverUnifiedModels(options, resolveSecret, fetchImpl = fetch, signal) {
  const merged = /* @__PURE__ */ new Map();
  const upsert = (entry) => {
    const existing = merged.get(entry.id);
    if (!existing) {
      merged.set(entry.id, { ...entry });
    } else {
      merged.set(entry.id, {
        ...existing,
        ...entry,
        name: entry.name ?? existing.name,
        protocol: entry.protocol ?? existing.protocol,
        contextWindow: entry.contextWindow ?? existing.contextWindow,
        maxTokens: entry.maxTokens ?? existing.maxTokens,
        supportsImages: entry.supportsImages ?? existing.supportsImages,
        reasoningEfforts: entry.reasoningEfforts ?? existing.reasoningEfforts
      });
    }
  };
  const enabledSubs = options.subscriptions.filter((s) => s.enabled);
  const remoteResults = await Promise.all(
    enabledSubs.map((sub) => fetchSubscriptionModels(sub, options, resolveSecret, fetchImpl, signal))
  );
  for (const list of remoteResults) {
    for (const item of list) upsert(item);
  }
  for (const sub of enabledSubs) {
    for (const item of sub.models ?? []) upsert(item);
  }
  for (const item of options.defaultModels) upsert(item);
  const models = [...merged.values()].map(toLlmModelInfo);
  return { models, metadataById: merged };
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

// src/protocols/openai-completions.ts
function projectMessages(options) {
  const out = [];
  if (options.system?.trim()) {
    out.push({ role: "system", content: options.system });
  }
  for (const msg of options.messages) {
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
          else if (block.type === "image") parts.push({ type: "text", text: `[image: ${block.attachment.attachmentId}]` });
        }
        out.push({ role: "user", content: parts });
      }
      continue;
    }
    if (msg.role === "assistant") {
      const texts = [];
      const toolCalls = [];
      for (const block of msg.content) {
        if (block.type === "text") texts.push(block.text);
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
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      out.push(entry);
      continue;
    }
    if (msg.role === "tool") {
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      out.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        content: text
      });
    }
  }
  return out;
}
async function* streamOpenAiCompletions(ctx) {
  const fetchFn = ctx.fetchImpl ?? fetch;
  const endpoint = `${ctx.baseUrl}/chat/completions`;
  const body = {
    model: ctx.model,
    messages: projectMessages(ctx.options),
    stream: true,
    stream_options: { include_usage: true }
  };
  if (ctx.options.maxTokens !== void 0) body.max_tokens = ctx.options.maxTokens;
  if (ctx.options.temperature !== void 0) body.temperature = ctx.options.temperature;
  if (ctx.options.stop && ctx.options.stop.length > 0) body.stop = ctx.options.stop;
  if (ctx.options.reasoningEffort && ctx.options.reasoningEffort !== "off") {
    body.reasoning_effort = ctx.options.reasoningEffort;
  }
  if (ctx.options.tools && ctx.options.tools.length > 0) {
    body.tools = ctx.options.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters
      }
    }));
  }
  const res = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      ...attributionHeaders2(),
      "content-type": "application/json",
      authorization: `Bearer ${ctx.apiKey}`
    },
    body: JSON.stringify(body),
    signal: ctx.options.signal
  });
  ctx.onHeaders?.(res.headers);
  if (!res.ok) await throwHttpLlmError(res, "OpenDesign (openai-completions)");
  if (!res.body) throw new LlmError2("Empty response body from OpenDesign", "PROVIDER_ERROR");
  let nextIndex = 0;
  let textIndex;
  let textAcc = "";
  let reasoningIndex;
  let reasoningAcc = "";
  const toolCalls = /* @__PURE__ */ new Map();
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
      const promptTokens = parsed.usage.prompt_tokens ?? 0;
      const cached = parsed.usage.prompt_tokens_details?.cached_tokens ?? 0;
      const uncachedInput = Math.max(0, promptTokens - cached);
      const outputTokens = parsed.usage.completion_tokens ?? 0;
      const reasoningTokens = parsed.usage.completion_tokens_details?.reasoning_tokens;
      usage = {
        inputTokens: uncachedInput,
        outputTokens,
        ...parsed.usage.total_tokens !== void 0 ? { totalTokens: parsed.usage.total_tokens } : {},
        ...cached > 0 ? { cacheReadTokens: cached } : {},
        ...reasoningTokens !== void 0 ? { reasoningTokens } : {}
      };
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
        yield { type: "block-start", index: textIndex, blockType: "text" };
      }
      textAcc += delta.content;
      yield { type: "text-delta", index: textIndex, text: delta.content };
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tcDelta of delta.tool_calls) {
        const slot = tcDelta.index ?? 0;
        let entry = toolCalls.get(slot);
        if (!entry) {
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
  if (usage) yield { type: "usage", usage };
  yield { type: "finish", reason: { kind: finishReason } };
}

// src/protocols/openai-responses.ts
import {
  attributionHeaders as attributionHeaders3,
  LlmError as LlmError3
} from "@deepseek-ai/dsh-llm";
function projectResponsesInput(options) {
  const input = [];
  for (const msg of options.messages) {
    if (msg.role === "system") continue;
    if (msg.role === "developer" || msg.role === "user") {
      const text = msg.content.map((b) => {
        if (b.type === "text") return b.text;
        if (b.type === "file") return `[file: ${b.attachment.name}]`;
        if (b.type === "image") return `[image: ${b.attachment.attachmentId}]`;
        return "";
      }).filter(Boolean).join("\n");
      input.push({ role: msg.role, content: text });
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
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      input.push({
        type: "function_call_output",
        call_id: msg.toolCallId,
        output: text
      });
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
    input: projectResponsesInput(ctx.options),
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
function projectAnthropicMessages(options) {
  const out = [];
  for (const msg of options.messages) {
    if (msg.role === "system") continue;
    if (msg.role === "user" || msg.role === "developer") {
      const blocks = [];
      for (const b of msg.content) {
        if (b.type === "text") blocks.push({ type: "text", text: b.text });
        else if (b.type === "file") blocks.push({ type: "text", text: `[file: ${b.attachment.name}]` });
        else if (b.type === "image") blocks.push({ type: "text", text: `[image: ${b.attachment.attachmentId}]` });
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
        else if (b.type === "tool-call") {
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
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      const block = {
        type: "tool_result",
        tool_use_id: msg.toolCallId,
        content: text,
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
    messages: projectAnthropicMessages(ctx.options),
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

// src/adapter.ts
var CATALOG_CACHE_TTL_MS = 6e4;
var OpenDesignLlmAdapter = class extends LlmAdapter {
  deps;
  cachedModels = [];
  cachedMeta = /* @__PURE__ */ new Map();
  cacheFetchedAt = 0;
  inflightDiscovery;
  constructor(deps) {
    super();
    this.deps = deps;
  }
  invalidateModelCache() {
    this.cacheFetchedAt = 0;
  }
  providerInfo(provider) {
    const options = this.deps.getOptions();
    return {
      id: provider,
      name: provider === PROVIDER_ID ? options.providerName || "OpenDesign" : provider
    };
  }
  async ensureCatalog(signal, force = false) {
    const now = Date.now();
    if (!force && this.cacheFetchedAt > 0 && now - this.cacheFetchedAt < CATALOG_CACHE_TTL_MS) {
      return;
    }
    if (!this.inflightDiscovery) {
      this.inflightDiscovery = (async () => {
        try {
          const { models, metadataById } = await discoverUnifiedModels(
            this.deps.getOptions(),
            this.deps.resolveSecret,
            this.deps.fetchImpl,
            signal
          );
          this.cachedModels = models;
          this.cachedMeta = metadataById;
          this.cacheFetchedAt = Date.now();
        } finally {
          this.inflightDiscovery = void 0;
        }
      })();
    }
    await this.inflightDiscovery;
  }
  async listModels(provider) {
    if (provider !== PROVIDER_ID) return [];
    await this.ensureCatalog();
    return this.cachedModels;
  }
  async refreshModels(signal) {
    await this.ensureCatalog(signal, true);
    return this.cachedModels;
  }
  async resolveModel(provider, model, signal) {
    await this.ensureCatalog(signal);
    const options = this.deps.getOptions();
    const meta = this.cachedMeta.get(model) ?? options.defaultModels.find((m) => m.id === model) ?? options.subscriptions.flatMap((s) => s.models ?? []).find((m) => m.id === model);
    const efforts = meta?.reasoningEfforts ?? DEFAULT_REASONING_EFFORTS;
    const effortLabels = {
      off: "Off",
      low: "Low",
      medium: "Medium",
      high: "High",
      max: "Max"
    };
    const defaultEffort = efforts.includes("high") ? "high" : efforts.length > 0 ? efforts[0] : void 0;
    const resolved = {
      provider,
      id: model,
      name: meta?.name ?? model,
      ...meta?.contextWindow !== void 0 ? { context: { contextWindow: meta.contextWindow } } : {},
      ...meta?.maxTokens !== void 0 ? { defaultMaxTokens: meta.maxTokens } : {},
      ...meta?.supportsImages ? { inputModalities: ["text", "image"] } : { inputModalities: ["text"] },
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
  streamProtocol(protocol, baseUrl, apiKey, options, subscriptionId) {
    const ctx = {
      baseUrl,
      apiKey,
      model: options.model,
      options,
      fetchImpl: this.deps.fetchImpl,
      onHeaders: (headers) => {
        this.deps.quotaManager.observeResponseHeaders(subscriptionId, headers);
        const retryMs = parseRetryAfterMs(headers);
        if (retryMs !== void 0) {
          this.deps.onLog?.("info", `Observed Retry-After=${retryMs}ms on ${subscriptionId}`);
        }
      }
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
  async *stream(options) {
    const pluginOptions = this.deps.getOptions();
    const enabledCount = pluginOptions.subscriptions.filter((s) => s.enabled).length;
    if (enabledCount === 0) {
      throw new LlmError5(
        "No enabled OpenDesign subscriptions configured. Open Settings -> OpenDesign (or Plugins -> OpenDesign) to add an API key subscription.",
        "MISSING_CREDENTIAL"
      );
    }
    const excluded = /* @__PURE__ */ new Set();
    let lastError;
    for (let attempt = 0; attempt < enabledCount; attempt += 1) {
      if (options.signal?.aborted) {
        throw new LlmError5("Request aborted", "ABORTED");
      }
      const selection = this.deps.router.selectSubscription(options, pluginOptions, excluded);
      if (!selection) break;
      const { subscription, sessionKey, prefixHash, reason } = selection;
      excluded.add(subscription.id);
      this.deps.router.recordAttempt(subscription.id);
      const apiKey = await this.deps.resolveSecret(subscription.apiKeyRef);
      if (!apiKey) {
        this.deps.router.recordFailure(
          subscription.id,
          `Missing credential "${subscription.apiKeyRef}"`,
          pluginOptions,
          void 0,
          401
        );
        lastError = new LlmError5(
          `Missing API key for OpenDesign subscription "${subscription.name}" (ref: ${subscription.apiKeyRef})`,
          "MISSING_CREDENTIAL"
        );
        continue;
      }
      const baseUrl = resolveSubscriptionBaseUrl(subscription, pluginOptions);
      const protocol = resolveProtocolForRequest(subscription, options.model, pluginOptions);
      this.deps.onLog?.(
        "info",
        `Routing model=${options.model} via sub=${subscription.id} (${reason}, protocol=${protocol})`
      );
      let emittedOutput = false;
      let observedUsage;
      let finishedOk = false;
      try {
        for await (const chunk of this.streamProtocol(protocol, baseUrl, apiKey, options, subscription.id)) {
          if (chunk.type === "usage") {
            observedUsage = chunk.usage;
          } else if (chunk.type === "finish") {
            if (chunk.reason.kind === "error" || chunk.reason.kind === "aborted") {
              throw LlmError5.fromFailure(chunk.reason.failure);
            }
            finishedOk = true;
          } else {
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
        }
        return;
      } catch (error) {
        lastError = error;
        const retryAfterMs = error instanceof LlmError5 ? error.failure.providerRetryAfterMs : void 0;
        const status = error instanceof LlmError5 ? error.failure.status : void 0;
        const message = error instanceof Error ? error.message : String(error);
        this.deps.router.recordFailure(subscription.id, message, pluginOptions, retryAfterMs, status);
        if (!emittedOutput && isRetryableFailoverError(error) && attempt + 1 < enabledCount) {
          this.deps.onLog?.(
            "warn",
            `Failover from subscription=${subscription.id} after error (${message}); trying next weighted subscription`
          );
          continue;
        }
        throw error;
      }
    }
    if (lastError instanceof Error) throw lastError;
    throw new LlmError5("All OpenDesign subscriptions failed", "PROVIDER_ERROR");
  }
};

// src/http-api.ts
import { attributionHeaders as attributionHeaders5 } from "@deepseek-ai/dsh-llm";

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
async function discoverWorkspaces(apiBase, sessionToken, fetchImpl = fetch, signal) {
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
    subscriptions
  };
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
        const modelsRes = await fetch(`${baseUrl}/models`, {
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
    })
  ];
  return () => {
    for (const dispose of disposers) void dispose();
  };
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
  const adapter = new OpenDesignLlmAdapter({
    getOptions,
    resolveSecret,
    quotaManager,
    router,
    onLog: (level, message) => {
      if (level === "warn") ctx.logger.warn(`[opendesign] ${message}`);
      else ctx.logger.info(`[opendesign] ${message}`);
    }
  });
  ctx.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
  });
  ctx.llm.registerAdapter([PROVIDER_ID], adapter);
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
      await quotaManager.refreshAll(getOptions());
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
    adapter.invalidateModelCache();
    ctx.emit("llm/models-updated", PROVIDER_ID);
    void runQuotaRefresh();
  });
}
export {
  Config,
  DEFAULT_OPENDESIGN_MODELS,
  OpenDesignLlmAdapter,
  PROVIDER_ID,
  QuotaManager,
  SubscriptionRouter,
  apply,
  computePrefixHash,
  inject,
  name,
  parseRemoteQuotaPayload,
  sessionRoutingKey
};
//# sourceMappingURL=index.js.map
