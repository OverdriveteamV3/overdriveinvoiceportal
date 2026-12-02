import type { LinkVisibility } from "./constants";

export type StorageActor = {
  kind: "master" | "staff" | "customer";
  profileId: string;
  staffRole: "admin" | "agent" | "tech" | "master";
  portalUserId: string | null;
  clientId: string | null;
};

export type AccountScope = {
  scopeType: "platform" | "staff" | "customer" | "lead";
  ownerProfileId: string | null;
  ownerPortalUserId: string | null;
  ownerOpportunityId: string | null;
  clientId: string | null;
};

export type Assignment = {
  opportunityIds: string[];
  clientIds: string[];
};

export function canManageAccount(actor: StorageActor, account: AccountScope, assignment: Assignment): boolean {
  if (actor.kind === "master") return true;
  if (account.scopeType === "platform") return false;
  if (actor.kind === "customer") {
    return account.scopeType === "customer" && account.clientId !== null && account.clientId === actor.clientId;
  }
  if (actor.staffRole === "admin" || actor.staffRole === "tech") return true;
  if (account.scopeType === "staff") return account.ownerProfileId === actor.profileId;
  if (account.scopeType === "lead") {
    return account.ownerOpportunityId !== null && assignment.opportunityIds.includes(account.ownerOpportunityId);
  }
  if (account.scopeType === "customer") {
    return account.clientId !== null && assignment.clientIds.includes(account.clientId);
  }
  return false;
}

export function canEditQuota(actor: StorageActor): boolean {
  return actor.kind === "master";
}

export function canReadFile(input: {
  actor: StorageActor;
  account: AccountScope;
  assignment: Assignment;
  visibility: LinkVisibility | "owner";
  uploadedBy: string | null;
}): boolean {
  const { actor, account, assignment, visibility, uploadedBy } = input;
  if (actor.kind === "master") return true;
  if (visibility === "restricted") {
    return uploadedBy === actor.profileId || uploadedBy === actor.portalUserId;
  }
  if (actor.kind === "customer") {
    if (visibility !== "customer_visible" && visibility !== "owner") return false;
    if (account.scopeType === "customer" && account.clientId === actor.clientId) return true;
    return visibility === "customer_visible" && account.clientId !== null && account.clientId === actor.clientId;
  }
  if (visibility === "owner") return canManageAccount(actor, account, assignment);
  return canManageAccount(actor, account, assignment);
}
