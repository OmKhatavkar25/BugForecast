import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

const metricBlock = new Schema(
  {
    recallAt20: Number,
    precisionAt20: Number,
    f1At20: Number,
    hits: Number,
    prAuc: Number,
    rocAuc: Number,
  },
  { _id: false },
);

const evaluationSchema = new Schema(
  {
    analysisId: { type: Schema.Types.ObjectId, ref: 'Analysis', required: true },
    status: { type: String, enum: ['revealed'], default: 'revealed', required: true },
    revealedAt: { type: Date, default: Date.now },
    windowStart: { type: Date, required: true },
    windowEnd: { type: Date, required: true },
    candidateFiles: { type: Number, required: true },
    censoredFiles: { type: Number, default: 0 },
    unmatchedFiles: { type: Number, default: 0 },
    actualBugFixedFiles: { type: Number, required: true },
    topRankedFiles: { type: Number, required: true },
    // roadmap field names, duplicated from `metrics` for easy querying
    recallAt20: Number,
    precisionAt20: Number,
    baselineRecallAt20: Number,
    baselinePrecisionAt20: Number,
    metrics: { model: metricBlock, baseline: metricBlock, review: metricBlock },
    outcomes: [
      new Schema(
        {
          filePath: String,
          label: Number,
          fixCommits: [new Schema({ sha: String, date: Date, subject: String }, { _id: false })],
          censoredReason: { type: String, default: null },
        },
        { _id: false },
      ),
    ],
    integrity: { kind: String, note: String, trustworthy: Boolean },
  },
  { timestamps: true },
);

evaluationSchema.index({ analysisId: 1 }, { unique: true });

export type EvaluationDoc = InferSchemaType<typeof evaluationSchema> & { _id: Types.ObjectId };
export const Evaluation = model('Evaluation', evaluationSchema);
