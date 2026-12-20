import { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { api } from './api/client.js';
import { TelemetryBar } from './components/TelemetryBar.jsx';
import { ShelterTriageColumn } from './components/ShelterTriageColumn.jsx';
import { BundleDispatchColumn } from './components/BundleDispatchColumn.jsx';
import { CedarInspectorColumn } from './components/CedarInspectorColumn.jsx';

export function App() {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [activeActorId, setActiveActorId] = useState('volunteer-rohan');
  const [selectedShelterId, setSelectedShelterId] = useState('');
  const [raceResult, setRaceResult] = useState(null);
  const [lastAction, setLastAction] = useState(null);
  const [lastParseResult, setLastParseResult] = useState(null);

  const refreshState = useCallback(async () => {
    try {
      const res = await api.getState();
      if (!res.ok) {
        setError(res.data?.message || `Backend returned HTTP ${res.status}`);
        return;
      }
      setError('');
      setState(res.data);
      setSelectedShelterId((prev) => {
        if (prev && res.data.shelters.some((s) => s.shelterId === prev)) {
          return prev;
        }
        return res.data.shelters[0]?.shelterId || '';
      });
    } catch (err) {
      setError(err?.message || 'Unable to reach WarmHands backend.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  async function handleReset() {
    setBusyKey('reset');
    try {
      const res = await api.resetDemo();
      if (!res.ok) {
        setError(res.data?.message || 'Reset failed.');
        return;
      }
      setRaceResult(null);
      setLastAction(null);
      setLastParseResult(null);
      await refreshState();
    } finally {
      setBusyKey('');
    }
  }

  async function handleSurgeShelter(shelterId) {
    setBusyKey(`surge-${shelterId}`);
    try {
      const res = await api.surgeShelter({
        shelterId,
        actorId: 'coordinator-ananya',
        addDemand: 15,
      });
      setLastAction({
        status: res.status,
        data: res.data,
        summary: res.data?.message || 'Updated shelter demand surge (+15 blankets).',
      });
      await refreshState();
    } finally {
      setBusyKey('');
    }
  }

  async function handleClaimBundle({ bundle, actorId }) {
    const key = `claim-${bundle.bundleId}`;
    setBusyKey(key);
    const idempotencyKey = `wh-${bundle.bundleId}-${actorId}-${Date.now()}`;
    const payload = {
      bundleId: bundle.bundleId,
      actorId,
      shelterId: selectedShelterId,
      expectedVersion: bundle.version,
      idempotencyKey,
    };

    try {
      const res = await api.claimBundle(payload);
      setLastAction({
        status: res.status,
        data: res.data,
        summary: res.ok
          ? `Claimed ${bundle.bundleId} successfully.`
          : res.data?.message || 'Claim failed.',
        replayPayload: res.ok ? payload : null,
      });
      await refreshState();
    } finally {
      setBusyKey('');
    }
  }

  async function handleReplayLastClaim() {
    if (!lastAction?.replayPayload) return;
    setBusyKey('replay');
    try {
      const res = await api.claimBundle(lastAction.replayPayload);
      setLastAction({
        status: res.status,
        data: res.data,
        summary: 'Idempotency-Key replay returned exact cached response.',
        replayPayload: lastAction.replayPayload,
      });
    } finally {
      setBusyKey('');
    }
  }

  async function handleDeliverBundle({ bundleId, actorId }) {
    setBusyKey(`deliver-${bundleId}`);
    try {
      const res = await api.deliverBundle({ bundleId, actorId });
      setLastAction({
        status: res.status,
        data: res.data,
        summary: res.ok
          ? `Delivered ${bundleId} to shelter.`
          : res.data?.message || 'Delivery update failed.',
      });
      await refreshState();
    } finally {
      setBusyKey('');
    }
  }

  async function handleSimulateRace(bundleId) {
    setBusyKey('race');
    try {
      const res = await api.simulateRace({
        bundleId,
        volunteerA: 'volunteer-rohan',
        volunteerB: 'volunteer-meera',
      });
      if (res.ok) {
        setRaceResult(res.data);
      } else {
        setLastAction({
          status: res.status,
          data: res.data,
          summary: res.data?.message || 'Race simulation could not execute.',
        });
      }
      await refreshState();
    } finally {
      setBusyKey('');
    }
  }

  async function handleSubmitFieldReport(reportText) {
    setBusyKey('parse');
    try {
      const res = await api.parseFieldReport({ reportText });
      setLastParseResult(res.data);
      setLastAction({
        status: res.status,
        data: res.data,
        summary: res.data?.cedar?.reason || res.data?.message || 'Field report processed.',
      });
      await refreshState();
    } finally {
      setBusyKey('');
    }
  }

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900">
      <TelemetryBar
        aws={state?.aws}
        telemetry={state?.telemetry}
        loading={loading || busyKey === 'reset'}
        error={error}
        onReset={handleReset}
      />

      <main className="mx-auto max-w-[1600px] px-4 py-4 sm:px-6">
        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>
              {error} — Make sure LocalStack (<code className="font-mono">docker compose up -d</code>)
              and the backend server are running.
            </span>
          </div>
        )}

        {loading && !state ? (
          <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm text-slate-500">
            Bootstrapping AWS DynamoDB tables, SNS topic, and Cedar policies...
          </div>
        ) : state ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="lg:col-span-3">
              <ShelterTriageColumn
                shelters={state.shelters || []}
                selectedShelterId={selectedShelterId}
                anyCriticalColdWave={Boolean(state.telemetry?.anyCriticalColdWave)}
                onSelectShelter={setSelectedShelterId}
                onSurgeShelter={handleSurgeShelter}
                busyKey={busyKey}
              />
            </div>

            <div className="lg:col-span-5">
              <BundleDispatchColumn
                actors={state.actors || []}
                activeActorId={activeActorId}
                onSelectActor={setActiveActorId}
                shelters={state.shelters || []}
                selectedShelterId={selectedShelterId}
                onSelectShelter={setSelectedShelterId}
                bundles={state.bundles || []}
                raceResult={raceResult}
                lastAction={lastAction}
                busyKey={busyKey}
                onSimulateRace={handleSimulateRace}
                onClaimBundle={handleClaimBundle}
                onDeliverBundle={handleDeliverBundle}
                onReplayLastClaim={handleReplayLastClaim}
              />
            </div>

            <div className="lg:col-span-4">
              <CedarInspectorColumn
                audits={state.audits || []}
                cedarPolicy={state.cedarPolicy}
                useBedrock={Boolean(state.aws?.useBedrock)}
                lastParseResult={lastParseResult}
                busyKey={busyKey}
                onSubmitFieldReport={handleSubmitFieldReport}
              />
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}

export default App;
