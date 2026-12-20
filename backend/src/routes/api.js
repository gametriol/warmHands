import { Router } from 'express';
import {
  claimBundle,
  deliverBundle,
  emergencyOverride,
  getDashboardState,
  getHealthStatus,
  parseAndExecuteFieldReport,
  resetAllDemoData,
  simulateRaceCondition,
  updateShelterNeed,
} from '../services/warmhandsService.js';

export const apiRouter = Router();

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

apiRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const status = await getHealthStatus();
    res.json(status);
  })
);

apiRouter.get(
  '/state',
  asyncHandler(async (_req, res) => {
    const state = await getDashboardState();
    res.json(state);
  })
);

apiRouter.post(
  '/claims',
  asyncHandler(async (req, res) => {
    const { bundleId, actorId, shelterId, expectedVersion, requestedQuantity } = req.body || {};
    if (!bundleId) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'bundleId is required.' });
    }
    const idempotencyKey = req.get('Idempotency-Key') || req.body?.idempotencyKey || null;
    const outcome = await claimBundle({
      bundleId,
      actorId,
      shelterId,
      expectedVersion,
      idempotencyKey,
      requestedQuantity,
    });
    return res.status(outcome.statusCode).json(outcome.body);
  })
);

apiRouter.post(
  '/bundles/:bundleId/deliver',
  asyncHandler(async (req, res) => {
    const { bundleId } = req.params;
    const { actorId } = req.body || {};
    const outcome = await deliverBundle({ bundleId, actorId });
    return res.status(outcome.statusCode).json(outcome.body);
  })
);

apiRouter.post(
  '/simulate/race',
  asyncHandler(async (req, res) => {
    const { bundleId, volunteerA, volunteerB, shelterId } = req.body || {};
    const outcome = await simulateRaceCondition({
      bundleId: bundleId || null,
      volunteerA: volunteerA || 'volunteer-rohan',
      volunteerB: volunteerB || 'volunteer-meera',
      shelterId: shelterId || null,
    });
    return res.status(outcome.statusCode).json(outcome.body);
  })
);

apiRouter.post(
  '/shelters/:shelterId/surge',
  asyncHandler(async (req, res) => {
    const { shelterId } = req.params;
    const { actorId, tempC, addDemand, reason } = req.body || {};
    const outcome = await updateShelterNeed({
      shelterId,
      actorId: actorId || 'coordinator-ananya',
      tempC,
      addDemand: addDemand ?? 15,
      reason,
    });
    return res.status(outcome.statusCode).json(outcome.body);
  })
);

apiRouter.post(
  '/override',
  asyncHandler(async (req, res) => {
    const { shelterId, bundleId, actorId, reason } = req.body || {};
    const outcome = await emergencyOverride({ shelterId, bundleId, actorId, reason });
    return res.status(outcome.statusCode).json(outcome.body);
  })
);

apiRouter.post(
  '/dispatch/parse',
  asyncHandler(async (req, res) => {
    const { reportText, actorId } = req.body || {};
    if (!reportText || !String(reportText).trim()) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: 'reportText is required.' });
    }
    const outcome = await parseAndExecuteFieldReport({
      reportText: String(reportText).trim(),
      actorId: actorId || null,
    });
    return res.status(outcome.statusCode).json(outcome.body);
  })
);

apiRouter.post(
  '/reset',
  asyncHandler(async (_req, res) => {
    const outcome = await resetAllDemoData();
    return res.status(outcome.statusCode).json(outcome.body);
  })
);
