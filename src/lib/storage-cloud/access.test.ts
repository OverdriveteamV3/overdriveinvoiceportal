import assert from "node:assert/strict";
import test from "node:test";
import { canEditQuota, canManageAccount, canReadFile, type StorageActor } from "./access.ts";

const master: StorageActor = {
  kind: "master",
  profileId: "master",
  staffRole: "master",
  portalUserId: null,
  clientId: null,
};
const agent: StorageActor = {
  kind: "staff",
  profileId: "agent-1",
  staffRole: "agent",
  portalUserId: null,
  clientId: null,
};
const admin: StorageActor = {
  kind: "staff",
  profileId: "admin-1",
  staffRole: "admin",
  portalUserId: null,
  clientId: null,
};
const customer: StorageActor = {
  kind: "customer",
  profileId: "portal-1",
  staffRole: "agent",
  portalUserId: "portal-1",
  clientId: "client-1",
};

test("master can edit quotas and an agent cannot", () => {
  assert.equal(canEditQuota(master), true);
  assert.equal(canEditQuota(agent), false);
  assert.equal(canEditQuota(admin), false);
});

test("an agent only reaches assigned leads", () => {
  const lead = {
    scopeType: "lead" as const,
    ownerProfileId: null,
    ownerPortalUserId: null,
    ownerOpportunityId: "job-1",
    clientId: null,
  };
  assert.equal(canManageAccount(agent, lead, { opportunityIds: ["job-1"], clientIds: [] }), true);
  assert.equal(canManageAccount(agent, lead, { opportunityIds: [], clientIds: [] }), false);
});

test("admin can manage customer accounts but not the platform account", () => {
  assert.equal(
    canManageAccount(admin, {
      scopeType: "customer",
      ownerProfileId: null,
      ownerPortalUserId: null,
      ownerOpportunityId: null,
      clientId: "client-9",
    }, { opportunityIds: [], clientIds: [] }),
    true
  );
  assert.equal(
    canManageAccount(admin, {
      scopeType: "platform",
      ownerProfileId: null,
      ownerPortalUserId: null,
      ownerOpportunityId: null,
      clientId: null,
    }, { opportunityIds: [], clientIds: [] }),
    false
  );
});

test("a customer cannot read an internal attachment", () => {
  const account = {
    scopeType: "customer" as const,
    ownerProfileId: null,
    ownerPortalUserId: "portal-1",
    ownerOpportunityId: null,
    clientId: "client-1",
  };
  assert.equal(
    canReadFile({
      actor: customer,
      account,
      assignment: { opportunityIds: [], clientIds: [] },
      visibility: "internal",
      uploadedBy: "master",
    }),
    false
  );
  assert.equal(
    canReadFile({
      actor: customer,
      account,
      assignment: { opportunityIds: [], clientIds: [] },
      visibility: "customer_visible",
      uploadedBy: "master",
    }),
    true
  );
});
