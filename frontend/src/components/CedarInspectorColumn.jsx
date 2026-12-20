import { useState } from 'react';
import { Code2, FileText, Send, ShieldCheck, ShieldX, Sparkles } from 'lucide-react';

const PRESET_CHIPS = [
  {
    id: 'cold-wave-surge',
    label: 'Cold-wave surge (5°C)',
    tone: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100',
    reportText:
      'Temp dropped to 5C at Kashmere Gate Rain Basera, 35 more people arrived, need blankets urgently',
  },
  {
    id: 'over-capacity',
    label: 'Over-capacity claim (65 items > 50 cap)',
    tone: 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100',
    reportText:
      'Rohan claims 65 thermal blankets from Old Delhi Bulk Warehouse BND-106 for AIIMS Night Shelter',
  },
  {
    id: 'unverified-actor',
    label: 'Unverified actor mutation',
    tone: 'border-slate-300 bg-stone-100 text-slate-900 hover:bg-stone-200',
    reportText:
      'Unverified Guest actor updates Anand Vihar Transit Camp temperature to 12C',
  },
];

export function CedarInspectorColumn({
  audits,
  cedarPolicy,
  useBedrock,
  lastParseResult,
  busyKey,
  onSubmitFieldReport,
}) {
  const [reportText, setReportText] = useState(PRESET_CHIPS[0].reportText);
  const [activeTab, setActiveTab] = useState('audit');

  const isParsing = busyKey === 'parse';

  function handleRunPreset(chip) {
    setReportText(chip.reportText);
    onSubmitFieldReport(chip.reportText);
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (!reportText.trim()) return;
    onSubmitFieldReport(reportText.trim());
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-900">
            3. AWS Cedar Inspector &amp; Field Console
          </h2>
          <p className="text-xs text-slate-500">
            Natural-language dispatch → Cedar WASM → DynamoDB &amp; SNS
          </p>
        </div>
        <span className="rounded bg-stone-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
          {useBedrock ? 'Bedrock Converse' : 'Local Parser'}
        </span>
      </div>

      {/* Field Report Console */}
      <form
        onSubmit={handleSubmit}
        className="rounded-lg border border-stone-200 bg-white p-3 shadow-2xs"
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Sparkles className="h-3.5 w-3.5 text-amber-600" />
            Field Report Dispatcher
          </span>
          <span className="font-mono text-[10px] text-slate-400">POST /api/dispatch/parse</span>
        </div>

        <div className="mb-2 flex flex-wrap gap-1.5">
          {PRESET_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={isParsing}
              onClick={() => handleRunPreset(chip)}
              className={`cursor-pointer rounded border px-2 py-1 text-[11px] font-medium transition disabled:opacity-50 ${chip.tone}`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          value={reportText}
          onChange={(e) => setReportText(e.target.value)}
          placeholder="Enter messy winter field update..."
          className="w-full rounded-md border border-stone-300 bg-stone-50 p-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
        />

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            Click a chip to execute immediately
          </span>
          <button
            type="submit"
            disabled={isParsing || !reportText.trim()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {isParsing ? 'Evaluating...' : 'Parse & Enforce'}
          </button>
        </div>

        {lastParseResult && (
          <div
            className={`mt-2.5 rounded-md border p-2.5 text-xs ${
              lastParseResult.cedar?.decision === 'ALLOW'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                : 'border-rose-200 bg-rose-50 text-rose-950'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold">
                {lastParseResult.cedar?.decision || 'RESULT'} ·{' '}
                {lastParseResult.parsedIntent?.action}
              </span>
              <span className="font-mono text-[10px] text-slate-600">
                parser={lastParseResult.parserMode} · {lastParseResult.cedar?.latencyMs ?? 0}ms
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-snug">
              {lastParseResult.cedar?.reason || lastParseResult.message}
            </p>
            {lastParseResult.cedar?.matchedPolicies?.length > 0 && (
              <div className="mt-1 font-mono text-[10px] font-semibold">
                Policy: [{lastParseResult.cedar.matchedPolicies.join(', ')}]
              </div>
            )}
          </div>
        )}
      </form>

      {/* Tabs: Live Audit Feed vs dispatch.cedar */}
      <div className="flex flex-col overflow-hidden rounded-lg border border-stone-200 bg-white">
        <div className="flex border-b border-stone-200 bg-stone-50">
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold transition ${
              activeTab === 'audit'
                ? 'border-b-2 border-slate-900 bg-white text-slate-900'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Live Cedar Audit Feed ({audits.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('policy')}
            className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold transition ${
              activeTab === 'policy'
                ? 'border-b-2 border-slate-900 bg-white text-slate-900'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            dispatch.cedar ({cedarPolicy?.policyIds?.length || 0})
          </button>
        </div>

        {activeTab === 'audit' ? (
          <div className="max-h-[540px] divide-y divide-stone-100 overflow-y-auto">
            {audits.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">
                No audit events recorded yet.
              </div>
            ) : (
              audits.map((entry) => {
                const isAllow = entry.decision === 'ALLOW' && entry.httpStatus < 400;
                const isConflict = entry.httpStatus === 409;

                return (
                  <div key={entry.auditId} className="p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        {isAllow ? (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                            <ShieldCheck className="h-3 w-3" />
                            ALLOW
                          </span>
                        ) : isConflict ? (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                            <ShieldX className="h-3 w-3" />
                            409 OCC
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-800">
                            <ShieldX className="h-3 w-3" />
                            DENY
                          </span>
                        )}

                        <span className="font-mono font-semibold text-slate-900">
                          {entry.action}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          → {entry.resourceId}
                        </span>
                      </div>

                      <span className="font-mono text-[10px] text-slate-400">
                        {entry.latencyMs}ms
                      </span>
                    </div>

                    <div className="mt-1 text-[11px] text-slate-700">{entry.reason}</div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                      <span className="rounded bg-stone-100 px-1.5 py-0.5 text-slate-700">
                        {entry.actorName} ({entry.actorRole})
                      </span>
                      {(entry.matchedPolicies || []).map((pid) => (
                        <span
                          key={pid}
                          className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 text-slate-700"
                        >
                          {pid}
                        </span>
                      ))}
                      {entry.dynamoVersionTransition && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-800">
                          DDB: {entry.dynamoVersionTransition}
                        </span>
                      )}
                      {entry.snsMessageId && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">
                          SNS: {String(entry.snsMessageId).slice(0, 14)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="max-h-[540px] overflow-auto bg-slate-950 p-3 text-[11px] text-slate-200">
            <div className="mb-2 flex items-center justify-between border-b border-slate-800 pb-2 font-mono text-[10px] text-slate-400">
              <span>backend/policies/dispatch.cedar</span>
              <span>cedar-wasm v{cedarPolicy?.cedarVersion || '4.16.0'}</span>
            </div>
            <pre className="whitespace-pre-wrap font-mono leading-relaxed text-emerald-200">
              {cedarPolicy?.policyText || '// Loading dispatch.cedar...'}
            </pre>
          </div>
        )}
      </div>
    </section>
  );
}
