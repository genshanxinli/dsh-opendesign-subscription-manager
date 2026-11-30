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
  SETTINGS_NS: () => SETTINGS_NS,
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// src/client/OpenDesignSettingsPanel.tsx
var import_react = require("react");
var import_jsx_runtime = require("react/jsx-runtime");
var DEFAULT_CONFIG = {
  providerName: "OpenDesign",
  defaultBaseUrl: "https://amr-link.open-design.ai/v1",
  defaultProtocol: "openai-completions",
  quotaApiBaseUrl: "https://amr-api.open-design.ai",
  cacheTtlMs: 3e5,
  cooldownBaseMs: 6e4,
  cooldownMaxMs: 9e5,
  quotaPollIntervalMs: 12e4,
  subscriptions: []
};
var boxStyle = {
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  color: "var(--dsw-color-text-primary, inherit)",
  fontSize: "13px"
};
var cardStyle = {
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))",
  borderRadius: "10px",
  padding: "14px 16px",
  background: "var(--dsw-color-bg-secondary, rgba(128, 128, 128, 0.05))",
  display: "flex",
  flexDirection: "column",
  gap: "12px"
};
var inputStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "6px 10px",
  borderRadius: "6px",
  border: "1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))",
  background: "var(--dsw-color-bg-primary, transparent)",
  color: "inherit",
  fontSize: "13px"
};
var btnStyle = {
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
  ...btnStyle,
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
  const [snapshot, setSnapshot] = (0, import_react.useState)(() => form?.getSnapshot());
  const [draft, setDraft] = (0, import_react.useState)(() => ({
    ...DEFAULT_CONFIG,
    ...form?.getSnapshot().value ?? {},
    subscriptions: (form?.getSnapshot().value?.subscriptions ?? []).map((s) => ({ ...s }))
  }));
  const [dirty, setDirty] = (0, import_react.useState)(false);
  const [saving, setSaving] = (0, import_react.useState)(false);
  const [refreshing, setRefreshing] = (0, import_react.useState)(false);
  const [status, setStatus] = (0, import_react.useState)(null);
  const [notice, setNotice] = (0, import_react.useState)(null);
  const [secretInputs, setSecretInputs] = (0, import_react.useState)({});
  const [testingId, setTestingId] = (0, import_react.useState)(null);
  const [expandedQuota, setExpandedQuota] = (0, import_react.useState)({});
  const [quickImportOpen, setQuickImportOpen] = (0, import_react.useState)({});
  const [quickImportText, setQuickImportText] = (0, import_react.useState)({});
  const [importingId, setImportingId] = (0, import_react.useState)(null);
  const [discoveredWs, setDiscoveredWs] = (0, import_react.useState)({});
  (0, import_react.useEffect)(() => {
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
  const loadStatus = (0, import_react.useCallback)(async () => {
    try {
      const res = await fetchJson("api/opendesign.status", { cache: "no-store" });
      if (res.ok && res.data) {
        setStatus(res.data);
      }
    } catch {
    }
  }, []);
  (0, import_react.useEffect)(() => {
    void loadStatus();
  }, [loadStatus]);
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
        setStatus(res.data);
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
  const totalEffectiveWeight = (status?.subscriptions ?? []).reduce((sum, s) => sum + s.effectiveWeight, 0);
  const hasUnsavedSecrets = Object.values(secretInputs).some((v) => Boolean(v.apiKey?.trim() || v.sessionToken?.trim()));
  if (view === "summary") {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t("summary") });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: boxStyle, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("h3", { style: { margin: 0, fontSize: "15px" }, children: t("title") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { style: { margin: "4px 0 0", opacity: 0.75, fontSize: "12px" }, children: t("summary") })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: "8px" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: handleRefreshAll, disabled: refreshing, children: refreshing ? t("refreshing") : t("refreshAll") }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", style: primaryBtnStyle, onClick: addSubscription, children: [
          "+ ",
          t("addSubscription")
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
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontWeight: 600 }, children: t("globalSettings") }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "10px" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("providerName") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              style: inputStyle,
              value: draft.providerName,
              onChange: (e) => updateDraft({ providerName: e.target.value })
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("defaultBaseUrl") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              style: inputStyle,
              value: draft.defaultBaseUrl,
              onChange: (e) => updateDraft({ defaultBaseUrl: e.target.value })
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("defaultProtocol") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
            "select",
            {
              style: inputStyle,
              value: draft.defaultProtocol,
              onChange: (e) => updateDraft({ defaultProtocol: e.target.value }),
              children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "openai-completions", children: "OpenAI Completions (/chat/completions)" }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "anthropic-messages", children: "Anthropic Messages (/messages)" }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "openai-responses", children: "OpenAI Responses (/responses)" })
              ]
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("cacheTtlSec") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              type: "number",
              min: 5,
              style: inputStyle,
              value: Math.round(draft.cacheTtlMs / 1e3),
              onChange: (e) => updateDraft({ cacheTtlMs: Math.max(5, Number(e.target.value) || 300) * 1e3 })
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("quotaPollSec") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              type: "number",
              min: 10,
              style: inputStyle,
              value: Math.round(draft.quotaPollIntervalMs / 1e3),
              onChange: (e) => updateDraft({ quotaPollIntervalMs: Math.max(10, Number(e.target.value) || 120) * 1e3 })
            }
          )
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("quotaApiBaseUrl") }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              style: inputStyle,
              value: draft.quotaApiBaseUrl,
              onChange: (e) => updateDraft({ quotaApiBaseUrl: e.target.value })
            }
          )
        ] })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "10px" }, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { fontWeight: 600 }, children: [
        t("subscriptionsTitle"),
        " (",
        draft.subscriptions.length,
        ")"
      ] }),
      draft.subscriptions.length === 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { ...cardStyle, opacity: 0.75 }, children: t("noSubscriptions") }),
      draft.subscriptions.map((sub, index) => {
        const live = status?.subscriptions.find((s) => s.id === sub.id);
        const sharePct = live && totalEffectiveWeight > 0 ? Math.round(live.effectiveWeight / totalEffectiveWeight * 100) : 0;
        const showAdvanced = expandedQuota[sub.id] ?? Boolean(sub.workspaceId || sub.quotaUrl);
        const secDraft = secretInputs[sub.id] ?? {};
        return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", alignItems: "center", gap: "8px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  type: "checkbox",
                  checked: sub.enabled,
                  onChange: (e) => updateSub(index, { enabled: e.target.checked })
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: sub.name || sub.id }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "11px", opacity: 0.7, padding: "2px 6px", borderRadius: "4px", border: "1px solid currentColor" }, children: live?.apiKeyConfigured ? `${t("apiKeyConfigured")} (${live.apiKeyPreview ?? "\u2022\u2022\u2022\u2022"})` : t("apiKeyMissing") }),
              live?.inCooldown && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { fontSize: "11px", color: "#ef4444", fontWeight: 600 }, children: [
                t("cooldown"),
                " (",
                Math.ceil(live.cooldownRemainingMs / 1e3),
                "s)"
              ] })
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: "6px" }, children: [
              live?.inCooldown && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: () => handleClearCooldown(sub.id), children: t("clearCooldown") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  style: btnStyle,
                  onClick: () => setQuickImportOpen((prev) => ({ ...prev, [sub.id]: !prev[sub.id] })),
                  children: t("quickImportBtn")
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  style: btnStyle,
                  onClick: () => handleTest(sub),
                  disabled: testingId === sub.id,
                  children: testingId === sub.id ? t("testing") : t("testSub")
                }
              ),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", style: btnStyle, onClick: () => removeSubscription(index), children: t("deleteSub") })
            ] })
          ] }),
          live && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "8px", padding: "8px 10px", borderRadius: "6px", background: "rgba(128,128,128,0.08)" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "12px", flexWrap: "wrap", gap: "8px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }, children: [
                live.quota.planTier && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "11px", fontWeight: 600, padding: "1px 6px", borderRadius: "4px", background: "rgba(34, 197, 94, 0.16)", color: "#22c55e", textTransform: "uppercase" }, children: live.quota.planTier }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: live.quota.status === "ok" ? `${t("quotaOk")}: ${formatRatioPercent(live.quota.remainingRatio)}` : live.quota.status === "unconfigured" ? t("quotaUnconfigured") : live.quota.status === "auth_error" ? `${t("quotaAuthError")}: ${live.quota.error ?? ""}` : `${t("quotaError")}: ${live.quota.error ?? ""}` }),
                live.quota.balanceUsd !== void 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { opacity: 0.78 }, children: [
                  "\xB7 Wallet ",
                  formatUsd(live.quota.balanceUsd)
                ] })
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                t("effectiveWeight"),
                ": ",
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: live.effectiveWeight.toFixed(1) }),
                " (",
                sharePct,
                "%)"
              ] })
            ] }),
            live.quota.windows && live.quota.windows.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }, children: live.quota.windows.map((win) => {
              const resetStr = formatResetCountdown(win.resetsAt);
              return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "11px", opacity: 0.88 }, children: [
                  /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: win.label }),
                    ": ",
                    formatRatioPercent(win.remainingRatio)
                  ] }),
                  resetStr && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { opacity: 0.7 }, children: resetStr })
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { height: "6px", borderRadius: "3px", background: "rgba(128,128,128,0.2)", overflow: "hidden" }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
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
            }) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { height: "6px", borderRadius: "3px", background: "rgba(128,128,128,0.2)", overflow: "hidden" }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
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
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", gap: "16px", fontSize: "11px", opacity: 0.8, flexWrap: "wrap" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                t("pinnedSessions"),
                ": ",
                live.pinnedSessions
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                t("cacheHitRate"),
                ": ",
                Math.round(live.stats.cacheHitRatio * 100),
                "% (read ",
                live.stats.cacheReadTokens,
                ")"
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                t("requestsCount"),
                ": ",
                live.stats.requests,
                " / ",
                live.stats.failures
              ] })
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "8px" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: "Name" }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  style: inputStyle,
                  value: sub.name,
                  onChange: (e) => updateSub(index, { name: e.target.value })
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("apiKey") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  type: "password",
                  style: inputStyle,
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
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("weight") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  type: "number",
                  min: 0,
                  max: 1e4,
                  style: inputStyle,
                  value: sub.weight,
                  onChange: (e) => updateSub(index, { weight: Math.max(0, Number(e.target.value) || 0) })
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("protocol") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
                "select",
                {
                  style: inputStyle,
                  value: sub.protocol ?? "",
                  onChange: (e) => updateSub(index, { protocol: e.target.value || void 0 }),
                  children: [
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "", children: t("protocolInherit") }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "openai-completions", children: "OpenAI Completions" }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "anthropic-messages", children: "Anthropic Messages" }),
                    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: "openai-responses", children: "OpenAI Responses" })
                  ]
                }
              )
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("baseUrl") }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "input",
                {
                  style: inputStyle,
                  placeholder: draft.defaultBaseUrl,
                  value: sub.baseUrl ?? "",
                  onChange: (e) => updateSub(index, { baseUrl: e.target.value })
                }
              )
            ] })
          ] }),
          quickImportOpen[sub.id] && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", flexDirection: "column", gap: "8px", padding: "10px 12px", borderRadius: "8px", border: "1px dashed var(--dsw-color-accent, #2563eb)", background: "rgba(37, 99, 235, 0.06)" }, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontSize: "12px", opacity: 0.9 }, children: t("quickImportGuide") }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "button",
              {
                type: "button",
                style: primaryBtnStyle,
                disabled: importingId === sub.id,
                onClick: () => handleClipboardImport(sub, index),
                children: importingId === sub.id ? t("quickImporting") : t("quickImportClipboard")
              }
            ) }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
              "textarea",
              {
                rows: 3,
                style: { ...inputStyle, fontFamily: "monospace", fontSize: "11px", resize: "vertical" },
                placeholder: t("quickImportPlaceholder"),
                value: quickImportText[sub.id] ?? "",
                onChange: (e) => setQuickImportText((prev) => ({ ...prev, [sub.id]: e.target.value }))
              }
            ),
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }, children: [
              (discoveredWs[sub.id]?.length ?? 0) > 1 ? /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", alignItems: "center", gap: "6px", fontSize: "12px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
                  t("discoveredWorkspaces"),
                  ":"
                ] }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "select",
                  {
                    style: { ...inputStyle, width: "auto" },
                    value: sub.workspaceId ?? "",
                    onChange: (e) => updateSub(index, { workspaceId: e.target.value }),
                    children: discoveredWs[sub.id].map((ws) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: ws.id, children: ws.name ? `${ws.name} (${ws.id})` : ws.id }, ws.id))
                  }
                )
              ] }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {}),
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "button",
                {
                  type: "button",
                  style: btnStyle,
                  disabled: importingId === sub.id || !(quickImportText[sub.id] ?? "").trim(),
                  onClick: () => submitQuickImport(sub, index, quickImportText[sub.id] ?? ""),
                  children: importingId === sub.id ? t("quickImporting") : t("quickImportApply")
                }
              )
            ] })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
              "button",
              {
                type: "button",
                style: { ...btnStyle, padding: "4px 8px", fontSize: "11px" },
                onClick: () => setExpandedQuota((prev) => ({ ...prev, [sub.id]: !showAdvanced })),
                children: [
                  showAdvanced ? "\u25BE " : "\u25B8 ",
                  t("advancedQuota")
                ]
              }
            ),
            showAdvanced && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "8px", marginTop: "8px" }, children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("workspaceId") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "input",
                  {
                    style: inputStyle,
                    value: sub.workspaceId ?? "",
                    onChange: (e) => updateSub(index, { workspaceId: e.target.value })
                  }
                )
              ] }),
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("sessionToken") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "input",
                  {
                    type: "password",
                    style: inputStyle,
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
              /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { style: { display: "flex", flexDirection: "column", gap: "4px" }, children: [
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.8 }, children: t("quotaUrl") }),
                /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                  "input",
                  {
                    style: inputStyle,
                    value: sub.quotaUrl ?? "",
                    onChange: (e) => updateSub(index, { quotaUrl: e.target.value })
                  }
                )
              ] })
            ] })
          ] })
        ] }, sub.id);
      })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: cardStyle, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { fontWeight: 600 }, children: t("modelsTitle") }),
      status && status.models.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px" }, children: status.models.map((m) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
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
            /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { style: { opacity: 0.6 }, children: [
              "(",
              m.id,
              ")"
            ] })
          ]
        },
        m.id
      )) }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { style: { fontSize: "12px", opacity: 0.7 }, children: t("modelsEmpty") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { style: { display: "flex", justifyContent: "flex-end", gap: "8px" }, children: [
      dirty && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          type: "button",
          style: btnStyle,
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
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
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
  ] });
}

// src/client/locales.ts
var zh = {
  title: "OpenDesign \u8BA2\u9605\u7BA1\u7406",
  summary: "\u7EDF\u4E00\u805A\u5408\u591A\u4E2A OpenDesign \u8BA2\u9605\uFF08API Key\uFF09\uFF0C\u7F13\u5B58\u4EB2\u548C\u4F18\u5148\u5E76\u6309\u5269\u4F59\u989D\u5EA6\u6743\u91CD\u81EA\u52A8\u5207\u6362\u3002",
  refreshAll: "\u5237\u65B0\u989D\u5EA6\u4E0E\u6A21\u578B",
  refreshing: "\u5237\u65B0\u4E2D\u2026",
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
  cacheHitRate: "\u7F13\u5B58\u547D\u4E2D\u7387",
  requestsCount: "\u8BF7\u6C42 / \u5931\u8D25",
  modelsTitle: "\u7EDF\u4E00 OpenDesign \u6A21\u578B\u5217\u8868",
  modelsEmpty: "\u6682\u65E0\u53D1\u73B0\u6A21\u578B\uFF08\u8BF7\u81F3\u5C11\u914D\u7F6E\u4E00\u4E2A\u6709\u6548\u8BA2\u9605\u6216\u4FDD\u7559\u9ED8\u8BA4\u6A21\u578B\u5217\u8868\uFF09\u3002",
  saveSuccess: "\u8BA2\u9605\u914D\u7F6E\u5DF2\u4FDD\u5B58\u5E76\u7ACB\u5373\u751F\u6548\u3002",
  saveFailed: "\u4FDD\u5B58\u5931\u8D25",
  keySaved: "\u51ED\u8BC1\u5DF2\u5199\u5165\u5B89\u5168\u5B58\u50A8\u3002",
  testPassed: "\u8FDE\u63A5\u6D4B\u8BD5\u901A\u8FC7",
  testFailed: "\u8FDE\u63A5\u6D4B\u8BD5\u5931\u8D25"
};
var en = {
  title: "OpenDesign Subscriptions",
  summary: "Aggregate multiple OpenDesign API keys under one unified model list with cache-first affinity and quota-weighted routing.",
  refreshAll: "Refresh Quotas & Models",
  refreshing: "Refreshing\u2026",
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
  cacheHitRate: "Cache Hit Rate",
  requestsCount: "Requests / Failures",
  modelsTitle: "Unified OpenDesign Model Catalog",
  modelsEmpty: "No models discovered yet.",
  saveSuccess: "Configuration saved and applied live.",
  saveFailed: "Save failed",
  keySaved: "Secret saved to credential store.",
  testPassed: "Connection test passed",
  testFailed: "Connection test failed"
};

// src/client/index.ts
var NS = "settings.opendesign";
var SETTINGS_NS = "opendesign-subscriptions";
var PACKAGE_NAME = "dsh-opendesign-subscription-manager";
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
  const injectProps = () => ({
    form,
    storeCredential,
    removeCredential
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
}

return module.exports}});
//# sourceMappingURL=client.js.map
