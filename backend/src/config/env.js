import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');

dotenv.config({ path: rootEnvPath });
dotenv.config();

const defaultMode = process.env.AWS_LAMBDA_FUNCTION_NAME ? 'aws' : 'localstack';
const awsMode = (process.env.AWS_MODE || (process.env.AWS_ENDPOINT_URL ? 'localstack' : defaultMode)).toLowerCase();
const isLocalStack = awsMode === 'localstack';

export const config = {
  awsMode,
  isLocalStack,
  awsRegion: process.env.AWS_REGION || 'ap-south-1',
  awsEndpoint: isLocalStack ? process.env.AWS_ENDPOINT_URL || 'http://localhost:4566' : undefined,
  awsAccessKeyId: process.env.AWS_ACCESS_KEY_ID || (isLocalStack ? 'test' : undefined),
  awsSecretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || (isLocalStack ? 'test' : undefined),
  tables: {
    bundles: process.env.BUNDLES_TABLE || 'WarmHandsBundles',
    shelters: process.env.SHELTERS_TABLE || 'WarmHandsShelters',
    audit: process.env.AUDIT_TABLE || 'WarmHandsAudit',
  },
  snsTopicName: process.env.SNS_TOPIC_NAME || 'warmhands-dispatch-alerts',
  snsTopicArn: process.env.SNS_TOPIC_ARN || '',
  useBedrock: String(process.env.USE_BEDROCK || 'false').toLowerCase() === 'true',
  bedrockModelId: process.env.BEDROCK_MODEL_ID || 'apac.amazon.nova-lite-v1:0',
  port: Number(process.env.PORT || 4000),
};
