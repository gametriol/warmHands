# WarmHands — Atomic Cold-Wave Relief Dispatch

Built for **WeMakeDevs × AWS Winter Hacks**.

## Problem & "One Clear Decision"

During North Indian winter cold waves, volunteer blanket and jacket drives break down because of two distributed-systems failures:

1. **Race conditions on shared inventory:** Two volunteers claim the same relief bundle at once, causing wasted trips and broken shelter coverage.
2. **Unsafe ad-hoc mutations:** Unverified actors overwrite shelter demand counts, or overloaded volunteers grab high-priority thermal bundles needed by sub-8°C critical shelters.

**One Clear Decision:** Make every dispatch mutation pass **two deterministic gates in sequence**:
1. **AWS Cedar Policy-as-Code (`@cedar-policy/cedar-wasm`)** evaluates `backend/policies/dispatch.cedar` first and emits transparent `ALLOW` / `DENY` policy diagnostics.
2. **Amazon DynamoDB Optimistic Concurrency Control (`ConditionExpression` + `Idempotency-Key`)** commits atomic version increments (`vN -> vN+1`), rejects conflicting simultaneous claims with `409 ConditionalCheckFailedException`, auto-reroutes the second volunteer to the best remaining fallback bundle, and fans out dispatch alerts via **Amazon SNS**.

## Architecture

```mermaid
flowchart LR
    UI["React + Vite + Tailwind Ops Dashboard\n(Native fetch)"] --> API["Amazon API Gateway / Express\n(serverless-http Lambda ready)"]
    API --> PARSER["Field Report Parser\n(Amazon Bedrock Converse / Deterministic Local Fallback)"]
    PARSER --> CEDAR["AWS Cedar WASM Engine\n(backend/policies/dispatch.cedar)"]
    API --> CEDAR
    CEDAR -->|DENY 403| AUDIT["WarmHandsAudit\n(DynamoDB)"]
    CEDAR -->|ALLOW| DDB["Amazon DynamoDB\n(WarmHandsBundles & WarmHandsShelters)\nConditionExpression: status=AVAILABLE & version=expected"]
    DDB -->|200 OK vN -> vN+1| SNS["Amazon SNS\n(warmhands-dispatch-alerts)"]
    DDB -->|409 ConditionalCheckFailedException| REROUTE["Auto-Reroute Engine\n(Next Best AVAILABLE Bundle)"]
    DDB --> AUDIT
```

## AWS Services & Open-Source Tools Used

- **Amazon DynamoDB** (`@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb`): Optimistic Concurrency Control via `ConditionExpression` (`attribute_exists(bundleId) AND #status = :available AND #version = :expectedVersion`), idempotency tracking, shelter triage state, and immutable Cedar audit log (`WarmHandsBundles`, `WarmHandsShelters`, `WarmHandsAudit`).
- **AWS Cedar** (`@cedar-policy/cedar-wasm`): Real `.cedar` policy-as-code evaluation (`backend/policies/dispatch.cedar`) enforcing carry capacity limits, cold-wave `forbid` priority overrides (`tempC <= 7`), Coordinator governance restrictions, and unverified-actor denial.
- **Amazon SNS** (`@aws-sdk/client-sns`): Publishes real-time dispatch, race-winner, and cold-wave surge alerts to `warmhands-dispatch-alerts`.
- **Amazon Bedrock Converse API** (`@aws-sdk/client-bedrock-runtime`): Translates messy winter field updates into structured dispatch intents when `USE_BEDROCK=true`, with a deterministic local parser fallback so everything works 100% offline/locally.
- **AWS SAM + Serverless HTTP** (`template.yaml`, `serverless-http`): Ready for zero-change deployment to AWS Lambda + HTTP API Gateway in `ap-south-1`.
- **LocalStack** (`docker-compose.yml`): Full local DynamoDB + SNS emulation on `http://localhost:4566` (pinned to `localstack/localstack:4.14.0`, the last token-free Community release, for zero-auth local judge reproducibility).

## Local Quickstart (LocalStack)

> **Judge Reproducibility Note:** `docker-compose.yml` pins `localstack/localstack:4.14.0` (the final token-free Community release) so judges can run `docker compose up -d` immediately with zero LocalStack accounts or auth tokens.

1. **Configure environment (optional, defaults to LocalStack):**
   ```bash
   cp .env.example .env
   ```

2. **Start LocalStack (DynamoDB + SNS):**
   ```bash
   docker compose up -d
   ```

3. **Install dependencies:**
   ```bash
   npm run install:all
   ```

4. **Run automated verification suite (proves race condition 200 vs 409, idempotency replay, and Cedar ALLOW/DENY policies):**
   ```bash
   npm test
   ```

5. **Start both Backend (`:4000`) and Frontend (`:5173`):**
   ```bash
   npm run dev
   ```
   Open `http://localhost:5173` in your browser. Tables and realistic Delhi winter shelters/bundles auto-bootstrap on startup.

## Live AWS Deployment (`ap-south-1` via AWS SAM)

1. Build and deploy the SAM stack:
   ```bash
   sam build
   sam deploy --guided
   ```
2. Set `AWS_MODE=aws`, `AWS_REGION=ap-south-1`, and optionally `USE_BEDROCK=true` (the SAM template grants `DynamoDBCrudPolicy`, `SNSPublishMessagePolicy`, and `bedrock:InvokeModel`).
3. Point the frontend `VITE_API_URL` to the `WarmHandsApiUrl` output from `sam deploy` and build with `npm run build`.
