import crypto from 'node:crypto';
import { GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { PublishCommand } from '@aws-sdk/client-sns';
import { config } from '../config/env.js';
import { docClient, snsClient } from '../aws/clients.js';
import {
  computeUrgency,
  ensureBootstrapped,
  getResolvedTopicArn,
  seedDemoData,
} from '../aws/bootstrap.js';
import { ACTORS, resolveActor } from '../data/actors.js';
import { evaluateCedarPolicy, getCedarPolicySource } from '../cedar/evaluator.js';
import { parseFieldReportWithBedrockOrLocal } from './dispatchParser.js';

const telemetry = {
  dynamoConditionalWrites: 0,
  cedarEvaluations: 0,
  totalCedarLatencyMs: 0,
  lastCedarLatencyMs: 0,
  snsAlertsPublished: 0,
  hydrated: false,
};

function recordCedarTelemetry(cedarResult) {
  telemetry.cedarEvaluations += 1;
  telemetry.lastCedarLatencyMs = cedarResult.latencyMs;
  telemetry.totalCedarLatencyMs = Number((telemetry.totalCedarLatencyMs + cedarResult.latencyMs).toFixed(2));
}

async function scanAll(tableName) {
  const items = [];
  let lastKey;
  do {
    const res = await docClient.send(
      new ScanCommand({
        TableName: tableName,
        ExclusiveStartKey: lastKey,
      })
    );
    items.push(...(res.Items || []));
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
  return items;
}

function rankShelters(shelters) {
  const urgencyRank = { CRITICAL: 0, HIGH: 1, STABLE: 2 };
  return [...shelters].sort((a, b) => {
    const uDiff = (urgencyRank[a.urgency] ?? 3) - (urgencyRank[b.urgency] ?? 3);
    if (uDiff !== 0) return uDiff;
    if (a.tempC !== b.tempC) return a.tempC - b.tempC;
    return (b.deficit || 0) - (a.deficit || 0);
  });
}

function sortBundles(bundles) {
  const statusRank = { AVAILABLE: 0, CLAIMED: 1, IN_TRANSIT: 2, DELIVERED: 3 };
  const tierRank = { CRITICAL: 0, HIGH: 1, STANDARD: 2 };
  return [...bundles].sort((a, b) => {
    const sDiff = (statusRank[a.status] ?? 4) - (statusRank[b.status] ?? 4);
    if (sDiff !== 0) return sDiff;
    const tDiff = (tierRank[a.priorityTier] ?? 3) - (tierRank[b.priorityTier] ?? 3);
    if (tDiff !== 0) return tDiff;
    return a.bundleId.localeCompare(b.bundleId);
  });
}

async function hydrateTelemetryIfNeeded(audits) {
  if (telemetry.hydrated) return;
  telemetry.hydrated = true;
  if (telemetry.cedarEvaluations === 0 && audits.length > 0) {
    telemetry.cedarEvaluations = audits.length;
    const sumLatency = audits.reduce((acc, a) => acc + Number(a.latencyMs || 0), 0);
    telemetry.totalCedarLatencyMs = Number(sumLatency.toFixed(2));
    telemetry.lastCedarLatencyMs = Number(audits[0]?.latencyMs || 0);
    telemetry.snsAlertsPublished = audits.filter((a) => Boolean(a.snsMessageId)).length;
    telemetry.dynamoConditionalWrites = audits.filter((a) =>
      String(a.dynamoVersionTransition || '').includes('->') && a.action !== 'bootstrapSeed'
    ).length;
  }
}

async function publishDispatchAlert({ subject, eventType, payload }) {
  const topicArn = getResolvedTopicArn();
  if (!topicArn) return null;

  const response = await snsClient.send(
    new PublishCommand({
      TopicArn: topicArn,
      Subject: subject.slice(0, 100),
      Message: JSON.stringify({
        eventType,
        region: config.awsRegion,
        timestamp: new Date().toISOString(),
        ...payload,
      }),
    })
  );
  telemetry.snsAlertsPublished += 1;
  return response.MessageId || `sns-${Date.now()}`;
}

async function writeAuditRecord({
  actor,
  action,
  resourceId,
  cedar,
  dynamoVersionTransition = null,
  snsMessageId = null,
  httpStatus = 200,
  reason = null,
  extra = {},
}) {
  const auditId = `AUDIT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const entry = {
    auditId,
    recordKind: 'AUDIT',
    timestamp: new Date().toISOString(),
    actorId: actor.actorId,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    resourceId,
    decision: cedar.decision,
    matchedPolicies: cedar.matchedPolicies,
    latencyMs: cedar.latencyMs,
    dynamoVersionTransition,
    snsMessageId,
    httpStatus,
    reason: reason || cedar.reason,
    ...extra,
  };

  await docClient.send(
    new PutCommand({
      TableName: config.tables.audit,
      Item: entry,
    })
  );

  return entry;
}

function findFallbackBundle({
  bundles,
  excludeBundleId,
  preferredItemType,
  actor,
  targetShelter,
  shelters,
}) {
  const anyCriticalColdWave = shelters.some((s) => Number(s.tempC) <= 7);
  const candidates = sortBundles(bundles).filter(
    (b) => b.bundleId !== excludeBundleId && b.status === 'AVAILABLE'
  );

  const scored = [];
  for (const candidate of candidates) {
    if (actor && candidate.quantity > actor.maxCarryCapacity) continue;
    if (
      anyCriticalColdWave &&
      candidate.priorityTier === 'CRITICAL' &&
      targetShelter &&
      Number(targetShelter.tempC) > 7
    ) {
      continue;
    }

    let score = 0;
    if (preferredItemType && candidate.itemType === preferredItemType) score += 100;
    if (candidate.priorityTier === 'CRITICAL') score += 30;
    if (candidate.priorityTier === 'HIGH') score += 15;
    score += Math.min(candidate.quantity, 50) * 0.1;
    scored.push({ candidate, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.candidate || candidates[0] || null;
}

async function conditionalClaimInDynamo({ bundleId, actorId, shelterId, expectedVersion }) {
  const now = new Date().toISOString();
  telemetry.dynamoConditionalWrites += 1;

  const res = await docClient.send(
    new UpdateCommand({
      TableName: config.tables.bundles,
      Key: { bundleId },
      UpdateExpression:
        'SET #status = :claimed, claimedBy = :actorId, targetShelterId = :shelterId, #version = #version + :inc, updatedAt = :now',
      ConditionExpression:
        'attribute_exists(bundleId) AND #status = :available AND #version = :expectedVersion',
      ExpressionAttributeNames: {
        '#status': 'status',
        '#version': 'version',
      },
      ExpressionAttributeValues: {
        ':claimed': 'CLAIMED',
        ':available': 'AVAILABLE',
        ':actorId': actorId,
        ':shelterId': shelterId || null,
        ':expectedVersion': Number(expectedVersion),
        ':inc': 1,
        ':now': now,
      },
      ReturnValues: 'ALL_NEW',
    })
  );

  return res.Attributes;
}

export async function getHealthStatus() {
  const boot = await ensureBootstrapped();
  return {
    ...boot,
    useBedrock: config.useBedrock,
    bedrockModelId: config.bedrockModelId,
    tables: config.tables,
  };
}

export async function getDashboardState() {
  await ensureBootstrapped();

  const [rawShelters, rawBundles, rawAuditItems] = await Promise.all([
    scanAll(config.tables.shelters),
    scanAll(config.tables.bundles),
    scanAll(config.tables.audit),
  ]);

  const shelters = rankShelters(rawShelters);
  const bundles = sortBundles(rawBundles);
  const audits = rawAuditItems
    .filter((item) => item.recordKind !== 'IDEMPOTENCY')
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
    .slice(0, 60);

  await hydrateTelemetryIfNeeded(audits);

  const avgCedarLatencyMs =
    telemetry.cedarEvaluations > 0
      ? Number((telemetry.totalCedarLatencyMs / telemetry.cedarEvaluations).toFixed(2))
      : 0;

  return {
    aws: {
      mode: config.awsMode,
      region: config.awsRegion,
      endpoint: config.awsEndpoint || 'aws-native',
      topicArn: getResolvedTopicArn(),
      useBedrock: config.useBedrock,
    },
    telemetry: {
      dynamoConditionalWrites: telemetry.dynamoConditionalWrites,
      cedarEvaluations: telemetry.cedarEvaluations,
      lastCedarLatencyMs: telemetry.lastCedarLatencyMs,
      avgCedarLatencyMs,
      snsAlertsPublished: telemetry.snsAlertsPublished,
      anyCriticalColdWave: shelters.some((s) => Number(s.tempC) <= 7),
    },
    actors: ACTORS,
    shelters,
    bundles,
    audits,
    cedarPolicy: getCedarPolicySource(),
  };
}

export async function claimBundle({
  bundleId,
  actorId,
  shelterId = null,
  expectedVersion = undefined,
  idempotencyKey = null,
  requestedQuantity = undefined,
}) {
  await ensureBootstrapped();

  if (idempotencyKey) {
    const existing = await docClient.send(
      new GetCommand({
        TableName: config.tables.audit,
        Key: { auditId: `IDEMPOTENCY#${idempotencyKey}` },
      })
    );
    if (existing.Item) {
      return {
        statusCode: existing.Item.statusCode,
        body: {
          ...existing.Item.responsePayload,
          idempotentReplay: true,
          idempotencyKey,
        },
      };
    }
  }

  const actor = resolveActor(actorId);
  const [bundleRes, rawShelters, rawBundles] = await Promise.all([
    docClient.send(new GetCommand({ TableName: config.tables.bundles, Key: { bundleId } })),
    scanAll(config.tables.shelters),
    scanAll(config.tables.bundles),
  ]);

  const bundle = bundleRes.Item;
  if (!bundle) {
    return {
      statusCode: 404,
      body: { error: 'BUNDLE_NOT_FOUND', message: `Bundle ${bundleId} does not exist.` },
    };
  }

  const shelters = rankShelters(rawShelters);
  const targetShelter =
    shelters.find((s) => s.shelterId === shelterId) || shelters[0] || null;

  const cedarEvalBundle =
    requestedQuantity !== undefined && Number(requestedQuantity) > Number(bundle.quantity)
      ? { ...bundle, quantity: Number(requestedQuantity) }
      : bundle;

  const cedar = evaluateCedarPolicy({
    actor,
    action: 'claim',
    resourceType: 'WarmHands::Bundle',
    resourceId: bundle.bundleId,
    bundle: cedarEvalBundle,
    targetShelter,
    shelters,
  });
  recordCedarTelemetry(cedar);

  if (cedar.decision === 'DENY') {
    const audit = await writeAuditRecord({
      actor,
      action: 'claim',
      resourceId: bundle.bundleId,
      cedar,
      httpStatus: 403,
    });

    return {
      statusCode: 403,
      body: {
        error: 'CEDAR_POLICY_DENIED',
        message: cedar.reason,
        cedar,
        auditId: audit.auditId,
      },
    };
  }

  const versionToCheck =
    expectedVersion !== undefined && expectedVersion !== null
      ? Number(expectedVersion)
      : Number(bundle.version);

  try {
    const updatedBundle = await conditionalClaimInDynamo({
      bundleId: bundle.bundleId,
      actorId: actor.actorId,
      shelterId: targetShelter?.shelterId || null,
      expectedVersion: versionToCheck,
    });

    const versionTransition = `v${versionToCheck} -> v${updatedBundle.version}`;
    const snsMessageId = await publishDispatchAlert({
      subject: `[WarmHands] Bundle ${bundle.bundleId} Claimed by ${actor.name}`,
      eventType: 'BUNDLE_CLAIMED',
      payload: {
        bundleId: bundle.bundleId,
        itemType: bundle.itemType,
        quantity: bundle.quantity,
        volunteer: actor.name,
        targetShelter: targetShelter?.name || 'General Dispatch',
        versionTransition,
      },
    });

    const audit = await writeAuditRecord({
      actor,
      action: 'claim',
      resourceId: bundle.bundleId,
      cedar,
      dynamoVersionTransition: versionTransition,
      snsMessageId,
      httpStatus: 200,
    });

    const responseBody = {
      ok: true,
      bundle: updatedBundle,
      targetShelter,
      versionTransition,
      cedar,
      snsMessageId,
      auditId: audit.auditId,
      idempotencyKey: idempotencyKey || null,
    };

    if (idempotencyKey) {
      await docClient.send(
        new PutCommand({
          TableName: config.tables.audit,
          Item: {
            auditId: `IDEMPOTENCY#${idempotencyKey}`,
            recordKind: 'IDEMPOTENCY',
            statusCode: 200,
            actorId: actor.actorId,
            bundleId: bundle.bundleId,
            responsePayload: responseBody,
            createdAt: new Date().toISOString(),
          },
        })
      );
    }

    return {
      statusCode: 200,
      body: responseBody,
    };
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      const latestBundleRes = await docClient.send(
        new GetCommand({ TableName: config.tables.bundles, Key: { bundleId: bundle.bundleId } })
      );
      const latestBundles = await scanAll(config.tables.bundles);
      const fallbackBundle = findFallbackBundle({
        bundles: latestBundles.length ? latestBundles : rawBundles,
        excludeBundleId: bundle.bundleId,
        preferredItemType: bundle.itemType,
        actor,
        targetShelter,
        shelters,
      });

      const conflictMessage = `Optimistic concurrency conflict on ${bundle.bundleId}: expected v${versionToCheck} AVAILABLE, current state is v${latestBundleRes.Item?.version ?? '?'} (${latestBundleRes.Item?.status ?? 'UNKNOWN'}).`;
      const audit = await writeAuditRecord({
        actor,
        action: 'claim',
        resourceId: bundle.bundleId,
        cedar,
        dynamoVersionTransition: `v${versionToCheck} CONFLICT`,
        httpStatus: 409,
        reason: `${conflictMessage} Auto-rerouted to ${fallbackBundle ? fallbackBundle.bundleId : 'no fallback available'}.`,
      });

      return {
        statusCode: 409,
        body: {
          error: 'CONCURRENCY_CONFLICT',
          code: 'ConditionalCheckFailedException',
          message: conflictMessage,
          conflictingVersion: versionToCheck,
          currentVersion: latestBundleRes.Item?.version ?? null,
          currentStatus: latestBundleRes.Item?.status ?? null,
          fallbackBundle,
          cedar,
          auditId: audit.auditId,
        },
      };
    }

    throw err;
  }
}

export async function deliverBundle({ bundleId, actorId }) {
  await ensureBootstrapped();
  const actor = resolveActor(actorId);

  const [bundleRes, rawShelters] = await Promise.all([
    docClient.send(new GetCommand({ TableName: config.tables.bundles, Key: { bundleId } })),
    scanAll(config.tables.shelters),
  ]);

  const bundle = bundleRes.Item;
  if (!bundle) {
    return { statusCode: 404, body: { error: 'BUNDLE_NOT_FOUND', message: `Bundle ${bundleId} not found.` } };
  }

  const shelters = rankShelters(rawShelters);
  const targetShelter = shelters.find((s) => s.shelterId === bundle.targetShelterId) || shelters[0] || null;

  const cedar = evaluateCedarPolicy({
    actor,
    action: 'deliver',
    resourceType: 'WarmHands::Bundle',
    resourceId: bundle.bundleId,
    bundle,
    targetShelter,
    shelters,
  });
  recordCedarTelemetry(cedar);

  if (cedar.decision === 'DENY') {
    const audit = await writeAuditRecord({
      actor,
      action: 'deliver',
      resourceId: bundle.bundleId,
      cedar,
      httpStatus: 403,
    });
    return { statusCode: 403, body: { error: 'CEDAR_POLICY_DENIED', message: cedar.reason, cedar, auditId: audit.auditId } };
  }

  if (bundle.status !== 'CLAIMED' && bundle.status !== 'IN_TRANSIT') {
    return {
      statusCode: 409,
      body: {
        error: 'INVALID_BUNDLE_STATE',
        message: `Bundle ${bundle.bundleId} must be CLAIMED before delivery (currently ${bundle.status}).`,
      },
    };
  }

  const now = new Date().toISOString();
  telemetry.dynamoConditionalWrites += 1;
  let updatedBundle;
  try {
    const res = await docClient.send(
      new UpdateCommand({
        TableName: config.tables.bundles,
        Key: { bundleId },
        UpdateExpression: 'SET #status = :delivered, #version = #version + :inc, updatedAt = :now',
        ConditionExpression: '#status IN (:claimed, :inTransit) AND #version = :expectedVersion',
        ExpressionAttributeNames: { '#status': 'status', '#version': 'version' },
        ExpressionAttributeValues: {
          ':delivered': 'DELIVERED',
          ':claimed': 'CLAIMED',
          ':inTransit': 'IN_TRANSIT',
          ':expectedVersion': bundle.version,
          ':inc': 1,
          ':now': now,
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    updatedBundle = res.Attributes;
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') {
      return {
        statusCode: 409,
        body: {
          error: 'CONCURRENCY_CONFLICT',
          code: 'ConditionalCheckFailedException',
          message: `Bundle ${bundleId} changed concurrently before delivery confirmation.`,
        },
      };
    }
    throw err;
  }

  let updatedShelter = targetShelter;
  if (targetShelter) {
    const newDelivered = Number(targetShelter.deliveredBlankets || 0) + Number(bundle.quantity || 0);
    const newDeficit = Math.max(0, Number(targetShelter.requiredBlankets || 0) - newDelivered);
    const newUrgency = computeUrgency(targetShelter.tempC, newDeficit);

    const shelterRes = await docClient.send(
      new UpdateCommand({
        TableName: config.tables.shelters,
        Key: { shelterId: targetShelter.shelterId },
        UpdateExpression:
          'SET deliveredBlankets = :deliv, deficit = :def, urgency = :urg, updatedAt = :now',
        ExpressionAttributeValues: {
          ':deliv': newDelivered,
          ':def': newDeficit,
          ':urg': newUrgency,
          ':now': now,
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    updatedShelter = shelterRes.Attributes;
  }

  const versionTransition = `v${bundle.version} -> v${updatedBundle.version}`;
  const snsMessageId = await publishDispatchAlert({
    subject: `[WarmHands] Delivery Confirmed: ${bundle.bundleId}`,
    eventType: 'BUNDLE_DELIVERED',
    payload: {
      bundleId: bundle.bundleId,
      quantity: bundle.quantity,
      deliveredBy: actor.name,
      shelter: updatedShelter?.name || 'Shelter',
      versionTransition,
    },
  });

  const audit = await writeAuditRecord({
    actor,
    action: 'deliver',
    resourceId: bundle.bundleId,
    cedar,
    dynamoVersionTransition: versionTransition,
    snsMessageId,
    httpStatus: 200,
  });

  return {
    statusCode: 200,
    body: {
      ok: true,
      bundle: updatedBundle,
      shelter: updatedShelter,
      versionTransition,
      cedar,
      snsMessageId,
      auditId: audit.auditId,
    },
  };
}

export async function simulateRaceCondition({
  bundleId = null,
  volunteerA = 'volunteer-rohan',
  volunteerB = 'volunteer-meera',
  shelterId = null,
}) {
  await ensureBootstrapped();

  const actorA = resolveActor(volunteerA);
  const actorB = resolveActor(volunteerB);

  const [rawBundles, rawShelters] = await Promise.all([
    scanAll(config.tables.bundles),
    scanAll(config.tables.shelters),
  ]);

  const shelters = rankShelters(rawShelters);
  const bundles = sortBundles(rawBundles);

  let targetBundle = bundleId
    ? bundles.find((b) => b.bundleId === bundleId)
    : bundles.find(
        (b) =>
          b.status === 'AVAILABLE' &&
          b.quantity <= Math.min(actorA.maxCarryCapacity, actorB.maxCarryCapacity)
      ) || bundles.find((b) => b.status === 'AVAILABLE');

  if (!targetBundle) {
    return {
      statusCode: 409,
      body: {
        error: 'NO_AVAILABLE_BUNDLE',
        message: 'No AVAILABLE bundle remains for race simulation. Click "Reset Demo Data" to re-seed.',
      },
    };
  }

  if (targetBundle.status !== 'AVAILABLE') {
    return {
      statusCode: 409,
      body: {
        error: 'BUNDLE_NOT_AVAILABLE',
        message: `Bundle ${targetBundle.bundleId} is currently ${targetBundle.status}. Pick an AVAILABLE bundle or Reset Demo Data.`,
      },
    };
  }

  const targetShelter =
    shelters.find((s) => s.shelterId === shelterId) ||
    shelters.find((s) => Number(s.tempC) <= 7) ||
    shelters[0] ||
    null;

  const cedarA = evaluateCedarPolicy({
    actor: actorA,
    action: 'claim',
    resourceType: 'WarmHands::Bundle',
    resourceId: targetBundle.bundleId,
    bundle: targetBundle,
    targetShelter,
    shelters,
  });
  const cedarB = evaluateCedarPolicy({
    actor: actorB,
    action: 'claim',
    resourceType: 'WarmHands::Bundle',
    resourceId: targetBundle.bundleId,
    bundle: targetBundle,
    targetShelter,
    shelters,
  });
  recordCedarTelemetry(cedarA);
  recordCedarTelemetry(cedarB);

  if (cedarA.decision === 'DENY' || cedarB.decision === 'DENY') {
    return {
      statusCode: 403,
      body: {
        error: 'CEDAR_PRECHECK_DENIED',
        message: 'Both volunteers must satisfy Cedar policy to race on DynamoDB OCC.',
        cedarA,
        cedarB,
      },
    };
  }

  const sharedVersion = Number(targetBundle.version);

  const [settledA, settledB] = await Promise.allSettled([
    conditionalClaimInDynamo({
      bundleId: targetBundle.bundleId,
      actorId: actorA.actorId,
      shelterId: targetShelter?.shelterId || null,
      expectedVersion: sharedVersion,
    }),
    conditionalClaimInDynamo({
      bundleId: targetBundle.bundleId,
      actorId: actorB.actorId,
      shelterId: targetShelter?.shelterId || null,
      expectedVersion: sharedVersion,
    }),
  ]);

  const latestBundles = await scanAll(config.tables.bundles);
  const outcomes = [];

  const pair = [
    { actor: actorA, cedar: cedarA, settled: settledA },
    { actor: actorB, cedar: cedarB, settled: settledB },
  ];

  for (const entry of pair) {
    if (entry.settled.status === 'fulfilled') {
      const updated = entry.settled.value;
      const versionTransition = `v${sharedVersion} -> v${updated.version}`;
      const snsMessageId = await publishDispatchAlert({
        subject: `[WarmHands Race Winner] ${targetBundle.bundleId} -> ${entry.actor.name}`,
        eventType: 'RACE_WINNER_CLAIMED',
        payload: {
          bundleId: targetBundle.bundleId,
          winner: entry.actor.name,
          shelter: targetShelter?.name,
          versionTransition,
        },
      });
      const audit = await writeAuditRecord({
        actor: entry.actor,
        action: 'claim',
        resourceId: targetBundle.bundleId,
        cedar: entry.cedar,
        dynamoVersionTransition: versionTransition,
        snsMessageId,
        httpStatus: 200,
        reason: `RACE WINNER: ${entry.actor.name} committed conditional DynamoDB write (${versionTransition}).`,
      });
      outcomes.push({
        volunteer: entry.actor,
        httpStatus: 200,
        outcome: 'CLAIMED',
        bundle: updated,
        versionTransition,
        snsMessageId,
        cedar: entry.cedar,
        auditId: audit.auditId,
      });
    } else {
      const err = entry.settled.reason;
      const fallbackBundle = findFallbackBundle({
        bundles: latestBundles,
        excludeBundleId: targetBundle.bundleId,
        preferredItemType: targetBundle.itemType,
        actor: entry.actor,
        targetShelter,
        shelters,
      });

      const audit = await writeAuditRecord({
        actor: entry.actor,
        action: 'claim',
        resourceId: targetBundle.bundleId,
        cedar: entry.cedar,
        dynamoVersionTransition: `v${sharedVersion} CONFLICT`,
        httpStatus: 409,
        reason: `RACE CONFLICT (${err.name}): ${entry.actor.name} rejected on v${sharedVersion} -> auto-rerouted to ${fallbackBundle ? fallbackBundle.bundleId : 'none'}.`,
      });

      outcomes.push({
        volunteer: entry.actor,
        httpStatus: 409,
        outcome: 'CONCURRENCY_CONFLICT',
        code: err.name || 'ConditionalCheckFailedException',
        conflictingVersion: sharedVersion,
        message: `DynamoDB ConditionalCheckFailedException: v${sharedVersion} already committed by rival volunteer.`,
        fallbackBundle,
        cedar: entry.cedar,
        auditId: audit.auditId,
      });
    }
  }

  return {
    statusCode: 200,
    body: {
      ok: true,
      bundleId: targetBundle.bundleId,
      itemType: targetBundle.itemType,
      quantity: targetBundle.quantity,
      contestedVersion: sharedVersion,
      targetShelter,
      results: outcomes,
    },
  };
}

export async function updateShelterNeed({
  shelterId,
  actorId,
  tempC = undefined,
  addDemand = 0,
  reason = '',
}) {
  await ensureBootstrapped();
  const actor = resolveActor(actorId);

  const [shelterRes, rawShelters] = await Promise.all([
    docClient.send(new GetCommand({ TableName: config.tables.shelters, Key: { shelterId } })),
    scanAll(config.tables.shelters),
  ]);

  const shelter = shelterRes.Item;
  if (!shelter) {
    return { statusCode: 404, body: { error: 'SHELTER_NOT_FOUND', message: `Shelter ${shelterId} not found.` } };
  }

  const shelters = rankShelters(rawShelters);
  const cedar = evaluateCedarPolicy({
    actor,
    action: 'updateShelterNeed',
    resourceType: 'WarmHands::Shelter',
    resourceId: shelter.shelterId,
    targetShelter: shelter,
    shelters,
  });
  recordCedarTelemetry(cedar);

  if (cedar.decision === 'DENY') {
    const audit = await writeAuditRecord({
      actor,
      action: 'updateShelterNeed',
      resourceId: shelter.shelterId,
      cedar,
      httpStatus: 403,
    });
    return {
      statusCode: 403,
      body: {
        error: 'CEDAR_POLICY_DENIED',
        message: cedar.reason,
        cedar,
        auditId: audit.auditId,
      },
    };
  }

  const nextTemp = tempC !== undefined && tempC !== null ? Number(tempC) : Number(shelter.tempC);
  const delta = Number(addDemand || 0);
  const nextRequired = Math.max(Number(shelter.deliveredBlankets || 0), Number(shelter.requiredBlankets || 0) + delta);
  const nextDeficit = Math.max(0, nextRequired - Number(shelter.deliveredBlankets || 0));
  const nextOccupancy = Math.min(Number(shelter.capacity || 150), Math.max(0, Number(shelter.occupancy || 0) + Math.max(0, delta)));
  const nextUrgency = computeUrgency(nextTemp, nextDeficit);
  const now = new Date().toISOString();

  telemetry.dynamoConditionalWrites += 1;
  const updateRes = await docClient.send(
    new UpdateCommand({
      TableName: config.tables.shelters,
      Key: { shelterId: shelter.shelterId },
      UpdateExpression:
        'SET tempC = :temp, requiredBlankets = :req, deficit = :def, occupancy = :occ, urgency = :urg, updatedAt = :now',
      ConditionExpression: 'attribute_exists(shelterId)',
      ExpressionAttributeValues: {
        ':temp': nextTemp,
        ':req': nextRequired,
        ':def': nextDeficit,
        ':occ': nextOccupancy,
        ':urg': nextUrgency,
        ':now': now,
      },
      ReturnValues: 'ALL_NEW',
    })
  );

  const updatedShelter = updateRes.Attributes;
  const snsMessageId = await publishDispatchAlert({
    subject: `[WarmHands ${nextUrgency}] ${shelter.name}: ${nextTemp}C / Deficit ${nextDeficit}`,
    eventType: nextUrgency === 'CRITICAL' ? 'COLD_WAVE_CRITICAL_ALERT' : 'SHELTER_DEMAND_SURGE',
    payload: {
      shelterId: shelter.shelterId,
      shelterName: shelter.name,
      previousTempC: shelter.tempC,
      newTempC: nextTemp,
      previousUrgency: shelter.urgency,
      newUrgency: nextUrgency,
      demandDelta: delta,
      deficit: nextDeficit,
      note: reason || 'Coordinator field update',
    },
  });

  const audit = await writeAuditRecord({
    actor,
    action: 'updateShelterNeed',
    resourceId: shelter.shelterId,
    cedar,
    dynamoVersionTransition: `${shelter.urgency} (${shelter.tempC}C) -> ${nextUrgency} (${nextTemp}C)`,
    snsMessageId,
    httpStatus: 200,
    reason: `Updated ${shelter.name}: ${nextTemp}C (${nextUrgency}), deficit ${nextDeficit}${delta ? ` (${delta > 0 ? '+' : ''}${delta} demand)` : ''}.`,
  });

  return {
    statusCode: 200,
    body: {
      ok: true,
      shelter: updatedShelter,
      cedar,
      snsMessageId,
      auditId: audit.auditId,
    },
  };
}

export async function emergencyOverride({ shelterId, bundleId = null, actorId, reason = '' }) {
  await ensureBootstrapped();
  const actor = resolveActor(actorId);
  const rawShelters = await scanAll(config.tables.shelters);
  const shelters = rankShelters(rawShelters);
  const shelter = shelters.find((s) => s.shelterId === shelterId) || shelters[0];

  const cedar = evaluateCedarPolicy({
    actor,
    action: 'emergencyOverride',
    resourceType: 'WarmHands::Shelter',
    resourceId: shelter?.shelterId || 'shelter',
    targetShelter: shelter,
    shelters,
  });
  recordCedarTelemetry(cedar);

  if (cedar.decision === 'DENY') {
    const audit = await writeAuditRecord({
      actor,
      action: 'emergencyOverride',
      resourceId: shelter?.shelterId || 'shelter',
      cedar,
      httpStatus: 403,
    });
    return {
      statusCode: 403,
      body: { error: 'CEDAR_POLICY_DENIED', message: cedar.reason, cedar, auditId: audit.auditId },
    };
  }

  let updatedBundle = null;
  if (bundleId) {
    telemetry.dynamoConditionalWrites += 1;
    const res = await docClient.send(
      new UpdateCommand({
        TableName: config.tables.bundles,
        Key: { bundleId },
        UpdateExpression: 'SET priorityTier = :crit, #version = #version + :inc, updatedAt = :now',
        ConditionExpression: 'attribute_exists(bundleId)',
        ExpressionAttributeNames: { '#version': 'version' },
        ExpressionAttributeValues: {
          ':crit': 'CRITICAL',
          ':inc': 1,
          ':now': new Date().toISOString(),
        },
        ReturnValues: 'ALL_NEW',
      })
    );
    updatedBundle = res.Attributes;
  }

  const snsMessageId = await publishDispatchAlert({
    subject: `[WarmHands OVERRIDE] Emergency Dispatch for ${shelter?.name}`,
    eventType: 'EMERGENCY_OVERRIDE',
    payload: { shelterId: shelter?.shelterId, bundleId, reason, coordinator: actor.name },
  });

  const audit = await writeAuditRecord({
    actor,
    action: 'emergencyOverride',
    resourceId: bundleId || shelter?.shelterId,
    cedar,
    dynamoVersionTransition: updatedBundle ? `v${updatedBundle.version - 1} -> v${updatedBundle.version}` : 'OVERRIDE',
    snsMessageId,
    httpStatus: 200,
    reason: reason || cedar.reason,
  });

  return {
    statusCode: 200,
    body: { ok: true, shelter, bundle: updatedBundle, cedar, snsMessageId, auditId: audit.auditId },
  };
}

export async function parseAndExecuteFieldReport({ reportText, actorId = null }) {
  await ensureBootstrapped();

  const [rawShelters, rawBundles] = await Promise.all([
    scanAll(config.tables.shelters),
    scanAll(config.tables.bundles),
  ]);

  const shelters = rankShelters(rawShelters);
  const bundles = sortBundles(rawBundles);

  const { parserMode, bedrockFallbackReason, parsed } = await parseFieldReportWithBedrockOrLocal(
    reportText,
    { shelters, bundles, actorId }
  );

  const effectiveActorId = actorId || parsed.actorId;
  let execResult;

  if (parsed.action === 'claim') {
    execResult = await claimBundle({
      bundleId: parsed.bundleId,
      actorId: effectiveActorId,
      shelterId: parsed.shelterId,
      requestedQuantity: parsed.requestedQuantity,
    });
  } else if (parsed.action === 'emergencyOverride') {
    execResult = await emergencyOverride({
      shelterId: parsed.shelterId,
      bundleId: parsed.bundleId,
      actorId: effectiveActorId,
      reason: reportText,
    });
  } else {
    execResult = await updateShelterNeed({
      shelterId: parsed.shelterId,
      actorId: effectiveActorId,
      tempC: parsed.tempC,
      addDemand: parsed.addDemand,
      reason: reportText,
    });
  }

  return {
    statusCode: execResult.statusCode,
    body: {
      parserMode,
      bedrockFallbackReason: bedrockFallbackReason || null,
      parsedIntent: {
        ...parsed,
        actorId: effectiveActorId,
      },
      ...execResult.body,
    },
  };
}

export async function resetAllDemoData() {
  await ensureBootstrapped();
  const seedInfo = await seedDemoData({ forceReset: true });
  telemetry.dynamoConditionalWrites = 0;
  telemetry.cedarEvaluations = 1;
  telemetry.totalCedarLatencyMs = 0.4;
  telemetry.lastCedarLatencyMs = 0.4;
  telemetry.snsAlertsPublished = 0;
  telemetry.hydrated = true;

  return {
    statusCode: 200,
    body: {
      ok: true,
      message: 'Demo shelters, bundles, and Cedar audit feed cleanly reset.',
      ...seedInfo,
    },
  };
}
