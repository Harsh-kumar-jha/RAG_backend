import { randomUUID } from "crypto";
import { config, logger } from "../../shared/config";
import {
  IndexingJob,
  IndexingJobHandler,
  IndexingJobUpdate,
  JobStatus,
} from "./indexing-job.interface";

interface QueueEntry {
  jobId: string;
  handler: IndexingJobHandler;
}

const toProgress = (processedChunks: number, totalChunks: number): number => {
  if (totalChunks <= 0) return processedChunks > 0 ? 100 : 0;
  return Math.min(100, Math.round((processedChunks / totalChunks) * 100));
};

export class InMemoryJobQueue {
  private readonly jobs = new Map<string, IndexingJob>();
  private readonly queue: QueueEntry[] = [];
  private activeCount = 0;
  private cleanupTimer?: NodeJS.Timeout;

  constructor(
    private readonly concurrency = Math.max(1, config.indexing.concurrency),
    private readonly completedJobTtlMs = Math.max(1000, config.indexing.completedJobTtlMs)
  ) {
    this.startCleanup();
  }

  enqueue(documentId: string, handler: IndexingJobHandler): IndexingJob {
    const now = new Date();
    const job: IndexingJob = {
      jobId: randomUUID(),
      documentId,
      status: "queued",
      progress: 0,
      totalChunks: 0,
      processedChunks: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(job.jobId, job);
    this.queue.push({ jobId: job.jobId, handler });
    this.drain();
    return { ...job };
  }

  createCompleted(documentId: string): IndexingJob {
    const now = new Date();
    const job: IndexingJob = {
      jobId: randomUUID(),
      documentId,
      status: "completed",
      progress: 100,
      totalChunks: 0,
      processedChunks: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(job.jobId, job);
    return { ...job };
  }

  get(jobId: string): IndexingJob | undefined {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : undefined;
  }

  list(): IndexingJob[] {
    return Array.from(this.jobs.values()).map((job) => ({ ...job }));
  }

  update(jobId: string, update: IndexingJobUpdate): IndexingJob | undefined {
    const job = this.jobs.get(jobId);
    if (!job) return undefined;

    const totalChunks = update.totalChunks ?? job.totalChunks;
    const processedChunks = update.processedChunks ?? job.processedChunks;

    const nextJob: IndexingJob = {
      ...job,
      ...update,
      totalChunks,
      processedChunks,
      progress: update.progress ?? toProgress(processedChunks, totalChunks),
      updatedAt: new Date(),
    };

    this.jobs.set(jobId, nextJob);
    return { ...nextJob };
  }

  private setStatus(jobId: string, status: JobStatus, errorMessage?: string): void {
    const job = this.jobs.get(jobId);
    if (!job) return;

    this.jobs.set(jobId, {
      ...job,
      status,
      errorMessage,
      progress: status === "completed" ? 100 : job.progress,
      updatedAt: new Date(),
    });
  }

  private drain(): void {
    while (this.activeCount < this.concurrency && this.queue.length) {
      const entry = this.queue.shift();
      if (!entry) return;

      const job = this.jobs.get(entry.jobId);
      if (!job || job.status !== "queued") continue;

      this.activeCount += 1;
      this.run(entry).finally(() => {
        this.activeCount -= 1;
        this.drain();
      });
    }
  }

  private async run(entry: QueueEntry): Promise<void> {
    this.setStatus(entry.jobId, "processing");
    const job = this.jobs.get(entry.jobId);
    if (!job) return;

    try {
      await entry.handler(
        { ...job, status: "processing", updatedAt: new Date() },
        (update) => this.update(entry.jobId, update)
      );
      this.setStatus(entry.jobId, "completed");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`Indexing job ${ entry.jobId } failed: ${ message }`);
      this.setStatus(entry.jobId, "failed", message);
    }
  }

  private startCleanup(): void {
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [jobId, job] of this.jobs.entries()) {
        if (
          (job.status === "completed" || job.status === "failed") &&
          now - job.updatedAt.getTime() > this.completedJobTtlMs
        ) {
          this.jobs.delete(jobId);
        }
      }
    }, Math.min(this.completedJobTtlMs, 60000));

    this.cleanupTimer.unref?.();
  }
}

export const indexingJobQueue = new InMemoryJobQueue();
