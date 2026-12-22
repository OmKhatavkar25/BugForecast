import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { Job } from '../models/Job';
import { featureSchema } from '../services/features/schema';
import type { ModelRuntime } from '../services/prediction/modelRuntime';
import { notFound } from '../utils/errors';
import { dto } from '../utils/serialize';
import { toObjectId } from '../utils/validation';

type GetModel = () => Promise<ModelRuntime>;

export function createMiscHandlers(getModel: GetModel) {
  return {
    async health(_req: Request, res: Response) {
      const dbUp = mongoose.connection.readyState === 1;
      let model: 'loaded' | 'unavailable' = 'loaded';
      try {
        await getModel();
      } catch {
        model = 'unavailable';
      }
      res.status(dbUp ? 200 : 503).json({ status: dbUp && model === 'loaded' ? 'ok' : 'degraded', database: dbUp ? 'up' : 'down', model, uptimeSeconds: Math.round(process.uptime()), time: new Date().toISOString() });
    },

    async job(req: Request, res: Response) {
      const job = await Job.findById(toObjectId(String(req.params.id), 'job id')).lean();
      if (!job) throw notFound('JOB_NOT_FOUND', 'Job not found.');
      res.json({ job: dto(job) });
    },

    async modelInfo(_req: Request, res: Response) {
      const model = await getModel(); // 503 when the artifact is missing
      const { drift_reference: _drift, preprocessing, linear_model, ...meta } = model.meta;
      let evaluation: unknown = null;
      const evalPath = path.join(env.MODEL_DIR, 'evaluation.json');
      if (fs.existsSync(evalPath)) evaluation = JSON.parse(fs.readFileSync(evalPath, 'utf8'));
      res.json({
        model: { ...meta, coefficients: Object.fromEntries(meta.feature_names.map((n, i) => [n, linear_model.coefficients[i]])), intercept: linear_model.intercept, regularizationC: linear_model.C, preprocessingTransform: preprocessing.transform },
        features: featureSchema.features,
        labelling: featureSchema.labelling,
        risk: featureSchema.risk,
        evaluation,
        limitations: [
          'Commit-message labels are imperfect proxies for software defects.',
          'First-parent analysis and rename handling may miss or exclude some changes.',
          'A file with no recorded fix is not necessarily defect-free.',
          'Relative risk scores do not guarantee future defects and are not calibrated probabilities.',
        ],
      });
    },
  };
}
