import { AlertTriangle, Plus, Snowflake, Thermometer } from 'lucide-react';

const URGENCY_STYLES = {
  CRITICAL: {
    badge: 'border-rose-200 bg-rose-50 text-rose-700',
    card: 'border-rose-200 bg-white',
    bar: 'bg-rose-600',
    label: 'CRITICAL <=7°C',
  },
  HIGH: {
    badge: 'border-amber-200 bg-amber-50 text-amber-800',
    card: 'border-stone-200 bg-white',
    bar: 'bg-amber-500',
    label: 'HIGH',
  },
  STABLE: {
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    card: 'border-stone-200 bg-white',
    bar: 'bg-emerald-600',
    label: 'STABLE',
  },
};

export function ShelterTriageColumn({
  shelters,
  selectedShelterId,
  anyCriticalColdWave,
  onSelectShelter,
  onSurgeShelter,
  busyKey,
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between border-b border-stone-200 pb-2">
        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-900">
            1. Shelter Cold-Wave Triage
          </h2>
          <p className="text-xs text-slate-500">
            Ranked by temperature &amp; live blanket deficit
          </p>
        </div>
        <span className="rounded bg-stone-200 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
          {shelters.length} Sites
        </span>
      </div>

      {anyCriticalColdWave && (
        <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <div>
            <span className="font-semibold">Cold-Wave Guardrail Active:</span> A shelter is
            &le;7°C. AWS Cedar forbids non-critical (&gt;7°C) claims on{' '}
            <code className="rounded bg-rose-100 px-1 font-mono text-[11px]">CRITICAL</code>{' '}
            bundles.
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        {shelters.map((shelter, index) => {
          const style = URGENCY_STYLES[shelter.urgency] || URGENCY_STYLES.STABLE;
          const isSelected = shelter.shelterId === selectedShelterId;
          const coveragePct =
            shelter.requiredBlankets > 0
              ? Math.min(100, Math.round((shelter.deliveredBlankets / shelter.requiredBlankets) * 100))
              : 100;
          const isSurging = busyKey === `surge-${shelter.shelterId}`;

          return (
            <div
              key={shelter.shelterId}
              onClick={() => onSelectShelter(shelter.shelterId)}
              className={`cursor-pointer rounded-lg border p-3 transition ${style.card} ${
                isSelected ? 'ring-2 ring-slate-900' : 'hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-slate-400">
                      #{index + 1}
                    </span>
                    <h3 className="truncate text-sm font-semibold text-slate-900">
                      {shelter.name}
                    </h3>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {shelter.zone} · Occupancy {shelter.occupancy}/{shelter.capacity}
                  </p>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${style.badge}`}
                  >
                    {shelter.tempC <= 7 ? (
                      <Snowflake className="h-3 w-3" />
                    ) : (
                      <Thermometer className="h-3 w-3" />
                    )}
                    {shelter.tempC}°C · {style.label}
                  </span>
                </div>
              </div>

              <div className="mt-2.5">
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="text-slate-600">
                    Coverage:{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      {shelter.deliveredBlankets}/{shelter.requiredBlankets}
                    </span>
                  </span>
                  <span className="font-mono font-semibold text-rose-700">
                    Deficit: {shelter.deficit}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
                  <div
                    className={`h-full rounded-full transition-all ${style.bar}`}
                    style={{ width: `${coveragePct}%` }}
                  />
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-400">
                  {isSelected ? 'Selected dispatch target' : 'Click card to target'}
                </span>
                <button
                  type="button"
                  disabled={isSurging}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSurgeShelter(shelter.shelterId);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-50"
                  title="Coordinator mid-route demand surge (+15 blankets + SNS alert)"
                >
                  <Plus className="h-3 w-3" />
                  {isSurging ? 'Updating...' : '+15 Surge Demand'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
