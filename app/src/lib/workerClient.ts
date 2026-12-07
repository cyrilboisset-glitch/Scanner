import type { Rep, Req } from '../worker/protocol';

export interface Job<T> { promise: Promise<T>; cancel(): void }

/** Un Worker de calcul. `cancel()` termine le Worker (annulation immédiate) ; un nouveau est recréé à la demande. */
export class Compute {
  private w: Worker | null = null;
  private seq = 1;
  private pending = new Map<number, { res: (v: unknown) => void; rej: (e: Error) => void; onProgress?: (stage: string, frac: number) => void }>();

  private worker(): Worker {
    if (!this.w) {
      this.w = new Worker(new URL('../worker/core.worker.ts', import.meta.url), { type: 'module' });
      this.w.onmessage = (e: MessageEvent<Rep>) => {
        const r = e.data; const p = this.pending.get(r.id); if (!p) return;
        if (r.type === 'progress') p.onProgress?.(r.stage, r.frac);
        else { this.pending.delete(r.id); if (r.type === 'result') p.res(r.value); else p.rej(new Error(r.message)); }
      };
      this.w.onerror = (e) => { const err = new Error(e.message || 'Erreur du Worker'); for (const p of this.pending.values()) p.rej(err); this.pending.clear(); };
    }
    return this.w;
  }
  call<T>(op: string, args: unknown, o: { transfer?: Transferable[]; onProgress?: (stage: string, frac: number) => void } = {}): Job<T> {
    const id = this.seq++;
    const promise = new Promise<T>((res, rej) => {
      this.pending.set(id, { res: res as (v: unknown) => void, rej, onProgress: o.onProgress });
      const msg: Req = { id, op, args };
      this.worker().postMessage(msg, o.transfer ?? []);
    });
    return { promise, cancel: () => this.terminate('annulé') };
  }
  terminate(reason = 'annulé') {
    this.w?.terminate(); this.w = null;
    for (const p of this.pending.values()) p.rej(new Error(reason));
    this.pending.clear();
  }
  get busy() { return this.pending.size > 0; }
}
/** Worker temps réel (détection pendant la capture / calibration) et Worker de traitement lourd, séparés. */
export const liveWorker = new Compute();
export const heavyWorker = new Compute();
