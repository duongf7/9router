import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAccessOverview,
  connectionAccessFromColumns,
  connectionAccessToColumns,
  explainConnectionMatch,
  getConnectionTags,
  permitsConnection,
  permitsNoAuthProvider,
  validateAccessTags,
  validateConnectionAccessInput,
} from "@/shared/utils/connectionAccess.js";

const fx = vi.hoisted(() => ({
  keys: [],
  connections: [],
  updates: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getApiKeys: async () => fx.keys,
  getProviderConnections: async () => fx.connections,
  getProviderNodes: async () => [],
  getProviderConnectionById: async (id) => fx.connections.find(c => c.id === id) || null,
  updateProviderConnection: async (id, data) => {
    fx.updates(id, data);
    const existing = fx.connections.find(c => c.id === id);
    return { ...existing, ...data };
  },
}));

const overviewRoute = await import("@/app/api/keys/access-overview/route.js");
const accountMetaRoute = await import("@/app/api/keys/access-overview/accounts/[id]/route.js");

const makeAcc = (id, provider, { name = id, isActive = true, tags = [], exclusive = false } = {}) => ({
  id,
  provider,
  name,
  isActive,
  accessToken: `secret-${id}`,
  providerSpecificData: {
    accessTags: tags,
    accessExclusive: exclusive,
    keepMe: "untouched",
  },
});

describe("flexible connection access policy (tags, exclude, exclusive)", () => {
  it("supports tag-based allow policy so newly added gpt-plus accounts match automatically", () => {
    const policy = validateConnectionAccessInput({
      v: 2,
      mode: "allow",
      allowTags: ["GPT-Plus"],
      allowFreeNoAuth: false,
    });
    expect(policy.ok).toBe(true);

    const plus1 = makeAcc("c1", "codex", { tags: ["gpt-plus"] });
    const plus2 = makeAcc("c2", "codex", { tags: ["gpt-plus"] });
    const freeCodex = makeAcc("c3", "codex", { tags: ["free"] });
    const claude = makeAcc("c4", "claude", { tags: ["claude"] });

    expect(permitsConnection(policy.value, plus1)).toBe(true);
    expect(permitsConnection(policy.value, plus2)).toBe(true);
    expect(permitsConnection(policy.value, freeCodex)).toBe(false);
    expect(permitsConnection(policy.value, claude)).toBe(false);
    expect(permitsNoAuthProvider(policy.value, "opencode")).toBe(false);
  });

  it("supports exclude mode to block claude, free tags, specific accounts, and free no-auth providers", () => {
    const policy = validateConnectionAccessInput({
      v: 2,
      mode: "exclude",
      excludeProviders: ["claude"],
      excludeTags: ["free"],
      exclude: ["blocked-1"],
      allowFreeNoAuth: false,
    });
    expect(policy.ok).toBe(true);

    const plus = makeAcc("c1", "codex", { tags: ["gpt-plus"] });
    const claude = makeAcc("c2", "claude");
    const manualFree = makeAcc("c3", "codex", { tags: ["free"] });
    const autoFree = makeAcc("c4", "opencode");
    const blocked = makeAcc("blocked-1", "codex", { tags: ["gpt-plus"] });

    expect(getConnectionTags(autoFree)).toContain("free");
    expect(permitsConnection(policy.value, plus)).toBe(true);
    expect(permitsConnection(policy.value, claude)).toBe(false);
    expect(permitsConnection(policy.value, manualFree)).toBe(false);
    expect(permitsConnection(policy.value, autoFree)).toBe(false);
    expect(permitsConnection(policy.value, blocked)).toBe(false);
    expect(permitsNoAuthProvider(policy.value, "opencode")).toBe(false);
  });

  it("enforces deny-overrides-allow when both allow and exclude rules are present", () => {
    const policy = validateConnectionAccessInput({
      v: 2,
      mode: "allow",
      allowProviders: ["codex"],
      excludeTags: ["free"],
      exclude: ["c-ban"],
    });
    expect(policy.ok).toBe(true);

    expect(permitsConnection(policy.value, makeAcc("c-ok", "codex", { tags: ["gpt-plus"] }))).toBe(true);
    expect(explainConnectionMatch(policy.value, makeAcc("c-free", "codex", { tags: ["free"] }))).toEqual({
      allowed: false,
      via: null,
      blockedBy: "exclude_tag",
    });
    expect(explainConnectionMatch(policy.value, makeAcc("c-ban", "codex", { tags: ["gpt-plus"] }))).toEqual({
      allowed: false,
      via: null,
      blockedBy: "exclude_id",
    });
  });

  it("protects exclusive customer accounts from unrestricted, exclude, and tag keys", () => {
    const dedicated = makeAcc("cust-1", "codex", { tags: ["gpt-plus"], exclusive: true });

    const allKey = { restricted: false, allow: [] };
    const excludeKey = validateConnectionAccessInput({ v: 2, mode: "exclude", excludeProviders: ["claude"] }).value;
    const tagKey = validateConnectionAccessInput({ v: 2, mode: "allow", allowTags: ["gpt-plus"] }).value;
    const directKey = { restricted: true, allow: ["cust-1"] };
    const adminOverride = validateConnectionAccessInput({ v: 2, mode: "all", includeExclusive: true }).value;

    expect(explainConnectionMatch(allKey, dedicated)).toEqual({ allowed: false, via: null, blockedBy: "exclusive" });
    expect(permitsConnection(excludeKey, dedicated)).toBe(false);
    expect(permitsConnection(tagKey, dedicated)).toBe(false);
    expect(explainConnectionMatch(directKey, dedicated)).toEqual({ allowed: true, via: "direct", blockedBy: null });
    expect(permitsConnection(adminOverride, dedicated)).toBe(true);
  });

  it("round-trips v2 policies through existing SQLite columns without schema changes", () => {
    const input = {
      v: 2,
      mode: "exclude",
      excludeProviders: ["claude"],
      excludeTags: ["free"],
      allowFreeNoAuth: false,
    };
    const cols = connectionAccessToColumns(input);
    expect(cols.connectionAccessRestricted).toBe(1);
    const restored = connectionAccessFromColumns(cols.connectionAccessRestricted, cols.connectionAccessAllow);
    expect(restored.mode).toBe("exclude");
    expect(restored.excludeProviders).toEqual(["claude"]);
    expect(restored.excludeTags).toEqual(["free"]);
    expect(restored.allowFreeNoAuth).toBe(false);
  });

  it("rejects invalid policy fields and invalid tag syntax", () => {
    expect(validateConnectionAccessInput({ v: 2, mode: "bogus" }).ok).toBe(false);
    expect(validateConnectionAccessInput({ v: 2, mode: "exclude", excludeProviders: [123] }).ok).toBe(false);
    expect(validateConnectionAccessInput({ v: 2, mode: "exclude", allowFreeNoAuth: "no" }).ok).toBe(false);
    expect(validateAccessTags(["valid-tag", "bad/tag!"]).ok).toBe(false);
    expect(connectionAccessFromColumns(1, '{"v":2,"mode":"bogus"}')).toEqual({ restricted: true, allow: [] });
  });
});

describe("two-way access overview and account metadata API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fx.connections = [
      makeAcc("acc-shared", "codex", { name: "Shared Codex", tags: ["gpt-plus"] }),
      makeAcc("acc-idle", "gemini", { name: "Idle Gemini", tags: ["gemini"] }),
      makeAcc("acc-paused", "claude", { name: "Paused Claude", isActive: false }),
      makeAcc("acc-excl", "codex", { name: "VIP Acc", tags: ["dedicated"], exclusive: true }),
    ];
    fx.keys = [
      { id: "k1", name: "Customer 1", isActive: true, connectionAccess: { restricted: true, allow: ["acc-shared"] } },
      { id: "k2", name: "Customer 2", isActive: true, connectionAccess: { restricted: true, allow: ["acc-shared"] } },
      {
        id: "k3",
        name: "Plus Team",
        isActive: true,
        connectionAccess: { v: 2, mode: "allow", allowTags: ["gpt-plus"], allowFreeNoAuth: false },
      },
      { id: "k4", name: "Broken Key", isActive: true, connectionAccess: { restricted: true, allow: ["acc-paused"] } },
      { id: "k5", name: "Admin All", isActive: true, connectionAccess: { restricted: false, allow: [] } },
    ];
  });

  it("builds accurate reverse Account -> Key mappings and operational warnings", () => {
    const overview = buildAccessOverview(fx.keys, fx.connections);

    const shared = overview.accounts.find(a => a.id === "acc-shared");
    expect(shared.directKeys.map(k => k.id)).toEqual(["k1", "k2"]);
    expect(shared.ruleKeys.map(k => k.id)).toEqual(["k3"]);
    expect(shared.unrestrictedKeys.map(k => k.id)).toEqual(["k5"]);
    expect(shared.warnings).toContain("shared_direct");

    const idle = overview.accounts.find(a => a.id === "acc-idle");
    expect(idle.warnings).toContain("idle_unassigned");

    const paused = overview.accounts.find(a => a.id === "acc-paused");
    expect(paused.warnings).toContain("paused_with_keys");

    const excl = overview.accounts.find(a => a.id === "acc-excl");
    expect(excl.unrestrictedKeys).toEqual([]);

    const brokenKey = overview.keys.find(k => k.id === "k4");
    expect(brokenKey.warnings).toContain("no_active_accounts");
    expect(overview.summary.sharedDirectAccounts).toBe(1);
    expect(overview.summary.brokenKeys).toBe(1);
    expect(overview.summary.exclusiveAccounts).toBe(1);
  });

  it("GET /api/keys/access-overview strips secrets and returns two-way summary", async () => {
    const res = await overviewRoute.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.accounts).toHaveLength(4);
    expect(body.accounts.every(a => a.accessToken === undefined)).toBe(true);
    expect(body.summary.totalKeys).toBe(5);
  });

  it("PUT /api/keys/access-overview/accounts/[id] updates tags and exclusive while preserving providerSpecificData", async () => {
    const req = new Request("http://localhost/api/keys/access-overview/accounts/acc-idle", {
      method: "PUT",
      body: JSON.stringify({ tags: ["GPT Plus", "team"], exclusive: true }),
    });
    const res = await accountMetaRoute.PUT(req, { params: Promise.resolve({ id: "acc-idle" }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.account.manualTags).toEqual(["gpt-plus", "team"]);
    expect(body.account.exclusive).toBe(true);
    expect(fx.updates).toHaveBeenCalledWith("acc-idle", {
      providerSpecificData: {
        keepMe: "untouched",
        accessTags: ["gpt-plus", "team"],
        accessExclusive: true,
      },
    });
  });
});
