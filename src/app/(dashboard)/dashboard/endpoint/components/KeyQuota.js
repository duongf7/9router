"use client";

import { useCallback, useEffect, useState } from "react";
import QuotaSummary from "@/shared/components/QuotaSummary";
import { filterQuotaSnapshotForDisplay } from "@/shared/utils/quotaDisplay.js";

export default function KeyQuota({ keyId, autoLoad = false, hideUnlimited = false, initialSnapshot = undefined, loadingExternal = false }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot === undefined ? null : initialSnapshot);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialSnapshot !== undefined) {
      setSnapshot(initialSnapshot);
    }
  }, [initialSnapshot]);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/keys/${keyId}/quota`, { cache: "no-store" });
      if (!response.ok) throw new Error("Quota temporarily unavailable.");
      setSnapshot(await response.json());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [keyId]);

  useEffect(() => {
    if (!autoLoad || loadingExternal || initialSnapshot !== undefined) return;
    let active = true;
    setBusy(true);
    setError("");
    fetch(`/api/keys/${keyId}/quota`, { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Quota temporarily unavailable.");
        return response.json();
      })
      .then(data => { if (active) setSnapshot(data); })
      .catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [autoLoad, initialSnapshot, keyId]);

  if (hideUnlimited) {
    const displaySnapshot = filterQuotaSnapshotForDisplay(snapshot, { hideUnlimited: true });
    if ((busy || loadingExternal) && !displaySnapshot) {
      return <p className="mt-2 text-xs text-text-muted">Đang tải quota…</p>;
    }
    if (!displaySnapshot && !error) return null;
    return <div className="mt-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-text-muted">Quota tài khoản</span>
        <button type="button" className="text-xs text-primary underline" disabled={busy} onClick={load}>
          {busy ? "Đang tải…" : "Làm mới"}
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      <QuotaSummary snapshot={displaySnapshot} hideUnlimited />
    </div>;
  }

  return <div className="mt-2 space-y-2">
    <button type="button" className="text-xs text-primary underline" disabled={busy} onClick={load}>{busy ? "Loading quota…" : snapshot ? "Refresh quota" : "View quota"}</button>
    {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    <QuotaSummary snapshot={snapshot} />
  </div>;
}
