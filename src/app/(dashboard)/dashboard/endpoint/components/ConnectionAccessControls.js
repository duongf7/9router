"use client";

import { useState } from "react";
import { Button, Modal } from "@/shared/components";
import { normalizeConnectionAccess } from "@/shared/utils/connectionAccess.js";
import ConnectionAccessEditor from "./ConnectionAccessEditor";

export function formatAccessSummaryLabel(connectionAccess) {
  const p = normalizeConnectionAccess(connectionAccess);
  if (p.mode === "all") {
    const notes = [];
    if (!p.allowFreeNoAuth) notes.push("no free");
    if (p.includeExclusive) notes.push("+exclusive");
    return notes.length ? `All accounts (${notes.join(", ")})` : "All accounts · unrestricted";
  }
  if (p.mode === "exclude") {
    const parts = [
      ...p.excludeProviders.map(x => `-${x}`),
      ...p.excludeTags.map(x => `-#${x}`),
      ...(p.exclude.length ? [`-${p.exclude.length} acc`] : []),
      ...(!p.allowFreeNoAuth ? ["-free-noauth"] : []),
    ];
    return parts.length ? `All except: ${parts.join(", ")}` : "All accounts (exclude mode)";
  }
  const parts = [];
  if (p.allow.length) parts.push(`${p.allow.length} acc`);
  if (p.allowProviders.length) parts.push(`provider: ${p.allowProviders.join(", ")}`);
  if (p.allowTags.length) parts.push(`tag: ${p.allowTags.map(t => `#${t}`).join(", ")}`);
  if (p.excludeProviders.length || p.excludeTags.length || p.exclude.length) {
    parts.push("has exclusions");
  }
  return parts.length ? `Assigned: ${parts.join(" · ")}` : "0 assigned account(s)";
}

export default function ConnectionAccessControls({ apiKey, onSave, accounts }) {
  const access = apiKey.connectionAccess || { restricted: false, allow: [] };
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    setSaving(true);
    setError("");
    try { await onSave(draft); setDraft(null); }
    catch (err) { setError(err.message); }
    finally { setSaving(false); }
  };
  return <div className="mt-2">
    <button className="text-xs text-primary underline text-left" onClick={() => { setError(""); setDraft(access); }}>
      {formatAccessSummaryLabel(access)} · Edit
    </button>
    {draft && <Modal isOpen size="lg" title={`Accounts & Policy · ${apiKey.name}`} onClose={() => { if (!saving) setDraft(null); }}>
      <div className="space-y-4">
        <fieldset disabled={saving}>
          <ConnectionAccessEditor value={draft} onChange={setDraft} accounts={accounts} />
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        <Button onClick={save} disabled={saving} fullWidth>{saving ? "Saving…" : "Save account policy"}</Button>
      </div>
    </Modal>}
  </div>;
}
