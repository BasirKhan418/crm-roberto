/**
 * Client spec 21 Dec 2026 §2.2: server checks of the attachments of a tender (plans, specifications, datasheets,
 * acceptance document). The file must have been uploaded under the company's tenders area and must exist; its real
 * size is measured (the declared size is not trusted).
 */
import { getStorageDriver } from "@/lib/storage/driver";
import { isCompanyStorageKey } from "@/lib/storage/keys";
import { TENDER_ATTACHMENT_MAX_BYTES } from "@/lib/tenders/response";
import type { TenderAttachmentInput } from "@/validators/tender.schema";

/** Size of a stored object (streamed, stops above `maxBytes`), or null when it does not exist / is too large. */
export async function measureStoredObject(key: string, maxBytes: number): Promise<number | null> {
  let stream: Awaited<ReturnType<ReturnType<typeof getStorageDriver>["getObjectStream"]>>;
  try {
    stream = await getStorageDriver().getObjectStream(key);
  } catch {
    return null;
  }
  let size = 0;
  try {
    for await (const chunk of stream) {
      size += (chunk as Buffer).length;
      if (size > maxBytes) {
        stream.destroy();
        return null;
      }
    }
  } catch {
    return null;
  }
  return size;
}

export type CheckedAttachment = TenderAttachmentInput & { sizeBytes: number };

/** Checks every attachment; the first problem is returned with its index (field `attachments.<i>`). */
export async function checkTenderAttachments(
  companyId: string,
  attachments: readonly TenderAttachmentInput[]
): Promise<{ ok: true; attachments: CheckedAttachment[] } | { ok: false; index: number; messageKey: string }> {
  const checked: CheckedAttachment[] = [];
  for (const [index, attachment] of attachments.entries()) {
    if (!isCompanyStorageKey({ companyId, key: attachment.storageKey, area: "tenders" })) return { ok: false, index, messageKey: "tenders.invalidStorageKey" };
    const size = await measureStoredObject(attachment.storageKey, TENDER_ATTACHMENT_MAX_BYTES);
    if (size === null) return { ok: false, index, messageKey: "tenderResponse.validation.attachmentMissing" };
    checked.push({ ...attachment, sizeBytes: size });
  }
  return { ok: true, attachments: checked };
}
