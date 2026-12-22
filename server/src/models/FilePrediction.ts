import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

const commitRef = new Schema(
  {
    sha: String,
    date: Date,
    subject: String,
    added: Number,
    deleted: Number,
    fix: Boolean,
  },
  { _id: false },
);

const filePredictionSchema = new Schema(
  {
    analysisId: { type: Schema.Types.ObjectId, ref: 'Analysis', required: true },
    filePath: { type: String, required: true },
    /** path at which the (rename-aware) file lineage was first seen: the stable identity used for replay matching */
    originPath: { type: String, required: true },
    directory: { type: String, default: '' },
    /** the complete, ordered feature record (all 12 schema features) */
    features: { type: Schema.Types.Mixed, required: true },
    /** model output (class-weighted logistic score): a ranking signal, NOT a calibrated defect probability */
    modelScore: { type: Number, required: true, min: 0, max: 1 },
    logit: { type: Number, required: true },
    /** relative percentile rank within the analysis, 0-100 */
    riskScore: { type: Number, required: true, min: 0, max: 100 },
    riskLevel: { type: String, enum: ['high', 'medium', 'low'], required: true },
    rank: { type: Number, required: true, min: 1 },
    baselineRank: { type: Number, required: true, min: 1 },
    explanations: [
      new Schema(
        { feature: String, label: String, value: Number, contribution: Number },
        { _id: false },
      ),
    ],
    recommendations: [String],
    coupledFiles: [new Schema({ path: String, weight: Number, coCommits: Number }, { _id: false })],
    /** experimental dependency-aware review score and its rank (kept separate from the model score) */
    reviewScore: { type: Number, default: null },
    reviewRank: { type: Number, default: null },
    activity: {
      recentCommits: [commitRef],
      previousFixes: [commitRef],
      monthly: [new Schema({ start: String, commits: Number, churn: Number, fixes: Number }, { _id: false })],
    },
  },
  { timestamps: true },
);

filePredictionSchema.index({ analysisId: 1, filePath: 1 }, { unique: true });
filePredictionSchema.index({ analysisId: 1, rank: 1 });
filePredictionSchema.index({ analysisId: 1, riskLevel: 1, rank: 1 });

export type FilePredictionDoc = InferSchemaType<typeof filePredictionSchema> & { _id: Types.ObjectId };
export const FilePrediction = model('FilePrediction', filePredictionSchema);
