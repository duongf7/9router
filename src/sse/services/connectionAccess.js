import { getApiKeyByKey } from "@/lib/db/repos/apiKeysRepo.js";
import { extractClientApiKey } from "@/shared/utils/clientApiKey.js";
import { normalizeConnectionAccess, permitsNoAuthProvider } from "@/shared/utils/connectionAccess.js";

// Re-read on each selection, including retries: pausing a key or revoking an
// account takes effect before the next upstream attempt. Never trust body IDs.
export async function getConnectionAccess(request) {
  const key = extractClientApiKey(request);
  if (!key) return { restricted: false, allow: [], includeExclusive: true }; // local/admin mode; remote auth is in dashboardGuard
  const record = await getApiKeyByKey(key);
  if (!record || record.isActive === false) return { restricted: true, allow: [] };
  return record.connectionAccess || { restricted: false, allow: [] };
}

export async function denyUnassignedPublicProvider(request, providerId = null) {
  const access = await getConnectionAccess(request);
  if (permitsNoAuthProvider(access, providerId)) return null;
  const policy = normalizeConnectionAccess(access);
  const message = policy.mode === "allow"
    ? "This key may only use its assigned accounts."
    : "This key is not allowed to use public/free no-auth providers.";
  return Response.json({ error: { message, type: "permission_error" } }, { status: 403 });
}
