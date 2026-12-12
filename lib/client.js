window.__ModuleLoader__.load({id:"dsh-opendesign-subscription-manager",factory:require=>{var module={exports:{}};var exports=module.exports;"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.ts
var index_exports = {};
__export(index_exports, {
  NS: () => NS,
  PACKAGE_NAME: () => PACKAGE_NAME,
  PANEL_ID: () => PANEL_ID,
  SETTINGS_NS: () => SETTINGS_NS,
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// src/client/OpenDesignSettingsPanel.tsx
var import_react2 = require("react");

// src/client/OpenDesignUsageTab.tsx
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var cardStyle = {
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))",
  borderRadius: "10px",
  padding: "12px 14px",
  background: "var(--dsw-color-bg-secondary, rgba(128, 128, 128, 0.05))"
};
var inputStyle = {
  padding: "5px 8px",
  borderRadius: "6px",
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))",
  background: "var(--dsw-color-bg-primary, transparent)",
  color: "inherit",
  fontSize: "12px"
};
var btnStyle = {
  padding: "5px 10px",
  borderRadius: "6px",
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))",
  background: "var(--dsw-color-bg-tertiary, rgba(128, 128, 128, 0.12))",
  color: "inherit",
  cursor: "pointer",
  fontSize: "12px",
  fontWeight: 500
};
var thStyle = {
  textAlign: "left",
  padding: "8px 8px",
  fontSize: "11px",
  opacity: 0.72,
  borderBottom: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))",
  whiteSpace: "nowrap"
};
var tdStyle = {
  padding: "8px 8px",
  fontSize: "12px",
  borderBottom: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.12))",
  verticalAlign: "top"
};
function fmtNum(n) {
  return n.toLocaleString();
}
function fmtUsd(n) {
  if (n === 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}
function fmtTime(ts) {
  return new Date(ts).toLocaleString(void 0, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}
function fmtPct(ratio) {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}
function fmtCostAmount(cost) {
  if (cost.source === "unknown") return "\u2014";
  return fmtUsd(cost.total);
}
function fmtQuotaRatio(snap) {
  if (snap.status !== "ok") return void 0;
  return fmtPct(snap.remainingRatio);
}
function shortSessionId(id) {
  if (!id) return "";
  if (id.length <= 22) return id;
  return `${id.slice(0, 14)}\u2026${id.slice(-6)}`;
}
var badgeStyle = {
  display: "inline-block",
  padding: "1px 6px",
  borderRadius: "4px",
  fontSize: "10px",
  fontWeight: 500,
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.3))",
  background: "var(--dsw-color-bg-tertiary, rgba(128, 128, 128, 0.1))",
  whiteSpace: "nowrap"
};
var jumpBtnStyle = {
  padding: "1px 7px",
  borderRadius: "4px",
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))",
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
  fontSize: "10px",
  fontWeight: 500,
  whiteSpace: "nowrap"
};
function buildFilterParams(args) {
  const sp = new URLSearchParams();
  const now = Date.now();
  if (args.range === "24h") sp.set("from", String(now - 864e5));
  else if (args.range === "7d") sp.set("from", String(now - 7 * 864e5));
  else if (args.range === "30d") sp.set("from", String(now - 30 * 864e5));
  if (args.subscriptionId) sp.set("subscriptionId", args.subscriptionId);
  if (args.model) sp.set("model", args.model);
  if (args.status) sp.set("status", args.status);
  if (args.search.trim()) sp.set("search", args.search.trim());
  if (!args.includeUnassigned) sp.set("includeUnassigned", "false");
  return sp;
}
function OpenDesignUsageTab(props) {
  const { t, subscriptions, models, onOpenSession } = props;
  const [range, setRange] = (0, import_react.useState)("7d");
  const [subscriptionId, setSubscriptionId] = (0, import_react.useState)("");
  const [model, setModel] = (0, import_react.useState)("");
  const [statusFilter, setStatusFilter] = (0, import_react.useState)("");
  const [search, setSearch] = (0, import_react.useState)("");
  const [includeUnassigned, setIncludeUnassigned] = (0, import_react.useState)(true);
  const [subView, setSubView] = (0, import_react.useState)("session");
  const [overview, setOverview] = (0, import_react.useState)(null);
  const [loading, setLoading] = (0, import_react.useState)(false);
  const [syncing, setSyncing] = (0, import_react.useState)(false);
  const [notice, setNotice] = (0, import_react.useState)(null);
  const [confirmClear, setConfirmClear] = (0, import_react.useState)(false);
  const [expandedSession, setExpandedSession] = (0, import_react.useState)(null);
  const [expandedNode, setExpandedNode] = (0, import_react.useState)(null);
  const [sessionRecords, setSessionRecords] = (0, import_react.useState)({});
  const [loadingSession, setLoadingSession] = (0, import_react.useState)(null);
  const loadUsage = (0, import_react.useCallback)(async () => {
    setLoading(true);
    try {
      const sp = buildFilterParams({
        range,
        subscriptionId,
        model,
        status: statusFilter,
        search,
        includeUnassigned
      });
      const res = await fetch(`api/opendesign.usage?${sp.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setOverview(data);
        setSessionRecords({});
      }
    } catch {
    } finally {
      setLoading(false);
    }
  }, [range, subscriptionId, model, statusFilter, search, includeUnassigned]);
  (0, import_react.useEffect)(() => {
    void loadUsage();
  }, [loadUsage]);
  const handleSyncBilling = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await fetch("api/opendesign.usage.sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "err", text: data.error ?? `HTTP ${res.status}` });
      } else {
        const errSuffix = data.errors && data.errors.length > 0 ? ` (${data.errors.join("; ")})` : "";
        setNotice({
          kind: data.errors?.length ? "err" : "ok",
          text: `${t("usageSyncDone")}: ${data.fetchedEntries ?? 0} entries, ${data.matchedRecords ?? 0} matched, ${data.learnedModels ?? 0} models priced${errSuffix}`
        });
        await loadUsage();
        setSessionRecords({});
      }
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setSyncing(false);
    }
  };
  const handleClear = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 4e3);
      return;
    }
    setConfirmClear(false);
    const res = await fetch("api/opendesign.usage.clear", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    if (res.ok) {
      setExpandedSession(null);
      setExpandedNode(null);
      setSessionRecords({});
      await loadUsage();
    }
  };
  const fetchNodeRecords = async (cacheKey, query) => {
    if (sessionRecords[cacheKey]) return;
    setLoadingSession(cacheKey);
    try {
      const sp = buildFilterParams({
        range,
        subscriptionId,
        model,
        status: statusFilter,
        search,
        includeUnassigned: true
      });
      if (query.sessionGroup) sp.set("sessionGroup", query.sessionGroup);
      if (query.sessionId) sp.set("sessionId", query.sessionId);
      if (query.includeChildren !== void 0) sp.set("includeChildren", String(query.includeChildren));
      const res = await fetch(`api/opendesign.usage.session?${sp.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setSessionRecords((prev) => ({ ...prev, [cacheKey]: data.records ?? [] }));
      }
    } finally {
      setLoadingSession(null);
    }
  };
  const toggleSession = async (s) => {
    if (expandedSession === s.sessionGroup) {
      setExpandedSession(null);
      setExpandedNode(null);
      return;
    }
    setExpandedSession(s.sessionGroup);
    setExpandedNode(null);
    const hasChildren = (s.children?.length ?? 0) > 0;
    if (hasChildren) return;
    const cacheKey = `group:${s.sessionGroup}`;
    await fetchNodeRecords(cacheKey, {
      sessionGroup: s.sessionGroup,
      includeChildren: false
    });
  };
  const toggleChildNode = async (cacheKey, query) => {
    if (expandedNode === cacheKey) {
      setExpandedNode(null);
      return;
    }
    setExpandedNode(cacheKey);
    await fetchNodeRecords(cacheKey, query);
  };
  const triggerExport = (format) => {
    const sp = buildFilterParams({
      range,
      subscriptionId,
      model,
      status: statusFilter,
      search,
      includeUnassigned
    });
    sp.set("format", format);
    const a = document.createElement("a");
    a.href = `api/opendesign.usage.export?${sp.toString()}`;
    a.download = `opendesign-usage.${format}`;
    a.click();
  };
  const totals = overview?.totals;
  const successRate = totals && totals.requests > 0 ? totals.successes / totals.requests : 0;
  const costBadgeLabel = (source) => {
    if (source === "reconciled") return t("usageReconciledLabel");
    if (source === "actual") return t("usageActualLabel");
    if (source === "estimated") return t("usageEstimatedLabel");
    return t("usageUnknownCostHint");
  };
  const quotaStatusLabel = (status) => {
    if (status === "ok") return t("usageQuotaStatusOk");
    if (status === "error") return t("usageQuotaStatusError");
    if (status === "auth_error") return t("usageQuotaStatusAuthError");
    if (status === "unconfigured") return t("usageQuotaStatusUnconfigured");
    return t("usageQuotaUnavailable");
  };
  const renderCallDetailsTable = (cacheKey) => {
    if (loadingSession === cacheKey) {
      return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "12px", opacity: 0.7 }, children: "Loading\u2026" });
    }
    const calls = sessionRecords[cacheKey];
    if (!calls || calls.length === 0) {
      return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "12px", opacity: 0.7 }, children: t("usageEmpty") });
    }
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallTime") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallModel") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallSub") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallStatus") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallTokens") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallCost") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCallQuota") })
      ] }) }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: calls.map((c) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtTime(c.timestamp) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: c.model }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.7 }, children: [
            c.reasoningEffort ?? "default",
            " \xB7 ",
            c.protocol
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: c.subscriptionName }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.7 }, children: [
            c.routingReason,
            c.isFailover ? ` \xB7 ${t("usageFailoverBadge")} #${c.attempt}` : ""
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { color: c.status === "success" ? "#22c55e" : "#ef4444" }, children: [
            c.status,
            c.httpStatus ? ` (${c.httpStatus})` : ""
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.7 }, children: [
            c.durationMs,
            "ms",
            c.ttftMs !== void 0 ? ` / TTFT ${c.ttftMs}ms` : ""
          ] }),
          c.error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "10px", color: "#ef4444", maxWidth: "220px", wordBreak: "break-word" }, children: c.error })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
            "in ",
            fmtNum(c.usage.inputTokens),
            " \xB7 read ",
            fmtNum(c.usage.cacheReadTokens)
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.75 }, children: [
            "write ",
            fmtNum(c.usage.cacheWriteTokens),
            " \xB7 out ",
            fmtNum(c.usage.outputTokens),
            c.usage.reasoningTokens > 0 ? ` \xB7 reason ${fmtNum(c.usage.reasoningTokens)}` : ""
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
            fmtCostAmount(c.cost),
            " ",
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { fontSize: "10px", opacity: 0.7 }, children: [
              "(",
              costBadgeLabel(c.cost.source),
              ")"
            ] })
          ] }),
          c.cost.planContributionUsd !== void 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.75 }, children: [
            c.cost.usageType ?? "plan",
            ": ",
            fmtUsd(c.cost.planContributionUsd)
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
            fmtQuotaRatio(c.quotaAtCall) ?? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { opacity: 0.7 }, children: quotaStatusLabel(c.quotaAtCall.status) }),
            fmtQuotaRatio(c.quotaAtCall) && c.quotaAtCall.windowLabel ? ` (${c.quotaAtCall.windowLabel})` : ""
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.7 }, children: [
            c.quotaAtCall.planTier ? `${c.quotaAtCall.planTier} \xB7 ` : "",
            c.quotaAtCall.balanceUsd !== void 0 ? fmtUsd(c.quotaAtCall.balanceUsd) : quotaStatusLabel(c.quotaAtCall.status)
          ] })
        ] })
      ] }, c.id)) })
    ] });
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "12px" }, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))", gap: "10px" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "11px", opacity: 0.72 }, children: t("usageTotalCost") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "18px", fontWeight: 700, marginTop: "4px" }, children: fmtUsd(totals?.totalCost ?? 0) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "11px", opacity: 0.75, marginTop: "4px" }, children: [
          t("usageWalletDebit"),
          ": ",
          fmtUsd(totals?.walletChargedUsd ?? 0),
          " \xB7 ",
          t("usagePlanDeducted"),
          ": ",
          fmtUsd(totals?.planContributionUsd ?? 0)
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "11px", opacity: 0.72 }, children: t("usageRequestsLabel") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "18px", fontWeight: 700, marginTop: "4px" }, children: [
          fmtNum(totals?.requests ?? 0),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { fontSize: "12px", fontWeight: 500, opacity: 0.8 }, children: [
            "(",
            fmtPct(successRate),
            ")"
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "11px", opacity: 0.75, marginTop: "4px" }, children: [
          totals?.sessionCount ?? 0,
          " sessions \xB7 ",
          totals?.failures ?? 0,
          " err / ",
          totals?.aborts ?? 0,
          " abort"
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "11px", opacity: 0.72 }, children: t("usageTokensLabel") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "18px", fontWeight: 700, marginTop: "4px" }, children: fmtNum(totals?.totalTokens ?? 0) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "11px", opacity: 0.75, marginTop: "4px" }, children: [
          t("usageUncachedInput"),
          ": ",
          fmtNum(totals?.inputTokens ?? 0),
          " \xB7 ",
          t("usageCacheRead"),
          ": ",
          fmtNum(totals?.cacheReadTokens ?? 0),
          " \xB7 ",
          t("usageOutput"),
          ": ",
          fmtNum(totals?.outputTokens ?? 0)
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "11px", opacity: 0.72 }, children: t("cacheHitRate") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "18px", fontWeight: 700, marginTop: "4px" }, children: fmtPct(totals?.cacheHitRatio ?? 0) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "11px", opacity: 0.75, marginTop: "4px" }, children: [
          t("usageCacheWrite"),
          ": ",
          fmtNum(totals?.cacheWriteTokens ?? 0),
          " \xB7 ",
          t("usageReasoning"),
          ": ",
          fmtNum(totals?.reasoningTokens ?? 0)
        ] })
      ] })
    ] }),
    notice && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "div",
      {
        style: {
          padding: "8px 12px",
          borderRadius: "6px",
          fontSize: "12px",
          background: notice.kind === "ok" ? "rgba(34, 197, 94, 0.14)" : "rgba(239, 68, 68, 0.14)",
          border: `1px solid ${notice.kind === "ok" ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`
        },
        children: notice.text
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { ...cardStyle, display: "flex", flexDirection: "column", gap: "8px" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { style: inputStyle, value: range, onChange: (e) => setRange(e.target.value), children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "24h", children: t("usageRange24h") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "7d", children: t("usageRange7d") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "30d", children: t("usageRange30d") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "all", children: t("usageRangeAll") })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { style: inputStyle, value: subscriptionId, onChange: (e) => setSubscriptionId(e.target.value), children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: t("usageAllSubscriptions") }),
          subscriptions.map((s) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: s.id, children: s.name }, s.id))
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { style: inputStyle, value: model, onChange: (e) => setModel(e.target.value), children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: t("usageAllModels") }),
          models.map((m) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: m.id, children: m.id }, m.id))
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("select", { style: inputStyle, value: statusFilter, onChange: (e) => setStatusFilter(e.target.value), children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: t("usageAllStatuses") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "success", children: t("usageStatusSuccess") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "error", children: t("usageStatusError") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "aborted", children: t("usageStatusAborted") })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "input",
          {
            style: { ...inputStyle, minWidth: "180px", flex: "1 1 180px" },
            placeholder: t("usageSearchPlaceholder"),
            value: search,
            onChange: (e) => setSearch(e.target.value)
          }
        )
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "8px" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", cursor: "pointer" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              type: "checkbox",
              checked: includeUnassigned,
              onChange: (e) => setIncludeUnassigned(e.target.checked)
            }
          ),
          t("usageIncludeUnassigned")
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: () => void loadUsage(), disabled: loading, children: t("usageRefresh") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: () => void handleSyncBilling(), disabled: syncing, children: syncing ? t("usageSyncing") : t("usageSyncBilling") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: () => triggerExport("json"), children: t("usageExportJson") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: () => triggerExport("csv"), children: t("usageExportCsv") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              type: "button",
              style: {
                ...btnStyle,
                color: confirmClear ? "#ef4444" : "inherit",
                borderColor: confirmClear ? "rgba(239, 68, 68, 0.5)" : void 0
              },
              onClick: () => void handleClear(),
              children: confirmClear ? t("usageClearConfirm") : t("usageClear")
            }
          )
        ] })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { display: "flex", gap: "6px" }, children: ["session", "subscription", "model"].map((viewKey) => {
      const active = subView === viewKey;
      const label = viewKey === "session" ? t("usageViewSession") : viewKey === "subscription" ? t("usageViewSubscription") : t("usageViewModel");
      return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          type: "button",
          onClick: () => setSubView(viewKey),
          style: {
            ...btnStyle,
            background: active ? "var(--dsw-color-accent, #2563eb)" : btnStyle.background,
            color: active ? "#ffffff" : "inherit",
            border: active ? "none" : btnStyle.border
          },
          children: label
        },
        viewKey
      );
    }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { ...cardStyle, overflowX: "auto", padding: "8px 12px" }, children: [
      subView === "session" && (overview && overview.bySession.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageSessionCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageModelsCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageSubsCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("requestsCount") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageTokensCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("cacheHitRate") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCostCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageLastSeenCol") })
        ] }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: overview.bySession.map((s) => {
          const isExpanded = expandedSession === s.sessionGroup;
          const children = s.children ?? [];
          const hasChildren = children.length > 0;
          const ownMetrics = s.own ?? s;
          const mainTitle = s.sessionTitle || s.sessionId || s.sessionGroup;
          const mainSessionId = s.sessionId ?? s.rootSessionId;
          const canJumpMain = Boolean(onOpenSession && !s.isUnassignedSession && mainSessionId);
          const mainJumpDisabled = s.canOpen === false;
          const singleCacheKey = `group:${s.sessionGroup}`;
          const ownCacheKey = `own:${s.sessionGroup}`;
          return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_react.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
              "tr",
              {
                onClick: () => void toggleSession(s),
                style: { cursor: "pointer", background: isExpanded ? "rgba(128, 128, 128, 0.08)" : void 0 },
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }, children: [
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontWeight: 600 }, children: isExpanded ? "\u25BE " : "\u25B8 " }),
                      s.workspaceTitle && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: badgeStyle, title: s.workspaceId ?? s.workspaceTitle, children: s.workspaceTitle }),
                      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontWeight: 600 }, children: mainTitle }),
                      hasChildren && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                        "span",
                        {
                          style: {
                            ...badgeStyle,
                            background: "rgba(37, 99, 235, 0.14)",
                            borderColor: "rgba(37, 99, 235, 0.35)"
                          },
                          children: t("usageSubagentsBadge", { count: children.length })
                        }
                      ),
                      canJumpMain && mainSessionId && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                        "button",
                        {
                          type: "button",
                          disabled: mainJumpDisabled,
                          title: mainJumpDisabled ? t("usageSessionUnavailable") : t("usageOpenSession"),
                          style: {
                            ...jumpBtnStyle,
                            opacity: mainJumpDisabled ? 0.45 : 0.85,
                            cursor: mainJumpDisabled ? "not-allowed" : "pointer"
                          },
                          onClick: (e) => {
                            e.stopPropagation();
                            if (!mainJumpDisabled) onOpenSession?.(mainSessionId);
                          },
                          children: [
                            t("usageOpenSession"),
                            " \u2197"
                          ]
                        }
                      )
                    ] }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { marginTop: "2px", fontSize: "10px", opacity: 0.65 }, children: s.isUnassignedSession ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t("usageUnassignedBadge") }) : s.sessionId ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontFamily: "monospace" }, title: s.sessionId, children: shortSessionId(s.sessionId) }) : null })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: s.models.join(", ") }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: s.subscriptions.join(", ") }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                    s.requests,
                    " / ",
                    s.failures
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                    fmtNum(s.inputTokens),
                    " / ",
                    fmtNum(s.cacheReadTokens),
                    " / ",
                    fmtNum(s.outputTokens)
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtPct(s.cacheHitRatio) }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: fmtUsd(s.totalCost) }),
                    s.planContributionUsd > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.75 }, children: [
                      "Plan: ",
                      fmtUsd(s.planContributionUsd)
                    ] })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtTime(s.lastSeenAt) })
                ]
              }
            ),
            isExpanded && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tr", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { colSpan: 8, style: { padding: "8px 12px", background: "rgba(128, 128, 128, 0.04)" }, children: !hasChildren ? renderCallDetailsTable(singleCacheKey) : /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageSessionCol") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageModelsCol") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageSubsCol") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("requestsCount") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageTokensCol") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("cacheHitRate") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCostCol") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageLastSeenCol") })
              ] }) }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tbody", { children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_react.Fragment, { children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                    "tr",
                    {
                      onClick: () => {
                        if (ownMetrics.requests > 0) {
                          void toggleChildNode(ownCacheKey, {
                            ...mainSessionId ? { sessionId: mainSessionId } : { sessionGroup: s.sessionGroup }
                          });
                        }
                      },
                      style: {
                        cursor: ownMetrics.requests > 0 ? "pointer" : "default",
                        background: expandedNode === ownCacheKey ? "rgba(128, 128, 128, 0.08)" : void 0,
                        opacity: ownMetrics.requests > 0 ? 1 : 0.6
                      },
                      children: [
                        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontWeight: 500 }, children: [
                          ownMetrics.requests > 0 ? expandedNode === ownCacheKey ? "\u25BE " : "\u25B8 " : "\xB7 ",
                          t("usageMainConversation")
                        ] }) }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: ownMetrics.models.join(", ") || "-" }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: ownMetrics.subscriptions.join(", ") || "-" }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                          ownMetrics.requests,
                          " / ",
                          ownMetrics.failures
                        ] }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                          fmtNum(ownMetrics.inputTokens),
                          " / ",
                          fmtNum(ownMetrics.cacheReadTokens),
                          " / ",
                          fmtNum(ownMetrics.outputTokens)
                        ] }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtPct(ownMetrics.cacheHitRatio) }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: fmtUsd(ownMetrics.totalCost) }),
                          ownMetrics.planContributionUsd > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.75 }, children: [
                            "Plan: ",
                            fmtUsd(ownMetrics.planContributionUsd)
                          ] })
                        ] }),
                        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: ownMetrics.lastSeenAt > 0 ? fmtTime(ownMetrics.lastSeenAt) : "-" })
                      ]
                    }
                  ),
                  expandedNode === ownCacheKey && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tr", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { colSpan: 8, style: { padding: "8px 16px", background: "rgba(128, 128, 128, 0.05)" }, children: renderCallDetailsTable(ownCacheKey) }) })
                ] }),
                children.map((child) => {
                  const childKey = `child:${child.sessionId}`;
                  const childExpanded = expandedNode === childKey;
                  const childLabel = child.subagentLabel || child.sessionTitle || shortSessionId(child.sessionId);
                  const depth = child.delegationDepth ?? 1;
                  const canJumpChild = Boolean(onOpenSession);
                  const childJumpDisabled = !child.canOpen;
                  const childTarget = child.parentSessionId ? {
                    parentSessionId: child.parentSessionId,
                    childSessionId: child.sessionId,
                    mode: child.subagentMode === "one-shot" || child.subagentMode === "continuable" ? child.subagentMode : "unknown"
                  } : child.sessionId;
                  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_react.Fragment, { children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                      "tr",
                      {
                        onClick: () => void toggleChildNode(childKey, { sessionId: child.sessionId }),
                        style: {
                          cursor: "pointer",
                          background: childExpanded ? "rgba(128, 128, 128, 0.08)" : void 0
                        },
                        children: [
                          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: { ...tdStyle, paddingLeft: `${8 + Math.max(0, depth - 1) * 14}px` }, children: [
                            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px" }, children: [
                              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: childExpanded ? "\u25BE " : "\u25B8 " }),
                              depth > 1 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { fontSize: "10px", opacity: 0.6 }, children: [
                                "\u21B3",
                                depth
                              ] }),
                              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: badgeStyle, children: child.subagentName || t("usageSubagentFallback") }),
                              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontWeight: 500 }, children: childLabel }),
                              canJumpChild && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                                "button",
                                {
                                  type: "button",
                                  disabled: childJumpDisabled,
                                  title: childJumpDisabled ? t("usageSessionUnavailable") : t("usageOpenSession"),
                                  style: {
                                    ...jumpBtnStyle,
                                    opacity: childJumpDisabled ? 0.45 : 0.85,
                                    cursor: childJumpDisabled ? "not-allowed" : "pointer"
                                  },
                                  onClick: (e) => {
                                    e.stopPropagation();
                                    if (!childJumpDisabled) onOpenSession?.(childTarget);
                                  },
                                  children: [
                                    t("usageOpenSession"),
                                    " \u2197"
                                  ]
                                }
                              )
                            ] }),
                            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { marginTop: "2px", fontSize: "10px", opacity: 0.6, fontFamily: "monospace" }, title: child.sessionId, children: shortSessionId(child.sessionId) })
                          ] }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: child.models.join(", ") }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: child.subscriptions.join(", ") }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                            child.requests,
                            " / ",
                            child.failures
                          ] }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                            fmtNum(child.inputTokens),
                            " / ",
                            fmtNum(child.cacheReadTokens),
                            " / ",
                            fmtNum(child.outputTokens)
                          ] }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtPct(child.cacheHitRatio) }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
                            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: fmtUsd(child.totalCost) }),
                            child.planContributionUsd > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontSize: "10px", opacity: 0.75 }, children: [
                              "Plan: ",
                              fmtUsd(child.planContributionUsd)
                            ] })
                          ] }),
                          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtTime(child.lastSeenAt) })
                        ]
                      }
                    ),
                    childExpanded && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tr", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { colSpan: 8, style: { padding: "8px 16px", background: "rgba(128, 128, 128, 0.05)" }, children: renderCallDetailsTable(childKey) }) })
                  ] }, child.sessionId);
                })
              ] })
            ] }) }) })
          ] }, s.sessionGroup);
        }) })
      ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "12px", opacity: 0.7, padding: "8px" }, children: t("usageEmpty") })),
      subView === "subscription" && (overview && overview.bySubscription.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageSubsCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageModelsCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("requestsCount") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageTokensCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("cacheHitRate") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCostCol") })
        ] }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: overview.bySubscription.map((s) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: s.subscriptionName }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: s.models.join(", ") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
            s.requests,
            " / ",
            s.failures
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
            fmtNum(s.inputTokens),
            " / ",
            fmtNum(s.cacheReadTokens),
            " / ",
            fmtNum(s.outputTokens)
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtPct(s.cacheHitRatio) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
            fmtUsd(s.totalCost),
            s.planContributionUsd > 0 ? ` (Plan: ${fmtUsd(s.planContributionUsd)})` : ""
          ] })
        ] }, s.subscriptionId)) })
      ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "12px", opacity: 0.7, padding: "8px" }, children: t("usageEmpty") })),
      subView === "model" && (overview && overview.byModel.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("table", { style: { width: "100%", borderCollapse: "collapse" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("thead", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageModelsCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageSubsCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("requestsCount") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageTokensCol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("cacheHitRate") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("th", { style: thStyle, children: t("usageCostCol") })
        ] }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("tbody", { children: overview.byModel.map((m) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("tr", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: m.model }) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: m.subscriptions.join(", ") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
            m.requests,
            " / ",
            m.failures
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
            fmtNum(m.inputTokens),
            " / ",
            fmtNum(m.cacheReadTokens),
            " / ",
            fmtNum(m.outputTokens)
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("td", { style: tdStyle, children: fmtPct(m.cacheHitRatio) }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("td", { style: tdStyle, children: [
            fmtUsd(m.totalCost),
            m.planContributionUsd > 0 ? ` (Plan: ${fmtUsd(m.planContributionUsd)})` : ""
          ] })
        ] }, m.model)) })
      ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "12px", opacity: 0.7, padding: "8px" }, children: t("usageEmpty") }))
    ] })
  ] });
}

// src/client/OpenDesignSettingsPanel.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var DEFAULT_CONFIG = {
  providerName: "OpenDesign",
  defaultBaseUrl: "https://amr-link.open-design.ai/v1",
  defaultProtocol: "openai-completions",
  quotaApiBaseUrl: "https://amr-api.open-design.ai",
  cacheTtlMs: 3e5,
  cooldownBaseMs: 6e4,
  cooldownMaxMs: 9e5,
  quotaPollIntervalMs: 12e4,
  subagentPriorityDispatch: true,
  usageTrackingEnabled: true,
  usageLogDir: "",
  usageRetentionDays: 30,
  usageMaxRecords: 1e4,
  subscriptions: []
};
var boxStyle = {
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  color: "var(--dsw-color-text-primary, inherit)",
  fontSize: "13px"
};
var cardStyle2 = {
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))",
  borderRadius: "10px",
  padding: "14px 16px",
  background: "var(--dsw-color-bg-secondary, rgba(128, 128, 128, 0.05))",
  display: "flex",
  flexDirection: "column",
  gap: "12px"
};
var inputStyle2 = {
  width: "100%",
  boxSizing: "border-box",
  padding: "6px 10px",
  borderRadius: "6px",
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))",
  background: "var(--dsw-color-bg-primary, transparent)",
  color: "inherit",
  fontSize: "13px"
};
var btnStyle2 = {
  padding: "6px 12px",
  borderRadius: "6px",
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))",
  background: "var(--dsw-color-bg-tertiary, rgba(128, 128, 128, 0.12))",
  color: "inherit",
  cursor: "pointer",
  fontSize: "12px",
  fontWeight: 500
};
var primaryBtnStyle = {
  ...btnStyle2,
  background: "var(--dsw-color-accent, #2563eb)",
  color: "#ffffff",
  border: "none"
};
function makeSubId() {
  return `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
function formatRatioPercent(ratio) {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}
function formatResetCountdown(resetsAt) {
  if (!resetsAt) return void 0;
  const diffMs = resetsAt - Date.now();
  if (diffMs <= 0) return "0m";
  const totalMin = Math.round(diffMs / 6e4);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor(totalMin % 1440 / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}
function formatUsd(amount) {
  const sign = amount < 0 ? "-" : "";
  return `${sign}$${Math.abs(amount).toFixed(2)}`;
}
async function fetchJson(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!text.trim()) {
    return { ok: res.ok, status: res.status };
  }
  try {
    const data = JSON.parse(text);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: res.status, text: text.slice(0, 200) };
  }
}
function OpenDesignSettingsPanel(props) {
  const { view = "page", form, t, storeCredential } = props;
  const [snapshot, setSnapshot] = (0, import_react2.useState)(() => form?.getSnapshot());
  const [draft, setDraft] = (0, import_react2.useState)(() => ({
    ...DEFAULT_CONFIG,
    ...form?.getSnapshot().value ?? {},
    subscriptions: (form?.getSnapshot().value?.subscriptions ?? []).map((s) => ({ ...s }))
  }));
  const [dirty, setDirty] = (0, import_react2.useState)(false);
  const [saving, setSaving] = (0, import_react2.useState)(false);
  const [refreshing, setRefreshing] = (0, import_react2.useState)(false);
  const [status, setStatus] = (0, import_react2.useState)(null);
  const [notice, setNotice] = (0, import_react2.useState)(null);
  const [secretInputs, setSecretInputs] = (0, import_react2.useState)({});
  const [testingId, setTestingId] = (0, import_react2.useState)(null);
  const [expandedConfig, setExpandedConfig] = (0, import_react2.useState)({});
  const [expandedQuota, setExpandedQuota] = (0, import_react2.useState)({});
  const [quickImportOpen, setQuickImportOpen] = (0, import_react2.useState)({});
  const [quickImportText, setQuickImportText] = (0, import_react2.useState)({});
  const [importingId, setImportingId] = (0, import_react2.useState)(null);
  const [discoveredWs, setDiscoveredWs] = (0, import_react2.useState)({});
  const [activeTab, setActiveTab] = (0, import_react2.useState)("subscriptions");
  const [exporting, setExporting] = (0, import_react2.useState)(false);
  const [importingConfig, setImportingConfig] = (0, import_react2.useState)(false);
  const fileInputRef = (0, import_react2.useRef)(null);
  (0, import_react2.useEffect)(() => {
    if (!form) return;
    return form.subscribe(() => {
      const nextSnap = form.getSnapshot();
      setSnapshot(nextSnap);
      if (!dirty && nextSnap.value) {
        setDraft({
          ...DEFAULT_CONFIG,
          ...nextSnap.value,
          subscriptions: (nextSnap.value.subscriptions ?? []).map((s) => ({ ...s }))
        });
      }
    });
  }, [form, dirty]);
  const loadStatus = (0, import_react2.useCallback)(async () => {
    try {
      const res = await fetchJson("api/opendesign.status", { cache: "no-store" });
      if (res.ok && res.data) {
        setStatus(res.data);
      }
    } catch {
    }
  }, []);
  (0, import_react2.useEffect)(() => {
    void loadStatus();
  }, [loadStatus]);
  (0, import_react2.useEffect)(() => {
    if (view === "summary" || activeTab !== "subscriptions") return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 3e3);
    return () => window.clearInterval(timer);
  }, [view, activeTab, loadStatus]);
  const updateDraft = (patch) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setNotice(null);
  };
  const updateSub = (index, patch) => {
    setDraft((prev) => {
      const next = [...prev.subscriptions];
      const current = next[index];
      if (!current) return prev;
      next[index] = { ...current, ...patch };
      return { ...prev, subscriptions: next };
    });
    setDirty(true);
    setNotice(null);
  };
  const addSubscription = () => {
    const id = makeSubId();
    const refBase = `OPENDESIGN_${id.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase()}`;
    setDraft((prev) => ({
      ...prev,
      subscriptions: [
        ...prev.subscriptions,
        {
          id,
          name: `OpenDesign #${prev.subscriptions.length + 1}`,
          enabled: true,
          apiKeyRef: `${refBase}_KEY`,
          sessionTokenRef: `${refBase}_SESSION`,
          weight: 100
        }
      ]
    }));
    setExpandedConfig((prev) => ({ ...prev, [id]: true }));
    setDirty(true);
    setNotice(null);
  };
  const removeSubscription = (index) => {
    setDraft((prev) => ({
      ...prev,
      subscriptions: prev.subscriptions.filter((_, i) => i !== index)
    }));
    setDirty(true);
  };
  const handleSave = async () => {
    if (!form || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      for (const sub of draft.subscriptions) {
        const inputs = secretInputs[sub.id];
        if (inputs?.apiKey?.trim()) {
          const err = await storeCredential(sub.apiKeyRef, inputs.apiKey.trim());
          if (err) {
            const res = await fetchJson("api/opendesign.credentials", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ref: sub.apiKeyRef, value: inputs.apiKey.trim() })
            });
            if (!res.ok) throw new Error(res.data?.error ?? res.text ?? err);
          }
        }
        if (inputs?.sessionToken?.trim()) {
          const tokenRef = sub.sessionTokenRef?.trim() || `${sub.apiKeyRef}_SESSION`;
          sub.sessionTokenRef = tokenRef;
          const err = await storeCredential(tokenRef, inputs.sessionToken.trim());
          if (err) {
            const res = await fetchJson("api/opendesign.credentials", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ref: tokenRef, value: inputs.sessionToken.trim() })
            });
            if (!res.ok) throw new Error(res.data?.error ?? res.text ?? err);
          }
        }
      }
      const cleanedSubs = draft.subscriptions.map((sub) => ({
        id: sub.id,
        name: sub.name.trim() || sub.id,
        enabled: sub.enabled,
        apiKeyRef: sub.apiKeyRef.trim(),
        weight: Number.isFinite(sub.weight) ? Math.max(0, sub.weight) : 100,
        ...typeof sub.maxConcurrency === "number" && Number.isFinite(sub.maxConcurrency) && sub.maxConcurrency >= 1 ? { maxConcurrency: Math.min(1e3, Math.floor(sub.maxConcurrency)) } : {},
        ...sub.baseUrl?.trim() ? { baseUrl: sub.baseUrl.trim() } : {},
        ...sub.protocol ? { protocol: sub.protocol } : {},
        ...sub.workspaceId?.trim() ? { workspaceId: sub.workspaceId.trim() } : {},
        ...sub.sessionTokenRef?.trim() ? { sessionTokenRef: sub.sessionTokenRef.trim() } : {},
        ...sub.quotaUrl?.trim() ? { quotaUrl: sub.quotaUrl.trim() } : {}
      }));
      const ok = await form.mutate(
        [
          { op: "set", path: ["providerName"], value: draft.providerName.trim() || "OpenDesign" },
          { op: "set", path: ["defaultBaseUrl"], value: draft.defaultBaseUrl.trim() || DEFAULT_CONFIG.defaultBaseUrl },
          { op: "set", path: ["defaultProtocol"], value: draft.defaultProtocol },
          { op: "set", path: ["quotaApiBaseUrl"], value: draft.quotaApiBaseUrl.trim() || DEFAULT_CONFIG.quotaApiBaseUrl },
          { op: "set", path: ["cacheTtlMs"], value: Math.max(5e3, draft.cacheTtlMs) },
          { op: "set", path: ["quotaPollIntervalMs"], value: Math.max(1e4, draft.quotaPollIntervalMs) },
          { op: "set", path: ["subagentPriorityDispatch"], value: draft.subagentPriorityDispatch },
          { op: "set", path: ["usageTrackingEnabled"], value: draft.usageTrackingEnabled },
          { op: "set", path: ["usageLogDir"], value: draft.usageLogDir.trim() },
          { op: "set", path: ["usageRetentionDays"], value: Math.max(0, draft.usageRetentionDays) },
          { op: "set", path: ["usageMaxRecords"], value: Math.max(100, draft.usageMaxRecords) },
          { op: "set", path: ["subscriptions"], value: cleanedSubs }
        ],
        snapshot?.revision
      );
      if (!ok) {
        const snap = form.getSnapshot();
        const reason = snap.status !== "ready" ? `form status=${snap.status}` : !snap.writable ? "settings are read-only" : "host rejected values or revision conflict";
        setNotice({ kind: "err", text: `${t("saveFailed")} (${reason})` });
        return;
      }
      setSecretInputs({});
      setDirty(false);
      setNotice({ kind: "ok", text: t("saveSuccess") });
      await fetchJson("api/opendesign.refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      }).catch(() => void 0);
      await loadStatus();
    } catch (error) {
      setNotice({ kind: "err", text: `${t("saveFailed")}: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setSaving(false);
    }
  };
  const handleRefreshAll = async () => {
    setRefreshing(true);
    setNotice(null);
    try {
      const res = await fetchJson("api/opendesign.refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      if (res.ok && res.data) {
        const warnings = [...res.data.warnings ?? []];
        if (res.data.models.length === 0) {
          warnings.unshift(t("noModelsWarning"));
        }
        setStatus(res.data);
        if (warnings.length > 0) {
          setNotice({ kind: "err", text: `${t("refreshWarnings")} ${warnings.join(" / ")}` });
        } else {
          setNotice({
            kind: "ok",
            text: t("refreshDone").replace("{models}", String(res.data.models.length)).replace("{subs}", String(res.data.subscriptions.length))
          });
        }
      } else {
        setNotice({
          kind: "err",
          text: res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`)
        });
      }
    } catch (error) {
      setNotice({ kind: "err", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setRefreshing(false);
    }
  };
  const handleTest = async (sub) => {
    setTestingId(sub.id);
    setNotice(null);
    try {
      const secDraft = secretInputs[sub.id] ?? {};
      const res = await fetchJson("api/opendesign.test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subscriptionId: sub.id,
          apiKeyRef: sub.apiKeyRef,
          ...secDraft.apiKey?.trim() ? { apiKey: secDraft.apiKey.trim() } : {},
          ...sub.baseUrl?.trim() ? { baseUrl: sub.baseUrl.trim() } : { baseUrl: draft.defaultBaseUrl.trim() },
          ...sub.workspaceId?.trim() ? { workspaceId: sub.workspaceId.trim() } : {},
          ...sub.sessionTokenRef?.trim() ? { sessionTokenRef: sub.sessionTokenRef.trim() } : {},
          ...secDraft.sessionToken?.trim() ? { sessionToken: secDraft.sessionToken.trim() } : {},
          ...sub.quotaUrl?.trim() ? { quotaUrl: sub.quotaUrl.trim() } : {}
        })
      });
      if (res.ok && res.data?.ok) {
        const countText = res.data.modelCount !== void 0 ? `, ${res.data.modelCount} models` : "";
        setNotice({ kind: "ok", text: `${t("testPassed")} (HTTP ${res.data.inferenceStatus ?? 200}${countText})` });
      } else {
        const detail = res.data?.error ?? (res.text ? `HTTP ${res.status} (${res.text})` : `HTTP ${res.data?.inferenceStatus ?? res.status}`);
        setNotice({ kind: "err", text: `${t("testFailed")}: ${detail}` });
      }
      await loadStatus();
    } catch (error) {
      setNotice({ kind: "err", text: `${t("testFailed")}: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setTestingId(null);
    }
  };
  const handleClearCooldown = async (subId) => {
    const res = await fetchJson("api/opendesign.clear-cooldown", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subscriptionId: subId })
    });
    if (res.ok && res.data) setStatus(res.data);
  };
  const submitQuickImport = async (sub, index, raw) => {
    if (!raw.trim()) {
      setNotice({ kind: "err", text: `${t("quickImportFailed")}: ${t("quickImportClipboardDenied")}` });
      return;
    }
    setImportingId(sub.id);
    setNotice(null);
    try {
      const res = await fetchJson("api/opendesign.quota-import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subscriptionId: sub.id,
          sessionTokenRef: sub.sessionTokenRef,
          quotaApiBaseUrl: draft.quotaApiBaseUrl,
          raw
        })
      });
      if (!res.ok || !res.data?.ok) {
        const msg = res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`);
        setNotice({ kind: "err", text: `${t("quickImportFailed")}: ${msg}` });
        return;
      }
      updateSub(index, {
        ...res.data.sessionTokenRef ? { sessionTokenRef: res.data.sessionTokenRef } : {},
        ...res.data.workspaceId ? { workspaceId: res.data.workspaceId } : {},
        ...res.data.quotaUrl ? { quotaUrl: res.data.quotaUrl } : {}
      });
      if (res.data.workspaces && res.data.workspaces.length > 0) {
        setDiscoveredWs((prev) => ({ ...prev, [sub.id]: res.data.workspaces }));
      }
      setQuickImportText((prev) => ({ ...prev, [sub.id]: "" }));
      setExpandedQuota((prev) => ({ ...prev, [sub.id]: true }));
      const wsInfo = res.data.workspaceId ? ` (Workspace: ${res.data.workspaceId})` : "";
      const quotaInfo = res.data.quota?.status === "ok" ? ` \xB7 ${formatRatioPercent(res.data.quota.remainingRatio)}` : "";
      setNotice({ kind: "ok", text: `${t("quickImportSuccess")}${wsInfo}${quotaInfo}` });
      await loadStatus();
    } catch (error) {
      setNotice({ kind: "err", text: `${t("quickImportFailed")}: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      setImportingId(null);
    }
  };
  const handleClipboardImport = async (sub, index) => {
    setQuickImportOpen((prev) => ({ ...prev, [sub.id]: true }));
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setNotice({ kind: "err", text: t("quickImportClipboardDenied") });
        return;
      }
      setQuickImportText((prev) => ({ ...prev, [sub.id]: text }));
      await submitQuickImport(sub, index, text);
    } catch {
      setNotice({ kind: "err", text: t("quickImportClipboardDenied") });
    }
  };
  const handleExportConfig = async () => {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const res = await fetchJson("api/opendesign.config.export", { cache: "no-store" });
      if (!res.ok || !res.data?.config) {
        throw new Error(res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`));
      }
      const bundle = res.data;
      if (dirty || hasUnsavedSecrets) {
        const prevSubsById = new Map((bundle.config.subscriptions ?? []).map((s) => [s.id, s]));
        const credentials = { ...bundle.credentials ?? {} };
        const mergedSubs = draft.subscriptions.map((sub) => {
          const inputs = secretInputs[sub.id];
          const tokenRef = sub.sessionTokenRef?.trim() || (inputs?.sessionToken?.trim() ? `${sub.apiKeyRef}_SESSION` : void 0);
          if (inputs?.apiKey?.trim() && sub.apiKeyRef.trim()) {
            credentials[sub.apiKeyRef.trim()] = inputs.apiKey.trim();
          }
          if (inputs?.sessionToken?.trim() && tokenRef) {
            credentials[tokenRef] = inputs.sessionToken.trim();
          }
          const prev = prevSubsById.get(sub.id);
          return {
            ...prev?.models ? { models: prev.models } : {},
            id: sub.id,
            name: sub.name.trim() || sub.id,
            enabled: sub.enabled,
            apiKeyRef: sub.apiKeyRef.trim(),
            weight: Number.isFinite(sub.weight) ? Math.max(0, sub.weight) : 100,
            ...typeof sub.maxConcurrency === "number" && Number.isFinite(sub.maxConcurrency) && sub.maxConcurrency >= 1 ? { maxConcurrency: Math.min(1e3, Math.floor(sub.maxConcurrency)) } : {},
            ...sub.baseUrl?.trim() ? { baseUrl: sub.baseUrl.trim() } : {},
            ...sub.protocol ? { protocol: sub.protocol } : {},
            ...sub.workspaceId?.trim() ? { workspaceId: sub.workspaceId.trim() } : {},
            ...tokenRef ? { sessionTokenRef: tokenRef } : {},
            ...sub.quotaUrl?.trim() ? { quotaUrl: sub.quotaUrl.trim() } : {},
            ...sub.quotaAuthHeader?.trim() ? { quotaAuthHeader: sub.quotaAuthHeader.trim() } : {}
          };
        });
        bundle.config = {
          ...bundle.config,
          providerName: draft.providerName.trim() || "OpenDesign",
          defaultBaseUrl: draft.defaultBaseUrl.trim() || DEFAULT_CONFIG.defaultBaseUrl,
          defaultProtocol: draft.defaultProtocol,
          quotaApiBaseUrl: draft.quotaApiBaseUrl.trim() || DEFAULT_CONFIG.quotaApiBaseUrl,
          cacheTtlMs: Math.max(5e3, draft.cacheTtlMs),
          cooldownBaseMs: Math.max(1e3, draft.cooldownBaseMs),
          cooldownMaxMs: Math.max(5e3, draft.cooldownMaxMs),
          quotaPollIntervalMs: Math.max(1e4, draft.quotaPollIntervalMs),
          subagentPriorityDispatch: draft.subagentPriorityDispatch,
          usageTrackingEnabled: draft.usageTrackingEnabled,
          usageLogDir: draft.usageLogDir.trim(),
          usageRetentionDays: Math.max(0, draft.usageRetentionDays),
          usageMaxRecords: Math.max(100, draft.usageMaxRecords),
          subscriptions: mergedSubs
        };
        bundle.credentials = credentials;
      }
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const dateTag = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      const a = document.createElement("a");
      a.href = url;
      a.download = `opendesign-config-${dateTag}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({
        kind: "ok",
        text: t("exportConfigSuccess", { count: bundle.config.subscriptions.length })
      });
    } catch (error) {
      setNotice({
        kind: "err",
        text: `${t("exportConfigFailed")}: ${error instanceof Error ? error.message : String(error)}`
      });
    } finally {
      setExporting(false);
    }
  };
  const handleImportConfigFile = async (file) => {
    if (importingConfig) return;
    setImportingConfig(true);
    setNotice(null);
    try {
      const rawText = await file.text();
      let parsedJson;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        throw new Error("Invalid JSON file");
      }
      const res = await fetchJson("api/opendesign.config.import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsedJson)
      });
      if (!res.ok || !res.data?.ok || !res.data.config) {
        throw new Error(res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`));
      }
      const imported = res.data.config;
      if (form) {
        const ops = [
          { op: "set", path: ["providerName"], value: imported.providerName },
          { op: "set", path: ["defaultBaseUrl"], value: imported.defaultBaseUrl },
          { op: "set", path: ["defaultProtocol"], value: imported.defaultProtocol },
          { op: "set", path: ["quotaApiBaseUrl"], value: imported.quotaApiBaseUrl },
          { op: "set", path: ["cacheTtlMs"], value: imported.cacheTtlMs },
          { op: "set", path: ["cooldownBaseMs"], value: imported.cooldownBaseMs },
          { op: "set", path: ["cooldownMaxMs"], value: imported.cooldownMaxMs },
          { op: "set", path: ["quotaPollIntervalMs"], value: imported.quotaPollIntervalMs },
          { op: "set", path: ["subagentPriorityDispatch"], value: imported.subagentPriorityDispatch ?? true },
          { op: "set", path: ["usageTrackingEnabled"], value: imported.usageTrackingEnabled },
          { op: "set", path: ["usageLogDir"], value: imported.usageLogDir },
          { op: "set", path: ["usageRetentionDays"], value: imported.usageRetentionDays },
          { op: "set", path: ["usageMaxRecords"], value: imported.usageMaxRecords },
          { op: "set", path: ["subscriptions"], value: imported.subscriptions }
        ];
        if (Array.isArray(imported.defaultModels)) {
          ops.push({ op: "set", path: ["defaultModels"], value: imported.defaultModels });
        }
        const ok = await form.mutate(ops, snapshot?.revision);
        if (!ok) {
          throw new Error("Failed to persist imported settings to host");
        }
      }
      setDraft({
        ...DEFAULT_CONFIG,
        ...imported,
        subscriptions: (imported.subscriptions ?? []).map((s) => ({ ...s }))
      });
      setSecretInputs({});
      setDirty(false);
      await fetchJson("api/opendesign.refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      }).catch(() => void 0);
      await loadStatus();
      setNotice({
        kind: "ok",
        text: t("importConfigSuccess", {
          subs: res.data.subscriptionCount ?? imported.subscriptions.length,
          creds: res.data.credentialCount ?? 0
        })
      });
    } catch (error) {
      setNotice({
        kind: "err",
        text: `${t("importConfigFailed")}: ${error instanceof Error ? error.message : String(error)}`
      });
    } finally {
      setImportingConfig(false);
    }
  };
  const totalEffectiveWeight = (status?.subscriptions ?? []).reduce((sum, s) => sum + s.effectiveWeight, 0);
  const hasUnsavedSecrets = Object.values(secretInputs).some((v) => Boolean(v.apiKey?.trim() || v.sessionToken?.trim()));
  if (view === "summary") {
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { children: t("summary") });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: boxStyle, children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("h3", { style: { margin: 0, fontSize: "15px" }, children: t("title") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { style: { margin: "4px 0 0", opacity: 0.75, fontSize: "12px" }, children: t("summary") })
      ] }),
      activeTab === "subscriptions" && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "input",
          {
            ref: fileInputRef,
            type: "file",
            accept: ".json,application/json",
            style: { display: "none" },
            onChange: (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleImportConfigFile(file);
            }
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            style: btnStyle2,
            onClick: handleExportConfig,
            disabled: exporting || importingConfig,
            children: exporting ? t("exportingConfig") : t("exportConfig")
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            style: btnStyle2,
            onClick: () => fileInputRef.current?.click(),
            disabled: exporting || importingConfig,
            children: importingConfig ? t("importingConfig") : t("importConfig")
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", style: btnStyle2, onClick: handleRefreshAll, disabled: refreshing, children: refreshing ? t("refreshing") : t("refreshAll") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("button", { type: "button", style: primaryBtnStyle, onClick: addSubscription, children: [
          "+ ",
          t("addSubscription")
        ] })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { display: "flex", gap: "8px", borderBottom: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))", paddingBottom: "8px" }, children: ["subscriptions", "usage"].map((tabKey) => {
      const isActive = activeTab === tabKey;
      return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "button",
        {
          type: "button",
          onClick: () => setActiveTab(tabKey),
          style: isActive ? primaryBtnStyle : btnStyle2,
          children: tabKey === "subscriptions" ? t("tabSubscriptions") : t("tabUsage")
        },
        tabKey
      );
    }) }),
    activeTab === "usage" ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      OpenDesignUsageTab,
      {
        t,
        subscriptions: (status?.subscriptions ?? draft.subscriptions).map((s) => ({ id: s.id, name: s.name })),
        models: status?.models ?? [],
        onOpenSession: props.onOpenSession ? (target) => {
          props.close?.();
          props.onOpenSession?.(target);
        } : void 0
      }
    ) : /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
      notice && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "div",
        {
          style: {
            padding: "8px 12px",
            borderRadius: "6px",
            fontSize: "12px",
            background: notice.kind === "ok" ? "rgba(34, 197, 94, 0.14)" : "rgba(239, 68, 68, 0.14)",
            border: `1px solid ${notice.kind === "ok" ? "rgba(34, 197, 94, 0.4)" : "rgba(239, 68, 68, 0.4)"}`
          },
          children: notice.text
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: cardStyle2, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { fontWeight: 600 }, children: t("globalSettings") }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "10px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("providerName") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                style: inputStyle2,
                value: draft.providerName,
                onChange: (e) => updateDraft({ providerName: e.target.value })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("defaultBaseUrl") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                style: inputStyle2,
                value: draft.defaultBaseUrl,
                onChange: (e) => updateDraft({ defaultBaseUrl: e.target.value })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("defaultProtocol") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
              "select",
              {
                style: inputStyle2,
                value: draft.defaultProtocol,
                onChange: (e) => updateDraft({ defaultProtocol: e.target.value }),
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "openai-completions", children: "OpenAI Completions (/chat/completions)" }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "anthropic-messages", children: "Anthropic Messages (/messages)" }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "openai-responses", children: "OpenAI Responses (/responses)" })
                ]
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("cacheTtlSec") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "number",
                min: 5,
                style: inputStyle2,
                value: Math.round(draft.cacheTtlMs / 1e3),
                onChange: (e) => updateDraft({ cacheTtlMs: Math.max(5, Number(e.target.value) || 300) * 1e3 })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("quotaPollSec") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "number",
                min: 10,
                style: inputStyle2,
                value: Math.round(draft.quotaPollIntervalMs / 1e3),
                onChange: (e) => updateDraft({ quotaPollIntervalMs: Math.max(10, Number(e.target.value) || 120) * 1e3 })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("quotaApiBaseUrl") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                style: inputStyle2,
                value: draft.quotaApiBaseUrl,
                onChange: (e) => updateDraft({ quotaApiBaseUrl: e.target.value })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("usageRetentionDays") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "number",
                min: 0,
                style: inputStyle2,
                value: draft.usageRetentionDays,
                onChange: (e) => updateDraft({ usageRetentionDays: Math.max(0, Number(e.target.value) || 0) })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("usageMaxRecords") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "number",
                min: 100,
                style: inputStyle2,
                value: draft.usageMaxRecords,
                onChange: (e) => updateDraft({ usageMaxRecords: Math.max(100, Number(e.target.value) || 1e4) })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("usageLogDir") }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                style: inputStyle2,
                value: draft.usageLogDir,
                placeholder: "~/.dsh/opendesign-usage",
                onChange: (e) => updateDraft({ usageLogDir: e.target.value })
              }
            )
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", alignItems: "center", gap: "6px", alignSelf: "end", paddingBottom: "6px", cursor: "pointer" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "checkbox",
                checked: draft.subagentPriorityDispatch,
                onChange: (e) => updateDraft({ subagentPriorityDispatch: e.target.checked })
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px" }, children: t("subagentPriorityDispatch") })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", alignItems: "center", gap: "6px", alignSelf: "end", paddingBottom: "6px", cursor: "pointer" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              "input",
              {
                type: "checkbox",
                checked: draft.usageTrackingEnabled,
                onChange: (e) => updateDraft({ usageTrackingEnabled: e.target.checked })
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px" }, children: t("usageTrackingEnabled") })
          ] })
        ] })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "10px" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { fontWeight: 600 }, children: [
          t("subscriptionsTitle"),
          " (",
          draft.subscriptions.length,
          ")"
        ] }),
        draft.subscriptions.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { ...cardStyle2, opacity: 0.75 }, children: t("noSubscriptions") }),
        draft.subscriptions.map((sub, index) => {
          const live = status?.subscriptions.find((s) => s.id === sub.id);
          const sharePct = live && totalEffectiveWeight > 0 ? Math.round(live.effectiveWeight / totalEffectiveWeight * 100) : 0;
          const isConfigExpanded = Boolean(expandedConfig[sub.id]);
          const showAdvanced = expandedQuota[sub.id] ?? Boolean(sub.workspaceId || sub.quotaUrl);
          const secDraft = secretInputs[sub.id] ?? {};
          const activeConcurrency = live?.activeConcurrency ?? 0;
          const maxConcurrency = live?.maxConcurrency ?? (sub.maxConcurrency && sub.maxConcurrency >= 1 ? Math.floor(sub.maxConcurrency) : 10);
          const concurrencyRatio = maxConcurrency > 0 ? activeConcurrency / maxConcurrency : 0;
          const concurrencyFull = maxConcurrency > 0 && activeConcurrency >= maxConcurrency;
          const concurrencyWarn = !concurrencyFull && concurrencyRatio >= 0.8;
          const concurrencyActive = activeConcurrency > 0;
          const concurrencyColor = concurrencyFull ? "#ef4444" : concurrencyWarn ? "#f59e0b" : concurrencyActive ? "#3b82f6" : "inherit";
          const concurrencyBg = concurrencyFull ? "rgba(239, 68, 68, 0.14)" : concurrencyWarn ? "rgba(245, 158, 11, 0.14)" : concurrencyActive ? "rgba(59, 130, 246, 0.14)" : "rgba(128, 128, 128, 0.12)";
          const concurrencyBorder = concurrencyFull ? "rgba(239, 68, 68, 0.4)" : concurrencyWarn ? "rgba(245, 158, 11, 0.4)" : concurrencyActive ? "rgba(59, 130, 246, 0.4)" : "var(--dsw-color-border-primary, rgba(128, 128, 128, 0.3))";
          return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: cardStyle2, children: [
            /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "input",
                  {
                    type: "checkbox",
                    checked: sub.enabled,
                    onChange: (e) => updateSub(index, { enabled: e.target.checked })
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "strong",
                  {
                    style: { cursor: "pointer", userSelect: "none" },
                    title: isConfigExpanded ? t("collapseConfig") : t("expandConfig"),
                    onClick: () => setExpandedConfig((prev) => ({ ...prev, [sub.id]: !isConfigExpanded })),
                    children: sub.name || sub.id
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "11px", opacity: 0.7, padding: "2px 6px", borderRadius: "4px", border: "1px solid currentColor" }, children: live?.apiKeyConfigured ? `${t("apiKeyConfigured")} (${live.apiKeyPreview ?? "\u2022\u2022\u2022\u2022"})` : t("apiKeyMissing") }),
                live?.inCooldown && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: { fontSize: "11px", color: "#ef4444", fontWeight: 600 }, children: [
                  t("cooldown"),
                  " (",
                  Math.ceil(live.cooldownRemainingMs / 1e3),
                  "s)"
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
                "div",
                {
                  title: `${t("sessionConcurrency")}: ${activeConcurrency}/${maxConcurrency}`,
                  style: {
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "12px",
                    fontWeight: 600,
                    padding: "3px 10px",
                    borderRadius: "999px",
                    color: concurrencyColor,
                    background: concurrencyBg,
                    border: `1px solid ${concurrencyBorder}`,
                    fontVariantNumeric: "tabular-nums"
                  },
                  children: [
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "11px", fontWeight: 500, opacity: 0.8 }, children: t("sessionConcurrency") }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                      activeConcurrency,
                      "/",
                      maxConcurrency
                    ] })
                  ]
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", gap: "6px" }, children: [
                live?.inCooldown && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", style: btnStyle2, onClick: () => handleClearCooldown(sub.id), children: t("clearCooldown") }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "button",
                  {
                    type: "button",
                    style: btnStyle2,
                    onClick: () => setQuickImportOpen((prev) => ({ ...prev, [sub.id]: !prev[sub.id] })),
                    children: t("quickImportBtn")
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "button",
                  {
                    type: "button",
                    style: btnStyle2,
                    onClick: () => handleTest(sub),
                    disabled: testingId === sub.id,
                    children: testingId === sub.id ? t("testing") : t("testSub")
                  }
                ),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { type: "button", style: btnStyle2, onClick: () => removeSubscription(index), children: t("deleteSub") })
              ] })
            ] }),
            live && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "8px", padding: "8px 10px", borderRadius: "6px", background: "rgba(128,128,128,0.08)" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "12px", flexWrap: "wrap", gap: "8px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: { display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }, children: [
                  live.quota.planTier && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "11px", fontWeight: 600, padding: "1px 6px", borderRadius: "4px", background: "rgba(34, 197, 94, 0.16)", color: "#22c55e", textTransform: "uppercase" }, children: live.quota.planTier }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { children: live.quota.status === "ok" ? `${t("quotaOk")}: ${formatRatioPercent(live.quota.remainingRatio)}` : live.quota.status === "unconfigured" ? t("quotaUnconfigured") : live.quota.status === "auth_error" ? `${t("quotaAuthError")}: ${live.quota.error ?? ""}` : `${t("quotaError")}: ${live.quota.error ?? ""}` }),
                  live.quota.balanceUsd !== void 0 && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: { opacity: 0.78 }, children: [
                    "\xB7 Wallet ",
                    formatUsd(live.quota.balanceUsd)
                  ] })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                  t("effectiveWeight"),
                  ": ",
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: live.effectiveWeight.toFixed(1) }),
                  " (",
                  sharePct,
                  "%)"
                ] })
              ] }),
              live.quota.windows && live.quota.windows.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }, children: live.quota.windows.map((win) => {
                const resetStr = formatResetCountdown(win.resetsAt);
                return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "11px", opacity: 0.88 }, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: win.label }),
                      ": ",
                      formatRatioPercent(win.remainingRatio)
                    ] }),
                    resetStr && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { opacity: 0.7 }, children: resetStr })
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { height: "6px", borderRadius: "3px", background: "rgba(128,128,128,0.2)", overflow: "hidden" }, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "div",
                    {
                      style: {
                        height: "100%",
                        width: formatRatioPercent(win.remainingRatio),
                        background: win.remainingRatio > 0.25 ? "#22c55e" : win.remainingRatio > 0.05 ? "#f59e0b" : "#ef4444",
                        transition: "width 0.2s ease"
                      }
                    }
                  ) })
                ] }, win.label);
              }) }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { height: "6px", borderRadius: "3px", background: "rgba(128,128,128,0.2)", overflow: "hidden" }, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "div",
                {
                  style: {
                    height: "100%",
                    width: formatRatioPercent(live.quota.remainingRatio),
                    background: live.quota.remainingRatio > 0.25 ? "#22c55e" : live.quota.remainingRatio > 0.05 ? "#f59e0b" : "#ef4444",
                    transition: "width 0.2s ease"
                  }
                }
              ) }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", gap: "16px", fontSize: "11px", opacity: 0.8, flexWrap: "wrap" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                  t("pinnedSessions"),
                  ": ",
                  live.pinnedSessions
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                  t("cacheHitRate"),
                  ": ",
                  Math.round(live.stats.cacheHitRatio * 100),
                  "% (read ",
                  live.stats.cacheReadTokens,
                  ")"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                  t("requestsCount"),
                  ": ",
                  live.stats.requests,
                  " / ",
                  live.stats.failures
                ] })
              ] })
            ] }),
            quickImportOpen[sub.id] && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "8px", padding: "10px 12px", borderRadius: "8px", border: "1px dashed var(--dsw-color-accent, #2563eb)", background: "rgba(37, 99, 235, 0.06)" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { fontSize: "12px", opacity: 0.9 }, children: t("quickImportGuide") }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" }, children: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "button",
                {
                  type: "button",
                  style: primaryBtnStyle,
                  disabled: importingId === sub.id,
                  onClick: () => handleClipboardImport(sub, index),
                  children: importingId === sub.id ? t("quickImporting") : t("quickImportClipboard")
                }
              ) }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                "textarea",
                {
                  rows: 3,
                  style: { ...inputStyle2, fontFamily: "monospace", fontSize: "11px", resize: "vertical" },
                  placeholder: t("quickImportPlaceholder"),
                  value: quickImportText[sub.id] ?? "",
                  onChange: (e) => setQuickImportText((prev) => ({ ...prev, [sub.id]: e.target.value }))
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }, children: [
                (discoveredWs[sub.id]?.length ?? 0) > 1 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", alignItems: "center", gap: "6px", fontSize: "12px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
                    t("discoveredWorkspaces"),
                    ":"
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "select",
                    {
                      style: { ...inputStyle2, width: "auto" },
                      value: sub.workspaceId ?? "",
                      onChange: (e) => updateSub(index, { workspaceId: e.target.value }),
                      children: discoveredWs[sub.id].map((ws) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: ws.id, children: ws.name ? `${ws.name} (${ws.id})` : ws.id }, ws.id))
                    }
                  )
                ] }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", {}),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                  "button",
                  {
                    type: "button",
                    style: btnStyle2,
                    disabled: importingId === sub.id || !(quickImportText[sub.id] ?? "").trim(),
                    onClick: () => submitQuickImport(sub, index, quickImportText[sub.id] ?? ""),
                    children: importingId === sub.id ? t("quickImporting") : t("quickImportApply")
                  }
                )
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { children: /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
              "button",
              {
                type: "button",
                style: {
                  ...btnStyle2,
                  padding: "4px 10px",
                  fontSize: "12px",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px"
                },
                onClick: () => setExpandedConfig((prev) => ({ ...prev, [sub.id]: !isConfigExpanded })),
                children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { children: isConfigExpanded ? "\u25BE" : "\u25B8" }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { children: isConfigExpanded ? t("collapseConfig") : t("expandConfig") })
                ]
              }
            ) }),
            isConfigExpanded && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "8px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: "Name" }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "input",
                    {
                      style: inputStyle2,
                      value: sub.name,
                      onChange: (e) => updateSub(index, { name: e.target.value })
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("apiKey") }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "input",
                    {
                      type: "password",
                      style: inputStyle2,
                      placeholder: t("apiKeyPlaceholder"),
                      value: secDraft.apiKey ?? "",
                      onChange: (e) => {
                        const val = e.target.value;
                        setSecretInputs((prev) => ({ ...prev, [sub.id]: { ...prev[sub.id], apiKey: val } }));
                        setDirty(true);
                      }
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("weight") }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "input",
                    {
                      type: "number",
                      min: 0,
                      max: 1e4,
                      style: inputStyle2,
                      value: sub.weight,
                      onChange: (e) => updateSub(index, { weight: Math.max(0, Number(e.target.value) || 0) })
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("maxConcurrency") }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "input",
                    {
                      type: "number",
                      min: 1,
                      max: 1e3,
                      style: inputStyle2,
                      value: sub.maxConcurrency ?? 10,
                      onChange: (e) => updateSub(index, { maxConcurrency: Math.min(1e3, Math.max(1, Math.floor(Number(e.target.value) || 10))) })
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("protocol") }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
                    "select",
                    {
                      style: inputStyle2,
                      value: sub.protocol ?? "",
                      onChange: (e) => updateSub(index, { protocol: e.target.value || void 0 }),
                      children: [
                        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: t("protocolInherit") }),
                        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "openai-completions", children: "OpenAI Completions" }),
                        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "anthropic-messages", children: "Anthropic Messages" }),
                        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "openai-responses", children: "OpenAI Responses" })
                      ]
                    }
                  )
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("baseUrl") }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                    "input",
                    {
                      style: inputStyle2,
                      placeholder: draft.defaultBaseUrl,
                      value: sub.baseUrl ?? "",
                      onChange: (e) => updateSub(index, { baseUrl: e.target.value })
                    }
                  )
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
                  "button",
                  {
                    type: "button",
                    style: { ...btnStyle2, padding: "4px 8px", fontSize: "11px" },
                    onClick: () => setExpandedQuota((prev) => ({ ...prev, [sub.id]: !showAdvanced })),
                    children: [
                      showAdvanced ? "\u25BE " : "\u25B8 ",
                      t("advancedQuota")
                    ]
                  }
                ),
                showAdvanced && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "8px", marginTop: "8px" }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("workspaceId") }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                      "input",
                      {
                        style: inputStyle2,
                        value: sub.workspaceId ?? "",
                        onChange: (e) => updateSub(index, { workspaceId: e.target.value })
                      }
                    )
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("sessionToken") }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                      "input",
                      {
                        type: "password",
                        style: inputStyle2,
                        placeholder: t("sessionTokenPlaceholder"),
                        value: secDraft.sessionToken ?? "",
                        onChange: (e) => {
                          const val = e.target.value;
                          setSecretInputs((prev) => ({ ...prev, [sub.id]: { ...prev[sub.id], sessionToken: val } }));
                          setDirty(true);
                        }
                      }
                    )
                  ] }),
                  /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("quotaUrl") }),
                    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
                      "input",
                      {
                        style: inputStyle2,
                        value: sub.quotaUrl ?? "",
                        onChange: (e) => updateSub(index, { quotaUrl: e.target.value })
                      }
                    )
                  ] })
                ] })
              ] })
            ] })
          ] }, sub.id);
        })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: cardStyle2, children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { fontWeight: 600 }, children: t("modelsTitle") }),
        status && status.models.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" }, children: status.models.map((m) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "span",
          {
            style: {
              fontSize: "12px",
              padding: "3px 8px",
              borderRadius: "999px",
              border: "1px solid var(--dsw-color-border-primary, rgba(128,128,128,0.3))"
            },
            children: [
              m.name,
              " ",
              /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { style: { opacity: 0.6 }, children: [
                "(",
                m.id,
                ")"
              ] })
            ]
          },
          m.id
        )) }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { style: { fontSize: "12px", opacity: 0.7 }, children: t("modelsEmpty") })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" }, children: [
        dirty && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            style: btnStyle2,
            disabled: saving,
            onClick: () => {
              const current = form?.getSnapshot().value;
              setDraft({
                ...DEFAULT_CONFIG,
                ...current ?? {},
                subscriptions: (current?.subscriptions ?? []).map((s) => ({ ...s }))
              });
              setSecretInputs({});
              setDirty(false);
              setNotice(null);
            },
            children: t("discard")
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "button",
          {
            type: "button",
            style: {
              ...primaryBtnStyle,
              opacity: !dirty && !hasUnsavedSecrets || saving ? 0.5 : 1
            },
            disabled: !dirty && !hasUnsavedSecrets || saving,
            onClick: handleSave,
            children: saving ? t("saving") : t("saveSettings")
          }
        )
      ] })
    ] })
  ] });
}

// src/client/OpenDesignMainPanel.tsx
var import_jsx_runtime3 = require("react/jsx-runtime");
function OpenDesignPanelIcon({ size = 16 }) {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 16 16",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.4",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("path", { d: "M8 2.2 13.5 5 8 7.8 2.5 5 8 2.2Z" }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("path", { d: "M2.5 8 8 10.8 13.5 8" }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("path", { d: "M2.5 11 8 13.8 13.5 11" })
      ]
    }
  );
}
function OpenDesignMainPanel(props) {
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
    "div",
    {
      style: {
        height: "100%",
        width: "100%",
        overflowY: "auto",
        overflowX: "hidden",
        boxSizing: "border-box",
        padding: "28px clamp(20px, 4vw, 48px) 48px",
        color: "var(--dsw-alias-label-primary, var(--dsw-color-text-primary, inherit))"
      },
      children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
        "div",
        {
          style: {
            maxWidth: "960px",
            width: "100%",
            margin: "0 auto"
          },
          children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(OpenDesignSettingsPanel, { ...props, view: "page" })
        }
      )
    }
  );
}

// src/client/locales.ts
var zh = {
  title: "OpenDesign \u8BA2\u9605\u7BA1\u7406",
  sidebarLabel: "OpenDesign \u8BA2\u9605",
  summary: "\u7EDF\u4E00\u805A\u5408\u591A\u4E2A OpenDesign \u8BA2\u9605\uFF08API Key\uFF09\uFF0C\u7F13\u5B58\u4EB2\u548C\u4F18\u5148\u5E76\u6309\u5269\u4F59\u989D\u5EA6\u6743\u91CD\u81EA\u52A8\u5207\u6362\u3002",
  refreshAll: "\u5237\u65B0\u989D\u5EA6\u4E0E\u6A21\u578B",
  refreshing: "\u5237\u65B0\u4E2D\u2026",
  refreshDone: "\u5237\u65B0\u5B8C\u6210\uFF1A{models} \u4E2A\u6A21\u578B\uFF0C{subs} \u4E2A\u8BA2\u9605\u3002",
  refreshWarnings: "\u5237\u65B0\u5B8C\u6210\u4F46\u6709\u95EE\u9898\uFF1A",
  noModelsWarning: "\u5F53\u524D\u6CA1\u6709\u4EFB\u4F55\u53EF\u7528\u6A21\u578B\uFF1A\u8BF7\u68C0\u67E5 API Key\u3001Base URL \u4E0E\u51FA\u7F51\u8FDE\u901A\u6027\u3002",
  addSubscription: "\u6DFB\u52A0\u8BA2\u9605",
  saveSettings: "\u4FDD\u5B58\u914D\u7F6E",
  saving: "\u4FDD\u5B58\u4E2D\u2026",
  saved: "\u5DF2\u4FDD\u5B58",
  discard: "\u653E\u5F03\u66F4\u6539",
  globalSettings: "\u5168\u5C40\u8DEF\u7531\u8BBE\u7F6E",
  providerName: "\u663E\u793A\u540D\u79F0",
  defaultBaseUrl: "\u9ED8\u8BA4 Base URL",
  defaultProtocol: "\u9ED8\u8BA4\u534F\u8BAE",
  quotaApiBaseUrl: "OpenDesign \u989D\u5EA6 API \u57DF\u540D",
  cacheTtlSec: "\u7F13\u5B58\u4EB2\u548C TTL\uFF08\u79D2\uFF09",
  quotaPollSec: "\u989D\u5EA6\u8F6E\u8BE2\u95F4\u9694\uFF08\u79D2\uFF09",
  subagentPriorityDispatch: "\u5B50\u667A\u80FD\u4F53\u6309\u4F18\u5148\u7EA7\u6D3E\u53D1\uFF08\u5269\u4F59\u989D\u5EA6 + \u672A\u6EE1\u8F7D\u4F18\u5148\uFF09",
  subscriptionsTitle: "\u8BA2\u9605\u5217\u8868",
  noSubscriptions: "\u6682\u672A\u6DFB\u52A0\u4EFB\u4F55 OpenDesign \u8BA2\u9605\uFF0C\u70B9\u51FB\u4E0A\u65B9\u300C\u6DFB\u52A0\u8BA2\u9605\u300D\u6DFB\u52A0 API Key\u3002",
  enabled: "\u542F\u7528",
  disabled: "\u5DF2\u505C\u7528",
  weight: "\u57FA\u7840\u6743\u91CD",
  effectiveWeight: "\u5F53\u524D\u6709\u6548\u6743\u91CD",
  protocol: "\u534F\u8BAE",
  protocolInherit: "\u8DDF\u968F\u9ED8\u8BA4",
  baseUrl: "Base URL\uFF08\u53EF\u9009\u8986\u76D6\uFF09",
  apiKey: "\u63A8\u7406 API Key",
  apiKeyPlaceholder: "\u8F93\u5165\u65B0\u7684 API Key\uFF08\u7559\u7A7A\u4FDD\u6301\u4E0D\u53D8\uFF09",
  apiKeyConfigured: "\u5DF2\u914D\u7F6E Key",
  apiKeyMissing: "\u672A\u914D\u7F6E Key",
  advancedQuota: "\u8FDC\u7AEF\u989D\u5EA6\u914D\u7F6E\uFF08\u53EF\u9009\uFF09",
  quickImportBtn: "\u4E00\u952E\u5BFC\u5165\u989D\u5EA6",
  quickImportGuide: "\u5728\u5DF2\u767B\u5F55\u7684 open-design.ai \u9875\u9762\u6309 F12 -> Network\uFF0C\u53F3\u952E\u4EFB\u610F\u8BF7\u6C42\u70B9\u51FB\u300CCopy as cURL\u300D\uFF08\u6216\u590D\u5236 Cookie\uFF09\uFF0C\u56DE\u6765\u70B9\u51FB\u4E0B\u65B9\u6309\u94AE\u5373\u53EF\u81EA\u52A8\u63D0\u53D6\u51ED\u8BC1\u5E76\u8BC6\u522B Workspace ID\uFF1A",
  quickImportClipboard: "\u4ECE\u526A\u8D34\u677F\u4E00\u952E\u5BFC\u5165",
  quickImportPlaceholder: "\u4E5F\u53EF\u76F4\u63A5\u5728\u6B64\u7C98\u8D34 Copy as cURL\u3001Cookie \u5B57\u7B26\u4E32\u6216 Session Token\u2026",
  quickImportApply: "\u8BC6\u522B\u5E76\u7ED1\u5B9A",
  quickImporting: "\u6B63\u5728\u8BC6\u522B\u4E0E\u7ED1\u5B9A\u2026",
  quickImportSuccess: "\u8FDC\u7AEF\u989D\u5EA6\u5DF2\u81EA\u52A8\u7ED1\u5B9A\uFF01\u8BF7\u70B9\u51FB\u53F3\u4E0B\u89D2\u300C\u4FDD\u5B58\u914D\u7F6E\u300D\u6301\u4E45\u5316\u3002",
  quickImportClipboardDenied: "\u672A\u80FD\u8BFB\u53D6\u526A\u8D34\u677F\uFF0C\u8BF7\u5728\u4E0B\u65B9\u8F93\u5165\u6846\u6309 Ctrl+V \u7C98\u8D34\u540E\u70B9\u51FB\u300C\u8BC6\u522B\u5E76\u7ED1\u5B9A\u300D\u3002",
  quickImportFailed: "\u5BFC\u5165\u5931\u8D25",
  discoveredWorkspaces: "\u9009\u62E9\u53D1\u73B0\u7684 Workspace",
  workspaceId: "Workspace ID\uFF08\u53EF\u9009\uFF09",
  sessionToken: "Session Token / \u63A7\u5236\u51ED\u8BC1\uFF08\u53EF\u9009\uFF09",
  sessionTokenPlaceholder: "\u8F93\u5165 __Secure-better-auth.session_token \u6216\u63A7\u5236\u5BC6\u94A5\uFF08\u7559\u7A7A\u4FDD\u6301\u4E0D\u53D8\uFF09",
  quotaUrl: "\u81EA\u5B9A\u4E49\u989D\u5EA6\u63A5\u53E3 URL\uFF08\u53EF\u9009\uFF09",
  quotaOk: "\u8FDC\u7AEF\u989D\u5EA6\u6B63\u5E38",
  quotaUnconfigured: "\u4EC5\u63A8\u7406 Key \xB7 \u9759\u6001\u6743\u91CD\u6A21\u5F0F",
  quotaAuthError: "\u989D\u5EA6\u51ED\u8BC1\u9274\u6743\u5931\u8D25",
  quotaError: "\u989D\u5EA6\u67E5\u8BE2\u5931\u8D25",
  cooldown: "\u51B7\u5374\u4E2D",
  clearCooldown: "\u6E05\u9664\u51B7\u5374",
  testSub: "\u6D4B\u8BD5\u8FDE\u63A5",
  testing: "\u6D4B\u8BD5\u4E2D\u2026",
  deleteSub: "\u5220\u9664",
  pinnedSessions: "\u7F13\u5B58\u7C98\u6027\u4F1A\u8BDD",
  sessionConcurrency: "\u4F1A\u8BDD\u5E76\u884C\u6570",
  maxConcurrency: "\u6700\u5927\u4F1A\u8BDD\u5E76\u884C\u6570",
  expandConfig: "\u5C55\u5F00\u914D\u7F6E",
  collapseConfig: "\u6536\u8D77\u914D\u7F6E",
  cacheHitRate: "\u7F13\u5B58\u547D\u4E2D\u7387",
  requestsCount: "\u8BF7\u6C42 / \u5931\u8D25",
  modelsTitle: "\u7EDF\u4E00 OpenDesign \u6A21\u578B\u5217\u8868",
  modelsEmpty: "\u6682\u65E0\u53D1\u73B0\u6A21\u578B\uFF08\u8BF7\u81F3\u5C11\u914D\u7F6E\u4E00\u4E2A\u6709\u6548\u8BA2\u9605\u6216\u4FDD\u7559\u9ED8\u8BA4\u6A21\u578B\u5217\u8868\uFF09\u3002",
  saveSuccess: "\u8BA2\u9605\u914D\u7F6E\u5DF2\u4FDD\u5B58\u5E76\u7ACB\u5373\u751F\u6548\u3002",
  saveFailed: "\u4FDD\u5B58\u5931\u8D25",
  keySaved: "\u51ED\u8BC1\u5DF2\u5199\u5165\u5B89\u5168\u5B58\u50A8\u3002",
  testPassed: "\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7",
  testFailed: "\u8FDE\u63A5\u6D4B\u8BD5\u5931\u8D25",
  tabSubscriptions: "\u8BA2\u9605\u4E0E\u8DEF\u7531",
  tabUsage: "\u4F1A\u8BDD\u4E0E\u7528\u91CF\u8BB0\u5F55",
  usageTrackingEnabled: "\u542F\u7528\u4F1A\u8BDD\u4E0E\u7528\u91CF\u8BB0\u5F55",
  usageRetentionDays: "\u8BB0\u5F55\u4FDD\u7559\u5929\u6570\uFF080=\u6C38\u4E45\uFF09",
  usageMaxRecords: "\u6700\u5927\u4FDD\u7559\u6761\u6570",
  usageLogDir: "\u65E5\u5FD7\u76EE\u5F55\uFF08\u7559\u7A7A\u4E3A\u9ED8\u8BA4\uFF09",
  usageTotalCost: "\u7D2F\u8BA1\u6807\u4EF7\u91D1\u989D",
  usageWalletDebit: "\u94B1\u5305\u5B9E\u6263",
  usagePlanDeducted: "Coding Plan \u62B5\u6263",
  usageReconciledLabel: "\u5B98\u65B9\u5BF9\u8D26",
  usageEstimatedLabel: "\u4F30\u7B97",
  usageActualLabel: "\u7CBE\u786E",
  usageUnknownLabel: "\u672A\u77E5",
  usageUnknownCostHint: "\u672A\u5B9A\u4EF7",
  usageQuotaStatusOk: "\u6B63\u5E38",
  usageQuotaStatusError: "\u989D\u5EA6\u67E5\u8BE2\u5931\u8D25",
  usageQuotaStatusAuthError: "\u51ED\u8BC1\u9274\u6743\u5931\u8D25",
  usageQuotaStatusUnconfigured: "\u672A\u914D\u7F6E\u989D\u5EA6\u63A5\u53E3",
  usageQuotaUnavailable: "\u672A\u53D6\u5F97",
  usageRequestsLabel: "\u8BF7\u6C42\u6B21\u6570 / \u6210\u529F\u7387",
  usageTokensLabel: "Token \u660E\u7EC6",
  usageUncachedInput: "\u672A\u7F13\u5B58\u8F93\u5165",
  usageCacheRead: "\u7F13\u5B58\u8BFB\u53D6",
  usageCacheWrite: "\u7F13\u5B58\u5199\u5165",
  usageOutput: "\u8F93\u51FA",
  usageReasoning: "\u63A8\u7406",
  usageRange24h: "\u6700\u8FD1 24 \u5C0F\u65F6",
  usageRange7d: "\u6700\u8FD1 7 \u5929",
  usageRange30d: "\u6700\u8FD1 30 \u5929",
  usageRangeAll: "\u5168\u90E8\u65F6\u95F4",
  usageAllSubscriptions: "\u5168\u90E8\u8BA2\u9605",
  usageAllModels: "\u5168\u90E8\u6A21\u578B",
  usageAllStatuses: "\u5168\u90E8\u72B6\u6001",
  usageStatusSuccess: "\u6210\u529F",
  usageStatusError: "\u5931\u8D25",
  usageStatusAborted: "\u4E2D\u6B62",
  usageSearchPlaceholder: "\u641C\u7D22\u6807\u9898 / \u5DE5\u4F5C\u533A / \u5B50\u667A\u80FD\u4F53 / \u4F1A\u8BDD ID / \u6A21\u578B / \u8BA2\u9605\u2026",
  usageIncludeUnassigned: "\u663E\u793A\u65E0\u4F1A\u8BDD\u8F85\u52A9\u8C03\u7528",
  usageRefresh: "\u5237\u65B0",
  usageSyncBilling: "\u540C\u6B65\u5B98\u65B9\u8D26\u5355",
  usageSyncing: "\u540C\u6B65\u4E2D\u2026",
  usageSyncDone: "\u5DF2\u540C\u6B65\u5B98\u65B9\u8D26\u5355",
  usageExportJson: "\u5BFC\u51FA JSON",
  usageExportCsv: "\u5BFC\u51FA CSV",
  usageClear: "\u6E05\u7A7A\u8BB0\u5F55",
  usageClearConfirm: "\u786E\u8BA4\u6E05\u7A7A\uFF1F",
  usageViewSession: "\u6309\u4F1A\u8BDD",
  usageViewSubscription: "\u6309\u8BA2\u9605",
  usageViewModel: "\u6309\u6A21\u578B",
  usageEmpty: "\u6682\u65E0\u7B26\u5408\u6761\u4EF6\u7684\u8C03\u7528\u8BB0\u5F55\u3002",
  usageSessionCol: "\u4F1A\u8BDD / \u5206\u7EC4",
  usageModelsCol: "\u8C03\u7528\u6A21\u578B",
  usageSubsCol: "\u4F7F\u7528\u8BA2\u9605",
  usageTokensCol: "\u672A\u7F13\u5B58 / \u7F13\u5B58\u8BFB / \u8F93\u51FA",
  usageCostCol: "\u91D1\u989D / \u62B5\u6263",
  usageLastSeenCol: "\u6700\u8FD1\u8C03\u7528",
  usageCallTime: "\u65F6\u95F4",
  usageCallModel: "\u6A21\u578B / \u63A8\u7406",
  usageCallSub: "\u8BA2\u9605 / \u8DEF\u7531",
  usageCallStatus: "\u72B6\u6001 / \u8017\u65F6",
  usageCallTokens: "Token \u5206\u5E03",
  usageCallCost: "\u91D1\u989D\u4E0E\u6765\u6E90",
  usageCallQuota: "\u8C03\u7528\u65F6\u8BA2\u9605\u989D\u5EA6",
  usageUnassignedBadge: "\u8F85\u52A9/\u65E0\u4F1A\u8BDD",
  usageFailoverBadge: "\u6545\u969C\u8F6C\u79FB",
  usageOpenSession: "\u6253\u5F00\u4F1A\u8BDD",
  usageSessionUnavailable: "\u4F1A\u8BDD\u4E0D\u53EF\u6253\u5F00\uFF08\u5DF2\u5F52\u6863\u6216\u5DF2\u5220\u9664\uFF09",
  usageSubagentsBadge: "+{count} \u4E2A\u5B50\u667A\u80FD\u4F53",
  usageMainConversation: "\u4E3B\u5BF9\u8BDD (Main)",
  usageSubagentFallback: "\u5B50\u667A\u80FD\u4F53",
  exportConfig: "\u5BFC\u51FA\u914D\u7F6E",
  exportingConfig: "\u5BFC\u51FA\u4E2D\u2026",
  exportConfigSuccess: "\u914D\u7F6E\u6587\u4EF6\u5DF2\u5BFC\u51FA\uFF08\u542B {count} \u4E2A\u8BA2\u9605\uFF09\u3002",
  exportConfigFailed: "\u5BFC\u51FA\u914D\u7F6E\u5931\u8D25",
  importConfig: "\u5BFC\u5165\u914D\u7F6E",
  importingConfig: "\u5BFC\u5165\u4E2D\u2026",
  importConfigSuccess: "\u914D\u7F6E\u5DF2\u5BFC\u5165\u5E76\u751F\u6548\uFF08{subs} \u4E2A\u8BA2\u9605\uFF0C{creds} \u4E2A\u51ED\u8BC1\uFF09\u3002",
  importConfigFailed: "\u5BFC\u5165\u914D\u7F6E\u5931\u8D25"
};
var en = {
  title: "OpenDesign Subscriptions",
  sidebarLabel: "OpenDesign",
  summary: "Aggregate multiple OpenDesign API keys under one unified model list with cache-first affinity and quota-weighted routing.",
  refreshAll: "Refresh Quotas & Models",
  refreshing: "Refreshing\u2026",
  refreshDone: "Refresh complete: {models} models, {subs} subscriptions.",
  refreshWarnings: "Refresh finished with problems:",
  noModelsWarning: "No models available: check API key, base URL, and outbound connectivity.",
  addSubscription: "Add Subscription",
  saveSettings: "Save Changes",
  saving: "Saving\u2026",
  saved: "Saved",
  discard: "Discard",
  globalSettings: "Global Routing Settings",
  providerName: "Provider Display Name",
  defaultBaseUrl: "Default Base URL",
  defaultProtocol: "Default Protocol",
  quotaApiBaseUrl: "OpenDesign Quota API Base",
  cacheTtlSec: "Cache Affinity TTL (sec)",
  quotaPollSec: "Quota Poll Interval (sec)",
  subagentPriorityDispatch: "Subagent Priority Dispatch (Remaining Quota & Spare Capacity)",
  subscriptionsTitle: "Subscriptions",
  noSubscriptions: 'No OpenDesign subscriptions yet. Click "Add Subscription" to add your API key.',
  enabled: "Enabled",
  disabled: "Disabled",
  weight: "Base Weight",
  effectiveWeight: "Effective Weight",
  protocol: "Protocol",
  protocolInherit: "Use Default",
  baseUrl: "Base URL (Optional Override)",
  apiKey: "Inference API Key",
  apiKeyPlaceholder: "Enter new API key (leave blank to keep existing)",
  apiKeyConfigured: "Key Configured",
  apiKeyMissing: "Key Missing",
  advancedQuota: "Remote Quota Polling (Optional)",
  quickImportBtn: "1-Click Quota Import",
  quickImportGuide: "In your signed-in open-design.ai tab, open DevTools (F12) -> Network, right-click any request -> Copy as cURL (or copy Cookie), then click below to auto-extract credentials & Workspace ID:",
  quickImportClipboard: "Import from Clipboard",
  quickImportPlaceholder: "Or paste Copy as cURL, raw Cookie header, or Session Token here\u2026",
  quickImportApply: "Detect & Bind",
  quickImporting: "Detecting & binding\u2026",
  quickImportSuccess: 'Quota credentials bound! Click "Save Changes" to persist.',
  quickImportClipboardDenied: 'Clipboard access blocked. Paste with Ctrl+V below and click "Detect & Bind".',
  quickImportFailed: "Import failed",
  discoveredWorkspaces: "Select Discovered Workspace",
  workspaceId: "Workspace ID (Optional)",
  sessionToken: "Session Token / Control Key (Optional)",
  sessionTokenPlaceholder: "Enter __Secure-better-auth.session_token or control key (leave blank to keep)",
  quotaUrl: "Custom Quota Endpoint URL (Optional)",
  quotaOk: "Remote Quota Active",
  quotaUnconfigured: "Inference Key Only \xB7 Static Weight",
  quotaAuthError: "Quota Auth Error",
  quotaError: "Quota Fetch Error",
  cooldown: "Cooldown",
  clearCooldown: "Clear Cooldown",
  testSub: "Test",
  testing: "Testing\u2026",
  deleteSub: "Remove",
  pinnedSessions: "Cache-Pinned Sessions",
  sessionConcurrency: "Concurrent Sessions",
  maxConcurrency: "Max Concurrent Sessions",
  expandConfig: "Show Config",
  collapseConfig: "Hide Config",
  cacheHitRate: "Cache Hit Rate",
  requestsCount: "Requests / Failures",
  modelsTitle: "Unified OpenDesign Model Catalog",
  modelsEmpty: "No models discovered yet.",
  saveSuccess: "Configuration saved and applied live.",
  saveFailed: "Save failed",
  keySaved: "Secret saved to credential store.",
  testPassed: "Connection test passed",
  testFailed: "Connection test failed",
  tabSubscriptions: "Subscriptions & Routing",
  tabUsage: "Sessions & Usage",
  usageTrackingEnabled: "Enable Session & Usage Tracking",
  usageRetentionDays: "Retention Days (0 = unlimited)",
  usageMaxRecords: "Max Stored Records",
  usageLogDir: "Usage Log Dir (blank = default)",
  usageTotalCost: "Total List Cost",
  usageWalletDebit: "Wallet Debit",
  usagePlanDeducted: "Coding Plan Deducted",
  usageReconciledLabel: "Reconciled",
  usageEstimatedLabel: "Estimated",
  usageActualLabel: "Actual",
  usageUnknownLabel: "Unknown",
  usageUnknownCostHint: "unpriced",
  usageQuotaStatusOk: "ok",
  usageQuotaStatusError: "quota query failed",
  usageQuotaStatusAuthError: "credential auth failed",
  usageQuotaStatusUnconfigured: "quota API not configured",
  usageQuotaUnavailable: "n/a",
  usageRequestsLabel: "Requests / Success Rate",
  usageTokensLabel: "Token Breakdown",
  usageUncachedInput: "Uncached In",
  usageCacheRead: "Cache Read",
  usageCacheWrite: "Cache Write",
  usageOutput: "Output",
  usageReasoning: "Reasoning",
  usageRange24h: "Last 24h",
  usageRange7d: "Last 7d",
  usageRange30d: "Last 30d",
  usageRangeAll: "All Time",
  usageAllSubscriptions: "All Subscriptions",
  usageAllModels: "All Models",
  usageAllStatuses: "All Statuses",
  usageStatusSuccess: "Success",
  usageStatusError: "Error",
  usageStatusAborted: "Aborted",
  usageSearchPlaceholder: "Search title / workspace / subagent / session ID / model\u2026",
  usageIncludeUnassigned: "Show auxiliary / unassigned calls",
  usageRefresh: "Refresh",
  usageSyncBilling: "Sync Official Billing",
  usageSyncing: "Syncing\u2026",
  usageSyncDone: "Official billing synced",
  usageExportJson: "Export JSON",
  usageExportCsv: "Export CSV",
  usageClear: "Clear History",
  usageClearConfirm: "Confirm Clear?",
  usageViewSession: "By Session",
  usageViewSubscription: "By Subscription",
  usageViewModel: "By Model",
  usageEmpty: "No matching usage records yet.",
  usageSessionCol: "Session / Group",
  usageModelsCol: "Models",
  usageSubsCol: "Subscriptions",
  usageTokensCol: "Uncached / Cache Read / Output",
  usageCostCol: "Cost / Deduction",
  usageLastSeenCol: "Last Seen",
  usageCallTime: "Time",
  usageCallModel: "Model / Effort",
  usageCallSub: "Subscription / Route",
  usageCallStatus: "Status / Latency",
  usageCallTokens: "Tokens",
  usageCallCost: "Cost & Source",
  usageCallQuota: "Quota at Call",
  usageUnassignedBadge: "Aux / Unassigned",
  usageFailoverBadge: "Failover",
  usageOpenSession: "Open",
  usageSessionUnavailable: "Session unavailable (archived or deleted)",
  usageSubagentsBadge: "+{count} subagent(s)",
  usageMainConversation: "Main Conversation",
  usageSubagentFallback: "Subagent",
  exportConfig: "Export Config",
  exportingConfig: "Exporting\u2026",
  exportConfigSuccess: "Config exported ({count} subscription(s)).",
  exportConfigFailed: "Export failed",
  importConfig: "Import Config",
  importingConfig: "Importing\u2026",
  importConfigSuccess: "Config imported and applied ({subs} subscription(s), {creds} credential(s)).",
  importConfigFailed: "Import failed"
};

// src/client/index.ts
var NS = "settings.opendesign";
var SETTINGS_NS = "opendesign-subscriptions";
var PACKAGE_NAME = "dsh-opendesign-subscription-manager";
var PANEL_ID = "opendesign-subscriptions";
var SIDEBAR_ORDER = 30;
var inject = ["slots", "locale", "configForms", "remote", "remote.credentials"];
function apply(ctx) {
  const t = ctx.locale.bind(NS);
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en }),
    "opendesign-subscriptions: locale dictionaries"
  );
  const form = ctx.configForms.get(SETTINGS_NS);
  const storeCredential = async (ref, value) => {
    const response = await ctx.remote.credentials.set(ref, value);
    return response.ok ? void 0 : response.error.message;
  };
  const removeCredential = async (ref) => {
    const response = await ctx.remote.credentials.unset(ref);
    return response.ok ? void 0 : response.error.message;
  };
  const getUiWorkspace = () => ctx.get("uiWorkspace");
  const openSession = (target) => {
    getUiWorkspace()?.openSession?.(target);
  };
  const injectProps = () => ({
    form,
    storeCredential,
    removeCredential,
    ...getUiWorkspace()?.openSession ? { onOpenSession: openSession } : {}
  });
  ctx.effect(
    () => ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
      name: "plugins.bundle.config",
      key: PACKAGE_NAME,
      locale: NS,
      inject: injectProps
    }, OpenDesignSettingsPanel)),
    "opendesign-subscriptions: plugins.bundle.config slot"
  );
  ctx.effect(
    () => ctx.slots.inject("settings.section", () => ctx.slots.register({
      name: "settings.section",
      id: "opendesign",
      order: 45,
      label: () => t("title"),
      locale: NS,
      inject: injectProps
    }, OpenDesignSettingsPanel)),
    "opendesign-subscriptions: settings.section slot"
  );
  ctx.effect(
    () => ctx.slots.inject("main", () => ctx.slots.register({
      name: "main",
      key: PANEL_ID,
      locale: NS,
      inject: injectProps
    }, OpenDesignMainPanel)),
    "opendesign-subscriptions: main slot"
  );
  ctx.effect(
    () => ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
      name: "sidebar.panellist",
      id: PANEL_ID,
      order: SIDEBAR_ORDER,
      label: () => t("sidebarLabel"),
      locale: NS
    }, OpenDesignPanelIcon)),
    "opendesign-subscriptions: sidebar.panellist slot"
  );
}

return module.exports}});
//# sourceMappingURL=client.js.map
