/**
 * HTTP REST API denetleyicisi (UpgraderController).
 * Sağlık kontrolü, sürüm yükseltme başlatma, iş detayı ve sistem durumu endpoint'lerini yönetir.
 */

import type { NextFunction, Request, Response } from 'express';
import type { UpgradeModuleUseCase } from '../../../application/usecases/UpgradeModuleUseCase.js';
import type { UpgradeUseCase } from '../../../application/usecases/UpgradeUseCase.js';
import { NotFoundError } from '../../../domain/errors.js';
import type { IDockerService, IReleaseService, IStateStore } from '../../../domain/ports.js';
import { jobIdParamSchema, startUpgradeBodySchema, upgradeModuleBodySchema } from '../schemas.js';

export class UpgraderController {
  constructor(
    private readonly upgradeUseCase: UpgradeUseCase,
    private readonly stateStore: IStateStore,
    private readonly dockerService: IDockerService,
    private readonly releaseService: IReleaseService,
    private readonly upgradeModuleUseCase: UpgradeModuleUseCase,
  ) {}

  public health = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dockerHealth = await this.dockerService.checkHealth();
      const statusCode = dockerHealth.healthy ? 200 : 503;

      res.status(statusCode).json({
        status: dockerHealth.healthy ? 'ok' : 'degraded',
        service: 'webakus-upgrader',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
        docker: dockerHealth,
      });
    } catch (error) {
      next(error);
    }
  };

  public startUpgrade = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { tag } = startUpgradeBodySchema.parse(req.body);
      const job = await this.upgradeUseCase.startUpgrade(tag);

      res.status(202).json({
        jobId: job.jobId,
        status: job.status,
        targetTag: job.targetTag,
        currentStep: job.currentStep,
        createdAt: job.createdAt,
        statusUrl: `/api/v1/upgrades/${job.jobId}`,
      });
    } catch (error) {
      next(error);
    }
  };

  public getUpgradeJob = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const { jobId } = jobIdParamSchema.parse(req.params);
      const job = await this.stateStore.getJob(jobId);

      if (!job) {
        throw new NotFoundError(`Güncelleme işi bulunamadı: ${jobId}`, { jobId });
      }

      res.status(200).json(job);
    } catch (error) {
      next(error);
    }
  };

  public getStatus = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const snapshot = await this.stateStore.getStatusSnapshot();
      res.status(200).json(snapshot);
    } catch (error) {
      next(error);
    }
  };

  public getReleases = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const releases = await this.releaseService.checkAllReleases();
      res.status(200).json({
        checkedAt: new Date().toISOString(),
        hasAnyUpdate: releases.some((r) => r.hasUpdate),
        apps: releases,
      });
    } catch (error) {
      next(error);
    }
  };

  public upgradeModule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const payload = upgradeModuleBodySchema.parse(req.body);
      const job = await this.upgradeModuleUseCase.execute(payload);
      const statusCode = job.status === 'SUCCEEDED' ? 200 : 500;
      res.status(statusCode).json(job);
    } catch (error) {
      next(error);
    }
  };
}
