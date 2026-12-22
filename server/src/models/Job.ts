import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

export const ACTIVE_JOB_STATES = ['cloning', 'extracting', 'predicting'] as const;

const jobSchema = new Schema(
  {
    analysisId: { type: Schema.Types.ObjectId, ref: 'Analysis', required: true, index: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    type: { type: String, enum: ['repository-analysis', 'reveal'], required: true },
    status: {
      type: String,
      enum: ['queued', 'cloning', 'extracting', 'predicting', 'completed', 'failed'],
      default: 'queued',
      required: true,
    },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    currentStage: { type: String, default: 'queued' },
    error: { type: new Schema({ code: String, message: String }, { _id: false }), default: null },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    lockedBy: { type: String, default: null },
    heartbeatAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

jobSchema.index({ status: 1, createdAt: 1 });
jobSchema.index({ status: 1, heartbeatAt: 1 });

export type JobDoc = InferSchemaType<typeof jobSchema> & { _id: Types.ObjectId };
export const Job = model('Job', jobSchema);
