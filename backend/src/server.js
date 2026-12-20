import { config } from './config/env.js';
import { ensureBootstrapped } from './aws/bootstrap.js';
import { createApp } from './app.js';

const app = createApp();

async function startServer() {
  try {
    const boot = await ensureBootstrapped();
    console.log(
      `[WarmHands] AWS bootstrap ready (mode=${boot.mode}, region=${boot.region}, endpoint=${boot.endpoint}, topic=${boot.topicArn})`
    );
  } catch (err) {
    console.warn(
      `[WarmHands] Initial AWS bootstrap deferred (${err.message}). Will retry on incoming API requests.`
    );
  }

  app.listen(config.port, () => {
    console.log(`[WarmHands] Backend listening on http://localhost:${config.port}`);
  });
}

startServer();
