import assert from 'node:assert/strict';
import test, { after, before, describe } from 'node:test';
import { createApp } from '../src/app.js';
import { ensureBootstrapped } from '../src/aws/bootstrap.js';
import { evaluateCedarPolicy } from '../src/cedar/evaluator.js';
import { resolveActor } from '../src/data/actors.js';
import { resetAllDemoData } from '../src/services/warmhandsService.js';

let server;
let baseUrl;

async function apiPost(path, body = {}, headers = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function apiGet(path) {
  const res = await fetch(`${baseUrl}${path}`);
  const data = await res.json();
  return { status: res.status, data };
}

describe('WarmHands End-to-End Verification Suite', () => {
  before(async () => {
    await ensureBootstrapped();
    await resetAllDemoData();
    const app = createApp();
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test('1. AWS Cedar Policy Engine unit checks (ALLOW, over-capacity DENY, unverified DENY, cold-wave forbid)', () => {
    const shelters = [
      { shelterId: 'sh-aiims', name: 'AIIMS Night Shelter', tempC: 5, urgency: 'CRITICAL' },
      { shelterId: 'sh-sarai', name: 'Sarai Kale Khan Shelter', tempC: 11, urgency: 'STABLE' },
    ];
    const critBundle = { bundleId: 'BND-101', itemType: 'Thermal Blankets', quantity: 30, priorityTier: 'CRITICAL', status: 'AVAILABLE' };
    const bulkBundle = { bundleId: 'BND-106', itemType: 'Thermal Blankets', quantity: 65, priorityTier: 'HIGH', status: 'AVAILABLE' };

    const validClaim = evaluateCedarPolicy({
      actor: resolveActor('volunteer-rohan'),
      action: 'claim',
      resourceType: 'WarmHands::Bundle',
      resourceId: critBundle.bundleId,
      bundle: critBundle,
      targetShelter: shelters[0],
      shelters,
    });
    assert.equal(validClaim.decision, 'ALLOW');
    assert.ok(validClaim.matchedPolicies.includes('permit-verified-volunteer-claim'));

    const overCap = evaluateCedarPolicy({
      actor: resolveActor('volunteer-rohan'),
      action: 'claim',
      resourceType: 'WarmHands::Bundle',
      resourceId: bulkBundle.bundleId,
      bundle: bulkBundle,
      targetShelter: shelters[0],
      shelters,
    });
    assert.equal(overCap.decision, 'DENY');
    assert.ok(overCap.matchedPolicies.includes('forbid-over-capacity-claim'));

    const unverified = evaluateCedarPolicy({
      actor: resolveActor('guest-unverified'),
      action: 'claim',
      resourceType: 'WarmHands::Bundle',
      resourceId: critBundle.bundleId,
      bundle: critBundle,
      targetShelter: shelters[0],
      shelters,
    });
    assert.equal(unverified.decision, 'DENY');
    assert.ok(unverified.matchedPolicies.includes('forbid-unverified-mutations'));

    const coldWaveDeny = evaluateCedarPolicy({
      actor: resolveActor('volunteer-rohan'),
      action: 'claim',
      resourceType: 'WarmHands::Bundle',
      resourceId: critBundle.bundleId,
      bundle: critBundle,
      targetShelter: shelters[1],
      shelters,
    });
    assert.equal(coldWaveDeny.decision, 'DENY');
    assert.ok(coldWaveDeny.matchedPolicies.includes('forbid-cold-wave-noncritical-claim'));
  });

  test('2. Concurrent double-claim race condition: strictly 1 succeeds (200) and 1 fails (409 ConditionalCheckFailedException) with fallback bundle', async () => {
    await resetAllDemoData();

    const race = await apiPost('/simulate/race', {
      bundleId: 'BND-101',
      volunteerA: 'volunteer-rohan',
      volunteerB: 'volunteer-meera',
      shelterId: 'sh-aiims',
    });

    assert.equal(race.status, 200);
    assert.equal(race.data.results.length, 2);

    const winners = race.data.results.filter((r) => r.httpStatus === 200);
    const losers = race.data.results.filter((r) => r.httpStatus === 409);

    assert.equal(winners.length, 1, 'Exactly 1 concurrent write must succeed');
    assert.equal(losers.length, 1, 'Exactly 1 concurrent write must fail with 409');

    assert.equal(winners[0].outcome, 'CLAIMED');
    assert.equal(winners[0].versionTransition, 'v1 -> v2');
    assert.ok(winners[0].snsMessageId, 'Winner must publish SNS alert');
    assert.equal(winners[0].cedar.decision, 'ALLOW');

    assert.equal(losers[0].outcome, 'CONCURRENCY_CONFLICT');
    assert.equal(losers[0].code, 'ConditionalCheckFailedException');
    assert.equal(losers[0].conflictingVersion, 1);
    assert.ok(losers[0].fallbackBundle, 'Conflict response must provide a fallback bundle');
    assert.notEqual(losers[0].fallbackBundle.bundleId, 'BND-101');
    assert.equal(losers[0].fallbackBundle.status, 'AVAILABLE');
  });

  test('3. Idempotency-Key replay safely returns original claim without failing or double-mutating', async () => {
    await resetAllDemoData();
    const idempotencyKey = `test-idem-${Date.now()}`;

    const first = await apiPost(
      '/claims',
      {
        bundleId: 'BND-102',
        actorId: 'volunteer-rohan',
        shelterId: 'sh-aiims',
        expectedVersion: 1,
      },
      { 'Idempotency-Key': idempotencyKey }
    );

    assert.equal(first.status, 200);
    assert.equal(first.data.versionTransition, 'v1 -> v2');
    assert.equal(Boolean(first.data.idempotentReplay), false);

    const replay = await apiPost(
      '/claims',
      {
        bundleId: 'BND-102',
        actorId: 'volunteer-rohan',
        shelterId: 'sh-aiims',
        expectedVersion: 1,
      },
      { 'Idempotency-Key': idempotencyKey }
    );

    assert.equal(replay.status, 200);
    assert.equal(replay.data.idempotentReplay, true);
    assert.equal(replay.data.auditId, first.data.auditId);
    assert.equal(replay.data.bundle.version, 2);
  });

  test('4. API enforces AWS Cedar DENY on over-capacity, unverified actor, and cold-wave priority violations', async () => {
    await resetAllDemoData();

    const overCapRes = await apiPost('/claims', {
      bundleId: 'BND-106',
      actorId: 'volunteer-rohan',
      shelterId: 'sh-aiims',
      expectedVersion: 1,
    });
    assert.equal(overCapRes.status, 403);
    assert.equal(overCapRes.data.cedar.decision, 'DENY');
    assert.ok(overCapRes.data.cedar.matchedPolicies.includes('forbid-over-capacity-claim'));

    const unverifiedRes = await apiPost('/claims', {
      bundleId: 'BND-101',
      actorId: 'guest-unverified',
      shelterId: 'sh-aiims',
      expectedVersion: 1,
    });
    assert.equal(unverifiedRes.status, 403);
    assert.equal(unverifiedRes.data.cedar.decision, 'DENY');
    assert.ok(unverifiedRes.data.cedar.matchedPolicies.includes('forbid-unverified-mutations'));

    const coldWaveRes = await apiPost('/claims', {
      bundleId: 'BND-101',
      actorId: 'volunteer-rohan',
      shelterId: 'sh-sarai-kale-khan',
      expectedVersion: 1,
    });
    assert.equal(coldWaveRes.status, 403);
    assert.equal(coldWaveRes.data.cedar.decision, 'DENY');
    assert.ok(coldWaveRes.data.cedar.matchedPolicies.includes('forbid-cold-wave-noncritical-claim'));

    const nonCoordSurge = await apiPost('/shelters/sh-kashmere-gate/surge', {
      actorId: 'volunteer-rohan',
      addDemand: 15,
    });
    assert.equal(nonCoordSurge.status, 403);
    assert.equal(nonCoordSurge.data.cedar.decision, 'DENY');
    assert.ok(nonCoordSurge.data.cedar.matchedPolicies.includes('forbid-non-coordinator-governance'));
  });

  test('5. Natural-language field report parser triggers cold-wave surge + SNS and verifies audit log persistence', async () => {
    await resetAllDemoData();

    const surgeRes = await apiPost('/dispatch/parse', {
      reportText:
        'Temp dropped to 5C at Kashmere Gate Rain Basera, 35 more people arrived, need blankets urgently',
    });

    assert.equal(surgeRes.status, 200);
    assert.equal(surgeRes.data.cedar.decision, 'ALLOW');
    assert.equal(surgeRes.data.shelter.tempC, 5);
    assert.equal(surgeRes.data.shelter.urgency, 'CRITICAL');
    assert.ok(surgeRes.data.snsMessageId);

    const stateRes = await apiGet('/state');
    assert.equal(stateRes.status, 200);
    assert.ok(stateRes.data.audits.length >= 2);
  });
});
