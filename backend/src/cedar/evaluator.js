import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cedarPkg from '@cedar-policy/cedar-wasm/nodejs';

const cedar = cedarPkg.default || cedarPkg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = path.resolve(__dirname, '../../policies/dispatch.cedar');

let cachedPolicyText = null;
let cachedStaticPolicies = null;

function loadPolicies() {
  const policyText = fs.readFileSync(POLICY_PATH, 'utf8');
  if (cachedPolicyText === policyText && cachedStaticPolicies) {
    return { policyText, staticPolicies: cachedStaticPolicies };
  }

  const parsed = cedar.policySetTextToParts(policyText);
  if (parsed.type !== 'success') {
    throw new Error(`Failed to parse Cedar policies: ${JSON.stringify(parsed.errors)}`);
  }

  const staticPolicies = {};
  parsed.policies.forEach((rawPolicy, idx) => {
    const idMatch = rawPolicy.match(/@id\("([^"]+)"\)/);
    const policyId = idMatch ? idMatch[1] : `policy-${idx}`;
    staticPolicies[policyId] = rawPolicy;
  });

  cachedPolicyText = policyText;
  cachedStaticPolicies = staticPolicies;
  return { policyText, staticPolicies };
}

export function getCedarPolicySource() {
  const { policyText, staticPolicies } = loadPolicies();
  return {
    cedarVersion: cedar.getCedarVersion(),
    policyIds: Object.keys(staticPolicies),
    policyText,
  };
}

function buildHumanReason({ decision, matchedPolicies, actor, action, bundle, targetShelter, anyCriticalColdWave }) {
  if (decision === 'ALLOW') {
    if (action === 'claim' && bundle) {
      return `ALLOWED by [${matchedPolicies.join(', ')}]: Verified ${actor.role} ${actor.name} claimed ${bundle.quantity} ${bundle.itemType || 'relief items'} (within ${actor.maxCarryCapacity} cap).`;
    }
    if (action === 'deliver' && bundle) {
      return `ALLOWED by [${matchedPolicies.join(', ')}]: Verified ${actor.role} ${actor.name} marked bundle ${bundle.bundleId} delivered.`;
    }
    return `ALLOWED by [${matchedPolicies.join(', ')}]: ${actor.role} ${actor.name} authorized for ${action}.`;
  }

  if (matchedPolicies.includes('forbid-unverified-mutations')) {
    return `DENIED by [forbid-unverified-mutations]: Actor "${actor.name}" is unverified (verified=false) and cannot execute ${action}.`;
  }
  if (matchedPolicies.includes('forbid-over-capacity-claim') && bundle) {
    return `DENIED by [forbid-over-capacity-claim]: Bundle ${bundle.bundleId} quantity (${bundle.quantity}) exceeds ${actor.name}'s carry capacity (${actor.maxCarryCapacity}).`;
  }
  if (matchedPolicies.includes('forbid-cold-wave-noncritical-claim') && bundle && targetShelter) {
    return `DENIED by [forbid-cold-wave-noncritical-claim]: Active CRITICAL cold-wave (<=7C) detected (${anyCriticalColdWave}); non-critical shelter "${targetShelter.name}" (${targetShelter.tempC}C) cannot claim CRITICAL bundle ${bundle.bundleId}.`;
  }
  if (matchedPolicies.includes('forbid-non-coordinator-governance')) {
    return `DENIED by [forbid-non-coordinator-governance]: Role "${actor.role}" cannot perform ${action}; Coordinator role is required.`;
  }

  return `DENIED by Cedar default-deny (${matchedPolicies.length ? matchedPolicies.join(', ') : 'no matching permit policy'}) for ${actor.name} on ${action}.`;
}

export function evaluateCedarPolicy({
  actor,
  action,
  resourceType,
  resourceId,
  bundle = null,
  targetShelter = null,
  shelters = [],
}) {
  const start = performance.now();
  const { staticPolicies } = loadPolicies();

  const anyCriticalColdWave = shelters.some((s) => Number(s.tempC) <= 7);

  const entities = [
    {
      uid: { type: 'WarmHands::Actor', id: actor.actorId },
      attrs: {
        name: actor.name,
        role: actor.role,
        verified: Boolean(actor.verified),
        maxCarryCapacity: Math.trunc(Number(actor.maxCarryCapacity || 0)),
      },
      parents: [],
    },
  ];

  if (bundle) {
    entities.push({
      uid: { type: 'WarmHands::Bundle', id: bundle.bundleId },
      attrs: {
        quantity: Math.trunc(Number(bundle.quantity || 0)),
        priorityTier: String(bundle.priorityTier || 'STANDARD'),
        status: String(bundle.status || 'AVAILABLE'),
      },
      parents: [],
    });
  }

  const seenShelters = new Set();
  const allShelters = targetShelter ? [...shelters, targetShelter] : shelters;
  for (const s of allShelters) {
    if (!s?.shelterId || seenShelters.has(s.shelterId)) continue;
    seenShelters.add(s.shelterId);
    entities.push({
      uid: { type: 'WarmHands::Shelter', id: s.shelterId },
      attrs: {
        name: String(s.name || s.shelterId),
        tempC: Math.trunc(Number(s.tempC ?? 10)),
        urgency: String(s.urgency || 'STABLE'),
      },
      parents: [],
    });
  }

  const context = {
    anyCriticalColdWave,
  };
  if (targetShelter?.shelterId) {
    context.targetShelter = {
      __entity: { type: 'WarmHands::Shelter', id: targetShelter.shelterId },
    };
  }

  const authCall = {
    principal: { type: 'WarmHands::Actor', id: actor.actorId },
    action: { type: 'WarmHands::Action', id: action },
    resource: { type: resourceType, id: resourceId },
    context,
    policies: { staticPolicies },
    entities,
  };

  const rawResult = cedar.isAuthorized(authCall);
  const latencyMs = Number((performance.now() - start).toFixed(2));

  if (rawResult.type !== 'success') {
    const errors = (rawResult.errors || []).map((e) => e.message);
    return {
      decision: 'DENY',
      matchedPolicies: [],
      errors,
      latencyMs,
      anyCriticalColdWave,
      cedarVersion: cedar.getCedarVersion(),
      reason: `Cedar evaluation error: ${errors.join('; ') || 'Unknown error'}`,
    };
  }

  const decision = rawResult.response.decision === 'allow' ? 'ALLOW' : 'DENY';
  const matchedPolicies = rawResult.response.diagnostics?.reason || [];
  const evalErrors = (rawResult.response.diagnostics?.errors || []).map(
    (err) => `${err.policyId}: ${err.error?.message || 'evaluation error'}`
  );

  return {
    decision,
    matchedPolicies,
    errors: evalErrors,
    latencyMs,
    anyCriticalColdWave,
    cedarVersion: cedar.getCedarVersion(),
    reason: buildHumanReason({
      decision,
      matchedPolicies,
      actor,
      action,
      bundle,
      targetShelter,
      anyCriticalColdWave,
    }),
  };
}
