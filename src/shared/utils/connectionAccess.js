import { validateKeyAccessInput } from "./keyAccess.js";

// Keep this module lightweight (zero provider-registry imports) so client bundles stay small.
export const BUILTIN_FREE_PROVIDER_IDS = new Set([
  "opencode",
  "mimo-free",
  "kiro",
  "gemini-cli",
  "devin-cli",
]);

export const PRESET_ACCESS_TAGS = [
  "gpt-plus",
  "gpt-pro",
  "claude",
  "gemini",
  "free",
  "dedicated",
  "team",
  "backup",
];

const TAG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const VALID_MODES = new Set(["all", "allow", "exclude"]);
const EXTENDED_KEYS = [
  "v",
  "mode",
  "allowProviders",
  "allowTags",
  "exclude",
  "excludeProviders",
  "excludeTags",
  "allowFreeNoAuth",
  "includeExclusive",
];

export function normalizeAccessTag(tag) {
  if (typeof tag !== "string") return "";
  return tag.trim().toLowerCase().replace(/\s+/g, "-");
}

export function validateAccessTags(tags) {
  if (!Array.isArray(tags)) return { ok: false, error: "tags must be an array of strings" };
  const out = [];
  const seen = new Set();
  for (const raw of tags) {
    if (typeof raw !== "string") return { ok: false, error: "every tag must be a string" };
    const normalized = normalizeAccessTag(raw);
    if (!normalized) continue;
    if (!TAG_PATTERN.test(normalized)) {
      return { ok: false, error: `Invalid tag "${raw}". Use lowercase letters, numbers, ".", "_" or "-".` };
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return { ok: true, value: out };
}

export function getManualConnectionTags(connection) {
  const raw = connection?.providerSpecificData?.accessTags;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const t = normalizeAccessTag(item);
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export function isFreeProviderId(providerId) {
  if (!providerId) return false;
  return BUILTIN_FREE_PROVIDER_IDS.has(String(providerId).toLowerCase());
}

export function getConnectionTags(connection) {
  const tags = [...getManualConnectionTags(connection)];
  if (connection?.provider && isFreeProviderId(connection.provider) && !tags.includes("free")) {
    tags.push("free");
  }
  return tags;
}

export function isConnectionExclusive(connection) {
  return connection?.providerSpecificData?.accessExclusive === true;
}

function validateStringList(list, fieldName, { lowercase = false, validateTag = false } = {}) {
  if (list === undefined) return { ok: true, value: [] };
  if (!Array.isArray(list)) return { ok: false, error: `connectionAccess.${fieldName} must be an array` };
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (typeof item !== "string") {
      return { ok: false, error: `connectionAccess.${fieldName} must contain only strings` };
    }
    const cleaned = validateTag
      ? normalizeAccessTag(item)
      : (lowercase ? item.trim().toLowerCase() : item.trim());
    if (!cleaned) continue;
    if (validateTag && !TAG_PATTERN.test(cleaned)) {
      return { ok: false, error: `Invalid tag "${item}" in connectionAccess.${fieldName}` };
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return { ok: true, value: out };
}

function isExtendedInput(input) {
  return EXTENDED_KEYS.some(key => input[key] !== undefined);
}

// Connection IDs are exact, case-sensitive identifiers, unlike model aliases.
export function validateConnectionAccessInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "connectionAccess must be an object" };
  }

  if (!isExtendedInput(input)) {
    const checked = validateKeyAccessInput(input);
    if (!checked.ok) return { ok: false, error: checked.error.replaceAll("access", "connectionAccess") };
    return {
      ok: true,
      value: {
        restricted: input.restricted,
        allow: input.restricted ? [...new Set((input.allow || []).map(id => id.trim()).filter(Boolean))] : [],
      },
    };
  }

  let mode = input.mode;
  if (mode === undefined) {
    if (typeof input.restricted === "boolean") mode = input.restricted ? "allow" : "all";
    else return { ok: false, error: "connectionAccess.mode must be 'all', 'allow', or 'exclude'" };
  }
  if (!VALID_MODES.has(mode)) {
    return { ok: false, error: "connectionAccess.mode must be 'all', 'allow', or 'exclude'" };
  }

  if (input.allowFreeNoAuth !== undefined && typeof input.allowFreeNoAuth !== "boolean") {
    return { ok: false, error: "connectionAccess.allowFreeNoAuth must be a boolean" };
  }
  if (input.includeExclusive !== undefined && typeof input.includeExclusive !== "boolean") {
    return { ok: false, error: "connectionAccess.includeExclusive must be a boolean" };
  }

  const allow = validateStringList(input.allow, "allow");
  if (!allow.ok) return allow;
  const allowProviders = validateStringList(input.allowProviders, "allowProviders", { lowercase: true });
  if (!allowProviders.ok) return allowProviders;
  const allowTags = validateStringList(input.allowTags, "allowTags", { validateTag: true });
  if (!allowTags.ok) return allowTags;

  const exclude = validateStringList(input.exclude, "exclude");
  if (!exclude.ok) return exclude;
  const excludeProviders = validateStringList(input.excludeProviders, "excludeProviders", { lowercase: true });
  if (!excludeProviders.ok) return excludeProviders;
  const excludeTags = validateStringList(input.excludeTags, "excludeTags", { validateTag: true });
  if (!excludeTags.ok) return excludeTags;

  const includeExclusive = input.includeExclusive === true;
  const allowFreeNoAuth = input.allowFreeNoAuth !== undefined
    ? input.allowFreeNoAuth
    : (mode === "all" || (mode === "exclude" && !excludeTags.value.includes("free")));

  if (mode === "all") {
    if (allowFreeNoAuth === true && includeExclusive === false) {
      return { ok: true, value: { restricted: false, allow: [] } };
    }
    return {
      ok: true,
      value: {
        v: 2,
        mode: "all",
        restricted: !allowFreeNoAuth,
        allow: [],
        allowProviders: [],
        allowTags: [],
        exclude: [],
        excludeProviders: [],
        excludeTags: [],
        allowFreeNoAuth,
        includeExclusive,
      },
    };
  }

  if (mode === "allow") {
    const isSimpleAssigned =
      allowProviders.value.length === 0 &&
      allowTags.value.length === 0 &&
      exclude.value.length === 0 &&
      excludeProviders.value.length === 0 &&
      excludeTags.value.length === 0 &&
      allowFreeNoAuth === false &&
      includeExclusive === false;
    if (isSimpleAssigned) {
      return { ok: true, value: { restricted: true, allow: allow.value } };
    }
    return {
      ok: true,
      value: {
        v: 2,
        mode: "allow",
        restricted: true,
        allow: allow.value,
        allowProviders: allowProviders.value,
        allowTags: allowTags.value,
        exclude: exclude.value,
        excludeProviders: excludeProviders.value,
        excludeTags: excludeTags.value,
        allowFreeNoAuth,
        includeExclusive,
      },
    };
  }

  // mode === "exclude"
  return {
    ok: true,
    value: {
      v: 2,
      mode: "exclude",
      restricted: true,
      allow: [],
      allowProviders: [],
      allowTags: [],
      exclude: exclude.value,
      excludeProviders: excludeProviders.value,
      excludeTags: excludeTags.value,
      allowFreeNoAuth,
      includeExclusive,
    },
  };
}

export function normalizeConnectionAccess(access) {
  if (!access || typeof access !== "object") {
    return {
      v: 2,
      mode: "allow",
      restricted: true,
      allow: [],
      allowProviders: [],
      allowTags: [],
      exclude: [],
      excludeProviders: [],
      excludeTags: [],
      allowFreeNoAuth: false,
      includeExclusive: false,
    };
  }
  if (access.v === 2 && VALID_MODES.has(access.mode)) {
    return {
      v: 2,
      mode: access.mode,
      restricted: access.mode !== "all" || access.allowFreeNoAuth === false,
      allow: Array.isArray(access.allow) ? access.allow : [],
      allowProviders: Array.isArray(access.allowProviders) ? access.allowProviders : [],
      allowTags: Array.isArray(access.allowTags) ? access.allowTags : [],
      exclude: Array.isArray(access.exclude) ? access.exclude : [],
      excludeProviders: Array.isArray(access.excludeProviders) ? access.excludeProviders : [],
      excludeTags: Array.isArray(access.excludeTags) ? access.excludeTags : [],
      allowFreeNoAuth: access.allowFreeNoAuth === true,
      includeExclusive: access.includeExclusive === true,
    };
  }
  if (access.restricted === false) {
    return {
      v: 2,
      mode: "all",
      restricted: false,
      allow: [],
      allowProviders: [],
      allowTags: [],
      exclude: [],
      excludeProviders: [],
      excludeTags: [],
      allowFreeNoAuth: access.allowFreeNoAuth !== false,
      includeExclusive: access.includeExclusive === true,
    };
  }
  if (access.restricted === true) {
    return {
      v: 2,
      mode: "allow",
      restricted: true,
      allow: Array.isArray(access.allow) ? access.allow : [],
      allowProviders: [],
      allowTags: [],
      exclude: [],
      excludeProviders: [],
      excludeTags: [],
      allowFreeNoAuth: false,
      includeExclusive: false,
    };
  }
  return {
    v: 2,
    mode: "allow",
    restricted: true,
    allow: [],
    allowProviders: [],
    allowTags: [],
    exclude: [],
    excludeProviders: [],
    excludeTags: [],
    allowFreeNoAuth: false,
    includeExclusive: false,
  };
}

export function connectionAccessFromColumns(restricted, allow) {
  // Missing columns belong to old databases; malformed flags/lists fail closed.
  if (restricted === undefined || restricted === null || restricted === 0 || restricted === false) {
    return { restricted: false, allow: [] };
  }
  let parsed;
  try { parsed = JSON.parse(allow); } catch { parsed = null; }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.v === 2) {
    const checked = validateConnectionAccessInput(parsed);
    return checked.ok ? checked.value : { restricted: true, allow: [] };
  }
  if (!Array.isArray(parsed)) {
    return { restricted: true, allow: [] };
  }
  const checked = validateConnectionAccessInput({ restricted: true, allow: parsed });
  return checked.ok ? checked.value : { restricted: true, allow: [] };
}

export function connectionAccessToColumns(access = { restricted: false, allow: [] }) {
  const checked = validateConnectionAccessInput(access);
  if (!checked.ok) throw new Error(checked.error);
  if (checked.value.v === 2) {
    return {
      connectionAccessRestricted: 1,
      connectionAccessAllow: JSON.stringify(checked.value),
    };
  }
  return {
    connectionAccessRestricted: checked.value.restricted ? 1 : 0,
    connectionAccessAllow: JSON.stringify(checked.value.allow),
  };
}

export function explainConnectionMatch(access, connectionOrId) {
  const policy = normalizeConnectionAccess(access);
  const conn = typeof connectionOrId === "string"
    ? { id: connectionOrId, provider: "", providerSpecificData: {} }
    : (connectionOrId || {});
  const id = typeof conn.id === "string" ? conn.id : "";
  const provider = typeof conn.provider === "string" ? conn.provider.toLowerCase() : "";
  const tags = getConnectionTags(conn);
  const exclusive = isConnectionExclusive(conn);

  // 1. Explicit deny always wins.
  if (id && policy.exclude.includes(id)) {
    return { allowed: false, via: null, blockedBy: "exclude_id" };
  }
  if (provider && policy.excludeProviders.includes(provider)) {
    return { allowed: false, via: null, blockedBy: "exclude_provider" };
  }
  if (tags.length && policy.excludeTags.some(t => tags.includes(t))) {
    return { allowed: false, via: null, blockedBy: "exclude_tag" };
  }

  // 2. Exclusive (dedicated customer) accounts require explicit direct assignment
  //    or an explicit includeExclusive override.
  const isDirectAllow = policy.mode === "allow" && Boolean(id && policy.allow.includes(id));
  if (exclusive && !isDirectAllow && !policy.includeExclusive) {
    return { allowed: false, via: null, blockedBy: "exclusive" };
  }

  // 3. Mode matching.
  if (policy.mode === "all") {
    return { allowed: true, via: "all", blockedBy: null };
  }
  if (policy.mode === "exclude") {
    return { allowed: true, via: "exclude_pass", blockedBy: null };
  }

  // mode === "allow"
  if (isDirectAllow) {
    return { allowed: true, via: "direct", blockedBy: null };
  }
  if (provider && policy.allowProviders.includes(provider)) {
    return { allowed: true, via: "provider", blockedBy: null };
  }
  if (tags.length && policy.allowTags.some(t => tags.includes(t))) {
    return { allowed: true, via: "tag", blockedBy: null };
  }
  return { allowed: false, via: null, blockedBy: "not_in_allow" };
}

export function permitsConnection(access, connectionOrId) {
  return explainConnectionMatch(access, connectionOrId).allowed;
}

export function permitsNoAuthProvider(access, providerId = null) {
  const policy = normalizeConnectionAccess(access);
  if (!policy.allowFreeNoAuth) return false;
  if (policy.excludeTags.includes("free")) return false;
  const p = providerId ? String(providerId).toLowerCase() : "";
  if (p && policy.excludeProviders.includes(p)) return false;
  if (policy.mode === "allow") {
    if (p) return policy.allowProviders.includes(p) || policy.allowTags.includes("free");
    return policy.allowTags.includes("free") || policy.allowProviders.length > 0;
  }
  return true;
}

export function isEmptyAllowPolicy(access) {
  const p = normalizeConnectionAccess(access);
  return p.mode === "allow" &&
    p.allow.length === 0 &&
    p.allowProviders.length === 0 &&
    p.allowTags.length === 0 &&
    !p.allowFreeNoAuth;
}

export function summarizeConnectionAccess(access, connections = []) {
  const policy = normalizeConnectionAccess(access);
  const activeConnections = connections.filter(c => c.isActive !== false);
  const matchedActive = activeConnections.filter(c => permitsConnection(policy, c));
  const matchedAll = connections.filter(c => permitsConnection(policy, c));
  const missingIds = [...policy.allow, ...policy.exclude].filter(
    id => !connections.some(c => c.id === id)
  );
  return {
    policy,
    matchedActiveCount: matchedActive.length,
    matchedTotalCount: matchedAll.length,
    matchedActiveIds: matchedActive.map(c => c.id),
    matchedTotalIds: matchedAll.map(c => c.id),
    missingIds,
  };
}

export function buildAccessOverview(keys = [], connections = []) {
  const activeAccounts = connections.filter(c => c.isActive !== false);
  const providerSet = new Set();
  const tagSet = new Set(PRESET_ACCESS_TAGS);

  for (const c of connections) {
    if (c.provider) providerSet.add(String(c.provider).toLowerCase());
    for (const t of getConnectionTags(c)) tagSet.add(t);
  }

  const keySummaries = keys.map(k => {
    const access = k.connectionAccess || { restricted: false, allow: [] };
    const summary = summarizeConnectionAccess(access, connections);
    const budget = k.tokenBudget || { mode: "none" };
    const isLowToken = budget.mode !== "none" && budget.total > 0 && (budget.remaining / budget.total) <= 0.15;
    const isExhaustedToken = budget.mode !== "none" && budget.remaining <= 0;
    const isBroken = k.isActive !== false && summary.matchedActiveCount === 0 && !permitsNoAuthProvider(access);
    return {
      ...k,
      policy: summary.policy,
      matchedActiveCount: summary.matchedActiveCount,
      matchedTotalCount: summary.matchedTotalCount,
      matchedActiveIds: summary.matchedActiveIds,
      missingIds: summary.missingIds,
      warnings: [
        ...(isBroken ? ["no_active_accounts"] : []),
        ...(summary.missingIds.length > 0 ? ["missing_accounts"] : []),
        ...(isExhaustedToken ? ["token_exhausted"] : isLowToken ? ["token_low"] : []),
      ],
    };
  });

  const accountSummaries = connections.map(c => {
    const manualTags = getManualConnectionTags(c);
    const effectiveTags = getConnectionTags(c);
    const exclusive = isConnectionExclusive(c);
    const directKeys = [];
    const ruleKeys = [];
    const unrestrictedKeys = [];

    for (const k of keys) {
      const match = explainConnectionMatch(k.connectionAccess || { restricted: false, allow: [] }, c);
      if (!match.allowed) continue;
      const entry = {
        id: k.id,
        name: k.name || k.id,
        isActive: k.isActive !== false,
        via: match.via,
      };
      if (match.via === "direct") directKeys.push(entry);
      else if (match.via === "all") unrestrictedKeys.push(entry);
      else ruleKeys.push(entry);
    }

    const activeDirectKeys = directKeys.filter(k => k.isActive);
    const activeRuleKeys = ruleKeys.filter(k => k.isActive);
    const activeUnrestrictedKeys = unrestrictedKeys.filter(k => k.isActive);
    const totalAssignedSpecific = directKeys.length + ruleKeys.length;
    const warnings = [];
    if (activeDirectKeys.length >= 2) warnings.push("shared_direct");
    if (c.isActive === false && (activeDirectKeys.length > 0 || activeRuleKeys.length > 0)) {
      warnings.push("paused_with_keys");
    }
    if (c.isActive !== false && totalAssignedSpecific === 0) {
      warnings.push("idle_unassigned");
    }

    return {
      ...c,
      manualTags,
      effectiveTags,
      exclusive,
      directKeys,
      ruleKeys,
      unrestrictedKeys,
      activeKeyCount: activeDirectKeys.length + activeRuleKeys.length + activeUnrestrictedKeys.length,
      warnings,
    };
  });

  return {
    keys: keySummaries,
    accounts: accountSummaries,
    providers: [...providerSet].sort(),
    allTags: [...tagSet].sort(),
    summary: {
      totalKeys: keySummaries.length,
      activeKeys: keySummaries.filter(k => k.isActive !== false).length,
      brokenKeys: keySummaries.filter(k => k.warnings.includes("no_active_accounts")).length,
      lowTokenKeys: keySummaries.filter(k => k.warnings.includes("token_low") || k.warnings.includes("token_exhausted")).length,
      totalAccounts: accountSummaries.length,
      activeAccounts: activeAccounts.length,
      idleAccounts: accountSummaries.filter(a => a.warnings.includes("idle_unassigned")).length,
      sharedDirectAccounts: accountSummaries.filter(a => a.warnings.includes("shared_direct")).length,
      exclusiveAccounts: accountSummaries.filter(a => a.exclusive).length,
    },
  };
}
