import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

const analysisSchema = new Schema(
  {
    repositoryId: { type: Schema.Types.ObjectId, ref: 'Repository', required: true, index: true },
    /** hash of (repository, mode, requested date | day, horizon, model + schema versions): prevents duplicate requests */
    requestKey: { type: String, required: true },
    mode: { type: String, enum: ['latest', 'historical'], required: true },
    requestedSnapshotDate: { type: Date, default: null },
    /** Set only when the analysis completed (so a partial analysis never claims a snapshot). */
    snapshotSha: { type: String },
    snapshotDate: { type: Date, default: null },
    snapshotSubject: { type: String, default: null },
    headDate: { type: Date, default: null },
    predictionHorizonDays: { type: Number, required: true, default: 90 },
    modelVersion: { type: String, required: true },
    featureSchemaVersion: { type: String, required: true },
    labellingRulesVersion: { type: String, default: null },
    reviewAlpha: { type: Number, default: 0.8 },
    status: { type: String, enum: ['queued', 'running', 'completed', 'failed', 'duplicate'], default: 'queued', required: true },
    /** true when the full prediction horizon after the snapshot has already elapsed (replay possible) */
    windowComplete: { type: Boolean, default: false },
    replayIntegrity: {
      kind: { type: String, default: null },
      note: { type: String, default: null },
      trustworthy: { type: Boolean, default: null },
    },
    totalFiles: { type: Number, default: 0 },
    exclusions: { type: Map, of: Number, default: {} },
    summary: {
      high: { type: Number, default: 0 },
      medium: { type: Number, default: 0 },
      low: { type: Number, default: 0 },
    },
    error: { code: { type: String, default: null }, message: { type: String, default: null } },
    duplicateOf: { type: Schema.Types.ObjectId, ref: 'Analysis', default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

analysisSchema.index({ requestKey: 1 }, { unique: true });
// Unique per snapshot + model + schema + horizon, only for analyses that actually resolved a snapshot.
analysisSchema.index(
  { repositoryId: 1, snapshotSha: 1, modelVersion: 1, featureSchemaVersion: 1, predictionHorizonDays: 1 },
  { unique: true, partialFilterExpression: { snapshotSha: { $type: 'string' } } },
);

export type AnalysisDoc = InferSchemaType<typeof analysisSchema> & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export const Analysis = model('Analysis', analysisSchema);
