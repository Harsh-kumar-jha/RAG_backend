export type JobStatus = "queued" | "processing" | "completed" | "failed";

export interface IndexingJobProgress {
  progress: number;
  totalChunks: number;
  processedChunks: number;
}

export interface IndexingJob extends IndexingJobProgress {
  jobId: string;
  documentId: string;
  status: JobStatus;
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface IndexingJobUpdate {
  progress?: number;
  totalChunks?: number;
  processedChunks?: number;
  errorMessage?: string;
}

export type IndexingJobHandler = (
  job: IndexingJob,
  update: (update: IndexingJobUpdate) => void
) => Promise<void>;
