/**
 * Queue for indexing uploaded files. The API saves the upload to uploads/ and enqueues a job; a worker
 * loads → chunks → embeds → stores it, then deletes the upload.
 *
 * The worker reads the file from disk, so API and indexing workers must share the uploads/ folder
 * (same machine, or a shared volume). Workers on other machines would need object storage (e.g. S3) instead.
 */
import path from "node:path";
import { Queue } from "bullmq";
import { createRedis } from "./connection.js";
import type { IndexFileResult } from "../indexing/indexer.js";

export const INDEX_QUEUE = "rag-index";
export const UPLOAD_DIR = path.resolve("uploads");

export interface IndexJobData {
  filePath: string; // where the API saved the upload
  originalName: string; // stored as the chunk's `source`, shown in citations
  tenant: string; // whose collection slice the chunks go into
  ownerKeyId: string; // API key that uploaded it; only it may read the job status
}

export type { IndexFileResult };

export function createIndexQueue() {
  return new Queue<IndexJobData, IndexFileResult>(INDEX_QUEUE, {
    connection: createRedis(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: { age: 24 * 3600 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
}
