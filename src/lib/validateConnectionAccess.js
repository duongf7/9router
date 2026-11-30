import { getProviderConnections } from "./db/repos/connectionsRepo.js";
import { normalizeConnectionAccess, validateConnectionAccessInput } from "@/shared/utils/connectionAccess.js";

export async function validateAssignedAccounts(input) {
  const checked = validateConnectionAccessInput(input);
  if (!checked.ok) return checked;
  const policy = normalizeConnectionAccess(checked.value);
  const referencedIds = [...new Set([...policy.allow, ...policy.exclude])];
  if (referencedIds.length) {
    const ids = new Set((await getProviderConnections()).map(c => c.id));
    if (referencedIds.some(id => !ids.has(id))) {
      return { ok: false, error: "An assigned account no longer exists. Refresh the account list." };
    }
  }
  return checked;
}
