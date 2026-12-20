import {
  ArrowRight,
  CheckCircle2,
  Package,
  Repeat,
  ShieldAlert,
  Truck,
  UserCheck,
  UserX,
  Zap,
} from 'lucide-react';

const STATUS_BADGE = {
  AVAILABLE: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  CLAIMED: 'border-amber-200 bg-amber-50 text-amber-800',
  IN_TRANSIT: 'border-amber-200 bg-amber-50 text-amber-800',
  DELIVERED: 'border-stone-200 bg-stone-100 text-slate-600',
};

const TIER_BADGE = {
  CRITICAL: 'bg-rose-600 text-white',
  HIGH: 'bg-amber-500 text-white',
  STANDARD: 'bg-slate-600 text-white',
};

export function BundleDispatchColumn({
  actors,
  activeActorId,
  onSelectActor,
  shelters,
  selectedShelterId,
  onSelectShelter,
  bundles,
  raceResult,
  lastAction,
  busyKey,
  onSimulateRace,
  onClaimBundle,
  onDeliverBundle,
  onReplayLastClaim,
}) {
  const activeActor = actors.find((a) => a.actorId === activeActorId) || actors[0];
  const availableBundles = bundles.filter((b) => b.status === 'AVAILABLE');
  const defaultRaceBundle =
    availableBundles.find((b) => b.quantity <= 30) || availableBundles[0] || null;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-900">
            2. Atomic Bundle Dispatch &amp; Race Lab
          </h2>
          <p className="text-xs text-slate-500">
            DynamoDB Optimistic Concurrency Control (<code className="font-mono">ConditionExpression</code>)
          </p>
        </div>
        <span className="rounded bg-stone-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
          {availableBundles.length}/{bundles.length} Open
        </span>
      </div>

      {/* Race Condition Simulator Card */}
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-3.5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Zap className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-bold tracking-tight">
                Concurrent Race-Condition Lab
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-300">
              Fires 2 simultaneous <code className="font-mono text-amber-300">UpdateCommand</code>{' '}
              writes via <code className="font-mono text-amber-300">Promise.allSettled</code> on{' '}
              <span className="font-mono font-semibold text-white">
                {defaultRaceBundle ? `${defaultRaceBundle.bundleId} (v${defaultRaceBundle.version})` : 'no open bundle'}
              </span>
              .
            </p>
          </div>

          <button
            type="button"
            disabled={busyKey === 'race' || !defaultRaceBundle}
            onClick={() => onSimulateRace(defaultRaceBundle?.bundleId)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" />
            {busyKey === 'race'
              ? 'Racing DynamoDB...'
              : 'Simulate Race Condition (2 Volunteers → 1 Bundle)'}
          </button>
        </div>

        {raceResult && (
          <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-slate-700/80 pt-3 sm:grid-cols-2">
            {raceResult.results.map((entry) => {
              const isWinner = entry.httpStatus === 200;
              return (
                <div
                  key={entry.volunteer.actorId}
                  className={`rounded-lg border p-2.5 text-xs ${
                    isWinner
                      ? 'border-emerald-500/60 bg-emerald-950/50'
                      : 'border-rose-500/60 bg-rose-950/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{entry.volunteer.name}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                        isWinner
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-rose-500 text-white'
                      }`}
                    >
                      {entry.httpStatus} {isWinner ? 'OK' : 'CONFLICT'}
                    </span>
                  </div>

                  {isWinner ? (
                    <div className="mt-1.5 space-y-1 text-[11px] text-emerald-100">
                      <div className="font-mono">
                        Version: <span className="font-bold">{entry.versionTransition}</span>
                      </div>
                      <div className="truncate font-mono text-emerald-200">
                        SNS Sent: {entry.snsMessageId}
                      </div>
                      <div className="text-emerald-300">
                        Cedar: {entry.cedar.decision} [{entry.cedar.matchedPolicies.join(', ')}]
                      </div>
                    </div>
                  ) : (
                    <div className="mt-1.5 space-y-1 text-[11px] text-rose-100">
                      <div className="font-mono font-semibold text-rose-300">
                        {entry.code} (expected v{entry.conflictingVersion})
                      </div>
                      {entry.fallbackBundle ? (
                        <div className="mt-1 flex items-center justify-between gap-1 rounded border border-amber-400/40 bg-amber-950/50 px-2 py-1 text-amber-200">
                          <span className="truncate">
                            Rerouted →{' '}
                            <strong className="font-mono">{entry.fallbackBundle.bundleId}</strong> (
                            {entry.fallbackBundle.quantity} {entry.fallbackBundle.itemType})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onClaimBundle({
                                bundle: entry.fallbackBundle,
                                actorId: entry.volunteer.actorId,
                              })
                            }
                            className="shrink-0 cursor-pointer rounded bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-950 hover:bg-amber-300"
                          >
                            Claim
                          </button>
                        </div>
                      ) : (
                        <div className="text-rose-200">No fallback bundle left.</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Actor & Target Shelter Controls */}
      <div className="rounded-lg border border-stone-200 bg-white p-3">
        <div className="flex flex-col gap-2.5">
          <div>
            <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Active Actor (Evaluated by AWS Cedar)
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {actors.map((actor) => {
                const selected = actor.actorId === activeActorId;
                return (
                  <button
                    key={actor.actorId}
                    type="button"
                    onClick={() => onSelectActor(actor.actorId)}
                    className={`flex cursor-pointer items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-xs transition ${
                      selected
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-stone-200 bg-stone-50 text-slate-800 hover:border-slate-300'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate font-medium">
                      {actor.verified ? (
                        <UserCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <UserX className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                      )}
                      <span className="truncate">{actor.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2">
            <label
              htmlFor="target-shelter-select"
              className="text-[11px] font-semibold uppercase tracking-wider text-slate-500"
            >
              Destination Shelter:
            </label>
            <select
              id="target-shelter-select"
              value={selectedShelterId || ''}
              onChange={(e) => onSelectShelter(e.target.value)}
              className="min-w-[220px] flex-1 rounded-md border border-stone-300 bg-stone-50 px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {shelters.map((s) => (
                <option key={s.shelterId} value={s.shelterId}>
                  {s.name} ({s.tempC}°C · {s.urgency})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Last Operation Result / Idempotency Replay */}
      {lastAction && (
        <div
          className={`rounded-lg border p-3 text-xs ${
            lastAction.status >= 400
              ? 'border-rose-200 bg-rose-50 text-rose-950'
              : 'border-emerald-200 bg-emerald-50 text-emerald-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              {lastAction.status >= 400 ? (
                <ShieldAlert className="h-4 w-4 text-rose-600" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              )}
              <span>
                HTTP {lastAction.status}{' '}
                {lastAction.data?.idempotentReplay ? '· IDEMPOTENT REPLAY' : ''}
              </span>
              {lastAction.data?.cedar && (
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    lastAction.data.cedar.decision === 'ALLOW'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-rose-600 text-white'
                  }`}
                >
                  Cedar {lastAction.data.cedar.decision}
                </span>
              )}
            </div>

            {lastAction.replayPayload && (
              <button
                type="button"
                onClick={onReplayLastClaim}
                className="inline-flex cursor-pointer items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <Repeat className="h-3 w-3" />
                Replay Idempotency-Key
              </button>
            )}
          </div>

          <p className="mt-1 text-xs leading-relaxed">
            {lastAction.data?.message || lastAction.data?.cedar?.reason || lastAction.summary}
          </p>

          <div className="mt-1.5 flex flex-wrap gap-2 font-mono text-[10px] text-slate-600">
            {lastAction.data?.cedar?.matchedPolicies?.length > 0 && (
              <span>Policy: {lastAction.data.cedar.matchedPolicies.join(', ')}</span>
            )}
            {lastAction.data?.versionTransition && (
              <span>DDB: {lastAction.data.versionTransition}</span>
            )}
            {lastAction.data?.snsMessageId && (
              <span>SNS: {lastAction.data.snsMessageId}</span>
            )}
            {lastAction.data?.fallbackBundle && (
              <span className="font-semibold text-amber-800">
                Fallback: {lastAction.data.fallbackBundle.bundleId}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Bundle Dispatch Queue */}
      <div className="flex flex-col gap-2">
        {bundles.map((bundle) => {
          const isClaiming = busyKey === `claim-${bundle.bundleId}`;
          const isDelivering = busyKey === `deliver-${bundle.bundleId}`;
          const statusStyle = STATUS_BADGE[bundle.status] || STATUS_BADGE.AVAILABLE;
          const tierStyle = TIER_BADGE[bundle.priorityTier] || TIER_BADGE.STANDARD;
          const overCapacity =
            activeActor?.verified && bundle.quantity > activeActor.maxCarryCapacity;

          return (
            <div
              key={bundle.bundleId}
              className="rounded-lg border border-stone-200 bg-white p-3 transition hover:border-slate-300"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-slate-500" />
                  <span className="font-mono text-xs font-bold text-slate-900">
                    {bundle.bundleId}
                  </span>
                  <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${tierStyle}`}>
                    {bundle.priorityTier}
                  </span>
                  <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${statusStyle}`}>
                    {bundle.status}
                  </span>
                </div>

                <span className="rounded border border-stone-200 bg-stone-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                  v{bundle.version}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {bundle.quantity} {bundle.itemType}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Hub: {bundle.hubName}
                    {bundle.claimedBy ? ` · Claimed by ${bundle.claimedBy}` : ''}
                    {overCapacity && bundle.status === 'AVAILABLE' ? (
                      <span className="ml-1.5 font-semibold text-rose-600">
                        (Exceeds {activeActor.name} cap {activeActor.maxCarryCapacity})
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  {bundle.status === 'AVAILABLE' && (
                    <button
                      type="button"
                      disabled={isClaiming}
                      onClick={() => onClaimBundle({ bundle, actorId: activeActorId })}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
                    >
                      {isClaiming ? 'Claiming...' : 'Claim'}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {bundle.status === 'CLAIMED' && (
                    <button
                      type="button"
                      disabled={isDelivering}
                      onClick={() => onDeliverBundle({ bundleId: bundle.bundleId, actorId: activeActorId })}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-300 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      {isDelivering ? 'Confirming...' : 'Mark Delivered'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
