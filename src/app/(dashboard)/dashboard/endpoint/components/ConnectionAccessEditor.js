"use client";

import { useEffect, useMemo, useState } from "react";
import {
  PRESET_ACCESS_TAGS,
  explainConnectionMatch,
  getConnectionTags,
  isConnectionExclusive,
  normalizeAccessTag,
  normalizeConnectionAccess,
  permitsNoAuthProvider,
} from "@/shared/utils/connectionAccess.js";

function toggleItem(list, item) {
  return list.includes(item) ? list.filter(x => x !== item) : [...list, item];
}

export default function ConnectionAccessEditor({ value, onChange, accounts: providedAccounts }) {
  const hasProvidedAccounts = Array.isArray(providedAccounts);
  const [fetchedAccounts, setFetchedAccounts] = useState([]);
  const [error, setError] = useState("");
  const [fetching, setFetching] = useState(!hasProvidedAccounts);
  const [accountQuery, setAccountQuery] = useState("");
  const [customTagInput, setCustomTagInput] = useState("");
  const [showPreviewList, setShowPreviewList] = useState(false);

  const accounts = hasProvidedAccounts ? providedAccounts : fetchedAccounts;
  const loading = !hasProvidedAccounts && fetching;

  useEffect(() => {
    if (hasProvidedAccounts) return;
    let live = true;
    fetch("/api/providers", { cache: "no-store" })
      .then(async res => {
        if (!res.ok) throw new Error("Could not load accounts. Close and reopen to retry.");
        const data = await res.json();
        if (live) setFetchedAccounts(data.connections || []);
      })
      .catch(err => { if (live) setError(err.message); })
      .finally(() => { if (live) setFetching(false); });
    return () => { live = false; };
  }, [hasProvidedAccounts]);

  const policy = useMemo(() => normalizeConnectionAccess(value), [value]);

  const emitPolicy = (patch) => {
    const next = { ...policy, ...patch, v: 2 };
    if (next.mode === "all") {
      onChange({
        v: 2,
        mode: "all",
        allow: [],
        allowProviders: [],
        allowTags: [],
        exclude: [],
        excludeProviders: [],
        excludeTags: [],
        allowFreeNoAuth: next.allowFreeNoAuth,
        includeExclusive: next.includeExclusive,
      });
      return;
    }
    if (next.mode === "exclude") {
      onChange({
        v: 2,
        mode: "exclude",
        allow: [],
        allowProviders: [],
        allowTags: [],
        exclude: next.exclude,
        excludeProviders: next.excludeProviders,
        excludeTags: next.excludeTags,
        allowFreeNoAuth: next.allowFreeNoAuth,
        includeExclusive: next.includeExclusive,
      });
      return;
    }
    onChange({
      v: 2,
      mode: "allow",
      allow: next.allow,
      allowProviders: next.allowProviders,
      allowTags: next.allowTags,
      exclude: next.exclude,
      excludeProviders: next.excludeProviders,
      excludeTags: next.excludeTags,
      allowFreeNoAuth: next.allowFreeNoAuth,
      includeExclusive: next.includeExclusive,
    });
  };

  const handleModeChange = (nextMode) => {
    if (nextMode === "all") {
      emitPolicy({ mode: "all", allowFreeNoAuth: true });
    } else if (nextMode === "exclude") {
      emitPolicy({ mode: "exclude", allowFreeNoAuth: false });
    } else {
      emitPolicy({ mode: "allow", allowFreeNoAuth: false });
    }
  };

  const availableProviders = useMemo(() => {
    const set = new Set([
      ...accounts.map(a => String(a.provider || "").toLowerCase()).filter(Boolean),
      ...policy.allowProviders,
      ...policy.excludeProviders,
    ]);
    return [...set].sort();
  }, [accounts, policy.allowProviders, policy.excludeProviders]);

  const availableTags = useMemo(() => {
    const set = new Set([
      ...PRESET_ACCESS_TAGS,
      ...accounts.flatMap(a => getConnectionTags(a)),
      ...policy.allowTags,
      ...policy.excludeTags,
    ]);
    return [...set].sort();
  }, [accounts, policy.allowTags, policy.excludeTags]);

  const filteredAccounts = useMemo(() => {
    const q = accountQuery.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(a => {
      const text = [
        a.provider,
        a.name,
        a.email,
        a.id,
        ...getConnectionTags(a),
      ].join(" ").toLowerCase();
      return text.includes(q);
    });
  }, [accounts, accountQuery]);

  const missingAllow = policy.allow.filter(id => !accounts.some(a => a.id === id));
  const missingExclude = policy.exclude.filter(id => !accounts.some(a => a.id === id));

  const preview = useMemo(() => {
    const rows = accounts.map(account => ({
      account,
      match: explainConnectionMatch(policy, account),
    }));
    const activeRows = rows.filter(r => r.account.isActive !== false);
    const matchedActive = activeRows.filter(r => r.match.allowed);
    const blockedExclusive = activeRows.filter(r => r.match.blockedBy === "exclusive");
    const blockedExclude = activeRows.filter(r =>
      r.match.blockedBy === "exclude_id" ||
      r.match.blockedBy === "exclude_provider" ||
      r.match.blockedBy === "exclude_tag"
    );
    return {
      totalActive: activeRows.length,
      matchedActive,
      blockedExclusiveCount: blockedExclusive.length,
      blockedExcludeCount: blockedExclude.length,
      noAuthAllowed: permitsNoAuthProvider(policy),
    };
  }, [accounts, policy]);

  const addCustomTag = (field) => {
    const normalized = normalizeAccessTag(customTagInput);
    if (!normalized) return;
    if (!policy[field].includes(normalized)) {
      emitPolicy({ [field]: [...policy[field], normalized] });
    }
    setCustomTagInput("");
  };

  const pillClass = (active, tone = "primary") => {
    if (!active) {
      return "px-2 py-1 rounded-md text-xs border border-black/15 dark:border-white/15 text-text-muted hover:text-text-main hover:border-primary/50 transition-colors";
    }
    if (tone === "danger") {
      return "px-2 py-1 rounded-md text-xs border border-red-500/50 bg-red-500/15 text-red-600 dark:text-red-400 font-medium";
    }
    return "px-2 py-1 rounded-md text-xs border border-primary/60 bg-primary/15 text-primary font-medium";
  };

  const renderAccountRow = (account, field, tone = "primary") => {
    const checked = policy[field].includes(account.id);
    const tags = getConnectionTags(account);
    const exclusive = isConnectionExclusive(account);
    return (
      <label
        key={`${field}:${account.id}`}
        className="flex items-center justify-between gap-2 text-xs py-1.5 px-2 rounded hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <input
            type="checkbox"
            checked={checked}
            onChange={() => emitPolicy({ [field]: toggleItem(policy[field], account.id) })}
          />
          <span className="truncate">
            <span className="font-medium">{account.provider}</span>
            {" · "}
            {account.name || account.email || account.id}
            {account.isActive === false ? " (paused)" : ""}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {exclusive && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[10px] font-medium">
              exclusive
            </span>
          )}
          {tags.slice(0, 3).map(tag => (
            <span
              key={tag}
              className={`px-1.5 py-0.5 rounded text-[10px] ${
                tone === "danger"
                  ? "bg-black/5 dark:bg-white/10 text-text-muted"
                  : "bg-primary/10 text-primary"
              }`}
            >
              #{tag}
            </span>
          ))}
        </div>
      </label>
    );
  };

  return (
    <div className="space-y-3" data-testid="connection-access-editor">
      <div>
        <label className="block text-sm font-medium mb-1" htmlFor="account-scope">
          Chế độ truy cập Account (Account scope)
        </label>
        <select
          id="account-scope"
          className="w-full rounded border border-black/15 dark:border-white/15 p-2 bg-bg text-text-main text-sm"
          value={policy.mode}
          onChange={e => handleModeChange(e.target.value)}
        >
          <option value="allow">Chỉ định (Chỉ dùng Account / Nhóm Tag / Provider đã chọn)</option>
          <option value="exclude">Tất cả, trừ... (Loại trừ Provider / Tag / Account không muốn gọi)</option>
          <option value="all">Tất cả (Không giới hạn — trừ acc riêng nếu bật bảo vệ)</option>
        </select>
      </div>

      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}

      {policy.mode === "allow" && (
        <div className="space-y-3 rounded-lg border border-black/10 dark:border-white/10 p-3 bg-black/[0.02] dark:bg-white/[0.02]">
          <div>
            <p className="text-xs font-semibold text-text-main mb-1.5">1. Cho phép theo Nhóm / Tag (tự động nhận acc mới cùng tag)</p>
            <div className="flex flex-wrap gap-1.5">
              {availableTags.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className={pillClass(policy.allowTags.includes(tag))}
                  onClick={() => emitPolicy({ allowTags: toggleItem(policy.allowTags, tag) })}
                >
                  #{tag}
                </button>
              ))}
            </div>
            <div className="mt-2 flex gap-1.5">
              <input
                type="text"
                value={customTagInput}
                onChange={e => setCustomTagInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addCustomTag("allowTags"); } }}
                placeholder="Nhập tag khác (vd: gpt-plus-vip)..."
                className="flex-1 rounded border border-black/15 dark:border-white/15 bg-transparent px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => addCustomTag("allowTags")}
                className="px-2.5 py-1 rounded text-xs border border-black/15 dark:border-white/15 hover:border-primary"
              >
                + Thêm tag
              </button>
            </div>
          </div>

          {availableProviders.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-text-main mb-1.5">2. Cho phép theo Provider</p>
              <div className="flex flex-wrap gap-1.5">
                {availableProviders.map(prov => (
                  <button
                    key={prov}
                    type="button"
                    className={pillClass(policy.allowProviders.includes(prov))}
                    onClick={() => emitPolicy({ allowProviders: toggleItem(policy.allowProviders, prov) })}
                  >
                    {prov}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <p className="text-xs font-semibold text-text-main">3. Hoặc gán đích danh từng Account</p>
              <input
                type="text"
                value={accountQuery}
                onChange={e => setAccountQuery(e.target.value)}
                placeholder="Tìm account..."
                className="w-44 rounded border border-black/15 dark:border-white/15 bg-transparent px-2 py-0.5 text-xs"
              />
            </div>
            <div className="max-h-44 overflow-auto space-y-0.5 rounded border border-black/10 dark:border-white/10 p-1">
              {loading && <p className="text-xs text-text-muted p-2">Loading accounts…</p>}
              {!loading && filteredAccounts.length === 0 && (
                <p className="text-xs text-text-muted p-2">Không tìm thấy account nào.</p>
              )}
              {filteredAccounts.map(a => renderAccountRow(a, "allow"))}
              {!loading && missingAllow.map(id => (
                <label key={id} className="flex items-center gap-2 text-xs text-orange-500 px-2 py-1">
                  <input
                    type="checkbox"
                    checked
                    onChange={() => emitPolicy({ allow: toggleItem(policy.allow, id) })}
                  />
                  Removed account ({id})
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {(policy.mode === "exclude" || policy.mode === "allow") && (
        <div className="space-y-3 rounded-lg border border-red-500/20 p-3 bg-red-500/[0.02]">
          <p className="text-xs font-semibold text-red-600 dark:text-red-400">
            {policy.mode === "exclude" ? "Loại trừ (Chặn không cho gọi)" : "Ngoại lệ loại trừ (Deny luôn thắng Allow — tùy chọn)"}
          </p>

          <div>
            <p className="text-xs text-text-muted mb-1">Loại trừ theo Tag (vd: #free, #dedicated)</p>
            <div className="flex flex-wrap gap-1.5">
              {availableTags.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className={pillClass(policy.excludeTags.includes(tag), "danger")}
                  onClick={() => emitPolicy({ excludeTags: toggleItem(policy.excludeTags, tag) })}
                >
                  − #{tag}
                </button>
              ))}
            </div>
          </div>

          {availableProviders.length > 0 && (
            <div>
              <p className="text-xs text-text-muted mb-1">Loại trừ theo Provider (vd: claude, opencode)</p>
              <div className="flex flex-wrap gap-1.5">
                {availableProviders.map(prov => (
                  <button
                    key={prov}
                    type="button"
                    className={pillClass(policy.excludeProviders.includes(prov), "danger")}
                    onClick={() => emitPolicy({ excludeProviders: toggleItem(policy.excludeProviders, prov) })}
                  >
                    − {prov}
                  </button>
                ))}
              </div>
            </div>
          )}

          {policy.mode === "exclude" && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-xs text-text-muted">Loại trừ đích danh Account cụ thể</p>
                <input
                  type="text"
                  value={accountQuery}
                  onChange={e => setAccountQuery(e.target.value)}
                  placeholder="Tìm account..."
                  className="w-44 rounded border border-black/15 dark:border-white/15 bg-transparent px-2 py-0.5 text-xs"
                />
              </div>
              <div className="max-h-40 overflow-auto space-y-0.5 rounded border border-black/10 dark:border-white/10 p-1">
                {loading && <p className="text-xs text-text-muted p-2">Loading accounts…</p>}
                {filteredAccounts.map(a => renderAccountRow(a, "exclude", "danger"))}
                {!loading && missingExclude.map(id => (
                  <label key={id} className="flex items-center gap-2 text-xs text-orange-500 px-2 py-1">
                    <input
                      type="checkbox"
                      checked
                      onChange={() => emitPolicy({ exclude: toggleItem(policy.exclude, id) })}
                    />
                    Removed account ({id})
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="space-y-1.5 rounded-lg border border-black/10 dark:border-white/10 p-2.5 text-xs">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={policy.allowFreeNoAuth}
            onChange={e => emitPolicy({ allowFreeNoAuth: e.target.checked })}
          />
          <span>Cho phép gọi gói Free công khai không cần đăng nhập (no-auth free providers)</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={policy.includeExclusive}
            onChange={e => emitPolicy({ includeExclusive: e.target.checked })}
          />
          <span>Cho phép dùng cả Account đánh dấu Riêng (exclusive) mà không cần gán đích danh</span>
        </label>
      </div>

      {/* Live Preview */}
      <div
        className={`rounded-lg border p-2.5 text-xs ${
          preview.matchedActive.length > 0 || preview.noAuthAllowed
            ? "border-green-500/30 bg-green-500/[0.05]"
            : "border-red-500/30 bg-red-500/[0.05]"
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">
            Xem trước thực tế: khớp {preview.matchedActive.length}/{preview.totalActive} account đang bật
            {preview.noAuthAllowed ? " + Free no-auth" : ""}
          </span>
          {preview.matchedActive.length > 0 && (
            <button
              type="button"
              className="underline text-primary"
              onClick={() => setShowPreviewList(v => !v)}
            >
              {showPreviewList ? "Ẩn danh sách" : "Xem danh sách"}
            </button>
          )}
        </div>
        {(preview.blockedExclusiveCount > 0 || preview.blockedExcludeCount > 0) && (
          <p className="text-text-muted mt-1">
            {preview.blockedExcludeCount > 0 ? `Đã loại trừ ${preview.blockedExcludeCount} acc. ` : ""}
            {preview.blockedExclusiveCount > 0 ? `Đang bảo vệ ${preview.blockedExclusiveCount} acc riêng (exclusive).` : ""}
          </p>
        )}
        {preview.matchedActive.length === 0 && !preview.noAuthAllowed && (
          <p className="text-red-600 dark:text-red-400 mt-1">
            Không có account nào khớp — mọi request dùng key này sẽ bị chặn cho tới khi có account phù hợp.
          </p>
        )}
        {showPreviewList && preview.matchedActive.length > 0 && (
          <div className="mt-2 max-h-32 overflow-auto space-y-1 border-t border-black/10 dark:border-white/10 pt-2">
            {preview.matchedActive.map(({ account, match }) => (
              <div key={account.id} className="flex items-center justify-between gap-2">
                <span className="truncate">
                  <span className="font-medium">{account.provider}</span> · {account.name || account.email || account.id}
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 shrink-0">
                  {match.via}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
