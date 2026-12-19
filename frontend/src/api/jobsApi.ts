/**
 * @file jobsApi.ts
 * @description The status of a background job the user started (a large copy).
 * Based on docs/api/downloads.md (`GET /api/jobs/{id}`)
 *
 * Used by: the copy progress tracker.
 */
import { pb } from './client';

export interface JobStatus {
  id: string;
  type: string;
  state: 'pending' | 'running' | 'done' | 'failed';
  error: string;
  done: number;
  total: number;
  result?: { items?: string[]; name?: string; files?: number; skipped?: number; copied?: number; failed?: { path: string; reason: string }[] };
}

export function fetchJob(id: string): Promise<JobStatus> {
  return pb.send<JobStatus>(`/api/jobs/${id}`, { method: 'GET' });
}
