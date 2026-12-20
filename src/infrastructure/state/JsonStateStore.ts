/**
 * Dosya tabanlı kalıcı durum ve iş geçmişi deposu (JsonStateStore).
 * IStateStore arayüzü arkasında çalışır; ileride SQLite veya Redis ile kolayca değiştirilebilir.
 * Yazma işlemleri sıralı kuyruk ve atomik rename ile veri bozulmasına karşı korunur.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { IStateStore } from '../../domain/ports.js';
import type {
  JobLogEntry,
  PersistedStateData,
  UpgraderState,
  UpgraderStatusSnapshot,
  UpgradeJob,
} from '../../domain/types.js';

const MAX_JOBS_RETAINED = 100;
const MAX_LOGS_PER_JOB = 1000;

export class JsonStateStore implements IStateStore {
  private readonly filePath: string;
  private data: PersistedStateData;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(stateDir: string, fileName = 'upgrader-state.json') {
    this.filePath = path.join(path.resolve(stateDir), fileName);
    this.data = {
      state: 'IDLE',
      activeJobId: null,
      activeStep: null,
      updatedAt: new Date().toISOString(),
      jobs: {},
    };
  }

  public async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedStateData>;
      this.data = {
        state: parsed.state ?? 'IDLE',
        activeJobId: parsed.activeJobId ?? null,
        activeStep: parsed.activeStep ?? null,
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        jobs: parsed.jobs ?? {},
      };
    } catch {
      await this.persist();
    }
  }

  public async getStatusSnapshot(): Promise<UpgraderStatusSnapshot> {
    const jobs = Object.values(this.data.jobs).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const activeJob = this.data.activeJobId ? this.data.jobs[this.data.activeJobId] ?? null : null;
    const lastJob = activeJob ?? jobs[0] ?? null;

    return {
      state: this.data.state,
      activeJobId: this.data.activeJobId,
      activeStep: this.data.activeStep,
      lastJob: lastJob ? structuredClone(lastJob) : null,
      updatedAt: this.data.updatedAt,
    };
  }

  public async setSystemState(
    state: UpgraderState,
    activeJobId: string | null,
    activeStep: string | null,
  ): Promise<void> {
    this.data.state = state;
    this.data.activeJobId = activeJobId;
    this.data.activeStep = activeStep;
    this.data.updatedAt = new Date().toISOString();
    await this.persist();
  }

  public async saveJob(job: UpgradeJob): Promise<void> {
    this.data.jobs[job.jobId] = structuredClone(job);
    this.pruneOldJobs();
    this.data.updatedAt = new Date().toISOString();
    await this.persist();
  }

  public async appendJobLog(jobId: string, entry: JobLogEntry): Promise<void> {
    const job = this.data.jobs[jobId];
    if (!job) {
      return;
    }

    job.logs.push(entry);
    if (job.logs.length > MAX_LOGS_PER_JOB) {
      job.logs.splice(0, job.logs.length - MAX_LOGS_PER_JOB);
    }
    job.updatedAt = new Date().toISOString();
    this.data.updatedAt = job.updatedAt;
    await this.persist();
  }

  public async getJob(jobId: string): Promise<UpgradeJob | null> {
    const job = this.data.jobs[jobId];
    return job ? structuredClone(job) : null;
  }

  public async listJobs(limit = 20): Promise<UpgradeJob[]> {
    return Object.values(this.data.jobs)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((job) => structuredClone(job));
  }

  private pruneOldJobs(): void {
    const entries = Object.values(this.data.jobs).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    if (entries.length <= MAX_JOBS_RETAINED) {
      return;
    }
    const toRemove = entries.slice(MAX_JOBS_RETAINED);
    for (const job of toRemove) {
      delete this.data.jobs[job.jobId];
    }
  }

  private persist(): Promise<void> {
    const payload = JSON.stringify(this.data, null, 2);
    this.writeQueue = this.writeQueue.then(async () => {
      const tempPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
      await fs.writeFile(tempPath, payload, { encoding: 'utf8', mode: 0o600 });
      await fs.rename(tempPath, this.filePath);
    });
    return this.writeQueue;
  }
}
