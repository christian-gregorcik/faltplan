// Planeringen i en egen tråd. En firma med 15–20 tekniker tar några tiondels sekunder att planera,
// och det ska aldrig frysa skärmen. Tråden får firmans data och de restider den inte redan har.

import { applyPlan } from '../core/plan';
import { travelCache } from '../core/routing';
import type { PlanRequest, PlanResponse } from './planClient';

self.onmessage = (e: MessageEvent<PlanRequest>) => {
  const { id, state, options, legs, exact } = e.data;
  if (legs.length) travelCache.load(legs);
  travelCache.loadExact(exact);
  let reply: PlanResponse;
  try {
    const r = applyPlan(state, options);
    reply = { id, state: r.state, result: r.result };
  } catch (err) {
    reply = { id, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as Worker).postMessage(reply);
};
