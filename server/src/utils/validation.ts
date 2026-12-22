import mongoose from 'mongoose';
import { z } from 'zod';
import { badRequest } from './errors';

export function toObjectId(id: string, label = 'id'): mongoose.Types.ObjectId {
  if (typeof id !== 'string' || !mongoose.isValidObjectId(id) || String(new mongoose.Types.ObjectId(id)) !== id.toLowerCase()) {
    throw badRequest('INVALID_ID', `"${label}" is not a valid identifier.`);
  }
  return new mongoose.Types.ObjectId(id);
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'Not a real calendar date');

export const registerRepositorySchema = z.object({
  repositoryUrl: z.string().min(1, 'repositoryUrl is required').max(200),
});

export const createAnalysisSchema = z
  .object({
    repositoryUrl: z.string().min(1).max(200).optional(),
    repositoryId: z.string().optional(),
    mode: z.enum(['latest', 'historical']).default('latest'),
    snapshotDate: isoDate.optional(),
    predictionHorizonDays: z.number().int().positive().max(365).default(90),
  })
  .refine((v) => v.repositoryUrl || v.repositoryId, { message: 'Provide repositoryUrl or repositoryId', path: ['repositoryUrl'] })
  .refine((v) => v.mode !== 'historical' || !!v.snapshotDate, { message: 'snapshotDate is required for historical analysis', path: ['snapshotDate'] })
  .refine((v) => v.mode !== 'latest' || !v.snapshotDate, { message: 'snapshotDate is only valid for historical analysis', path: ['snapshotDate'] });

export const listFilesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().max(200).optional(),
  risk: z.enum(['high', 'medium', 'low']).optional(),
  dir: z.string().max(300).optional(),
  sort: z.enum(['rank', 'path', 'score', 'loc', 'churn', 'commits90', 'fixes']).default('rank'),
  order: z.enum(['asc', 'desc']).default('asc'),
});

export const graphQuerySchema = z.object({
  limit: z.coerce.number().int().min(5).max(150).default(60),
  minWeight: z.coerce.number().min(0).max(1).default(0.1),
});

export const reportQuerySchema = z.object({ format: z.enum(['csv', 'json', 'md']).default('csv') });
export const compareQuerySchema = z.object({ base: z.string(), other: z.string() });

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export { isoDate };
