import { Queue } from "bullmq";
import IORedis from "ioredis";

export const EXPENSE_DRAFT_OCR_QUEUE_NAME = "expense-draft-ocr";

export type ExpenseDraftOcrJobData = {
  companyId: string;
  expenseId: string;
  attachmentId: string;
  createdBy: string;
};

let queueConnection: IORedis | null = null;
let expenseDraftOcrQueue: Queue<ExpenseDraftOcrJobData> | null = null;

function getValkeyUrl() {
  const valkeyUrl = process.env.VALKEY_URL?.trim();

  if (!valkeyUrl) {
    throw new Error("VALKEY_URL is not configured");
  }

  return valkeyUrl;
}

export function createBullMqConnection() {
  return new IORedis(getValkeyUrl(), {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

function getQueueConnection() {
  if (!queueConnection) {
    queueConnection = createBullMqConnection();
  }

  return queueConnection;
}

export function getExpenseDraftOcrQueue() {
  if (!expenseDraftOcrQueue) {
    expenseDraftOcrQueue = new Queue<ExpenseDraftOcrJobData>(EXPENSE_DRAFT_OCR_QUEUE_NAME, {
      connection: getQueueConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 5_000,
        },
        removeOnComplete: {
          age: 60 * 60 * 24,
          count: 1_000,
        },
        removeOnFail: {
          age: 60 * 60 * 24 * 7,
          count: 1_000,
        },
      },
    });
  }

  return expenseDraftOcrQueue;
}

/** An unreachable Valkey must fail fast (the connection retries forever): same 5 s rule as PDF delivery and transcription. */
export const EXPENSE_OCR_ENQUEUE_TIMEOUT_MS = 5_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("enqueue timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export async function enqueueExpenseDraftOcrJob(data: ExpenseDraftOcrJobData) {
  const queue = getExpenseDraftOcrQueue();

  return withTimeout(
    queue.add("process-expense-draft-ocr", data, {
      jobId: data.expenseId,
    }),
    EXPENSE_OCR_ENQUEUE_TIMEOUT_MS
  );
}