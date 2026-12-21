/**
 * KI-004 / M07-D15: how quote and invoice emails with their PDF are delivered.
 *
 * Measured root cause (docs in M07 handoff): the PDF render is synchronous CPU work in the request (React reconcile,
 * Yoga layout, pdfkit; ~55 ms warm and ~100 ms for the first render of a process on an idle machine, 4–7× that under
 * 3× CPU oversubscription: 210–700 ms), and while it runs the Node event loop of the web process serves nothing else.
 * On a starved CI runner the send request therefore took seconds. The M06 "pdf" stage also covered auth + DB reads
 * before the render; the send routes now mark every stage.
 *
 * PDF_RENDER_MODE=queue (default, production): the request validates, updates the record (sign token / payment
 * token), resolves the email text and enqueues ONE BullMQ job ("document-delivery" queue) carrying the exact template
 * props and email params; workers/document-delivery-worker.ts renders the same template and sends the same email
 * with the same attachment, then records the send (quote status "sent" + activity, invoice sentAt + sendHistory).
 * 3 attempts with exponential backoff (5 s, 10 s, 20 s); failed jobs are kept 7 days and logged; the record only
 * shows "sent" once the email really left. If the job cannot be queued (no Valkey, 5 s timeout) the request falls
 * back to inline delivery, so nothing is ever lost.
 * PDF_RENDER_MODE=inline (test servers, vitest, small installs without a worker): render + send in the request,
 * exactly as before M07.
 *
 * M09 (KI-004 root cause on CI): the render itself waited for ~33 000 async zlib round trips (one per PDF operator)
 * and so for every busy event-loop turn / threadpool slot; renders now deflate each PDF stream synchronously, once
 * (lib/pdf/pdfkit-sync-deflate.ts renderPdfToBuffer, same PDF objects). Queue mode is unchanged.
 *
 * Nothing connects at import time. Server-only.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import { Queue } from "bullmq";
import type IORedis from "ioredis";
import React from "react";

import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { createBullMqConnection } from "@/lib/expenses/ocr-queue";
import type { sendInvoice, sendQuoteEmail } from "@/lib/email";
import { InvoicePdfTemplate } from "@/lib/pdf/InvoicePdfTemplate";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { QuotePdfTemplate } from "@/lib/pdf/QuotePdfTemplate";

export const DOCUMENT_DELIVERY_QUEUE_NAME = "document-delivery";
export const DOCUMENT_DELIVERY_JOB = "deliver";
export const DOCUMENT_DELIVERY_ATTEMPTS = 3;
export const DOCUMENT_DELIVERY_BACKOFF_MS = 5_000;
export const DOCUMENT_DELIVERY_ENQUEUE_TIMEOUT_MS = 5_000;

export function pdfRenderMode(): "inline" | "queue" {
  return process.env.PDF_RENDER_MODE === "inline" ? "inline" : "queue";
}

export type QuotePdfProps = React.ComponentProps<typeof QuotePdfTemplate>;
export type InvoicePdfProps = React.ComponentProps<typeof InvoicePdfTemplate>;

/** What to render: the template and its props, exactly as the inline path renders them (JSON-safe). */
export type PdfDocumentSpec = { template: "quote"; props: QuotePdfProps } | { template: "invoice"; props: InvoicePdfProps };

type QuoteEmailParams = Omit<Parameters<typeof sendQuoteEmail>[0], "pdfBuffer">;
type InvoiceEmailParams = Omit<Parameters<typeof sendInvoice>[0], "pdfBuffer">;
export type DeliveryEmail = { kind: "quote"; params: QuoteEmailParams } | { kind: "invoice"; params: InvoiceEmailParams };

/** What the worker records once the email left (the inline path does the same in the route). */
export type DeliveryAfter =
  | { kind: "quote"; quoteId: string; markSent: boolean; activity: { sentTo: string; signatureTokenExpiry: string }; sendId?: string | null }
  | { kind: "invoice"; invoiceId: string; sendHistory: { sentBy: string | null; to: string[]; cc: string[] }; sendId?: string | null };

export type DocumentDeliveryJobData = {
  companyId: string;
  /** The user who sent it (activity log, visibility of a failure). */
  userId: string;
  record: { type: "quote" | "invoice"; id: string; number: string };
  pdf: PdfDocumentSpec;
  email: DeliveryEmail;
  after: DeliveryAfter;
};

function elementOf(spec: PdfDocumentSpec, logoUrlOverride?: string): React.ReactElement<DocumentProps> {
  if (spec.template === "quote") {
    const props = logoUrlOverride !== undefined && spec.props.company ? { ...spec.props, company: { ...spec.props.company, logoUrl: logoUrlOverride } } : spec.props;
    return React.createElement(QuotePdfTemplate, props) as unknown as React.ReactElement<DocumentProps>;
  }
  const props = logoUrlOverride !== undefined && spec.props.company ? { ...spec.props, company: { ...spec.props.company, logoUrl: logoUrlOverride } } : spec.props;
  return React.createElement(InvoicePdfTemplate, props) as unknown as React.ReactElement<DocumentProps>;
}

/** Thrown when the document cannot be rendered even without the logo (routes answer 500 "Failed to generate PDF"). */
export class PdfRenderError extends Error {
  constructor(cause: unknown) {
    super(`Failed to generate PDF: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PdfRenderError";
  }
}

/**
 * Renders a spec like the send routes always did: once with the company logo, and when that fails (a remote logo
 * that cannot be fetched / decoded) once more without it.
 */
export async function renderPdfSpec(spec: PdfDocumentSpec, record?: { companyId: string; type: "quote" | "invoice"; id: string; number: string }): Promise<Buffer> {
  let pdf: Buffer;
  try {
    pdf = await renderPdfToBuffer(elementOf(spec));
  } catch (error) {
    if (!spec.props.company?.logoUrl) throw new PdfRenderError(error);
    try {
      pdf = await renderPdfToBuffer(elementOf(spec, ""));
    } catch (retryError) {
      throw new PdfRenderError(retryError);
    }
  }
  if (!record) return pdf;
  // Trial: one documents-quota unit per record (same key as the download) and the DEMO / TEST watermark on records
  // of the trial period (the ObjectId carries the creation time; TEST-numbered invoices always).
  return finalizeCompanyPdf({
    companyId: record.companyId,
    documentKey: `${record.type}:${record.id}`,
    createdAt: /^[a-f0-9]{24}$/i.test(record.id) ? new Date(parseInt(record.id.slice(0, 8), 16) * 1000) : null,
    isTestDocument: record.type === "invoice" && record.number.startsWith("TEST-"),
    pdf,
  });
}

let queueConnection: IORedis | null = null;
let deliveryQueue: Queue<DocumentDeliveryJobData> | null = null;

export function getDocumentDeliveryQueue(): Queue<DocumentDeliveryJobData> {
  if (!deliveryQueue) {
    queueConnection = queueConnection ?? createBullMqConnection();
    deliveryQueue = new Queue<DocumentDeliveryJobData>(DOCUMENT_DELIVERY_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: DOCUMENT_DELIVERY_ATTEMPTS,
        backoff: { type: "exponential", delay: DOCUMENT_DELIVERY_BACKOFF_MS },
        removeOnComplete: { age: 60 * 60 * 24, count: 1_000 },
        removeOnFail: { age: 60 * 60 * 24 * 7, count: 5_000 },
      },
    });
  }
  return deliveryQueue;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("enqueue timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

/** Queue mode: true when the job is queued; false when it could not be (the caller then delivers inline). */
export async function enqueueDocumentDelivery(data: DocumentDeliveryJobData): Promise<boolean> {
  try {
    await withTimeout(getDocumentDeliveryQueue().add(DOCUMENT_DELIVERY_JOB, data), DOCUMENT_DELIVERY_ENQUEUE_TIMEOUT_MS);
    return true;
  } catch (error) {
    console.error("[document-delivery:enqueue] falling back to inline delivery", { record: data.record, error: error instanceof Error ? error.message : String(error) });
    return false;
  }
}
