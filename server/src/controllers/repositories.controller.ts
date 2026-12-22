import type { Request, Response } from 'express';
import { Analysis } from '../models/Analysis';
import { Evaluation } from '../models/Evaluation';
import { FilePrediction } from '../models/FilePrediction';
import { Job, ACTIVE_JOB_STATES } from '../models/Job';
import { Repository } from '../models/Repository';
import { registerRepositorySchema, toObjectId } from '../utils/validation';
import { conflict, notFound } from '../utils/errors';
import { registerRepository } from '../services/analysis/repositories.service';
import { dto } from '../utils/serialize';

export async function register(req: Request, res: Response) {
  const body = registerRepositorySchema.parse(req.body);
  const { repository, created } = await registerRepository(body.repositoryUrl);
  res.status(created ? 201 : 200).json({ repository: dto(repository.toObject()), created });
}

export async function list(_req: Request, res: Response) {
  const repos = await Repository.find({ status: { $ne: 'deleting' } }).sort({ createdAt: -1 }).limit(200).lean();
  const counts = await Analysis.aggregate([
    { $match: { status: 'completed' } },
    { $group: { _id: '$repositoryId', n: { $sum: 1 } } },
  ]);
  const byRepo = new Map(counts.map((c) => [String(c._id), c.n as number]));
  res.json({ items: repos.map((r) => ({ ...dto(r), completedAnalyses: byRepo.get(String(r._id)) ?? 0 })) });
}

export async function get(req: Request, res: Response) {
  const id = toObjectId(String(req.params.id), 'repository id');
  const repo = await Repository.findById(id).lean();
  if (!repo) throw notFound('REPOSITORY_NOT_FOUND', 'Repository not found.');
  const analyses = await Analysis.find({ repositoryId: id }).sort({ createdAt: -1 }).limit(50).lean();
  res.json({ repository: dto(repo), analyses: analyses.map(dto) });
}

/**
 * Removes the repository and EVERYTHING that references it (references do not cascade in MongoDB).
 * Race protection: the repository is flagged "deleting" first (workers drop jobs for such repositories and
 * re-check before persisting), and deletion is refused with 409 while a job is actively running.
 */
export async function remove(req: Request, res: Response) {
  const id = toObjectId(String(req.params.id), 'repository id');
  const flagged = await Repository.findOneAndUpdate({ _id: id, status: { $ne: 'deleting' } }, { $set: { status: 'deleting' } }, { returnDocument: 'after' });
  if (!flagged) {
    const exists = await Repository.exists({ _id: id });
    if (!exists) throw notFound('REPOSITORY_NOT_FOUND', 'Repository not found.');
    throw conflict('DELETION_IN_PROGRESS', 'This repository is already being deleted.');
  }
  const running = await Job.countDocuments({ repositoryId: id, status: { $in: ACTIVE_JOB_STATES } });
  if (running > 0) {
    await Repository.updateOne({ _id: id }, { $set: { status: flagged.history?.commitCount ? 'ready' : 'registered' } });
    throw conflict('JOB_RUNNING', 'An analysis is running for this repository. Wait for it to finish, then delete again.');
  }
  const analyses = await Analysis.find({ repositoryId: id }, { _id: 1 }).lean();
  const ids = analyses.map((a) => a._id);
  const [predictions, evaluations, jobs] = await Promise.all([
    FilePrediction.deleteMany({ analysisId: { $in: ids } }),
    Evaluation.deleteMany({ analysisId: { $in: ids } }),
    Job.deleteMany({ repositoryId: id }),
  ]);
  await Analysis.deleteMany({ repositoryId: id });
  await Repository.deleteOne({ _id: id });
  res.json({
    deleted: true,
    removed: { analyses: ids.length, filePredictions: predictions.deletedCount, evaluations: evaluations.deletedCount, jobs: jobs.deletedCount },
  });
}
