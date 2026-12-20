import serverless from 'serverless-http';
import { ensureBootstrapped } from './aws/bootstrap.js';
import { createApp } from './app.js';

const app = createApp();
const baseHandler = serverless(app);

export const handler = async (event, context) => {
  await ensureBootstrapped();
  return baseHandler(event, context);
};
