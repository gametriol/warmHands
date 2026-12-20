import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { SNSClient } from '@aws-sdk/client-sns';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { config } from '../config/env.js';

function buildBaseAwsConfig() {
  const base = {
    region: config.awsRegion,
  };

  if (config.awsEndpoint) {
    base.endpoint = config.awsEndpoint;
  }

  if (config.awsAccessKeyId && config.awsSecretAccessKey) {
    base.credentials = {
      accessKeyId: config.awsAccessKeyId,
      secretAccessKey: config.awsSecretAccessKey,
    };
  }

  return base;
}

const awsClientConfig = buildBaseAwsConfig();

export const dynamoClient = new DynamoDBClient(awsClientConfig);

export const docClient = DynamoDBDocumentClient.from(dynamoClient, {
  marshallOptions: {
    removeUndefinedValues: true,
    convertEmptyValues: false,
  },
});

export const snsClient = new SNSClient(awsClientConfig);

export const bedrockClient = new BedrockRuntimeClient({
  region: config.awsRegion,
  ...(config.awsAccessKeyId && config.awsSecretAccessKey && !config.isLocalStack
    ? {
        credentials: {
          accessKeyId: config.awsAccessKeyId,
          secretAccessKey: config.awsSecretAccessKey,
        },
      }
    : {}),
});
