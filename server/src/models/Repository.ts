import { Schema, model, type InferSchemaType } from 'mongoose';

const repositorySchema = new Schema(
  {
    owner: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    /** lower-cased owner/name, the canonical identity */
    canonicalKey: { type: String, required: true },
    url: { type: String, required: true },
    source: { type: String, enum: ['github', 'demo'], required: true, default: 'github' },
    defaultBranch: { type: String, default: null },
    description: { type: String, default: null },
    language: { type: String, default: null },
    license: { type: String, default: null },
    sizeKb: { type: Number, default: null },
    stars: { type: Number, default: null },
    status: { type: String, enum: ['registered', 'ready', 'deleting'], default: 'registered', required: true },
    history: {
      firstCommitAt: { type: Date, default: null },
      lastCommitAt: { type: Date, default: null },
      commitCount: { type: Number, default: null },
      eligibleFileCount: { type: Number, default: null },
    },
  },
  { timestamps: true },
);

// unique canonical repository identity
repositorySchema.index({ canonicalKey: 1 }, { unique: true });

export type RepositoryDoc = InferSchemaType<typeof repositorySchema> & { _id: import('mongoose').Types.ObjectId };
export const Repository = model('Repository', repositorySchema);
