import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  hasFiniteTokenBudget,
  hasFiniteKeyLimit,
  shouldAutoLoadProviderQuota,
  filterQuotaSnapshotForDisplay,
} from "../../src/shared/utils/quotaDisplay.js";

const mocks = vi.hoisted(() => ({
  getApiKeys: vi.fn(),
  getProviderConnections: vi.fn(),
  getProviderNodes: vi.fn(),
  getCustomerQuota: vi.fn(),
}));

vi.mock("@/lib/localDb", () => ({
  getApiKeys: mocks.getApiKeys,
  getProviderConnections: mocks.getProviderConnections,
  getProviderNodes: mocks.getProviderNodes,
}));

vi.mock("@/lib/providerConnectionResponse", () => ({
  toProviderConnectionResponse: (c) => ({ ...c }),
}));

vi.mock("@/lib/usage/customerQuota.js", () => ({
  getCustomerQuota: mocks.getCustomerQuota,
}));

import { GET as getAccessOverviewQuotas } from "../../src/app/api/keys/access-overview/quotas/route.js";

describe("quotaDisplay helpers", () => {
  it("detects finite tokenBudget and key limit", () => {
    expect(hasFiniteTokenBudget({ tokenBudget: { mode: "none" } })).toBe(false);
    expect(hasFiniteTokenBudget({ tokenBudget: { mode: "monthly", total: 0 } })).toBe(false);
    expect(hasFiniteTokenBudget({ tokenBudget: { mode: "monthly", total: 100000 } })).toBe(true);
    expect(hasFiniteKeyLimit({ limit: null })).toBe(false);
    expect(hasFiniteKeyLimit({ limit: { type: "cost", value: 10, reset: "monthly" } })).toBe(true);
  });

  it("auto-loads provider quota only for active allow keys with matched accounts and no tokenBudget", () => {
    expect(shouldAutoLoadProviderQuota({
      isActive: true,
      tokenBudget: { mode: "none" },
      policy: { mode: "allow" },
      matchedActiveCount: 2,
    })).toBe(true);

    // Token-budgeted key already shows its own budget
    expect(shouldAutoLoadProviderQuota({
      isActive: true,
      tokenBudget: { mode: "monthly", total: 50000 },
      policy: { mode: "allow" },
      matchedActiveCount: 2,
    })).toBe(false);

    // Unrestricted / exclude / paused / 0-matched keys do not auto-load
    expect(shouldAutoLoadProviderQuota({
      isActive: true,
      tokenBudget: { mode: "none" },
      policy: { mode: "all" },
      matchedActiveCount: 5,
    })).toBe(false);
    expect(shouldAutoLoadProviderQuota({
      isActive: true,
      tokenBudget: { mode: "none" },
      policy: { mode: "exclude" },
      matchedActiveCount: 3,
    })).toBe(false);
    expect(shouldAutoLoadProviderQuota({
      isActive: false,
      tokenBudget: { mode: "none" },
      policy: { mode: "allow" },
      matchedActiveCount: 2,
    })).toBe(false);
    expect(shouldAutoLoadProviderQuota({
      isActive: true,
      tokenBudget: { mode: "none" },
      policy: { mode: "allow" },
      matchedActiveCount: 0,
    })).toBe(false);
  });

  it("hides unlimited limits and returns null when nothing finite remains", () => {
    const mixed = {
      status: "available",
      reason: null,
      accounts: [
        {
          id: "acc1",
          provider: "codex",
          status: "available",
          limits: [
            { label: "5h", remainingPercent: 82, remaining: null, unlimited: false },
            { label: "bonus", remainingPercent: null, remaining: null, unlimited: true },
          ],
        },
        {
          id: "acc2",
          provider: "openai",
          status: "available",
          limits: [
            { label: "plan", remainingPercent: null, remaining: null, unlimited: true },
          ],
        },
      ],
    };

    const filtered = filterQuotaSnapshotForDisplay(mixed, { hideUnlimited: true });
    expect(filtered.accounts).toHaveLength(1);
    expect(filtered.accounts[0].id).toBe("acc1");
    expect(filtered.accounts[0].limits.map(l => l.label)).toEqual(["5h"]);

    expect(filterQuotaSnapshotForDisplay({
      status: "unavailable",
      reason: "account_assignment_required",
      accounts: [],
    }, { hideUnlimited: true })).toBeNull();

    expect(filterQuotaSnapshotForDisplay({
      status: "available",
      reason: null,
      accounts: [{
        id: "acc-unlim",
        provider: "codex",
        status: "available",
        limits: [{ label: "plan", remainingPercent: null, remaining: null, unlimited: true }],
      }],
    }, { hideUnlimited: true })).toBeNull();
  });
});

describe("GET /api/keys/access-overview/quotas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProviderNodes.mockResolvedValue([]);
    mocks.getProviderConnections.mockResolvedValue([
      { id: "conn-1", provider: "codex", name: "Codex A", isActive: true, providerSpecificData: {} },
    ]);
    mocks.getApiKeys.mockResolvedValue([
      {
        id: "k-allow",
        name: "Allow Key",
        isActive: true,
        connectionAccess: { mode: "allow", restricted: true, allow: ["conn-1"] },
        tokenBudget: { mode: "none" },
      },
      {
        id: "k-budget",
        name: "Budget Key",
        isActive: true,
        connectionAccess: { mode: "allow", restricted: true, allow: ["conn-1"] },
        tokenBudget: { mode: "monthly", limit: 1000, total: 1000, remaining: 800, used: 200 },
      },
      {
        id: "k-all",
        name: "All Key",
        isActive: true,
        connectionAccess: { mode: "all", restricted: false, allow: [] },
        tokenBudget: { mode: "none" },
      },
    ]);
    mocks.getCustomerQuota.mockResolvedValue({
      schemaVersion: 1,
      status: "available",
      reason: null,
      accounts: [{
        id: "hash1",
        provider: "codex",
        status: "available",
        limits: [{ label: "5h", remainingPercent: 90, remaining: null, unlimited: false }],
      }],
    });
  });

  it("queries customer quota only for eligible assigned keys without tokenBudget", async () => {
    const res = await getAccessOverviewQuotas(new Request("http://localhost/api/keys/access-overview/quotas"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body.quotas)).toEqual(["k-allow"]);
    expect(mocks.getCustomerQuota).toHaveBeenCalledTimes(1);
    expect(mocks.getCustomerQuota.mock.calls[0][0].id).toBe("k-allow");
  });
});
