import axios, { AxiosError } from 'axios';
import type {
  AnalysisDetail, Analysis, ApiErrorBody, CompareResponse, CreateAnalysisBody, CreateAnalysisResponse, DriftReport,
  EvaluationResponse, FileDetail, FilesPage, FilesQuery, GraphData, Job, ModelInfo, Repository, RevealResponse, TreemapItem,
} from '../types/api';

/** Relative by default: the Vite dev server and the nginx container both proxy /api to the backend. */
const baseURL = import.meta.env.VITE_API_URL ?? '/api';
export const http = axios.create({ baseURL, timeout: 30_000 });

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly details?: { path: string; message: string }[],
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

function normalise(e: unknown): never {
  if (axios.isAxiosError(e)) {
    const err = e as AxiosError<ApiErrorBody>;
    if (err.response?.data?.error) {
      const b = err.response.data.error;
      throw new ApiRequestError(b.message, b.code, err.response.status, b.details);
    }
    if (err.code === 'ECONNABORTED') throw new ApiRequestError('The server took too long to respond.', 'TIMEOUT', 0);
    throw new ApiRequestError('Cannot reach the BugForecast server. Is it running?', 'NETWORK', 0);
  }
  throw e;
}

const get = <T>(url: string, params?: object) => http.get<T>(url, { params }).then((r) => r.data).catch(normalise);
const post = <T>(url: string, body?: object) => http.post<T>(url, body).then((r) => r.data).catch(normalise);

export const api = {
  createAnalysis: (body: CreateAnalysisBody) => post<CreateAnalysisResponse>('/analyses', body),
  listAnalyses: () => get<{ items: Analysis[] }>('/analyses').then((r) => r.items),
  getAnalysis: (id: string) => get<AnalysisDetail>(`/analyses/${id}`),
  getFiles: (id: string, q: FilesQuery = {}) => get<FilesPage>(`/analyses/${id}/files`, { ...q, risk: q.risk || undefined, q: q.q || undefined, dir: q.dir || undefined }),
  getFile: (id: string, fileId: string) => get<{ file: FileDetail; totalFiles: number; scoreNote: string; explanationNote: string }>(`/analyses/${id}/files/${fileId}`),
  getTreemap: (id: string) => get<{ items: TreemapItem[] }>(`/analyses/${id}/treemap`).then((r) => r.items),
  getGraph: (id: string, limit = 60, minWeight = 0.1) => get<GraphData>(`/analyses/${id}/graph`, { limit, minWeight }),
  getDrift: (id: string) => get<DriftReport>(`/analyses/${id}/drift`),
  compare: (base: string, other: string) => get<CompareResponse>('/analyses/compare', { base, other }),
  reveal: (id: string) => post<RevealResponse>(`/analyses/${id}/reveal`),
  getEvaluation: (id: string) => get<EvaluationResponse>(`/analyses/${id}/evaluation`),
  getJob: (id: string) => get<{ job: Job }>(`/jobs/${id}`).then((r) => r.job),
  listRepositories: () => get<{ items: (Repository & { completedAnalyses: number })[] }>('/repositories').then((r) => r.items),
  deleteRepository: (id: string) => http.delete(`/repositories/${id}`).then((r) => r.data).catch(normalise),
  getModelInfo: () => get<ModelInfo>('/model/info'),
  reportUrl: (id: string, format: 'csv' | 'md' | 'json') => `${baseURL}/analyses/${id}/report?format=${format}`,
};

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong.');
