import { DbChange } from '../../db/index.js';

export interface ListChangesQuery {
  status?: string;
  riskLevel?: string;
  repository?: string;
  environment?: string;
  q?: string;
  page?: string;
  limit?: string;
}

export interface AnalyzeChangeBody {
  repository: string;
  pullRequestNumber: number;
}

export type ChangeRecord = DbChange;
