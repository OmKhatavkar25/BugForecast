import { Router } from 'express';
import { createAnalysisHandlers } from '../controllers/analyses.controller';
import { createMiscHandlers } from '../controllers/misc.controller';
import * as repositories from '../controllers/repositories.controller';
import type { ModelRuntime } from '../services/prediction/modelRuntime';

export function createApiRouter(getModel: () => Promise<ModelRuntime>): Router {
  const r = Router();
  const analyses = createAnalysisHandlers(getModel);
  const misc = createMiscHandlers(getModel);

  r.get('/health', misc.health);
  r.get('/model/info', misc.modelInfo);

  r.post('/repositories', repositories.register);
  r.get('/repositories', repositories.list);
  r.get('/repositories/:id', repositories.get);
  r.delete('/repositories/:id', repositories.remove);

  r.post('/analyses', analyses.create);
  r.get('/analyses', analyses.list);
  r.get('/analyses/compare', analyses.compare); // must precede /analyses/:id
  r.get('/analyses/:id', analyses.get);
  r.get('/analyses/:id/files', analyses.files);
  r.get('/analyses/:id/files/:fileId', analyses.file);
  r.get('/analyses/:id/summary', analyses.summary);
  r.get('/analyses/:id/treemap', analyses.treemap);
  r.get('/analyses/:id/graph', analyses.graph);
  r.get('/analyses/:id/drift', analyses.drift);
  r.get('/analyses/:id/report', analyses.report);
  r.post('/analyses/:id/reveal', analyses.reveal);
  r.get('/analyses/:id/evaluation', analyses.evaluation);

  r.get('/jobs/:id', misc.job);
  return r;
}
