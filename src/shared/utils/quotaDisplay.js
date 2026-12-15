/**
 * Pure display helpers for per-key quota visibility in Access & Keys.
 */

export function hasFiniteTokenBudget(key) {
  const b = key?.tokenBudget;
  return Boolean(b && b.mode !== "none" && Number(b.total) > 0);
}

export function hasFiniteKeyLimit(key) {
  return Boolean(key?.limit && Number(key.limit.value) > 0);
}

export function shouldAutoLoadProviderQuota(key) {
  if (!key || key.isActive === false) return false;
  if (hasFiniteTokenBudget(key)) return false;
  const mode = key.policy?.mode ?? (key.connectionAccess?.mode ?? (key.connectionAccess?.restricted === false ? "all" : "allow"));
  if (mode !== "allow") return false;
  return Number(key.matchedActiveCount || 0) > 0;
}

export function filterQuotaSnapshotForDisplay(snapshot, { hideUnlimited = false } = {}) {
  if (!snapshot) return null;
  if (!hideUnlimited) return snapshot;
  if (
    snapshot.reason === "account_assignment_required" ||
    snapshot.reason === "no_assigned_accounts" ||
    snapshot.reason === "inactive_key"
  ) {
    return null;
  }
  const accounts = (snapshot.accounts || [])
    .map(account => {
      const limits = (account.limits || []).filter(
        limit => limit && limit.unlimited !== true && (limit.remainingPercent !== null || limit.remaining !== null)
      );
      if (limits.length === 0) return null;
      return { ...account, limits };
    })
    .filter(Boolean);
  if (accounts.length === 0) return null;
  return { ...snapshot, accounts };
}
