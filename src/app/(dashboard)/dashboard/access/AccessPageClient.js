"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, CardSkeleton, ConfirmModal, Modal } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import ConnectionAccessEditor from "../endpoint/components/ConnectionAccessEditor";
import TokenBudgetEditor from "../endpoint/components/TokenBudgetEditor";
import TokenBudgetControls from "../endpoint/components/TokenBudgetControls";
import KeyQuota from "../endpoint/components/KeyQuota";
import { KeyLimitBadge, KeyLimitMeter } from "../endpoint/components/KeyLimitStatus";
import {
  PRESET_ACCESS_TAGS,
  normalizeAccessTag,
  normalizeConnectionAccess,
} from "@/shared/utils/connectionAccess.js";
import { validateTokenBudget } from "@/shared/utils/tokenBudget.js";
import {
  hasFiniteKeyLimit,
  hasFiniteTokenBudget,
  shouldAutoLoadProviderQuota,
} from "@/shared/utils/quotaDisplay.js";

function maskKey(key) {
  if (!key || key.length <= 16) return key || "";
  return `${key.slice(0, 10)}…${key.slice(-6)}`;
}

function formatNumber(n) {
  return Number(n || 0).toLocaleString();
}

export default function AccessPageClient() {
  const [overview, setOverview] = useState(null);
  const [keyQuotas, setKeyQuotas] = useState({});
  const [quotasLoaded, setQuotasLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("keys"); // "keys" | "accounts"

  // Key tab filters
  const [keySearch, setKeySearch] = useState("");
  const [keyFilter, setKeyFilter] = useState("all"); // all | allow | exclude | unrestricted | alerts
  const [expandedKeyIds, setExpandedKeyIds] = useState({});

  // Account tab filters
  const [accSearch, setAccSearch] = useState("");
  const [accFilter, setAccFilter] = useState("all"); // all | idle | shared | exclusive | paused
  const [accProvider, setAccProvider] = useState("all");
  const [accTag, setAccTag] = useState("all");

  // Modals & busy states
  const [editingKey, setEditingKey] = useState(null);
  const [editingPolicy, setEditingPolicy] = useState(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policyError, setPolicyError] = useState("");

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [newPolicy, setNewPolicy] = useState({ restricted: true, allow: [] });
  const [newBudget, setNewBudget] = useState({ mode: "none", limit: 0 });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createdKey, setCreatedKey] = useState(null);

  const [editingTagsAcc, setEditingTagsAcc] = useState(null);
  const [tagsDraft, setTagsDraft] = useState([]);
  const [exclusiveDraft, setExclusiveDraft] = useState(false);
  const [newTagInput, setNewTagInput] = useState("");
  const [savingTags, setSavingTags] = useState(false);
  const [tagsError, setTagsError] = useState("");

  const [assigningAcc, setAssigningAcc] = useState(null);
  const [assignBusyKeyId, setAssignBusyKeyId] = useState(null);

  const [togglingExclusiveId, setTogglingExclusiveId] = useState(null);
  const [deleteConfirmKey, setDeleteConfirmKey] = useState(null);

  const { copied, copy } = useCopyToClipboard();

  const loadKeyQuotas = useCallback(async (overviewData, isLive = () => true) => {
    const needsBatch = (overviewData?.keys || []).some(shouldAutoLoadProviderQuota);
    if (!needsBatch) {
      if (isLive()) {
        setKeyQuotas({});
        setQuotasLoaded(true);
      }
      return;
    }
    try {
      const res = await fetch("/api/keys/access-overview/quotas", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && isLive()) {
        setKeyQuotas(data.quotas || {});
        setQuotasLoaded(true);
      }
    } catch {
      if (isLive()) setQuotasLoaded(true);
    }
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/keys/access-overview", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load access overview");
      setError("");
      setOverview(data);
      setQuotasLoaded(false);
      await loadKeyQuotas(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [loadKeyQuotas]);

  useEffect(() => {
    let live = true;
    fetch("/api/keys/access-overview", { cache: "no-store" })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load access overview");
        if (live) {
          setError("");
          setOverview(data);
          setLoading(false);
          await loadKeyQuotas(data, () => live);
        }
      })
      .catch(err => { if (live) setError(err.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [loadKeyQuotas]);

  const keys = useMemo(() => overview?.keys || [], [overview]);
  const accounts = useMemo(() => overview?.accounts || [], [overview]);
  const summary = overview?.summary || {};
  const providers = overview?.providers || [];
  const allTags = overview?.allTags || PRESET_ACCESS_TAGS;

  const accountById = useMemo(
    () => new Map(accounts.map(a => [a.id, a])),
    [accounts]
  );

  const filteredKeys = useMemo(() => {
    const q = keySearch.trim().toLowerCase();
    return keys.filter(k => {
      const mode = k.policy?.mode || "all";
      if (keyFilter === "allow" && mode !== "allow") return false;
      if (keyFilter === "exclude" && mode !== "exclude") return false;
      if (keyFilter === "unrestricted" && mode !== "all") return false;
      if (keyFilter === "alerts" && (!k.warnings || k.warnings.length === 0)) return false;
      if (!q) return true;
      const matchedNames = (k.matchedActiveIds || [])
        .map(id => {
          const a = accountById.get(id);
          return a ? `${a.provider} ${a.name || ""} ${a.email || ""}` : id;
        })
        .join(" ");
      const haystack = [
        k.name,
        k.id,
        ...(k.policy?.allowProviders || []),
        ...(k.policy?.allowTags || []),
        ...(k.policy?.excludeProviders || []),
        ...(k.policy?.excludeTags || []),
        matchedNames,
      ].join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [keys, keySearch, keyFilter, accountById]);

  const filteredAccounts = useMemo(() => {
    const q = accSearch.trim().toLowerCase();
    return accounts.filter(a => {
      if (accFilter === "idle" && !a.warnings?.includes("idle_unassigned")) return false;
      if (accFilter === "shared" && !a.warnings?.includes("shared_direct")) return false;
      if (accFilter === "exclusive" && !a.exclusive) return false;
      if (accFilter === "paused" && a.isActive !== false) return false;
      if (accProvider !== "all" && String(a.provider || "").toLowerCase() !== accProvider) return false;
      if (accTag !== "all" && !(a.effectiveTags || []).includes(accTag)) return false;
      if (!q) return true;
      const keyNames = [
        ...(a.directKeys || []),
        ...(a.ruleKeys || []),
        ...(a.unrestrictedKeys || []),
      ].map(k => k.name).join(" ");
      const haystack = [
        a.provider,
        a.name,
        a.email,
        a.id,
        ...(a.effectiveTags || []),
        keyNames,
      ].join(" ").toLowerCase();
      return haystack.includes(q);
    });
  }, [accounts, accSearch, accFilter, accProvider, accTag]);

  const handleSaveKeyPolicy = async () => {
    if (!editingKey) return;
    setSavingPolicy(true);
    setPolicyError("");
    try {
      const res = await fetch(`/api/keys/${editingKey.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionAccess: editingPolicy }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save account policy");
      setEditingKey(null);
      setEditingPolicy(null);
      await loadOverview();
    } catch (err) {
      setPolicyError(err.message);
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCreateKey = async () => {
    if (!newKeyName.trim()) {
      setCreateError("Vui lòng nhập tên key.");
      return;
    }
    const budgetCheck = validateTokenBudget(newBudget);
    if (!budgetCheck.ok) {
      setCreateError(budgetCheck.error);
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newKeyName.trim(),
          connectionAccess: newPolicy,
          tokenBudget: newBudget,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not create key");
      setCreatedKey(data);
      setShowCreateModal(false);
      setNewKeyName("");
      setNewPolicy({ restricted: true, allow: [] });
      setNewBudget({ mode: "none", limit: 0 });
      await loadOverview();
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleKeyActive = async (key) => {
    try {
      const res = await fetch(`/api/keys/${key.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: key.isActive === false }),
      });
      if (!res.ok) throw new Error("Failed to toggle key status");
      await loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteKey = async () => {
    if (!deleteConfirmKey) return;
    try {
      const res = await fetch(`/api/keys/${deleteConfirmKey.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete key");
      setDeleteConfirmKey(null);
      await loadOverview();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleQuickToggleExclusive = async (account) => {
    setTogglingExclusiveId(account.id);
    try {
      const res = await fetch(`/api/keys/access-overview/accounts/${account.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exclusive: !account.exclusive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update exclusive flag");
      await loadOverview();
    } catch (err) {
      setError(err.message);
    } finally {
      setTogglingExclusiveId(null);
    }
  };

  const openTagEditor = (account) => {
    setEditingTagsAcc(account);
    setTagsDraft(account.manualTags || []);
    setExclusiveDraft(Boolean(account.exclusive));
    setNewTagInput("");
    setTagsError("");
  };

  const handleSaveAccountTags = async () => {
    if (!editingTagsAcc) return;
    setSavingTags(true);
    setTagsError("");
    try {
      const res = await fetch(`/api/keys/access-overview/accounts/${editingTagsAcc.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tags: tagsDraft, exclusive: exclusiveDraft }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save tags");
      setEditingTagsAcc(null);
      await loadOverview();
    } catch (err) {
      setTagsError(err.message);
    } finally {
      setSavingTags(false);
    }
  };

  const handleToggleDirectAssignFromAccount = async (account, key) => {
    setAssignBusyKeyId(key.id);
    try {
      const policy = normalizeConnectionAccess(key.connectionAccess || { restricted: false, allow: [] });
      const alreadyDirect = policy.mode === "allow" && policy.allow.includes(account.id);
      let nextAccess;
      if (alreadyDirect) {
        nextAccess = {
          ...policy,
          v: 2,
          mode: "allow",
          allow: policy.allow.filter(id => id !== account.id),
        };
      } else {
        // Assign directly to this key (keeping existing allow rules if already in allow mode)
        nextAccess = {
          ...policy,
          v: 2,
          mode: "allow",
          allow: [...new Set([...(policy.mode === "allow" ? policy.allow : []), account.id])],
          exclude: policy.exclude.filter(id => id !== account.id),
          allowFreeNoAuth: policy.mode === "allow" ? policy.allowFreeNoAuth : false,
        };
      }
      const res = await fetch(`/api/keys/${key.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionAccess: nextAccess }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to update key assignment");
      await loadOverview();
    } catch (err) {
      setError(err.message);
    } finally {
      setAssignBusyKeyId(null);
    }
  };

  const renderPolicyChips = (key) => {
    const p = key.policy || normalizeConnectionAccess(key.connectionAccess);
    const chips = [];

    if (p.mode === "all") {
      chips.push(
        <Badge key="mode" variant="warning" size="sm">Tất cả acc</Badge>
      );
      if (!p.allowFreeNoAuth) {
        chips.push(<Badge key="nofree" variant="error" size="sm">− Free no-auth</Badge>);
      }
      if (p.includeExclusive) {
        chips.push(<Badge key="excl" variant="warning" size="sm">+ Acc riêng</Badge>);
      }
    } else if (p.mode === "exclude") {
      chips.push(
        <Badge key="mode" variant="info" size="sm">Tất cả, trừ…</Badge>
      );
      for (const prov of p.excludeProviders) {
        chips.push(<Badge key={`ep:${prov}`} variant="error" size="sm">− {prov}</Badge>);
      }
      for (const tag of p.excludeTags) {
        chips.push(<Badge key={`et:${tag}`} variant="error" size="sm">− #{tag}</Badge>);
      }
      for (const id of p.exclude) {
        const a = accountById.get(id);
        chips.push(
          <Badge key={`ea:${id}`} variant="error" size="sm">
            − {a ? `${a.provider}·${a.name || a.email || id.slice(0, 6)}` : id.slice(0, 8)}
          </Badge>
        );
      }
      if (!p.allowFreeNoAuth) {
        chips.push(<Badge key="nofree" variant="error" size="sm">− Free no-auth</Badge>);
      }
    } else {
      chips.push(
        <Badge key="mode" variant="primary" size="sm">Chỉ định</Badge>
      );
      for (const tag of p.allowTags) {
        chips.push(<Badge key={`at:${tag}`} variant="primary" size="sm">#{tag}</Badge>);
      }
      for (const prov of p.allowProviders) {
        chips.push(<Badge key={`ap:${prov}`} variant="info" size="sm">{prov}</Badge>);
      }
      for (const id of p.allow) {
        const a = accountById.get(id);
        chips.push(
          <Badge key={`aa:${id}`} variant="default" size="sm">
            {a ? `${a.provider} · ${a.name || a.email || id.slice(0, 6)}` : `Missing (${id.slice(0, 6)})`}
          </Badge>
        );
      }
      for (const prov of p.excludeProviders) {
        chips.push(<Badge key={`ep:${prov}`} variant="error" size="sm">− {prov}</Badge>);
      }
      for (const tag of p.excludeTags) {
        chips.push(<Badge key={`et:${tag}`} variant="error" size="sm">− #{tag}</Badge>);
      }
    }

    return <div className="flex flex-wrap gap-1.5">{chips}</div>;
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text-main flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">admin_panel_settings</span>
            Access &amp; Keys
          </h1>
          <p className="text-sm text-text-muted mt-0.5">
            Quản trị 2 chiều Key ↔ Account, phân nhóm theo tag/provider, loại trừ gói không muốn gọi và bảo vệ acc riêng của khách.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={loadOverview}>
            <span className="material-symbols-outlined text-[16px] mr-1">refresh</span>
            Làm mới
          </Button>
          <Button onClick={() => { setCreateError(""); setShowCreateModal(true); }}>
            <span className="material-symbols-outlined text-[16px] mr-1">add</span>
            Tạo Key mới
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => { setTab("keys"); setKeyFilter(summary.brokenKeys > 0 ? "alerts" : "all"); }}
          className="text-left rounded-xl border border-border bg-surface p-4 hover:border-primary/50 transition-colors"
        >
          <p className="text-xs text-text-muted">API Keys</p>
          <p className="text-2xl font-bold text-text-main mt-1">
            {summary.activeKeys ?? 0}
            <span className="text-sm font-normal text-text-muted"> / {summary.totalKeys ?? 0}</span>
          </p>
          <p className={`text-xs mt-1 ${(summary.brokenKeys ?? 0) > 0 ? "text-red-500 font-medium" : "text-text-muted"}`}>
            {(summary.brokenKeys ?? 0) > 0 ? `${summary.brokenKeys} key đang khớp 0 acc` : "Tất cả key đều có acc"}
          </p>
        </button>

        <button
          type="button"
          onClick={() => { setTab("keys"); setKeyFilter("alerts"); }}
          className="text-left rounded-xl border border-border bg-surface p-4 hover:border-primary/50 transition-colors"
        >
          <p className="text-xs text-text-muted">Cảnh báo Token</p>
          <p className={`text-2xl font-bold mt-1 ${(summary.lowTokenKeys ?? 0) > 0 ? "text-amber-500" : "text-text-main"}`}>
            {summary.lowTokenKeys ?? 0}
          </p>
          <p className="text-xs text-text-muted mt-1">Key sắp hết (&le;15%) hoặc đã cạn</p>
        </button>

        <button
          type="button"
          onClick={() => { setTab("accounts"); setAccFilter("all"); }}
          className="text-left rounded-xl border border-border bg-surface p-4 hover:border-primary/50 transition-colors"
        >
          <p className="text-xs text-text-muted">Provider Accounts</p>
          <p className="text-2xl font-bold text-text-main mt-1">
            {summary.activeAccounts ?? 0}
            <span className="text-sm font-normal text-text-muted"> / {summary.totalAccounts ?? 0}</span>
          </p>
          <p className="text-xs text-text-muted mt-1">
            {summary.exclusiveAccounts ?? 0} acc đánh dấu Riêng (exclusive)
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab("accounts");
            setAccFilter((summary.sharedDirectAccounts ?? 0) > 0 ? "shared" : "idle");
          }}
          className="text-left rounded-xl border border-border bg-surface p-4 hover:border-primary/50 transition-colors"
        >
          <p className="text-xs text-text-muted">Phân bổ Account</p>
          <p className="text-2xl font-bold text-text-main mt-1">
            {summary.idleAccounts ?? 0}
            <span className="text-sm font-normal text-text-muted"> rảnh</span>
          </p>
          <p className={`text-xs mt-1 ${(summary.sharedDirectAccounts ?? 0) > 0 ? "text-amber-500 font-medium" : "text-text-muted"}`}>
            {(summary.sharedDirectAccounts ?? 0) > 0
              ? `${summary.sharedDirectAccounts} acc đang gán trực tiếp ≥2 key`
              : "Không có acc bị gán chồng"}
          </p>
        </button>
      </div>

      {/* Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("keys")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              tab === "keys"
                ? "bg-primary text-white"
                : "bg-surface text-text-muted hover:text-text-main border border-border"
            }`}
          >
            Theo Key ({keys.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("accounts")}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              tab === "accounts"
                ? "bg-primary text-white"
                : "bg-surface text-text-muted hover:text-text-main border border-border"
            }`}
          >
            Theo Account ({accounts.length})
          </button>
        </div>
      </div>

      {/* TAB 1: BY KEY */}
      {tab === "keys" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={keySearch}
              onChange={e => setKeySearch(e.target.value)}
              placeholder="Tìm tên key, tag (#gpt-plus), provider, account..."
              className="flex-1 min-w-[240px] rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-main"
            />
            {[
              { id: "all", label: "Tất cả" },
              { id: "allow", label: "Chỉ định" },
              { id: "exclude", label: "Loại trừ" },
              { id: "unrestricted", label: "Không giới hạn" },
              { id: "alerts", label: "Có cảnh báo" },
            ].map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setKeyFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  keyFilter === f.id
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-surface text-text-muted hover:text-text-main"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredKeys.length === 0 ? (
            <Card>
              <p className="text-sm text-text-muted text-center py-6">
                Không có API key nào khớp bộ lọc.
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredKeys.map(key => {
                const budget = key.tokenBudget || { mode: "none" };
                const hasBudget = hasFiniteTokenBudget(key);
                const hasLimit = hasFiniteKeyLimit(key) && Boolean(key.limitStatus);
                const showProviderQuota = shouldAutoLoadProviderQuota(key);
                const usedPct = hasBudget ? Math.min(100, Math.round((budget.used / budget.total) * 100)) : 0;
                const expanded = Boolean(expandedKeyIds[key.id]);
                const isBroken = key.warnings?.includes("no_active_accounts");
                return (
                  <Card key={key.id} className={key.isActive === false ? "opacity-65" : ""}>
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      {/* Left: Key identity + Policy */}
                      <div className="space-y-2 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-text-main">{key.name || "Unnamed Key"}</h3>
                          <Badge variant={key.isActive === false ? "default" : "success"} size="sm" dot>
                            {key.isActive === false ? "Paused" : "Active"}
                          </Badge>
                          <KeyLimitBadge status={key.limitStatus} />
                          <button
                            type="button"
                            onClick={() => setExpandedKeyIds(prev => ({ ...prev, [key.id]: !prev[key.id] }))}
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                              isBroken
                                ? "border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400"
                                : "border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-400"
                            }`}
                          >
                            Khớp {key.matchedActiveCount}/{summary.activeAccounts ?? 0} acc đang bật {expanded ? "▲" : "▼"}
                          </button>
                          {key.warnings?.includes("missing_accounts") && (
                            <Badge variant="warning" size="sm">Có acc đã bị xóa</Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                          <code className="px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-mono">
                            {maskKey(key.key)}
                          </code>
                          <button
                            type="button"
                            onClick={() => copy(key.key, key.id)}
                            className="text-primary hover:underline"
                          >
                            {copied === key.id ? "Đã copy!" : "Copy key"}
                          </button>
                        </div>

                        {/* Policy chips */}
                        <div className="pt-1">{renderPolicyChips(key)}</div>

                        {/* Expandable live matched accounts */}
                        {expanded && (
                          <div className="mt-2 rounded-lg border border-border bg-bg p-2.5 text-xs space-y-1">
                            <p className="font-semibold text-text-main mb-1">
                              Các account đang bật mà key này được phép gọi:
                            </p>
                            {(key.matchedActiveIds || []).length === 0 ? (
                              <p className="text-red-500">Không có account nào đang bật khớp với rule hiện tại.</p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {key.matchedActiveIds.map(id => {
                                  const a = accountById.get(id);
                                  return (
                                    <span
                                      key={id}
                                      className="px-2 py-0.5 rounded bg-surface border border-border text-text-main"
                                    >
                                      {a ? `${a.provider} · ${a.name || a.email || id.slice(0, 6)}` : id}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Middle: Token budget + Quota */}
                      <div className="lg:w-72 shrink-0 space-y-2 border-t lg:border-t-0 lg:border-l border-border pt-3 lg:pt-0 lg:pl-4">
                        {hasBudget && (
                          <div className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="text-text-muted">Token ({budget.mode})</span>
                              <span className="font-medium text-text-main">
                                {formatNumber(budget.remaining)} / {formatNumber(budget.total)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  usedPct >= 95 ? "bg-red-500" : usedPct >= 80 ? "bg-amber-500" : "bg-primary"
                                }`}
                                style={{ width: `${usedPct}%` }}
                              />
                            </div>
                          </div>
                        )}
                        {hasLimit && (
                          <div className="pt-0.5">
                            <KeyLimitMeter status={key.limitStatus} />
                          </div>
                        )}
                        <TokenBudgetControls apiKey={key} onUpdate={() => loadOverview()} />
                        {showProviderQuota && (
                          <KeyQuota
                            key={`${key.id}:${JSON.stringify(key.connectionAccess)}:${JSON.stringify(key.tokenBudget)}`}
                            keyId={key.id}
                            autoLoad={false}
                            loadingExternal={!quotasLoaded}
                            hideUnlimited
                            initialSnapshot={keyQuotas[key.id] ?? null}
                          />
                        )}
                      </div>

                      {/* Right: Actions */}
                      <div className="flex lg:flex-col items-center lg:items-end gap-2 shrink-0">
                        <Button
                          size="sm"
                          onClick={() => {
                            setEditingKey(key);
                            setEditingPolicy(key.connectionAccess || { restricted: false, allow: [] });
                            setPolicyError("");
                          }}
                        >
                          Sửa quyền Acc
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleToggleKeyActive(key)}
                        >
                          {key.isActive === false ? "Bật lại" : "Tạm dừng"}
                        </Button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirmKey(key)}
                          className="text-xs text-red-500 hover:underline px-1"
                        >
                          Xóa key
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: BY ACCOUNT (REVERSE VIEW) */}
      {tab === "accounts" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={accSearch}
              onChange={e => setAccSearch(e.target.value)}
              placeholder="Tìm account, provider, email, tag hoặc tên key đang dùng..."
              className="flex-1 min-w-[240px] rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-main"
            />
            <select
              value={accProvider}
              onChange={e => setAccProvider(e.target.value)}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-main"
            >
              <option value="all">Mọi Provider</option>
              {providers.map(p => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
            <select
              value={accTag}
              onChange={e => setAccTag(e.target.value)}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-main"
            >
              <option value="all">Mọi Tag</option>
              {allTags.map(t => (
                <option key={t} value={t}>#{t}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "all", label: "Tất cả" },
              { id: "idle", label: `Đang rảnh (${summary.idleAccounts ?? 0})` },
              { id: "shared", label: `Gán trùng ≥2 khách (${summary.sharedDirectAccounts ?? 0})` },
              { id: "exclusive", label: `Acc riêng (${summary.exclusiveAccounts ?? 0})` },
              { id: "paused", label: "Đang tạm dừng" },
            ].map(f => (
              <button
                key={f.id}
                type="button"
                onClick={() => setAccFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  accFilter === f.id
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-surface text-text-muted hover:text-text-main"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {filteredAccounts.length === 0 ? (
            <Card>
              <p className="text-sm text-text-muted text-center py-6">
                Không có account nào khớp bộ lọc.
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredAccounts.map(acc => {
                const isShared = acc.warnings?.includes("shared_direct");
                const isIdle = acc.warnings?.includes("idle_unassigned");
                const isPausedWithKeys = acc.warnings?.includes("paused_with_keys");
                return (
                  <Card key={acc.id} className={acc.isActive === false ? "opacity-65" : ""}>
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                      {/* Left: Account identity + tags */}
                      <div className="space-y-2 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="info" size="sm">{acc.provider}</Badge>
                          <h3 className="text-base font-semibold text-text-main truncate">
                            {acc.name || acc.email || acc.id}
                          </h3>
                          {acc.email && acc.name && acc.email !== acc.name && (
                            <span className="text-xs text-text-muted">{acc.email}</span>
                          )}
                          <Badge variant={acc.isActive === false ? "default" : "success"} size="sm" dot>
                            {acc.isActive === false ? "Paused" : "Active"}
                          </Badge>
                          {isShared && (
                            <Badge variant="warning" size="sm">
                              ⚠️ Gán trực tiếp cho {acc.directKeys.filter(k => k.isActive).length} khách
                            </Badge>
                          )}
                          {isPausedWithKeys && (
                            <Badge variant="error" size="sm">⚠️ Paused nhưng đang có key dùng</Badge>
                          )}
                          {isIdle && (
                            <Badge variant="default" size="sm">✓ Đang rảnh (chưa gán riêng)</Badge>
                          )}
                        </div>

                        {/* Tags & Exclusive pill */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={togglingExclusiveId === acc.id}
                            onClick={() => handleQuickToggleExclusive(acc)}
                            className={`px-2 py-0.5 rounded-full text-xs font-medium border transition-colors ${
                              acc.exclusive
                                ? "border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                : "border-border bg-bg text-text-muted hover:text-text-main"
                            }`}
                            title="Bật để bảo vệ acc này khỏi các key không giới hạn hoặc key theo nhóm"
                          >
                            {acc.exclusive ? "🔒 Acc riêng (Exclusive)" : "🌐 Pool chung"}
                          </button>

                          {(acc.effectiveTags || []).map(tag => {
                            const isAuto = !(acc.manualTags || []).includes(tag);
                            return (
                              <Badge key={tag} variant={tag === "free" ? "warning" : "primary"} size="sm">
                                #{tag}{isAuto ? " (auto)" : ""}
                              </Badge>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => openTagEditor(acc)}
                            className="text-xs text-primary hover:underline ml-1"
                          >
                            + Sửa tag
                          </button>
                        </div>

                        {/* Reverse Key Mapping */}
                        <div className="pt-1 space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-text-muted font-medium">Gán trực tiếp:</span>
                            {(acc.directKeys || []).length === 0 ? (
                              <span className="text-text-muted italic">Chưa gán key riêng nào</span>
                            ) : (
                              acc.directKeys.map(k => (
                                <Badge key={k.id} variant={k.isActive ? "primary" : "default"} size="sm">
                                  {k.name}{k.isActive ? "" : " (paused)"}
                                </Badge>
                              ))
                            )}
                          </div>

                          {(acc.ruleKeys || []).length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-text-muted font-medium">Dùng qua nhóm / luật:</span>
                              {acc.ruleKeys.map(k => (
                                <Badge key={k.id} variant="info" size="sm">
                                  {k.name} ({k.via})
                                </Badge>
                              ))}
                            </div>
                          )}

                          {(acc.unrestrictedKeys || []).length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-text-muted font-medium">Key không giới hạn:</span>
                              <span className="text-text-muted">
                                {acc.unrestrictedKeys.map(k => k.name).join(", ")}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right: Actions */}
                      <div className="flex lg:flex-col items-center lg:items-end gap-2 shrink-0">
                        <Button size="sm" onClick={() => setAssigningAcc(acc)}>
                          Gán / Gỡ Key
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openTagEditor(acc)}>
                          Quản lý Tag
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Modal: Edit Key Policy */}
      {editingKey && (
        <Modal
          isOpen
          size="lg"
          title={`Phân quyền Account · ${editingKey.name}`}
          onClose={() => { if (!savingPolicy) { setEditingKey(null); setEditingPolicy(null); } }}
        >
          <div className="space-y-4">
            <fieldset disabled={savingPolicy}>
              <ConnectionAccessEditor
                value={editingPolicy}
                onChange={setEditingPolicy}
                accounts={accounts}
              />
            </fieldset>
            {policyError && <p role="alert" className="text-sm text-red-500">{policyError}</p>}
            <Button fullWidth onClick={handleSaveKeyPolicy} disabled={savingPolicy}>
              {savingPolicy ? "Đang lưu…" : "Lưu phân quyền"}
            </Button>
          </div>
        </Modal>
      )}

      {/* Modal: Create Key */}
      {showCreateModal && (
        <Modal
          isOpen
          size="lg"
          title="Tạo API Key mới"
          onClose={() => { if (!creating) setShowCreateModal(false); }}
        >
          <div className="space-y-4">
            <fieldset disabled={creating} className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">Tên Key / Khách hàng</label>
                <input
                  type="text"
                  value={newKeyName}
                  onChange={e => setNewKeyName(e.target.value)}
                  placeholder="VD: Khách A - GPT Plus"
                  className="w-full rounded border border-black/15 dark:border-white/15 bg-transparent p-2 text-sm"
                />
              </div>
              <ConnectionAccessEditor
                value={newPolicy}
                onChange={setNewPolicy}
                accounts={accounts}
              />
              <div className="border-t border-border pt-3">
                <p className="text-sm font-medium mb-2">Hạn mức Token (tùy chọn)</p>
                <TokenBudgetEditor value={newBudget} onChange={setNewBudget} />
              </div>
            </fieldset>
            {createError && <p role="alert" className="text-sm text-red-500">{createError}</p>}
            <Button fullWidth onClick={handleCreateKey} disabled={creating}>
              {creating ? "Đang tạo…" : "Tạo Key"}
            </Button>
          </div>
        </Modal>
      )}

      {/* Modal: Show newly created key */}
      {createdKey && (
        <Modal isOpen title="Đã tạo API Key" onClose={() => setCreatedKey(null)}>
          <div className="space-y-3">
            <p className="text-sm text-text-muted">
              Key mới cho <span className="font-semibold text-text-main">{createdKey.name}</span>:
            </p>
            <div className="rounded-lg border border-border bg-bg p-3 font-mono text-xs break-all">
              {createdKey.key}
            </div>
            <Button fullWidth onClick={() => copy(createdKey.key, "new-created-key")}>
              {copied === "new-created-key" ? "Đã copy vào clipboard!" : "Copy API Key"}
            </Button>
          </div>
        </Modal>
      )}

      {/* Modal: Edit Account Tags & Exclusive */}
      {editingTagsAcc && (
        <Modal
          isOpen
          title={`Tag & Bảo vệ · ${editingTagsAcc.provider} (${editingTagsAcc.name || editingTagsAcc.email || editingTagsAcc.id})`}
          onClose={() => { if (!savingTags) setEditingTagsAcc(null); }}
        >
          <div className="space-y-4">
            <label className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.05] p-3 cursor-pointer text-xs">
              <input
                type="checkbox"
                checked={exclusiveDraft}
                onChange={e => setExclusiveDraft(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <strong className="block text-sm text-text-main">🔒 Đánh dấu Acc riêng (Exclusive)</strong>
                Chỉ các key được gán đích danh Account ID này mới được gọi. Key &quot;Tất cả&quot; hoặc key theo nhóm sẽ tự động bỏ qua để không đốt nhầm quota khách.
              </span>
            </label>

            <div>
              <p className="text-sm font-medium mb-1.5">Chọn nhanh Tag / Nhóm</p>
              <div className="flex flex-wrap gap-1.5">
                {allTags.map(tag => {
                  const active = tagsDraft.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setTagsDraft(prev => active ? prev.filter(t => t !== tag) : [...prev, tag])
                      }
                      className={`px-2.5 py-1 rounded-md text-xs border transition-colors ${
                        active
                          ? "border-primary bg-primary/15 text-primary font-medium"
                          : "border-border text-text-muted hover:text-text-main"
                      }`}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newTagInput}
                onChange={e => setNewTagInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const clean = normalizeAccessTag(newTagInput);
                    if (clean && !tagsDraft.includes(clean)) setTagsDraft(prev => [...prev, clean]);
                    setNewTagInput("");
                  }
                }}
                placeholder="Nhập tag mới (vd: gpt-plus, khach-vip)..."
                className="flex-1 rounded border border-border bg-transparent px-2.5 py-1.5 text-sm"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const clean = normalizeAccessTag(newTagInput);
                  if (clean && !tagsDraft.includes(clean)) setTagsDraft(prev => [...prev, clean]);
                  setNewTagInput("");
                }}
              >
                + Thêm
              </Button>
            </div>

            {tagsError && <p role="alert" className="text-sm text-red-500">{tagsError}</p>}

            <Button fullWidth onClick={handleSaveAccountTags} disabled={savingTags}>
              {savingTags ? "Đang lưu…" : "Lưu Tag & Bảo vệ"}
            </Button>
          </div>
        </Modal>
      )}

      {/* Modal: Quick Assign / Unassign Keys from Account */}
      {assigningAcc && (
        <Modal
          isOpen
          title={`Gán / Gỡ Key cho ${assigningAcc.provider} · ${assigningAcc.name || assigningAcc.email || assigningAcc.id}`}
          onClose={() => { if (!assignBusyKeyId) setAssigningAcc(null); }}
        >
          <div className="space-y-3">
            <p className="text-xs text-text-muted">
              Tick chọn các Key muốn <strong>gán trực tiếp</strong> vào account này. Thay đổi được lưu ngay lập tức.
            </p>
            <div className="max-h-72 overflow-auto space-y-1.5">
              {keys.map(k => {
                const policy = k.policy || normalizeConnectionAccess(k.connectionAccess);
                const isDirect = policy.mode === "allow" && policy.allow.includes(assigningAcc.id);
                const busy = assignBusyKeyId === k.id;
                return (
                  <label
                    key={k.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5 text-xs hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={isDirect}
                        disabled={busy}
                        onChange={() => handleToggleDirectAssignFromAccount(assigningAcc, k)}
                      />
                      <span className="font-medium text-text-main truncate">{k.name || k.id}</span>
                      {k.isActive === false && <Badge size="sm">Paused</Badge>}
                    </div>
                    <span className="text-[11px] text-text-muted shrink-0">
                      {busy ? "Đang lưu…" : isDirect ? "Đang gán trực tiếp" : `Mode: ${policy.mode}`}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </Modal>
      )}

      {/* Confirm Delete Key */}
      {deleteConfirmKey && (
        <ConfirmModal
          isOpen
          title="Xóa API Key?"
          message={`Bạn chắc chắn muốn xóa key "${deleteConfirmKey.name}"? Các client đang dùng key này sẽ bị từ chối ngay lập tức.`}
          confirmText="Xóa Key"
          variant="danger"
          onConfirm={handleDeleteKey}
          onClose={() => setDeleteConfirmKey(null)}
        />
      )}
    </div>
  );
}
