'use client';

import { CustomFieldValuesList } from '@/components/custom-fields/CustomFieldValuesList';
import { VehicleSnapshotCard } from '@/components/vehicles/VehicleSnapshotCard';
import type { VehicleSnapshot } from '@/lib/vehicles/format';
import { WorkflowStepControl } from '@/components/workflows/WorkflowStepControl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';

import { CheckCircle2Icon, DownloadIcon, FileInputIcon, FileMinusIcon, Loader2Icon, MessageSquarePlusIcon, PencilIcon, ReceiptTextIcon, SendIcon, SquarePenIcon, Trash2Icon } from 'lucide-react';
import { CreditNoteDialog } from '@/components/projects/billing/CreditNoteDialog';
import { clientAddressMissing } from '@/lib/invoices/mandatory';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import { InvoiceKindBadge } from '@/components/invoices/InvoiceKindBadge';
import { ShareLinkButton } from '@/components/share/ShareLinkButton';
import CollectionTab from '@/components/invoices/CollectionTab';
import EditPaymentEntryModal from '@/components/invoices/EditPaymentEntryModal';
import ManualPaymentModal, { type ManualPaymentType } from '@/components/invoices/ManualPaymentModal';
import { InvoiceOverview } from '@/components/invoices/InvoiceOverview';
import { SendHistoryPanel, useSendHistory } from '@/components/send/SendHistoryPanel';
import { invoiceSendState, invoiceSendsOf } from '@/lib/invoices/send-state';
import RecurrenceCard from '@/components/invoices/RecurrenceCard';
import SendInvoiceModal from '@/components/invoices/SendInvoiceModal';
import { ValidateInvoiceDialog } from '@/components/invoices/ValidateInvoiceDialog';
import { CreateTicketDialog } from '@/components/tickets/create-ticket-dialog';
import { useLocale } from '@/components/providers/locale-provider';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { formatInvoiceDisplayNumber, getInvoiceStatusLabel, translate } from '@/lib/i18n/messages';
import { hasModuleActionAccess } from '@/lib/route-access';
import { getPaymentMethodLabel, getPaymentTypeLabel } from '@/lib/payments';
import { computeQuoteLine, computeQuoteTotalsFromComputedLines, keepIssuedTotals, lineMentionOf, lineMentionText, withStoredLineAmounts } from '@/lib/quote-calculations';
import { InvoiceStatusBadge, type InvoiceStatus } from '@/components/ui/InvoiceStatusBadge';
import { isFullyCredited } from '@/lib/invoices/kind';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import { Thumbnail } from '@/components/ui/thumbnail';
import { Button } from '@/components/ui/button';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Skeleton } from '@/components/ui/skeleton';
import { formatStructuredAddress, hasStructuredAddress } from '@/lib/address';
import { useAuthMe } from '@/hooks/useAuthMe';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';
import { discountPercentText } from '@/components/quotes/StructuredLinesTable';
import { formatPercentNumber } from '@/lib/i18n/number-format';
import { creditedInclTaxOf, remainingDueOf } from '@/lib/construction/retention';
import { companyLogoSrc } from '@/lib/storage/public-asset';

type Locale = 'en' | 'fr';

interface CompanyProfile {
  companyName?: string;
  ownerName?: string;
  address?: string;
  streetNumber?: string | null;
  streetName?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  phone?: string;
  businessEmail?: string;
  vatNumber?: string;
  logoUrl?: string | null;
}

interface InvoiceDetail {
  _id: string;
  clientBillingEmail?: string | null;
  /** M07 (additive): absent = standard. Project invoices and credit notes are immutable once issued. */
  invoiceKind?: 'standard' | 'advance' | 'progress' | 'final' | 'credit_note' | null;
  creditedAmountExclTax?: number | null;
  creditedAmountInclTax?: number | null;
  creditNoteOfInvoiceId?: string | null;
  billingSnapshot?: { originalInvoiceNumber?: string | null; sequence?: number | null } | null;
  /** Test report C6: retenue de garantie of a progress / final invoice (null when none). */
  retention?: { percent: number; amount: number; releasedAt?: string | null } | null;
  /** Progress / final invoices: deposits already invoiced, deducted from the work of the period. */
  advanceRecovery?: { amountExclTax?: number | null } | null;
  invoiceNumber: string;
  subject?: string | null;
  sentAt?: string | null;
  sendHistory?: Array<{ sentAt?: string | null; to?: string[]; cc?: string[] }> | null;
  quoteId?: string | null;
  quoteNumber?: string | null;
  date: string;
  dueDate?: string | null;
  status: InvoiceStatus;
  totalExcludingTax: number;
  totalVat: number;
  totalIncludingTax: number;
  depositPercentage?: number;
  depositAmount?: number;
  customFields?: Record<string, unknown> | null;
  /** Garage sector: the vehicle printed on the document. */
  vehicleId?: string | null;
  vehicleSnapshot?: VehicleSnapshot | null;
  /** Garage: the insurance claim this invoice bills (G9: owner shown as "Assuré"). */
  claimId?: string | null;
  workflowStep?: string | null;
  workflowHistory?: Array<{ from?: string | null; to: string; by?: string | null; at?: string; comment?: string | null }>;
  notes?: string | null;
  stripePaymentLinkId?: string | null;
  stripeDepositLinkId?: string | null;
  clientSnapshot: {
    fullName: string;
    companyName?: string | null;
    address?: string | null;
    addressDetails?: {
      streetNumber?: string | null;
      streetName?: string | null;
      postalCode?: string | null;
      city?: string | null;
      country?: string | null;
    } | null;
    email?: string | null;
    phone?: string | null;
    vatNumber?: string | null;
  };
  /** Test report v3 I22: the maître d'ouvrage of an invoice made out to another party (bill-to); null otherwise. */
  ownerSnapshot?: { fullName?: string | null; companyName?: string | null } | null;
  lineItems: Array<{
    _id?: string;
    lineType?: 'catalog' | 'custom' | 'free_text' | 'item';
    productImageUrl?: string | null;
    unit?: string | null;
    name: string;
    quantity: number;
    baseUnitPriceExcludingTax: number;
    unitPriceExcludingTax: number;
    discountPercentage: number;
    vatRate: number;
    totalExcludingTaxBeforeDiscount: number;
    discountAmountExcludingTax: number;
    totalExcludingTax: number;
    vatAmount: number;
    totalIncludingTax: number;
  }>;
  reminderState?: {
    level?: number | null;
    lastSentAt?: string | null;
    nextScheduledAt?: string | null;
    isPaused?: boolean;
    lateFeeAmount?: number;
    formalNoticeSentAt?: string | null;
    formalNoticeDeadline?: string | null;
  } | null;
  recurrence?: {
    isActive?: boolean;
    frequency?: 'monthly' | 'quarterly' | 'yearly' | 'custom' | null;
    customIntervalDays?: number | null;
    nextOccurrenceAt?: string | null;
    lastGeneratedAt?: string | null;
    lastGeneratedInvoiceId?: string | null;
    endDate?: string | null;
    stoppedAt?: string | null;
    stoppedReason?: string | null;
    autoGenerate?: boolean;
    autoSend?: boolean;
  } | null;
}

interface PaymentHistoryItem {
  _id: string;
  amount: number;
  method: string;
  source?: 'manual' | 'stripe';
  type: 'full' | 'remaining_balance' | 'deposit';
  status: 'pending' | 'succeeded' | 'failed';
  paidAt?: string | null;
  createdAt?: string;
}

function formatDate(value: string | null | undefined, locale: Locale): string {
  if (!value) {
    return '-';
  }

  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

function formatDateTime(value: string | null | undefined, locale: Locale): string {
  if (!value) {
    return '-';
  }

  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

export default function InvoiceDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const { locale } = useLocale();
  const { user, loading: authLoading } = useAuthMe();

  const t = companyText({
    en: {
      shellTitle: 'Invoice Detail',
      back: 'Back to invoices',
      edit: 'Edit',
      sendToClient: 'Send invoice',
      resendToClient: 'Resend invoice',
      sendingToClient: 'Sending…',
      validate: 'Validate invoice',
      validateAndSend: 'Validate and send',
      download: 'Download PDF',
      addPayment: 'Record payment',
      addingPayment: 'Saving payment...',
      paymentAdded: 'Payment added successfully',
      addPaymentFailed: 'Failed to add payment',
      paymentUpdated: 'Payment entry updated',
      paymentDeleted: 'Payment entry deleted',
      paymentUpdateFailed: 'Failed to update payment entry',
      paymentDeleteFailed: 'Failed to delete payment entry',
      invoice: 'Invoice',
      object: 'Object',
      date: 'Date',
      dueDate: 'Due date',
      status: 'Status',
      convertedFrom: 'Converted from',
      companyInfo: 'Company info',
      clientInfo: 'Client info',
      billedTo: 'Billed to',
      projectOwner: 'Project owner',
      insuredOwner: 'Insured',
      vehicleOwner: 'Customer',
      owner: 'Owner',
      clientName: 'Name',
      clientCompany: 'Company',
      phone: 'Phone',
      email: 'Email',
      address: 'Address',
      vat: 'VAT',
      lineItems: 'Line items',
      no: '#',
      description: 'Description',
      qty: 'Qty',
      unitExcl: 'Unit excl.',
      discount: 'Discount %',
      discountHt: 'Discount HT',
      vatRate: 'VAT %',
      lineTotal: 'Total',
      totalExcl: 'Total excl. tax',
      discountAmount: 'Discount',
      totalNet: 'Total excl. tax (net)',
      totalVat: 'VAT',
      totalIncl: 'Total incl. tax',
      advanceDeduction: 'Advance deduction',
      retention: 'Retention money {percent} %',
      retentionReleased: 'Retention money {percent} %, released',
      netToPay: 'Net to pay',
      paymentSummary: 'Payment summary',
      totalInvoiceAmount: 'Total invoice amount',
      remaining: 'Remaining',
      totalPaid: 'Total paid',
      paymentHistory: 'Payment history',
      paymentMethod: 'Method',
      paymentAmount: 'Amount',
      paymentDate: 'Date',
      paymentType: 'Type',
      paymentActions: 'Actions',
      paymentSourceStripe: 'Stripe payment',
      paymentSourceManual: 'Manual payment',
      editPayment: 'Edit payment',
      deletePayment: 'Delete payment',
      stripeLocked: 'Stripe payments are locked',
      noPaymentActions: 'No actions',
      confirmDeleteTitle: 'Delete this payment entry?',
      confirmDeleteDescription: 'This removes only the selected payment history row. Invoice and quote totals stay unchanged.',
      confirmDeleteAction: 'Delete payment',
      confirmDeleteCancel: 'Cancel',
      paymentTypeDeposit: 'Deposit',
      noPayments: 'No completed payments yet.',
      paymentActionTitle: 'Payment shortcut',
      paymentActionDescription: 'Record a received payment here without hunting through the page.',
      paymentSettledTitle: 'Invoice settled',
      paymentSettledDescription: 'No payment action is needed for this invoice.',
      noPaymentExpected: 'No payment expected',
      notes: 'Notes',
      loadFailed: 'Failed to load invoice detail',
      notFound: 'Invoice not found',
      downloadFailed: 'Failed to download PDF',
      paymentTypeFull: 'Full payment',
      paymentTypeRemaining: 'Partial payment',
      noData: '-',
      deleteInvoice: 'Delete invoice',
      deleteInvoiceTitle: 'Delete this invoice?',
      deleteInvoiceDescription: 'This action permanently deletes the invoice and related payment history.',
      deleteInvoiceAction: 'Delete invoice',
      deletingInvoice: 'Deleting invoice...',
      invoiceDeleted: 'Invoice deleted',
      invoiceDeleteFailed: 'Failed to delete invoice',
      createTicket: 'Create ticket',
      ticketCreated: 'Ticket created successfully',
    },
    fr: {
      shellTitle: 'D\u00e9tail de la facture',
      back: 'Retour aux factures',
      edit: 'Modifier',
      sendToClient: 'Envoyer la facture',
      resendToClient: 'Renvoyer la facture',
      sendingToClient: 'Envoi en cours…',
      validate: 'Valider la facture',
      validateAndSend: 'Valider et envoyer',
      download: 'T\u00e9l\u00e9charger PDF',
      addPayment: 'Enregistrer un paiement',
      addingPayment: 'Ajout du paiement...',
      paymentAdded: 'Paiement ajouté avec succès',
      addPaymentFailed: 'Impossible d\'ajouter le paiement',
      paymentUpdated: 'Ligne de paiement modifiée',
      paymentDeleted: 'Ligne de paiement supprimée',
      paymentUpdateFailed: 'Impossible de modifier la ligne de paiement',
      paymentDeleteFailed: 'Impossible de supprimer la ligne de paiement',
      invoice: 'Facture',
      object: 'Objet',
      date: 'Date',
      dueDate: '\u00c9ch\u00e9ance',
      status: 'Statut',
      convertedFrom: 'Convertie depuis',
      companyInfo: 'Informations soci\u00e9t\u00e9',
      clientInfo: 'Informations client',
      billedTo: 'Factur\u00e9 \u00e0',
      projectOwner: "Ma\u00eetre d'ouvrage",
      insuredOwner: 'Assur\u00e9',
      vehicleOwner: 'Client',
      owner: 'Responsable',
      clientName: 'Nom',
      clientCompany: 'Entreprise',
      phone: 'T\u00e9l\u00e9phone',
      email: 'E-mail',
      address: 'Adresse',
      vat: 'TVA',
      lineItems: 'Lignes',
      no: '#',
      description: 'Description',
      qty: 'Qt\u00e9',
      unitExcl: 'Unitaire HT',
      discount: 'Remise\u00a0%',
      discountHt: 'Remise HT',
      vatRate: 'TVA\u00a0%',
      lineTotal: 'Total',
      totalExcl: 'Total HT',
      discountAmount: 'Remise',
      totalNet: 'Total HT (net)',
      totalVat: 'TVA',
      totalIncl: 'Total TTC',
      advanceDeduction: "Déduction d'acompte",
      retention: 'Retenue de garantie {percent} %',
      retentionReleased: 'Retenue de garantie {percent} %, libérée',
      netToPay: 'Net à payer',
      paymentSummary: 'R\u00e9sum\u00e9 des paiements',
      totalInvoiceAmount: 'Montant total facture',
      remaining: 'Reste',
      totalPaid: 'Total payé',
      paymentHistory: 'Historique des paiements',
      paymentMethod: 'M\u00e9thode',
      paymentAmount: 'Montant',
      paymentDate: 'Date',
      paymentType: 'Type',
      paymentActions: 'Actions',
      paymentSourceStripe: 'Paiement Stripe',
      paymentSourceManual: 'Paiement manuel',
      editPayment: 'Modifier',
      deletePayment: 'Supprimer',
      stripeLocked: 'Paiement Stripe verrouillé',
      noPaymentActions: 'Aucune action',
      confirmDeleteTitle: 'Supprimer cette ligne de paiement ?',
      confirmDeleteDescription: 'Seule cette ligne d\'historique est supprimée. Les totaux facture/devis ne changent pas.',
      confirmDeleteAction: 'Supprimer le paiement',
      confirmDeleteCancel: 'Annuler',
      paymentTypeDeposit: 'Acompte',
      noPayments: 'Aucun paiement finalis\u00e9 pour le moment.',
      paymentActionTitle: 'Raccourci paiement',
      paymentActionDescription: 'Enregistrez ici un paiement reçu sans chercher dans la page.',
      paymentSettledTitle: 'Facture réglée',
      paymentSettledDescription: 'Aucune action de paiement n\'est nécessaire pour cette facture.',
      noPaymentExpected: 'Aucun paiement attendu',
      notes: 'Notes',
      loadFailed: 'Impossible de charger le d\u00e9tail de la facture',
      notFound: 'Facture introuvable',
      downloadFailed: 'Impossible de t\u00e9l\u00e9charger le PDF',
      paymentTypeFull: 'Paiement complet',
      paymentTypeRemaining: 'Paiement partiel',
      noData: '-',
      deleteInvoice: 'Supprimer la facture',
      deleteInvoiceTitle: 'Supprimer cette facture ?',
      deleteInvoiceDescription: 'Cette action supprime definitivement la facture et son historique de paiements.',
      deleteInvoiceAction: 'Supprimer la facture',
      deletingInvoice: 'Suppression de la facture...',
      invoiceDeleted: 'Facture supprimée',
      invoiceDeleteFailed: 'Impossible de supprimer la facture',
      createTicket: 'Créer un ticket',
      ticketCreated: 'Ticket créé avec succès',
    },
  }[locale as Locale], locale as Locale);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [payments, setPayments] = useState<PaymentHistoryItem[]>([]);
  const [sendOpen, setSendOpen] = useState(false);
  const [manualPaymentOpen, setManualPaymentOpen] = useState(false);
  const [ticketDialogOpen, setTicketDialogOpen] = useState(false);
  const [deletingInvoice, setDeletingInvoice] = useState(false);
  const [invoiceDeleteDialogOpen, setInvoiceDeleteDialogOpen] = useState(false);
  // Client report 17 Dec 2026 (I8): issue a draft (confirm dialog) and credit an issued invoice.
  const [issueOpen, setIssueOpen] = useState(false);
  const [issuing, setIssuing] = useState(false);
  // Client report 27 Dec 2026: « Valider et envoyer » opens the send window once the number is given.
  const [sendAfterIssue, setSendAfterIssue] = useState(false);
  const [creditOpen, setCreditOpen] = useState(false);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [editingPayment, setEditingPayment] = useState<PaymentHistoryItem | null>(null);
  const [deletingPayment, setDeletingPayment] = useState<PaymentHistoryItem | null>(null);
  const [savingPaymentEdit, setSavingPaymentEdit] = useState(false);
  const [deletingPaymentEntry, setDeletingPaymentEntry] = useState(false);

  const loadData = useCallback(async (options?: { background?: boolean }) => {
    if (!params?.id) {
      return;
    }

    // `background`: the page stays on screen (after a send or a validation).
    const background = options?.background === true;
    if (!background) {
      setLoading(true);
      setError(null);
    }

    try {
      const [invoiceRes, companyRes, paymentsRes] = await Promise.all([
        fetch(`/api/invoices/${params.id}`, { cache: 'no-store' }),
        fetch('/api/cprofile', { cache: 'no-store' }),
        fetch(`/api/invoices/${params.id}/payments`, { cache: 'no-store' }),
      ]);

      const invoicePayload = (await invoiceRes.json()) as { success?: boolean; message?: string; data?: InvoiceDetail };
      if (!invoiceRes.ok || !invoicePayload.success || !invoicePayload.data) {
        throw new Error(localizeServerMessage(invoicePayload.message || t.notFound));
      }

      const companyPayload = (await companyRes.json()) as {
        success?: boolean;
        profile?: CompanyProfile;
      };

      const paymentsPayload = (await paymentsRes.json().catch(() => null)) as
        | { success?: boolean; data?: PaymentHistoryItem[] }
        | null;

      setInvoice(invoicePayload.data);
      setCompany(companyRes.ok && companyPayload.success ? companyPayload.profile ?? null : null);
      setPayments(paymentsRes.ok && paymentsPayload?.success ? paymentsPayload.data ?? [] : []);
    } catch (fetchError) {
      if (!background) setError(fetchError instanceof Error ? fetchError.message : t.loadFailed);
    } finally {
      if (!background) setLoading(false);
    }
  }, [params?.id, t.loadFailed, t.notFound]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const derivedTotals = useMemo(() => {
    if (!invoice) {
      return null;
    }

    // Client report 24 Dec 2026 P1-01: the page shows the amounts the invoice was saved with, like its PDF.
    const lineComputed = invoice.lineItems.map((item) => withStoredLineAmounts(computeQuoteLine(item), item));

    // Client report 17 Dec 2026 B3/B4: an invoice converted from a quote keeps the quote's overall discount.
    // Client list 23 Dec 2026 §2: an invoice shows the VAT it was issued with (or took over from its quote).
    const totals = keepIssuedTotals(computeQuoteTotalsFromComputedLines(lineComputed, (invoice as { globalDiscountPercent?: number | null }).globalDiscountPercent ?? 0), invoice, lineComputed.length);

    return {
      totalExcludingTaxBeforeDiscount: totals.totalExcludingTaxBeforeDiscount,
      // Client report 27 Dec 2026 (BUG-03): the discounts of the lines and the overall discount on separate rows.
      totalDiscountExcludingTax: totals.totalDiscountExcludingTax - totals.globalDiscountExcludingTax,
      globalDiscountPercent: totals.globalDiscountPercent,
      globalDiscountExcludingTax: totals.globalDiscountExcludingTax,
      totalExcludingTax: totals.totalExcludingTax,
      totalVat: totals.totalVat,
      totalIncludingTax: totals.totalIncludingTax,
      lineComputed,
    };
  }, [invoice]);

  // Browser test 17 Dec 2026: a situation / final invoice deducts the deposits already invoiced. Its lines only hold the
  // work of the period, so the net, VAT and TTC are the invoice's own stored totals (as on the PDF), after the deduction.
  const advanceRecoveryAmount = Math.max(0, Math.round(Number(invoice?.advanceRecovery?.amountExclTax) || 0));
  const shownTotals =
    invoice && derivedTotals && advanceRecoveryAmount > 0
      ? { totalExcludingTax: invoice.totalExcludingTax, totalVat: invoice.totalVat, totalIncludingTax: invoice.totalIncludingTax }
      : derivedTotals;

  const totalPaidAmount = Math.max(
    0,
    payments
      .filter((payment) => payment.status === 'succeeded')
      .reduce((sum, payment) => sum + Math.max(0, Math.round(payment.amount || 0)), 0)
  );
  // Client report 16 Dec 2026: the unit column only when a line has a unit; the maître d'ouvrage as on the PDF.
  const hasLineUnits = Boolean(invoice?.lineItems.some((item) => item.lineType !== 'free_text' && item.unit?.trim()));
  const ownerDisplayName = invoice?.ownerSnapshot
    ? invoice.ownerSnapshot.companyName?.trim() || invoice.ownerSnapshot.fullName?.trim() || null
    : null;
  // Test report C6: a retenue de garantie still withheld is not due yet (same figure as the PDF and online payment).
  const retention = invoice?.retention && Number(invoice.retention.amount) > 0 ? invoice.retention : null;
  const retainedAmount = retention && !retention.releasedAt ? Math.round(Number(retention.amount)) : 0;
  // Client report 17 Dec 2026 (I14/I15): reste à payer = TTC − credit notes − retention withheld − payments.
  const creditedAmount = invoice && invoice.invoiceKind !== 'credit_note' ? creditedInclTaxOf(invoice) : 0;
  const remainingAmount = invoice ? remainingDueOf(invoice, totalPaidAmount) : 0;
  void retainedAmount;
  // M07/F3: advance / progress / final invoices, credit notes and credited invoices are never edited or deleted
  // (the API answers 409 billing.immutable); corrections go through a credit note.
  const invoiceKind = invoice?.invoiceKind || 'standard';
  // Client report 17 Dec 2026 (I8): only a draft is edited or deleted; once issued (numbered) every invoice is
  // locked, whatever its origin, and corrections go through a credit note.
  const isDraft = invoice?.status === 'draft';
  const isImmutableRecord = !isDraft;
  // Client report 27 Dec 2026: sending status, live (the history is read again while an e-mail is leaving).
  const { items: sendItems } = useSendHistory('invoice', invoice && !isDraft ? invoice._id : null);
  const sendState = invoiceSendState({ sentAt: invoice?.sentAt, sendHistory: invoice?.sendHistory, sends: invoiceSendsOf(sendItems) });
  // A draft made from a quote: the edit page only opens its notes.
  const canEdit = Boolean(invoice && isDraft);
  const canRecordPayment = Boolean(invoice && !isDraft && invoice.status !== 'paid' && remainingAmount > 0);
  // Garage report 18 Dec 2026 (RG12): a paid invoice can be sent again as a paid copy (no payment link).
  const canSendToClient = Boolean(invoice && !isDraft);
  const canCreditNote = Boolean(invoice && !isDraft && invoiceKind !== 'credit_note' && creditedAmount < (invoice?.totalIncludingTax ?? 0));
  // « Facture réglée » only for an invoice really paid: not a credit note, not an invoice cancelled by credit notes.
  const isSettled = Boolean(invoice && !isDraft && !canRecordPayment && invoiceKind !== 'credit_note' && !isFullyCredited(invoice));
  const addressMissing = invoice ? clientAddressMissing(invoice.clientSnapshot) : false;
  // Client report 18 Dec 2026 (I8): « Émettre » and « Créer un avoir » of the list menu open this page with the
  // dialog of the action (one confirmation step, the same as the buttons of this page). Read once per invoice.
  const listActionHandledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!invoice?._id || listActionHandledFor.current === invoice._id) return;
    listActionHandledFor.current = invoice._id;
    const action = new URLSearchParams(window.location.search).get('action');
    if (!action) return;
    if ((action === 'issue' || action === 'issue-send') && isDraft) {
      setSendAfterIssue(action === 'issue-send');
      setIssueOpen(true);
    }
    if (action === 'send' && canSendToClient) setSendOpen(true);
    if (action === 'credit' && canCreditNote) setCreditOpen(true);
    window.history.replaceState(null, '', window.location.pathname);
  }, [invoice?._id, isDraft, canCreditNote, canSendToClient]);
  const canManageTickets = hasModuleActionAccess({
    role: user?.role,
    modulePermissions: user?.modulePermissions,
    moduleKey: 'tickets',
    action: 'manage',
  });
  const displayInvoiceNumber = invoice ? formatInvoiceDisplayNumber(locale as Locale, invoice.invoiceNumber) : '';
  const displayInvoiceStatus = invoice ? getInvoiceStatusLabel(locale as Locale, invoice.status) : '';

  function paymentTypeLabel(type: PaymentHistoryItem['type']): string {
    if (type === 'deposit') {
      return t.paymentTypeDeposit;
    }

    return getPaymentTypeLabel(type, locale as Locale);
  }

  function paymentMethodLabel(method: string): string {
    return getPaymentMethodLabel(method, locale as Locale);
  }

  function isManualPaymentEntry(payment: PaymentHistoryItem): boolean {
    return payment.source === 'manual';
  }

  async function downloadPdf() {
    if (!invoice?._id) {
      return;
    }

    try {
      const response = await fetch(`/api/invoices/${invoice._id}/pdf?locale=${locale}`, { credentials: 'include' });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { message?: string } | null;
        throw new Error(localizeServerMessage(payload?.message || t.downloadFailed));
      }

      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `${displayInvoiceNumber}.pdf`;
      anchor.style.display = 'none';
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (downloadError) {
      toast.error(downloadError instanceof Error ? downloadError.message : t.downloadFailed);
    }
  }

  async function markAsPaidManually(manualPayload?: { amount: number; paymentType: ManualPaymentType; method: string; customMethod?: string }) {
    if (!invoice?._id || markingPaid) {
      return;
    }

    setMarkingPaid(true);
    try {
      const response = await fetch(`/api/invoices/${invoice._id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: manualPayload?.amount ?? remainingAmount,
          method: manualPayload?.method ?? 'bank_transfer',
          customMethod: manualPayload?.customMethod,
          paymentType: manualPayload?.paymentType ?? 'full',
        }),
      });

      const responsePayload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !responsePayload.success) {
        throw new Error(localizeServerMessage(responsePayload.message || t.addPaymentFailed));
      }

      toast.success(t.paymentAdded);
      setManualPaymentOpen(false);
      await loadData();
    } catch (paidError) {
      toast.error(paidError instanceof Error ? paidError.message : t.addPaymentFailed);
    } finally {
      setMarkingPaid(false);
    }
  }

  async function updatePaymentEntry(payload: { amount: number; method: string; customMethod?: string; paidAt: string }) {
    if (!invoice?._id || !editingPayment || savingPaymentEdit) {
      return;
    }

    setSavingPaymentEdit(true);
    try {
      const response = await fetch(`/api/invoices/${invoice._id}/payments`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paymentId: editingPayment._id,
          amount: payload.amount,
          method: payload.method,
          customMethod: payload.customMethod,
          paidAt: payload.paidAt,
        }),
      });

      const responsePayload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !responsePayload.success) {
        throw new Error(localizeServerMessage(responsePayload.message || t.paymentUpdateFailed));
      }

      toast.success(t.paymentUpdated);
      setEditingPayment(null);
      await loadData();
    } catch (updateError) {
      toast.error(updateError instanceof Error ? updateError.message : t.paymentUpdateFailed);
    } finally {
      setSavingPaymentEdit(false);
    }
  }

  async function deletePaymentEntry() {
    if (!invoice?._id || !deletingPayment || deletingPaymentEntry) {
      return;
    }

    setDeletingPaymentEntry(true);
    try {
      const response = await fetch(`/api/invoices/${invoice._id}/payments`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId: deletingPayment._id }),
      });

      const responsePayload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !responsePayload.success) {
        throw new Error(localizeServerMessage(responsePayload.message || t.paymentDeleteFailed));
      }

      toast.success(t.paymentDeleted);
      setDeletingPayment(null);
      await loadData();
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : t.paymentDeleteFailed);
    } finally {
      setDeletingPaymentEntry(false);
    }
  }

  async function issueCurrentInvoice() {
    if (!invoice?._id || issuing) return;
    setIssuing(true);
    try {
      const response = await fetch(`/api/invoices/${invoice._id}/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmMissingAddress: true }),
      });
      const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string; data?: { invoiceNumber?: string } } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(localizeServerMessage(payload?.message || 'invoices.draft.notIssued'));
      }
      // Same display number as the page (INV- in English, FAC- in French).
      const issuedNumber = payload.data?.invoiceNumber ? formatInvoiceDisplayNumber(locale as Locale, payload.data.invoiceNumber) : '';
      toast.success(locale === 'fr' ? `Facture validée : ${issuedNumber}` : `Invoice validated: ${issuedNumber}`);
      setIssueOpen(false);
      await loadData({ background: true });
      if (sendAfterIssue) setSendOpen(true);
    } catch (issueError) {
      toast.error(issueError instanceof Error ? issueError.message : String(issueError));
    } finally {
      setIssuing(false);
    }
  }

  async function deleteInvoice() {
    if (!invoice?._id || deletingInvoice) {
      return;
    }

    setDeletingInvoice(true);
    try {
      const response = await fetch(`/api/invoices/${invoice._id}`, {
        method: 'DELETE',
      });

      const payload = (await response.json().catch(() => null)) as { success?: boolean; message?: string } | null;
      if (!response.ok || !payload?.success) {
        throw new Error(localizeServerMessage(payload?.message || t.invoiceDeleteFailed));
      }

      toast.success(t.invoiceDeleted);
      router.push('/invoices');
    } catch (deleteError) {
      toast.error(deleteError instanceof Error ? deleteError.message : t.invoiceDeleteFailed);
    } finally {
      setDeletingInvoice(false);
      setInvoiceDeleteDialogOpen(false);
    }
  }

  return (
    <CrmShell title={t.shellTitle}>
      {loading ? (
        <section className="space-y-4">
          <Skeleton className="h-9 w-72" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-44 w-full rounded-xl" />
            <Skeleton className="h-44 w-full rounded-xl" />
          </div>
          <Skeleton className="h-72 w-full rounded-xl" />
        </section>
      ) : null}

      {!loading && error ? <ErrorMessage message={error} /> : null}

      {!loading && !error && invoice ? (
        <section className="space-y-5 print:space-y-3">
          <div data-tour-invoice-detail-actions className="flex flex-col gap-2.5 rounded-xl border border-border/60 bg-card/80 px-3.5 py-3 print:hidden sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2.5 sm:py-2.5">
            <Button type="button" variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" onClick={() => router.push('/invoices')}>
              <ReceiptTextIcon className="size-3.5" />
              {t.back}
            </Button>

            <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:items-center">
              {isDraft ? (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-10 w-full justify-start shadow-sm sm:h-9 sm:w-auto sm:justify-center"
                  onClick={() => { setSendAfterIssue(false); setIssueOpen(true); }}
                  disabled={issuing}
                  data-testid="invoice-issue"
                >
                  <CheckCircle2Icon className="size-3.5" />
                  {t.validate}
                </Button>
              ) : null}
              {isDraft ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center"
                  onClick={() => { setSendAfterIssue(true); setIssueOpen(true); }}
                  disabled={issuing}
                  data-testid="invoice-issue-send"
                >
                  <SendIcon className="size-3.5" />
                  {t.validateAndSend}
                </Button>
              ) : null}
              {canRecordPayment ? (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-10 w-full justify-start shadow-sm sm:h-9 sm:w-auto sm:justify-center"
                  onClick={() => setManualPaymentOpen(true)}
                  disabled={markingPaid}
                >
                  <CheckCircle2Icon className="size-3.5" />
                  {markingPaid ? t.addingPayment : t.addPayment}
                </Button>
              ) : null}
              {canEdit ? (
                <Button type="button" variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" asChild>
                  <Link href={`/invoices/${invoice._id}/edit`}>
                    <PencilIcon className="size-3.5" />
                    {t.edit}
                  </Link>
                </Button>
              ) : null}
              {canSendToClient ? (
                <Button type="button" variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" onClick={() => setSendOpen(true)} disabled={sendState.status === 'sending'} data-testid="invoice-send">
                  {sendState.status === 'sending' ? <Loader2Icon className="size-3.5 animate-spin" /> : <SendIcon className="size-3.5" />}
                  {sendState.status === 'sending' ? t.sendingToClient : sendState.sentBefore ? t.resendToClient : t.sendToClient}
                </Button>
              ) : null}
              {authLoading || canManageTickets ? (
                <Button type="button" variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" onClick={() => setTicketDialogOpen(true)} disabled={authLoading || !invoice}>
                  <MessageSquarePlusIcon className="size-3.5" />
                  {t.createTicket}
                </Button>
              ) : null}
              <Button type="button" variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" onClick={downloadPdf}>
                <DownloadIcon className="size-3.5" />
                {t.download}
              </Button>
{!isDraft ? (
                              <ShareLinkButton resourceType="invoice" resourceId={invoice._id} name={displayInvoiceNumber} className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" />
              ) : null}
              {invoiceKind === 'progress' && !isDraft ? (
                // Client spec 21 Dec 2026 §4.2: the general contractor's own statement template.
                <Button asChild variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center">
                  <Link href={`/invoices/${invoice._id}/statement-template`} data-testid="invoice-statement-template">
                    <FileInputIcon className="size-3.5" />
                    {locale === 'fr' ? 'Remplir le modèle de l’entreprise générale' : 'Fill in the general contractor’s template'}
                  </Link>
                </Button>
              ) : null}
              {canCreditNote ? (
                <Button type="button" variant="outline" size="sm" className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center" onClick={() => setCreditOpen(true)} data-testid="invoice-credit-note">
                  <FileMinusIcon className="size-3.5" />
                  {locale === 'fr' ? 'Avoir' : 'Credit note'}
                </Button>
              ) : null}
              {isImmutableRecord ? null : (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-10 w-full justify-start sm:h-9 sm:w-auto sm:justify-center"
                onClick={() => setInvoiceDeleteDialogOpen(true)}
                disabled={deletingInvoice}
              >
                <Trash2Icon className="size-3.5" />
                {deletingInvoice ? t.deletingInvoice : t.deleteInvoice}
              </Button>
              )}
            </div>
          </div>

          <InvoiceOverview
            locale={locale as Locale}
            status={invoice.status}
            sendState={sendState}
            totalCents={invoice.totalIncludingTax}
            paidCents={totalPaidAmount}
            creditedCents={creditedAmount}
            outstandingCents={remainingAmount}
            creditNote={invoiceKind === 'credit_note'}
            fullyCredited={isFullyCredited(invoice)}
          />

          {isDraft ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 px-3.5 py-2.5 text-sm print:hidden" data-testid="invoice-draft-notice">
              <InvoiceStatusBadge status="draft" locale={locale as Locale} />
              <span className="text-muted-foreground">
                {invoice.quoteId
                  ? locale === 'fr'
                    ? "Brouillon issu d'un devis signé : sans numéro, il reprend les lignes du devis et peut encore être supprimé. Le numéro définitif est attribué à la validation ; la facture ne peut ensuite plus être modifiée ni supprimée."
                    : 'Draft from a signed quote: no number yet, it carries the lines of the quote and can still be deleted. The final number is given when it is validated; the invoice can then no longer be edited or deleted.'
                  : locale === 'fr'
                    ? "Brouillon : modifiable, sans numéro. Le numéro définitif est attribué à la validation ; la facture ne peut ensuite plus être modifiée ni supprimée."
                    : 'Draft: editable, no number yet. The final number is given when it is validated; the invoice can then no longer be edited or deleted.'}
              </span>
            </div>
          ) : null}
          {isDraft && addressMissing ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 print:hidden dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200" data-testid="invoice-address-missing">
              {translate(locale as Locale, 'invoices.draft.missingAddress')}
            </div>
          ) : null}
          {isImmutableRecord ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-2.5 text-sm print:hidden" data-testid="invoice-immutable-notice">
              <InvoiceKindBadge kind={invoiceKind} locale={locale as Locale} testId="invoice-kind-badge" />
              <span className="text-muted-foreground">{translate(locale as Locale, 'billing.ui.immutableNotice')}</span>
              {invoice.creditNoteOfInvoiceId ? (
                <Link href={`/invoices/${invoice.creditNoteOfInvoiceId}`} className="font-medium text-primary underline-offset-4 hover:underline" data-testid="invoice-credit-note-original">
                  {translate(locale as Locale, 'billing.ui.accountant.creditNoteOf', { number: invoice.billingSnapshot?.originalInvoiceNumber || '' })}
                </Link>
              ) : null}
            </div>
          ) : null}

          {isDraft ? null : (
          <div className="grid gap-3 print:hidden lg:grid-cols-2">
            <section className="min-w-0 space-y-2">
              <header className="mb-2 flex flex-col gap-0.5">
                <h2 className="font-heading text-sm font-semibold">{translate(locale as Locale, 'invoices.sections.recurrence')}</h2>
                <p className="text-xs text-muted-foreground">{translate(locale as Locale, 'invoices.sections.recurrenceDescription')}</p>
              </header>
              <RecurrenceCard
                compact
                invoiceId={invoice._id}
                locale={locale as Locale}
                invoiceDueDate={invoice.dueDate}
                recurrence={invoice.recurrence}
                sourceInvoice={{
                  lineItems: invoice.lineItems,
                  depositPercentage: invoice.depositPercentage,
                  notes: invoice.notes,
                }}
                onInvoiceRefresh={loadData}
              />
            </section>

            <section data-tour-invoice-collection className="min-w-0 space-y-2">
              <header className="mb-2 flex flex-col gap-0.5">
                <h2 className="font-heading text-sm font-semibold">{translate(locale as Locale, 'invoices.sections.reminders')}</h2>
                <p className="text-xs text-muted-foreground">{translate(locale as Locale, 'invoices.sections.remindersDescription')}</p>
              </header>
              <CollectionTab
                layout="compact"
                invoiceId={invoice._id}
                locale={locale as Locale}
                invoiceStatus={invoice.status === 'draft' ? 'unpaid' : invoice.status}
                clientName={invoice.clientSnapshot.fullName}
                invoiceNumber={invoice.invoiceNumber}
                dueDate={invoice.dueDate}
                invoiceDate={invoice.date}
                amountDue={remainingAmount}
                amountOriginal={invoice.totalIncludingTax}
                companyName={company?.companyName ?? company?.ownerName ?? null}
                reminderState={invoice.reminderState}
                onInvoiceRefresh={loadData}
              />
            </section>
          </div>
          )}

          <WorkflowStepControl
            entity="invoice"
            recordId={invoice._id}
            workflowStep={invoice.workflowStep}
            locale={locale as Locale}
            onChanged={loadData}
            className="w-fit max-w-full"
          />

          <article data-tour-invoice-document className="rounded-2xl border border-border/60 bg-white p-4 shadow-sm print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-6">
            <header className="mb-5 rounded-xl border border-border/60 bg-linear-to-b from-background to-secondary/15 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.invoice}</p>
                  <h1 className="font-heading text-3xl font-semibold tracking-tight">{displayInvoiceNumber}</h1>
                  {invoice.quoteId && invoice.quoteNumber ? (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t.convertedFrom}{' '}
                      <Link href={`/quotes/${invoice.quoteId}`} className="font-medium text-(--color-text-info) hover:underline">
                        {invoice.quoteNumber}
                      </Link>
                    </p>
                  ) : null}
                </div>
                <InvoiceStatusBadge status={invoice.status} creditNote={invoiceKind === 'credit_note'} fullyCredited={isFullyCredited(invoice)} locale={locale as Locale} className="px-3 py-1 text-xs" />
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <div>
                  <p className="text-xs text-muted-foreground">{t.date}</p>
                  <p className="font-medium">{formatDate(invoice.date, locale as Locale)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t.dueDate}</p>
                  <p className="font-medium">{formatDate(invoice.dueDate, locale as Locale)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">{t.status}</p>
                  <p className="font-medium">{displayInvoiceStatus}</p>
                </div>
                {invoice.subject ? (
                  <div className="sm:col-span-3">
                    <p className="text-xs text-muted-foreground">{t.object}</p>
                    <p className="font-medium">{invoice.subject}</p>
                  </div>
                ) : null}
              </div>
            </header>

            <div className="mb-4 grid gap-4 lg:grid-cols-2">
              <section className="rounded-xl border border-border/70 bg-card p-4">
                <h2 className="mb-2 font-heading text-base font-semibold">{t.companyInfo}</h2>
                {company?.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={companyLogoSrc(company.logoUrl) ?? undefined} alt={company.companyName || 'Company logo'} className="mb-3 h-14 w-14 rounded-md border border-border/70 object-contain" />
                ) : null}
                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.owner}</dt><dd className="text-right font-medium">{company?.ownerName || t.noData}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.phone}</dt><dd className="text-right font-medium">{company?.phone || t.noData}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.email}</dt><dd className="text-right font-medium">{company?.businessEmail || t.noData}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.address}</dt><dd className="text-right font-medium whitespace-pre-line">{(hasStructuredAddress(company) ? formatStructuredAddress(company) : company?.address) || t.noData}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.vat}</dt><dd className="text-right font-medium">{company?.vatNumber || t.noData}</dd></div>
                </dl>
              </section>

              <section className="rounded-xl border border-border/70 bg-card p-4">
                {/* Client report 16 Dec 2026: the same client block as the PDF — « Facturé à » and the maître d'ouvrage
                    when the invoice is made out to another party; optional rows only when filled. */}
                <h2 className="mb-2 font-heading text-base font-semibold">{ownerDisplayName ? t.billedTo : t.clientInfo}</h2>
                <dl className="space-y-1.5 text-sm" data-testid="invoice-client-info">
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.clientName}</dt><dd className="text-right font-medium">{invoice.clientSnapshot.fullName || t.noData}</dd></div>
                  {invoice.clientSnapshot.companyName && invoice.clientSnapshot.companyName !== invoice.clientSnapshot.fullName ? (
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.clientCompany}</dt><dd className="text-right font-medium">{invoice.clientSnapshot.companyName}</dd></div>
                  ) : null}
                  <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.address}</dt><dd className="text-right font-medium whitespace-pre-line">{(hasStructuredAddress(invoice.clientSnapshot.addressDetails) ? formatStructuredAddress(invoice.clientSnapshot.addressDetails) : invoice.clientSnapshot.address) || t.noData}</dd></div>
                  {invoice.clientSnapshot.phone ? (
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.phone}</dt><dd className="text-right font-medium">{invoice.clientSnapshot.phone}</dd></div>
                  ) : null}
                  {invoice.clientBillingEmail || invoice.clientSnapshot.email ? (
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.email}</dt><dd className="text-right font-medium break-all">{invoice.clientBillingEmail || invoice.clientSnapshot.email}</dd></div>
                  ) : null}
                  {invoice.clientSnapshot.vatNumber ? (
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t.vat}</dt><dd className="text-right font-medium">{invoice.clientSnapshot.vatNumber}</dd></div>
                  ) : null}
                  {ownerDisplayName ? (
                    <div className="flex justify-between gap-3 border-t border-border/60 pt-1.5" data-testid="invoice-project-owner"><dt className="text-muted-foreground">{invoice.claimId ? t.insuredOwner : invoice.vehicleId ? t.vehicleOwner : t.projectOwner}</dt><dd className="text-right font-medium">{ownerDisplayName}</dd></div>
                  ) : null}
                </dl>
              </section>
            </div>

            <section className="mb-4 overflow-hidden rounded-xl border border-border/70 bg-card">
              <h2 className="border-b border-border/70 px-4 py-3 font-heading text-base font-semibold">{t.lineItems}</h2>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-secondary/30 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">{t.no}</th>
                      <th className="px-3 py-2 text-left font-medium">{t.description}</th>
                      <th className="px-3 py-2 text-right font-medium">{t.qty}</th>
                      {hasLineUnits ? <th className="px-3 py-2 text-left font-medium">{translate(locale, 'quoteStructure.editor.unit')}</th> : null}
                      <th className="px-3 py-2 text-right font-medium">{t.unitExcl}</th>
                      <th className="px-3 py-2 text-right font-medium">{t.discount}</th>
                      <th className="px-3 py-2 text-right font-medium">{t.discountHt}</th>
                      <th className="px-3 py-2 text-right font-medium">{t.vatRate}</th>
                      <th className="px-3 py-2 text-right font-medium">{t.lineTotal}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lineItems.map((item, index) => {
                      if (item.lineType === 'free_text') {
                        return (
                          <tr key={item._id || `free-text-${index}`} className="border-t border-border/60 bg-secondary/10">
                            <td className="px-3 py-3 font-medium text-muted-foreground" colSpan={hasLineUnits ? 9 : 8}>
                              {item.name}
                            </td>
                          </tr>
                        );
                      }

                      const computed = derivedTotals?.lineComputed[index] ?? null;
                      // Client report 18 Dec 2026 B3: « PM » / « Inclus » of an imported article (from its quote).
                      const lineMention = lineMentionOf(item as { kind?: string | null; mention?: unknown; baseUnitPriceExcludingTax?: number | null });

                      return (
                        <tr key={item._id || `${item.name}-${index}`} className="border-t border-border/60 odd:bg-background even:bg-secondary/10">
                          <td className="px-3 py-2">{index + 1}</td>
                          <td className="px-3 py-2 font-medium">
                            <span className="inline-flex items-center gap-2">
                              <Thumbnail src={item.productImageUrl} alt={item.name} knownImage fallback="none" className="size-7 rounded" />
                              <span>{item.name}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">{new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 3 }).format(Number(item.quantity) || 0)}</td>
                          {hasLineUnits ? <td className="px-3 py-2" data-testid="line-unit">{item.unit?.trim() || '—'}</td> : null}
                          <td className="px-3 py-2 text-right">{lineMention ? <span data-testid="line-mention">{lineMentionText(lineMention, locale)}</span> : <PriceDisplay cents={computed?.baseUnitPriceExcludingTax ?? item.baseUnitPriceExcludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} />}</td>
                          <td className="px-3 py-2 text-right">{discountPercentText(computed?.discountPercentage ?? item.discountPercentage, locale)}</td>
                          <td className="px-3 py-2 text-right text-destructive">{(computed?.discountAmountExcludingTax ?? item.discountAmountExcludingTax) > 0 ? <>- <PriceDisplay cents={computed?.discountAmountExcludingTax ?? item.discountAmountExcludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></> : <span className="text-muted-foreground">—</span>}</td>
                          <td className="px-3 py-2 text-right">{formatPercentNumber(locale, Number(item.vatRate) || 0)}</td>
                          <td className="px-3 py-2 text-right font-semibold">{lineMention ? lineMentionText(lineMention, locale) : <PriceDisplay cents={computed?.totalExcludingTax ?? item.totalExcludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} />}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="mb-4 flex justify-end">
              <div className="w-full sm:max-w-sm rounded-xl border border-border/70 bg-card p-3">
                <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">
                  <span className="text-muted-foreground">{t.totalExcl}</span>
                  <PriceDisplay cents={derivedTotals?.totalExcludingTaxBeforeDiscount ?? 0} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="whitespace-nowrap tabular-nums" />
                </div>
                {(derivedTotals?.totalDiscountExcludingTax ?? 0) > 0 || (derivedTotals?.globalDiscountExcludingTax ?? 0) === 0 ? (
                <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">
                  <span className="text-muted-foreground">{t.discountAmount}</span>
                  {(derivedTotals?.totalDiscountExcludingTax ?? 0) > 0 ? (
                    <span className="whitespace-nowrap text-destructive tabular-nums">- <PriceDisplay cents={derivedTotals?.totalDiscountExcludingTax ?? 0} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></span>
                  ) : (
                    <span className="text-muted-foreground" data-testid="invoice-no-discount">—</span>
                  )}
                </div>
                ) : null}
                {(derivedTotals?.globalDiscountExcludingTax ?? 0) > 0 ? (
                  <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm" data-testid="invoice-global-discount">
                    <span className="text-muted-foreground">{translate(locale as Locale, 'quoteTerms.globalDiscountLine', { percent: formatPercentNumber(locale as Locale, derivedTotals?.globalDiscountPercent ?? 0, 2) })}</span>
                    <span className="whitespace-nowrap text-destructive tabular-nums">- <PriceDisplay cents={derivedTotals?.globalDiscountExcludingTax ?? 0} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></span>
                  </div>
                ) : null}
                {advanceRecoveryAmount > 0 ? (
                  <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm" data-testid="invoice-advance-deduction">
                    <span className="text-muted-foreground">{t.advanceDeduction}</span>
                    <span className="whitespace-nowrap tabular-nums">- <PriceDisplay cents={advanceRecoveryAmount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></span>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">
                  <span className="text-muted-foreground">{t.totalNet}</span>
                  <PriceDisplay cents={shownTotals?.totalExcludingTax ?? 0} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="whitespace-nowrap tabular-nums" />
                </div>
                <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 text-sm">
                  <span className="text-muted-foreground">{t.totalVat}</span>
                  <PriceDisplay cents={shownTotals?.totalVat ?? 0} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="whitespace-nowrap tabular-nums" />
                </div>
                <div className="flex items-center justify-between gap-3 py-2 text-base font-semibold">
                  <span>{t.totalIncl}</span>
                  <PriceDisplay cents={shownTotals?.totalIncludingTax ?? 0} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="whitespace-nowrap font-semibold tabular-nums" />
                </div>
                {retention ? (
                  <>
                    <div className="flex items-center justify-between gap-3 border-t border-border/60 py-2 text-sm" data-testid="invoice-retention">
                      <span className="text-muted-foreground">
                        {(retention.releasedAt ? t.retentionReleased : t.retention).replace('{percent}', new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 }).format(retention.percent))}
                      </span>
                      <span className="whitespace-nowrap tabular-nums">- <PriceDisplay cents={retention.amount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></span>
                    </div>
                    <div className="flex items-center justify-between gap-3 py-2 text-base font-semibold" data-testid="invoice-net-to-pay">
                      <span>{t.netToPay}</span>
                      <PriceDisplay cents={(invoice?.totalIncludingTax ?? 0) - retention.amount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="whitespace-nowrap font-semibold tabular-nums" />
                    </div>
                  </>
                ) : null}
              </div>
            </section>

            <div className="space-y-4">
              {/* Payments section. Client report 27 Dec 2026: nothing to pay or to remind before the invoice is validated. */}
              {isDraft ? null : (
              <section className="rounded-xl border border-border/70 bg-card p-4" data-tour-invoice-payments>
                <header className="mb-3 flex flex-col gap-1 border-b border-border/60 pb-3">
                  <h2 className="font-heading text-base font-semibold">{translate(locale as Locale, 'invoices.sections.payments')}</h2>
                  <p className="text-xs text-muted-foreground">{translate(locale as Locale, 'invoices.sections.paymentsDescription')}</p>
                </header>

                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <h3 className="font-heading text-sm font-semibold">{t.paymentSummary}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {canRecordPayment ? t.paymentActionDescription : t.paymentSettledDescription}
                    </p>
                  </div>

                  <div className={`rounded-xl border px-3.5 py-3 lg:w-full lg:max-w-sm ${canRecordPayment ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900/40 dark:bg-amber-950/20' : 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/40 dark:bg-emerald-950/20'}`}>
                    <p className={`text-xs font-semibold uppercase tracking-wide ${canRecordPayment ? 'text-amber-900 dark:text-amber-300' : 'text-emerald-900 dark:text-emerald-300'}`}>
                      {canRecordPayment ? t.paymentActionTitle : isSettled ? t.paymentSettledTitle : t.noPaymentExpected}
                    </p>
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                      <div>
                        <p className="text-xs text-muted-foreground">{t.remaining}</p>
                        <PriceDisplay cents={remainingAmount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="text-base font-semibold text-foreground" />
                      </div>
                      {canRecordPayment ? (
                        <Button
                          type="button"
                          size="sm"
                          className="h-9 w-full justify-center text-xs sm:h-8 sm:w-auto sm:text-sm"
                          onClick={() => setManualPaymentOpen(true)}
                          disabled={markingPaid}
                        >
                          <CheckCircle2Icon className="size-3.5" />
                          {markingPaid ? t.addingPayment : t.addPayment}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div className="mt-4">
                  <h3 className="mb-2 font-heading text-sm font-semibold">{t.paymentHistory}</h3>
                  {payments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t.noPayments}</p>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid gap-2 md:hidden">
                        {payments.map((payment) => {
                          const canMutate = isManualPaymentEntry(payment);

                          return (
                            <article
                              key={payment._id}
                              className={`rounded-xl border p-3 ${canMutate ? 'border-emerald-200/80 bg-linear-to-br from-white via-background to-emerald-50/40 dark:border-emerald-900/40 dark:from-background dark:to-emerald-950/10' : 'border-slate-200/80 bg-linear-to-br from-white via-background to-slate-100/60 dark:border-slate-700/70 dark:from-background dark:to-slate-900/40'}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <p className="text-xs text-muted-foreground">{t.paymentDate}</p>
                                  <p className="text-sm font-medium">{formatDateTime(payment.paidAt || payment.createdAt, locale as Locale)}</p>
                                </div>
                                <PriceDisplay cents={payment.amount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="text-base font-semibold" />
                              </div>

                              <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:text-sm">
                                <div>
                                  <p className="text-muted-foreground">{t.paymentMethod}</p>
                                  <p className="font-medium">{payment.method ? paymentMethodLabel(payment.method) : t.noData}</p>
                                </div>
                                <div>
                                  <p className="text-muted-foreground">{t.paymentType}</p>
                                  <p className="font-medium">{paymentTypeLabel(payment.type)}</p>
                                </div>
                              </div>

                              <div className="mt-2 flex items-center justify-between gap-2">
                                <p className="text-xs text-muted-foreground">{canMutate ? t.paymentSourceManual : t.paymentSourceStripe}</p>
                                {!canMutate ? (
                                  <p className="text-xs text-muted-foreground">{t.stripeLocked}</p>
                                ) : null}
                              </div>

                              {canMutate ? (
                                <div className="mt-2 grid grid-cols-2 gap-2">
                                  <Button type="button" size="sm" variant="outline" className="h-8 min-w-0 px-2 text-xs" onClick={() => setEditingPayment(payment)}>
                                    <SquarePenIcon className="size-3.5" />
                                    {t.editPayment}
                                  </Button>
                                  <Button type="button" size="sm" variant="outline" className="h-8 min-w-0 px-2 text-xs text-destructive hover:text-destructive" onClick={() => setDeletingPayment(payment)}>
                                    <Trash2Icon className="size-3.5" />
                                    {t.deletePayment}
                                  </Button>
                                </div>
                              ) : null}
                            </article>
                          );
                        })}
                      </div>

                      <div className="hidden overflow-x-auto md:block">
                        <table className="min-w-full text-sm">
                          <thead className="bg-secondary/30 text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 text-left font-medium">{t.paymentDate}</th>
                              <th className="px-3 py-2 text-left font-medium">{t.paymentMethod}</th>
                              <th className="px-3 py-2 text-left font-medium">{t.paymentType}</th>
                              <th className="px-3 py-2 text-right font-medium">{t.paymentAmount}</th>
                              <th className="px-3 py-2 text-right font-medium">{t.paymentActions}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {payments.map((payment) => {
                              const canMutate = isManualPaymentEntry(payment);

                              return (
                                <tr key={payment._id} className="border-t border-border/60 odd:bg-background even:bg-secondary/10">
                                  <td className="px-3 py-2">{formatDateTime(payment.paidAt || payment.createdAt, locale as Locale)}</td>
                                  <td className="px-3 py-2">{payment.method ? paymentMethodLabel(payment.method) : t.noData}</td>
                                  <td className="px-3 py-2">{paymentTypeLabel(payment.type)}</td>
                                  <td className="px-3 py-2 text-right font-medium"><PriceDisplay cents={payment.amount} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} /></td>
                                  <td className="px-3 py-2">
                                    <div className="flex justify-end gap-1.5">
                                      {canMutate ? (
                                        <>
                                          <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setEditingPayment(payment)}>
                                            <SquarePenIcon className="size-3.5" />
                                            {t.editPayment}
                                          </Button>
                                          <Button type="button" variant="outline" size="sm" className="h-8 text-destructive hover:text-destructive" onClick={() => setDeletingPayment(payment)}>
                                            <Trash2Icon className="size-3.5" />
                                            {t.deletePayment}
                                          </Button>
                                        </>
                                      ) : (
                                        <p className="text-xs text-muted-foreground">{t.stripeLocked}</p>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </section>
              )}

              {isDraft ? null : (
                <section className="rounded-xl border border-border/70 bg-card p-4 print:hidden">
                  <SendHistoryPanel docType="invoice" docId={invoice._id} />
                </section>
              )}

              {isDraft ? null : (
              <section className="print:hidden">
                <CollectionTab
                  layout="history"
                  invoiceId={invoice._id}
                  locale={locale as Locale}
                  invoiceStatus={invoice.status === 'draft' ? 'unpaid' : invoice.status}
                  clientName={invoice.clientSnapshot.fullName}
                  invoiceNumber={invoice.invoiceNumber}
                  dueDate={invoice.dueDate}
                  invoiceDate={invoice.date}
                  amountDue={remainingAmount}
                amountOriginal={invoice.totalIncludingTax}
                  companyName={company?.companyName ?? company?.ownerName ?? null}
                  reminderState={invoice.reminderState}
                  onInvoiceRefresh={loadData}
                />
              </section>
              )}
            </div>

            {invoice.notes ? (
              <section className="mt-4 mb-4 rounded-xl border border-border/70 bg-card p-4">
                <h2 className="mb-2 font-heading text-base font-semibold">{t.notes}</h2>
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">{invoice.notes}</p>
              </section>
            ) : null}

            <VehicleSnapshotCard vehicleId={invoice.vehicleId} snapshot={invoice.vehicleSnapshot} className="mb-4" />

            <CustomFieldValuesList entity="invoice" values={invoice.customFields} className="mb-4 rounded-xl border border-border/70 bg-card p-4" />
          </article>
        </section>
      ) : null}

      {invoice ? (
        <CreateTicketDialog
          open={ticketDialogOpen}
          onOpenChange={setTicketDialogOpen}
          locale={locale as Locale}
          prefill={{
            linkedType: 'invoice',
            linkedId: invoice._id,
            linkedLabel: `${displayInvoiceNumber}${invoice.clientSnapshot.fullName ? ` - ${invoice.clientSnapshot.fullName}` : ''}`,
            title: invoice.subject?.trim() || `${displayInvoiceNumber}${invoice.clientSnapshot.fullName ? ` - ${invoice.clientSnapshot.fullName}` : ''}`,
            type: 'accounting',
          }}
          onCreated={async (ticketId) => {
            if (ticketId) {
              router.push(`/tickets/${ticketId}`);
            }
            toast.success(t.ticketCreated);
          }}
        />
      ) : null}

      {invoice ? (
        <SendInvoiceModal
          // Client report 17 Dec 2026 (I8, browser re-test): a draft issued on this page gets its number; the e-mail's
          // subject and message are rebuilt with it (not « Facture Brouillon »).
          key={`${invoice.invoiceNumber}|${invoice.dueDate ?? ''}`}
          open={sendOpen}
          onOpenChange={setSendOpen}
          invoiceId={invoice._id}
          invoiceNumber={invoice.invoiceNumber}
          clientEmail={invoice.clientBillingEmail ?? invoice.clientSnapshot.email}
          clientName={invoice.clientSnapshot.fullName}
          clientAddressMissing={addressMissing}
          companyName={company?.companyName ?? company?.ownerName ?? null}
          locale={locale as 'en' | 'fr'}
          onSent={() => void loadData({ background: true })}
          dueDate={invoice.dueDate}
          alreadySent={sendState.sentBefore}
          noOnlinePayment={invoice.status === 'paid' || invoiceKind === 'credit_note'}
          statementNumber={invoiceKind === 'progress' ? invoice.billingSnapshot?.sequence ?? null : null}
        />
      ) : null}

      {invoice && manualPaymentOpen ? (
        <ManualPaymentModal
          open={manualPaymentOpen}
          onOpenChange={setManualPaymentOpen}
          loading={markingPaid}
          locale={locale as 'en' | 'fr'}
          totalAmount={invoice.totalIncludingTax}
          totalPaidAmount={totalPaidAmount}
          remainingAmount={remainingAmount}
          onConfirm={async (payload) => {
            await markAsPaidManually(payload);
          }}
        />
      ) : null}

      {invoice && editingPayment ? (
        <EditPaymentEntryModal
          open={Boolean(editingPayment)}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setEditingPayment(null);
            }
          }}
          loading={savingPaymentEdit}
          locale={locale as 'en' | 'fr'}
          amount={editingPayment.amount}
          method={editingPayment.method}
          paidAt={editingPayment.paidAt ?? editingPayment.createdAt}
          remainingBaseAmount={Math.max(0, remainingAmount + editingPayment.amount)}
          onConfirm={updatePaymentEntry}
        />
      ) : null}

      <ValidateInvoiceDialog
        open={issueOpen}
        onOpenChange={setIssueOpen}
        locale={locale as Locale}
        busy={issuing}
        addressMissing={addressMissing}
        andSend={sendAfterIssue}
        onConfirm={() => void issueCurrentInvoice()}
      />

      {invoice && creditOpen ? (
        <CreditNoteDialog
          invoiceId={invoice._id}
          invoiceNumber={invoice.invoiceNumber}
          locale={locale as Locale}
          onOpenChange={setCreditOpen}
          onIssued={() => { setCreditOpen(false); void loadData(); }}
        />
      ) : null}

      <AlertDialog
        open={invoiceDeleteDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!deletingInvoice) {
            setInvoiceDeleteDialogOpen(nextOpen);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.deleteInvoiceTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.deleteInvoiceDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button type="button" variant="outline" disabled={deletingInvoice}>{t.confirmDeleteCancel}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button type="button" variant="destructive" disabled={deletingInvoice} onClick={deleteInvoice}>
                {deletingInvoice ? t.deletingInvoice : t.deleteInvoiceAction}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(deletingPayment)} onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setDeletingPayment(null);
        }
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.confirmDeleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.confirmDeleteDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button type="button" variant="outline" disabled={deletingPaymentEntry}>{t.confirmDeleteCancel}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button type="button" variant="destructive" disabled={deletingPaymentEntry} onClick={deletePaymentEntry}>
                {t.confirmDeleteAction}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </CrmShell>
  );
}
