import {
  CreateTableCommand,
  DescribeTableCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DeleteCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { CreateTopicCommand } from '@aws-sdk/client-sns';
import { config } from '../config/env.js';
import { docClient, dynamoClient, snsClient } from './clients.js';

let resolvedTopicArn = config.snsTopicArn || '';
let bootstrapPromise = null;

export function getResolvedTopicArn() {
  return resolvedTopicArn;
}

export function computeUrgency(tempC, deficit) {
  if (Number(tempC) <= 7) return 'CRITICAL';
  if (Number(tempC) <= 9 || Number(deficit) >= 35) return 'HIGH';
  return 'STABLE';
}

export function createSeedShelters() {
  const now = new Date().toISOString();
  return [
    {
      shelterId: 'sh-aiims',
      name: 'AIIMS Night Shelter',
      zone: 'South Delhi',
      tempC: 5,
      urgency: 'CRITICAL',
      capacity: 110,
      occupancy: 104,
      requiredBlankets: 80,
      deliveredBlankets: 30,
      deficit: 50,
      updatedAt: now,
    },
    {
      shelterId: 'sh-old-delhi',
      name: 'Old Delhi Station Hub',
      zone: 'Central Delhi',
      tempC: 7,
      urgency: 'CRITICAL',
      capacity: 95,
      occupancy: 86,
      requiredBlankets: 65,
      deliveredBlankets: 25,
      deficit: 40,
      updatedAt: now,
    },
    {
      shelterId: 'sh-kashmere-gate',
      name: 'Kashmere Gate Rain Basera',
      zone: 'North Delhi',
      tempC: 8,
      urgency: 'HIGH',
      capacity: 140,
      occupancy: 118,
      requiredBlankets: 75,
      deliveredBlankets: 35,
      deficit: 40,
      updatedAt: now,
    },
    {
      shelterId: 'sh-anand-vihar',
      name: 'Anand Vihar Transit Camp',
      zone: 'East Delhi',
      tempC: 9,
      urgency: 'HIGH',
      capacity: 130,
      occupancy: 96,
      requiredBlankets: 60,
      deliveredBlankets: 30,
      deficit: 30,
      updatedAt: now,
    },
    {
      shelterId: 'sh-sarai-kale-khan',
      name: 'Sarai Kale Khan Shelter',
      zone: 'South-East Delhi',
      tempC: 11,
      urgency: 'STABLE',
      capacity: 80,
      occupancy: 46,
      requiredBlankets: 40,
      deliveredBlankets: 28,
      deficit: 12,
      updatedAt: now,
    },
  ];
}

export function createSeedBundles() {
  const now = new Date().toISOString();
  return [
    {
      bundleId: 'BND-101',
      hubName: 'Old Delhi Station Hub',
      itemType: 'Thermal Blankets',
      quantity: 30,
      priorityTier: 'CRITICAL',
      status: 'AVAILABLE',
      claimedBy: null,
      targetShelterId: null,
      version: 1,
      updatedAt: now,
    },
    {
      bundleId: 'BND-102',
      hubName: 'Kashmere Gate Depot',
      itemType: 'Thermal Blankets',
      quantity: 25,
      priorityTier: 'CRITICAL',
      status: 'AVAILABLE',
      claimedBy: null,
      targetShelterId: null,
      version: 1,
      updatedAt: now,
    },
    {
      bundleId: 'BND-103',
      hubName: 'ISBT North Dispatch Point',
      itemType: 'Thermal Blankets',
      quantity: 28,
      priorityTier: 'CRITICAL',
      status: 'AVAILABLE',
      claimedBy: null,
      targetShelterId: null,
      version: 1,
      updatedAt: now,
    },
    {
      bundleId: 'BND-104',
      hubName: 'AIIMS Relief Van',
      itemType: 'Winter Jackets',
      quantity: 20,
      priorityTier: 'HIGH',
      status: 'AVAILABLE',
      claimedBy: null,
      targetShelterId: null,
      version: 1,
      updatedAt: now,
    },
    {
      bundleId: 'BND-105',
      hubName: 'Anand Vihar ISBT Hub',
      itemType: 'Woollen Kits',
      quantity: 40,
      priorityTier: 'HIGH',
      status: 'AVAILABLE',
      claimedBy: null,
      targetShelterId: null,
      version: 1,
      updatedAt: now,
    },
    {
      bundleId: 'BND-106',
      hubName: 'Old Delhi Bulk Warehouse',
      itemType: 'Thermal Blankets',
      quantity: 65,
      priorityTier: 'HIGH',
      status: 'AVAILABLE',
      claimedBy: null,
      targetShelterId: null,
      version: 1,
      updatedAt: now,
    },
    {
      bundleId: 'BND-107',
      hubName: 'Sarai Kale Khan Hub',
      itemType: 'Woollen Kits',
      quantity: 20,
      priorityTier: 'STANDARD',
      status: 'CLAIMED',
      claimedBy: 'volunteer-meera',
      targetShelterId: 'sh-aiims',
      version: 2,
      updatedAt: now,
    },
  ];
}

async function ensureTable(tableName, keyName) {
  try {
    await dynamoClient.send(new DescribeTableCommand({ TableName: tableName }));
    return;
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') {
      throw err;
    }
  }

  try {
    await dynamoClient.send(
      new CreateTableCommand({
        TableName: tableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions: [{ AttributeName: keyName, AttributeType: 'S' }],
        KeySchema: [{ AttributeName: keyName, KeyType: 'HASH' }],
      })
    );
  } catch (err) {
    if (err.name !== 'ResourceInUseException') {
      throw err;
    }
  }

  await waitUntilTableExists(
    { client: dynamoClient, maxWaitTime: 30, minDelay: 1, maxDelay: 2 },
    { TableName: tableName }
  );
}

async function ensureSnsTopic() {
  if (resolvedTopicArn) {
    return resolvedTopicArn;
  }
  const result = await snsClient.send(
    new CreateTopicCommand({
      Name: config.snsTopicName,
      Attributes: {
        DisplayName: 'WarmHands Dispatch Alerts',
      },
    })
  );
  resolvedTopicArn = result.TopicArn;
  return resolvedTopicArn;
}

async function clearTable(tableName, keyName) {
  let lastKey;
  do {
    const scanRes = await docClient.send(
      new ScanCommand({
        TableName: tableName,
        ExclusiveStartKey: lastKey,
      })
    );
    for (const item of scanRes.Items || []) {
      await docClient.send(
        new DeleteCommand({
          TableName: tableName,
          Key: { [keyName]: item[keyName] },
        })
      );
    }
    lastKey = scanRes.LastEvaluatedKey;
  } while (lastKey);
}

export async function seedDemoData({ forceReset = false } = {}) {
  if (!forceReset) {
    const [existingShelters, existingBundles] = await Promise.all([
      docClient.send(new ScanCommand({ TableName: config.tables.shelters, Limit: 1 })),
      docClient.send(new ScanCommand({ TableName: config.tables.bundles, Limit: 1 })),
    ]);

    if ((existingShelters.Items?.length || 0) > 0 && (existingBundles.Items?.length || 0) > 0) {
      return { seeded: false };
    }
  }

  if (forceReset) {
    await Promise.all([
      clearTable(config.tables.shelters, 'shelterId'),
      clearTable(config.tables.bundles, 'bundleId'),
      clearTable(config.tables.audit, 'auditId'),
    ]);
  }

  const shelters = createSeedShelters();
  const bundles = createSeedBundles();

  await Promise.all([
    ...shelters.map((shelter) =>
      docClient.send(new PutCommand({ TableName: config.tables.shelters, Item: shelter }))
    ),
    ...bundles.map((bundle) =>
      docClient.send(new PutCommand({ TableName: config.tables.bundles, Item: bundle }))
    ),
  ]);

  const bootAudit = {
    auditId: `AUDIT-${Date.now()}-BOOT`,
    recordKind: 'AUDIT',
    timestamp: new Date().toISOString(),
    actorId: 'coordinator-ananya',
    actorName: 'Ananya',
    actorRole: 'Coordinator',
    action: 'bootstrapSeed',
    resourceId: 'warmhands-delhi-cluster',
    decision: 'ALLOW',
    matchedPolicies: ['permit-coordinator-governance'],
    latencyMs: 0.4,
    dynamoVersionTransition: 'v0 -> v1',
    snsMessageId: null,
    httpStatus: 200,
    reason: 'Initialized 5 Delhi winter shelters (5C-11C) and 7 relief bundles in DynamoDB.',
  };

  await docClient.send(new PutCommand({ TableName: config.tables.audit, Item: bootAudit }));
  return { seeded: true, sheltersCount: shelters.length, bundlesCount: bundles.length };
}

async function runBootstrapOnce() {
  const maxAttempts = 5;
  let lastErr;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await Promise.all([
        ensureTable(config.tables.bundles, 'bundleId'),
        ensureTable(config.tables.shelters, 'shelterId'),
        ensureTable(config.tables.audit, 'auditId'),
      ]);
      await ensureSnsTopic();
      await seedDemoData({ forceReset: false });
      return {
        ok: true,
        mode: config.awsMode,
        region: config.awsRegion,
        endpoint: config.awsEndpoint || 'aws-native',
        topicArn: resolvedTopicArn,
      };
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
  }

  throw lastErr;
}

export async function ensureBootstrapped() {
  if (!bootstrapPromise) {
    bootstrapPromise = runBootstrapOnce().catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  return bootstrapPromise;
}
