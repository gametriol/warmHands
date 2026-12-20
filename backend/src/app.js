import express from 'express';
import cors from 'cors';
import { apiRouter } from './routes/api.js';

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.get('/', (_req, res) => {
    res.json({
      service: 'WarmHands Dispatch API',
      status: 'running',
      docs: '/api/health',
    });
  });

  app.use('/api', apiRouter);

  app.use((err, _req, res, _next) => {
    console.error('[WarmHands API Error]', err);
    const isConnectionError =
      err?.code === 'ECONNREFUSED' ||
      String(err?.message || '').includes('ECONNREFUSED');

    res.status(isConnectionError ? 503 : 500).json({
      error: isConnectionError ? 'AWS_ENDPOINT_UNREACHABLE' : 'INTERNAL_SERVER_ERROR',
      message: isConnectionError
        ? 'Could not reach LocalStack / AWS DynamoDB & SNS endpoint. Ensure docker compose up -d is running.'
        : err?.message || 'Unexpected server error',
    });
  });

  return app;
}
