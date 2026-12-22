import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { ApiError, PipelineError, sanitizeMessage } from '../utils/errors';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
};

/** Returns 503 for every route (except /health) while MongoDB is not connected. */
export const requireDatabase: RequestHandler = (req, res, next) => {
  if (req.path === '/health') return next();
  if (mongoose.connection.readyState !== 1) {
    res.status(503).json({ error: { code: 'DATABASE_UNAVAILABLE', message: 'The database is currently unavailable. Try again shortly.' } });
    return;
  }
  next();
};

const MONGO_DOWN = new Set(['MongoServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError', 'MongooseServerSelectionError']);

/** Single place where errors become HTTP responses; stack traces and secrets never reach the client. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) return;
  const send = (status: number, code: string, message: string, details?: unknown) =>
    res.status(status).json({ error: { code, message, ...(details !== undefined ? { details } : {}) } });

  if (err instanceof ApiError) return send(err.status, err.code, err.message, err.details);
  if (err instanceof ZodError) {
    return send(400, 'VALIDATION_ERROR', 'The request is invalid.', err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  if (err instanceof PipelineError) return send(422, err.code, sanitizeMessage(err.message));
  if (err?.type === 'entity.parse.failed') return send(400, 'INVALID_JSON', 'The request body is not valid JSON.');
  if (err?.type === 'entity.too.large') return send(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
  if (err instanceof mongoose.Error.CastError) return send(400, 'INVALID_ID', 'A supplied identifier is malformed.');
  if (err instanceof mongoose.Error.ValidationError) return send(400, 'VALIDATION_ERROR', 'The data failed validation.');
  if (MONGO_DOWN.has(err?.name)) return send(503, 'DATABASE_UNAVAILABLE', 'The database is currently unavailable. Try again shortly.');
  if (err?.code === 11000) return send(409, 'DUPLICATE', 'That record already exists.');

  console.error('[api] unexpected error:', err instanceof Error ? err.stack : err);
  return send(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
};
