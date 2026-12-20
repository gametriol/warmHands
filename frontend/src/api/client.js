const API_BASE = import.meta.env.VITE_API_URL || '/api';

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  return {
    ok: res.ok,
    status: res.status,
    data,
  };
}

export const api = {
  getState: () => request('/state'),
  getHealth: () => request('/health'),
  resetDemo: () => request('/reset', { method: 'POST' }),
  claimBundle: ({ bundleId, actorId, shelterId, expectedVersion, idempotencyKey }) =>
    request('/claims', {
      method: 'POST',
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      body: JSON.stringify({ bundleId, actorId, shelterId, expectedVersion }),
    }),
  deliverBundle: ({ bundleId, actorId }) =>
    request(`/bundles/${encodeURIComponent(bundleId)}/deliver`, {
      method: 'POST',
      body: JSON.stringify({ actorId }),
    }),
  simulateRace: ({ bundleId, volunteerA, volunteerB, shelterId }) =>
    request('/simulate/race', {
      method: 'POST',
      body: JSON.stringify({ bundleId, volunteerA, volunteerB, shelterId }),
    }),
  surgeShelter: ({ shelterId, actorId, addDemand = 15, tempC }) =>
    request(`/shelters/${encodeURIComponent(shelterId)}/surge`, {
      method: 'POST',
      body: JSON.stringify({ actorId, addDemand, tempC }),
    }),
  parseFieldReport: ({ reportText, actorId }) =>
    request('/dispatch/parse', {
      method: 'POST',
      body: JSON.stringify({ reportText, actorId }),
    }),
};
