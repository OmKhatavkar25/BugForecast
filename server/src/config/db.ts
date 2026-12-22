import mongoose from 'mongoose';
import { Analysis } from '../models/Analysis';
import { Evaluation } from '../models/Evaluation';
import { FilePrediction } from '../models/FilePrediction';
import { Job } from '../models/Job';
import { Repository } from '../models/Repository';

export async function connectDb(uri: string): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8_000 });
  // make sure the unique indexes exist BEFORE serving traffic (they prevent duplicate records)
  await Promise.all([Repository, Analysis, FilePrediction, Evaluation, Job].map((m) => m.init()));
}

export async function disconnectDb(): Promise<void> {
  await mongoose.disconnect();
}
