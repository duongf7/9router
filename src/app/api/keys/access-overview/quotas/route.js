import { NextResponse } from "next/server";
import { getApiKeys, getProviderConnections, getProviderNodes } from "@/lib/localDb";
import { toProviderConnectionResponse } from "@/lib/providerConnectionResponse";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import { buildAccessOverview } from "@/shared/utils/connectionAccess.js";
import { getCustomerQuota } from "@/lib/usage/customerQuota.js";
import { shouldAutoLoadProviderQuota } from "@/shared/utils/quotaDisplay.js";

export const dynamic = "force-dynamic";

const BATCH_CONCURRENCY = 4;

// GET /api/keys/access-overview/quotas - Batch finite quotas for assigned keys
export async function GET(request) {
  try {
    const url = new URL(request.url);
    const idsParam = url.searchParams.get("ids");
    const requestedIds = idsParam
      ? new Set(idsParam.split(",").map(s => s.trim()).filter(Boolean))
      : null;

    const [keys, connections, nodes] = await Promise.all([
      getApiKeys(),
      getProviderConnections(),
      getProviderNodes().catch(() => []),
    ]);

    const nodeNameMap = {};
    for (const node of nodes || []) {
      if (node?.id && node?.name) nodeNameMap[node.id] = node.name;
    }

    const safeConnections = connections.map(c => {
      const isCompatible = isOpenAICompatibleProvider(c.provider) || isAnthropicCompatibleProvider(c.provider);
      const name = isCompatible
        ? (c.name || nodeNameMap[c.provider] || c.providerSpecificData?.nodeName || c.provider)
        : c.name;
      return {
        ...toProviderConnectionResponse(c),
        name,
      };
    });

    const overview = buildAccessOverview(keys, safeConnections);
    const rawKeyById = new Map(keys.map(k => [k.id, k]));
    const eligible = overview.keys.filter(k => {
      if (requestedIds && !requestedIds.has(k.id)) return false;
      return shouldAutoLoadProviderQuota(k);
    });

    const quotas = {};
    for (let i = 0; i < eligible.length; i += BATCH_CONCURRENCY) {
      const batch = eligible.slice(i, i + BATCH_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async summaryKey => {
          const rawKey = rawKeyById.get(summaryKey.id) || summaryKey;
          try {
            const snapshot = await getCustomerQuota(rawKey);
            return [summaryKey.id, snapshot];
          } catch {
            return [summaryKey.id, null];
          }
        })
      );
      for (const [id, snapshot] of results) {
        quotas[id] = snapshot;
      }
    }

    return NextResponse.json({ quotas });
  } catch (error) {
    console.log("Error fetching access overview quotas:", error);
    return NextResponse.json({ error: "Failed to fetch key quotas" }, { status: 500 });
  }
}
