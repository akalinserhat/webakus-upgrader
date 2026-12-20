/**
 * Eşzamanlılık kilidi (Concurrency Lock) ve durum makinesi yöneticisi.
 * Aynı anda iki kurulum veya güncelleme işleminin çalışmasını engeller ve
 * IDLE | RUNNING | FAILED | ROLLED_BACK geçişlerini kalıcı durum deposuyla senkronize tutar.
 */

import { UpgradeLockError } from './errors.js';
import type { IStateStore } from './ports.js';
import type { UpgraderState } from './types.js';

export class UpgraderLockManager {
  private locked = false;
  private state: UpgraderState = 'IDLE';
  private activeJobId: string | null = null;
  private activeStep: string | null = null;

  constructor(private readonly stateStore: IStateStore) {}

  public async initialize(): Promise<void> {
    const snapshot = await this.stateStore.getStatusSnapshot();
    // Uygulama beklenmedik şekilde yeniden başladıysa takılı kalan RUNNING durumunu FAILED'a çek
    if (snapshot.state === 'RUNNING') {
      this.state = 'FAILED';
      this.activeJobId = null;
      this.activeStep = null;
      this.locked = false;
      await this.stateStore.setSystemState('FAILED', null, null);
      return;
    }

    this.state = snapshot.state;
    this.activeJobId = null;
    this.activeStep = null;
    this.locked = false;
  }

  public getState(): UpgraderState {
    return this.state;
  }

  public getActiveJobId(): string | null {
    return this.activeJobId;
  }

  public getActiveStep(): string | null {
    return this.activeStep;
  }

  public isLocked(): boolean {
    return this.locked;
  }

  public async acquire(jobId: string, initialStep: string): Promise<void> {
    if (this.locked || this.state === 'RUNNING') {
      throw new UpgradeLockError(this.activeJobId);
    }

    // Node.js tek iş parçacıklı olay döngüsünde await öncesinde senkron kilit ataması yarış durumunu önler
    this.locked = true;
    this.state = 'RUNNING';
    this.activeJobId = jobId;
    this.activeStep = initialStep;

    try {
      await this.stateStore.setSystemState('RUNNING', jobId, initialStep);
    } catch (error) {
      this.locked = false;
      this.state = 'FAILED';
      this.activeJobId = null;
      this.activeStep = null;
      throw error;
    }
  }

  public async updateActiveStep(stepName: string): Promise<void> {
    if (!this.locked) {
      return;
    }
    this.activeStep = stepName;
    await this.stateStore.setSystemState('RUNNING', this.activeJobId, stepName);
  }

  public async release(nextState: Exclude<UpgraderState, 'RUNNING'>): Promise<void> {
    this.locked = false;
    this.state = nextState;
    this.activeJobId = null;
    this.activeStep = null;
    await this.stateStore.setSystemState(nextState, null, null);
  }
}
