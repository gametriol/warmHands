import { Activity, Bell, Cloud, Database, RefreshCw, ShieldCheck } from 'lucide-react';

export function TelemetryBar({ aws, telemetry, loading, error, onReset }) {
  const isConnected = !error && Boolean(aws);
  const modeLabel =
    aws?.mode === 'localstack'
      ? `AWS LocalStack (${aws.region} ready)`
      : `AWS Live (${aws?.region || 'ap-south-1'})`;

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-amber-400 shadow-xs">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-slate-950 sm:text-lg">
                WarmHands
              </h1>
              <span className="rounded border border-stone-300 bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-700">
                Ops Console
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Atomic Cold-Wave Relief Dispatch · DynamoDB OCC + AWS Cedar + SNS
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
              isConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
              }`}
            />
            <Cloud className="h-3.5 w-3.5" />
            <span>{isConnected ? modeLabel : 'AWS LocalStack Offline'}</span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-slate-700">
            <Database className="h-3.5 w-3.5 text-amber-600" />
            <span className="text-slate-500">DDB Conditional Writes:</span>
            <span className="font-mono font-semibold text-slate-900">
              {telemetry?.dynamoConditionalWrites ?? 0}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-slate-700">
            <Activity className="h-3.5 w-3.5 text-emerald-600" />
            <span className="text-slate-500">Cedar Evals:</span>
            <span className="font-mono font-semibold text-slate-900">
              {telemetry?.cedarEvaluations ?? 0}
            </span>
            <span className="font-mono text-[11px] text-slate-500">
              ({telemetry?.lastCedarLatencyMs ?? 0}ms)
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-slate-700">
            <Bell className="h-3.5 w-3.5 text-rose-600" />
            <span className="text-slate-500">SNS Alerts:</span>
            <span className="font-mono font-semibold text-slate-900">
              {telemetry?.snsAlertsPublished ?? 0}
            </span>
          </div>

          <button
            type="button"
            onClick={onReset}
            disabled={loading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Reset Demo Data
          </button>
        </div>
      </div>
    </header>
  );
}
