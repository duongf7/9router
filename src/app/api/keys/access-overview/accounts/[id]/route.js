import { NextResponse } from "next/server";
import { getProviderConnectionById, updateProviderConnection } from "@/lib/localDb";
import { toProviderConnectionResponse } from "@/lib/providerConnectionResponse";
import {
  getConnectionTags,
  getManualConnectionTags,
  isConnectionExclusive,
  validateAccessTags,
} from "@/shared/utils/connectionAccess.js";

export const dynamic = "force-dynamic";

// PUT /api/keys/access-overview/accounts/[id] - Update account access tags & exclusive flag
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const existing = await getProviderConnectionById(id);
    if (!existing) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    const body = await request.json();
    const nextSpecific = { ...(existing.providerSpecificData || {}) };

    if (body.tags !== undefined) {
      const checked = validateAccessTags(body.tags);
      if (!checked.ok) {
        return NextResponse.json({ error: checked.error }, { status: 400 });
      }
      nextSpecific.accessTags = checked.value;
    }

    if (body.exclusive !== undefined) {
      if (typeof body.exclusive !== "boolean") {
        return NextResponse.json({ error: "exclusive must be a boolean" }, { status: 400 });
      }
      nextSpecific.accessExclusive = body.exclusive;
    }

    const updated = await updateProviderConnection(id, {
      providerSpecificData: nextSpecific,
    });
    const safe = toProviderConnectionResponse(updated);

    return NextResponse.json({
      account: {
        ...safe,
        manualTags: getManualConnectionTags(safe),
        effectiveTags: getConnectionTags(safe),
        exclusive: isConnectionExclusive(safe),
      },
    });
  } catch (error) {
    console.log("Error updating account access metadata:", error);
    return NextResponse.json({ error: "Failed to update account access metadata" }, { status: 500 });
  }
}
