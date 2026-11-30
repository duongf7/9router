import { NextResponse } from "next/server";
import { getApiKeys, getProviderConnections, getProviderNodes } from "@/lib/localDb";
import { toProviderConnectionResponse } from "@/lib/providerConnectionResponse";
import { isOpenAICompatibleProvider, isAnthropicCompatibleProvider } from "@/shared/constants/providers";
import { buildAccessOverview } from "@/shared/utils/connectionAccess.js";

export const dynamic = "force-dynamic";

// GET /api/keys/access-overview - Unified two-way Key <-> Account view
export async function GET() {
  try {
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

    return NextResponse.json(buildAccessOverview(keys, safeConnections));
  } catch (error) {
    console.log("Error fetching access overview:", error);
    return NextResponse.json({ error: "Failed to fetch access overview" }, { status: 500 });
  }
}
