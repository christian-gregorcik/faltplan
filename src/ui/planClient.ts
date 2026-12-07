// Skickar planeringen till en egen tråd och tar emot resultatet. Går tråden inte att starta
// (gammal webbläsare, eller en sida som inte tillåter det) planeras det som förut, i sidan.

import { applyPlan } from '../core/plan';
import { travelCache } from '../core/routing';
import type { PlanOptions, PlanResult } from '../core/scheduler';
import type { AppState } from '../core/types';
import PlanWorker from './planWorker?worker&inline';

export interface PlanRequest {
  id: number;
  state: AppState;
  options: PlanOptions;
  /** Restider som tråden inte har fått än. */
  legs: [string, number, number][];
  /** Googles restider för dagens rutter. Få, så de skickas varje gång. */
  exact: [string, number, number][];
}

export type PlanResponse =
  { id: number; state: AppState; result: PlanResult } | { id: number; error: string };

type Planned = { state: AppState; result: PlanResult };

/** Svarar inte tråden inom den här tiden planeras det i sidan i stället, så att knappen aldrig fastnar. */
const TIMEOUT_MS = 20000;

class PlanClient {
  private worker: Worker | null = null;
  private sentLegs = 0;
  private nextId = 1;
  private waiting = new Map<
    number,
    {
      state: AppState;
      options: PlanOptions;
      done: (r: Planned) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  constructor() {
    try {
      this.worker = new PlanWorker();
      this.worker.onmessage = (e: MessageEvent<PlanResponse>) => this.receive(e.data);
      this.worker.onerror = () => this.giveUp();
    } catch {
      this.worker = null;
    }
  }

  /** Sant när planeringen körs i en egen tråd. */
  get threaded(): boolean {
    return !!this.worker;
  }

  plan(state: AppState, options: PlanOptions): Promise<Planned> {
    if (!this.worker) return Promise.resolve(applyPlan(state, options));
    const id = this.nextId++;
    const all = travelCache.toJSON();
    // Restidscachen växer bara. Är den mindre än förut har den laddats om, och då skickas allt.
    if (all.length < this.sentLegs) this.sentLegs = 0;
    const legs = all.slice(this.sentLegs);
    this.sentLegs = all.length;
    return new Promise((done) => {
      const timer = setTimeout(() => this.giveUp(), TIMEOUT_MS);
      this.waiting.set(id, { state, options, done, timer });
      this.worker!.postMessage({ id, state, options, legs, exact: travelCache.exactJSON() } satisfies PlanRequest);
    });
  }

  private receive(msg: PlanResponse) {
    const w = this.waiting.get(msg.id);
    if (!w) return;
    clearTimeout(w.timer);
    this.waiting.delete(msg.id);
    // Ett fel i tråden: planera i sidan i stället, så att användaren ändå får en plan.
    w.done('error' in msg ? applyPlan(w.state, w.options) : { state: msg.state, result: msg.result });
  }

  /** Tråden har kraschat eller gick inte att starta. Resten planeras i sidan. */
  private giveUp() {
    this.worker?.terminate();
    this.worker = null;
    for (const [id, w] of this.waiting) {
      clearTimeout(w.timer);
      this.waiting.delete(id);
      w.done(applyPlan(w.state, w.options));
    }
  }
}

export const planClient = new PlanClient();
