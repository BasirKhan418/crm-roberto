/**
 * Client report 16 Dec 2026 (expenses, item 2): an expense whose supplier is not linked used to show « - » as its
 * title. The title is now, in order: the linked supplier, the supplier name read from the receipt (OCR), the first
 * line of the notes, the supplier's invoice reference, then « Dépense du <date> ».
 * `unlinkedSupplierName` is set when a supplier name was read but no supplier is linked yet (« Fournisseur à créer »).
 */

type SupplierValue =
  | string
  | null
  | undefined
  | {
      _id?: string;
      fullName?: string | null;
      companyName?: string | null;
    };

export type ExpenseTitleSource = {
  supplierId?: SupplierValue;
  ocrExtraction?: unknown;
  notes?: string | null;
  supplierRef?: string | null;
  expenseDate?: string | null;
  status?: string | null;
};

export type ExpenseDisplayTitle = {
  title: string;
  /** Name read from the receipt for a supplier that is not linked yet. */
  unlinkedSupplierName: string | null;
  /** A supplier is linked to the expense. */
  supplierLinked: boolean;
};

const MAX_TITLE_LENGTH = 80;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function truncate(value: string): string {
  return value.length > MAX_TITLE_LENGTH ? `${value.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…` : value;
}

export function readOcrSupplierName(ocrExtraction: unknown): string {
  if (!ocrExtraction || typeof ocrExtraction !== 'object') return '';
  return clean((ocrExtraction as { supplierName?: unknown }).supplierName);
}

function formatDate(value: string | null | undefined, locale: 'en' | 'fr'): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-GB');
}

export function resolveExpenseDisplayTitle(
  expense: ExpenseTitleSource,
  locale: 'en' | 'fr',
  supplierNameById?: Record<string, string>
): ExpenseDisplayTitle {
  const supplier = expense.supplierId;
  let linkedName = '';
  if (supplier && typeof supplier === 'object') {
    linkedName = clean(supplier.fullName) || clean(supplier.companyName);
  } else if (typeof supplier === 'string' && supplier) {
    linkedName = clean(supplierNameById?.[supplier]);
  }
  const supplierLinked = Boolean(supplier);

  if (linkedName) {
    return { title: truncate(linkedName), unlinkedSupplierName: null, supplierLinked };
  }

  const ocrName = supplierLinked ? '' : readOcrSupplierName(expense.ocrExtraction);
  if (ocrName) {
    return { title: truncate(ocrName), unlinkedSupplierName: truncate(ocrName), supplierLinked };
  }

  const firstNoteLine = clean((expense.notes || '').split(/\r?\n/)[0]);
  if (firstNoteLine) {
    return { title: truncate(firstNoteLine), unlinkedSupplierName: null, supplierLinked };
  }

  const reference = clean(expense.supplierRef);
  if (reference) {
    return {
      title: truncate(locale === 'fr' ? `Facture ${reference}` : `Invoice ${reference}`),
      unlinkedSupplierName: null,
      supplierLinked,
    };
  }

  const date = formatDate(expense.expenseDate, locale);
  const isDraft = expense.status === 'draft';
  const base =
    locale === 'fr' ? (isDraft ? 'Brouillon de dépense' : 'Dépense') : isDraft ? 'Draft expense' : 'Expense';
  const title = date ? `${base} ${locale === 'fr' ? 'du' : 'of'} ${date}` : base;
  return { title, unlinkedSupplierName: null, supplierLinked };
}
