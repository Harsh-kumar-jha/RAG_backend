import { DocumentStatus } from "../documents";

export interface CollectionStats {
  name: string;
  vectorCount: number;
  indexedSegments: number;
  status: "green" | "yellow" | "red";
  vectorSize: number;
  diskUsageMb?: number;
}

export interface IndexingJob {
  documentId: string;
  documentName: string;
  status: DocumentStatus;
  progress?: number;        // 0–100
  chunksProcessed?: number;
  totalChunks?: number;
  error?: string;
  startedAt?: Date;
  completedAt?: Date;
}