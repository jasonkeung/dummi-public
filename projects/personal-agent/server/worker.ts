import type { RunService } from './runs.js';

export class Worker {
  private pending?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly runs: RunService, private readonly interval = 100) {}

  tick() {
    if (this.pending) return this.pending;
    this.pending = this.process().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async process() {
    for (const run of await this.runs.activeRuns()) {
      try {
        await this.runs.processRun(run);
      } catch (error) {
        console.error(`Run ${run.id} worker error:`, error);
      }
    }
  }

  start() {
    this.timer ??= setInterval(() => {
      void this.tick().catch(error => console.error('Personal agent worker error:', error));
    }, this.interval);
    this.timer.unref();
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.pending;
  }
}
