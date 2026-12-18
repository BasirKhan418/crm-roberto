'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';

import {
  AlertTriangleIcon,
  Building2Icon,
  ChevronDownIcon,
  ClipboardListIcon,
  EyeIcon,
  FilePlusIcon,
  FileTextIcon,
  MailIcon,
  PencilIcon,
  PhoneCallIcon,
  PlusIcon,
  ReceiptIcon,
  SendIcon,
  StickyNoteIcon,
  Trash2Icon,
  TrendingUpIcon,
  TruckIcon,
  UploadCloudIcon,
  UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import CrmShell from '@/components/crm-shell';
import ClientInvoicesPanel from '@/components/clients/client-invoices-panel';
import { ContactActivityList } from '@/components/contacts/ContactActivityList';
import { ContactProfileTabs, type ProfileTab } from '@/components/contacts/ContactProfileTabs';
import { ContactTimeline, TimelineCard, TimelineInteraction, TimelineNote, overviewTimeline, type TimelineEntry } from '@/components/contacts/ContactTimeline';
import { DeleteInteractionDialog, InteractionSheet, InteractionsPanel, type InteractionItem } from '@/components/contacts/interactions';
import { ProfileNotes, pendingNotesOf, type NoteItem } from '@/components/contacts/ProfileNotes';
import { RoleBadges } from '@/components/contacts/RoleBadges';
import { CustomFieldValuesList } from '@/components/custom-fields/CustomFieldValuesList';
import { FleetOverview } from '@/components/garage/FleetOverview';
import { PortalAccessPanel } from '@/components/garage/portal/PortalAccessPanel';
import { ClaimsList } from '@/components/garage/claims/ClaimsList';
import { WorkflowStepControl } from '@/components/workflows/WorkflowStepControl';
import AddClientModal from '@/components/modals/AddClientModal';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import SendQuoteModal from '@/components/quotes/SendQuoteModal';
import QuoteStatusSummary from '@/components/quotes/QuoteStatusSummary';
import { useLocale } from '@/components/providers/locale-provider';
import {
  formatInvoiceDisplayNumber,
  getActivityBadgeLabel,
  getActivityHeadline,
  resolveTranslatedError,
  translate,
} from '@/lib/i18n/messages';
import { PriceDisplay } from '@/components/ui/PriceDisplay';
import type { QuoteStatus } from '@/components/ui/StatusBadge';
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
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { hasStructuredAddress, formatStructuredAddress } from '@/lib/address';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { VehicleList } from '@/components/vehicles/VehicleList';
import { replaceQueryParam } from '@/hooks/business-query';
import { useActivityLabels } from '@/hooks/useActivityLabels';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useContactOverview } from '@/hooks/useContactOverview';
import { useTermFor } from '@/hooks/useTerm';
import { clientRolesOf, isSupplierSideOnly } from '@/lib/clients/roles';
import type { OverviewSection } from '@/lib/contacts/overview';
import { profileSections } from '@/lib/contacts/profile-tabs';
import { showsSiteWork, usesVehicles } from '@/lib/industry/modules';
import { canAccessCrmPath, hasModuleActionAccess, isNavPathHidden } from '@/lib/route-access';
import type { PermissionModuleKey } from '@/lib/permissions';
import { companyText } from '@/lib/i18n/company-text';
import { BUSINESS_TIME_ZONE } from '@/lib/business-center/format';
import { contactPersonName } from '@/lib/clients/attention';


interface ClientRecord {
  _id: string;
  clientType?: 'company' | 'individual';
  roles?: string[] | null;
  fullName: string;
  title?: string | null;
  // Client report 17 Dec 2026 (R24): job title and website.
  jobTitle?: string | null;
  website?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  addressDetails?: {
    streetNumber?: string | null;
    streetName?: string | null;
    postalCode?: string | null;
    city?: string | null;
    country?: string | null;
  } | null;
  companyName?: string | null;
  vatNumber?: string | null;
  rcsNumber?: string | null;
  businessAuthorizationNumber?: string | null;
  matriculeNumber?: string | null;
  bankName?: string | null;
  iban?: string | null;
  responsibleEmail?: string | null;
  billingEmail?: string | null;
  companyPhone?: string | null;
  privatePhone?: string | null;
  mobilePhone?: string | null;
  additionalDescription?: string | null;
  billingAddress?: string | null;
  customFields?: CustomFieldValues | null;
  workflowStep?: string | null;
}

/** The supplier record of the same company, when it is also bought from. */
interface LinkedSupplier {
  _id: string;
  contactName?: string | null;
  notes?: string | null;
}

interface ClientQuote {
  _id: string;
  quoteNumber: string;
  date: string;
  status: QuoteStatus;
  statusChangedAt?: string | null;
  convertedToInvoice?: boolean;
  invoiceId?: string | null;
  totalIncludingTax: number;
}

interface AttachmentItem {
  _id: string;
  fileName: string;
  fileUrl: string;
  fileType?: string | null;
  fileSize?: number | null;
  createdAt: string;
}

interface ActivityItem {
  _id: string;
  action: string;
  entityType: 'client' | 'supplier' | 'note' | 'product' | 'quote' | 'invoice' | 'reminder' | 'recurrence';
  entityName: string;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

interface DetailResponse {
  success: boolean;
  message?: string;
  data?: {
    client: ClientRecord;
    supplier?: LinkedSupplier | null;
    timeline: NoteItem[];
    interactions: InteractionItem[];
    attachments: AttachmentItem[];
    activities: ActivityItem[];
  };
  pagination?: { total: number };
}


function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isImageType(fileType: string | null | undefined): boolean {
  return Boolean(fileType && fileType.startsWith('image/'));
}


export default function ClientDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { locale } = useLocale();

  const t = companyText({
    en: {
      notFound: 'Client not found.',
      loadFailed: 'Failed to load client details',
      updateFailed: 'Failed to update client',
      updated: 'Client updated',
      deleteFailed: 'Failed to delete client',
      deleted: 'Client deleted',
      noteValidation: 'Title and description are required',
      noteAddFailed: 'Failed to add note',
      noteAdded: 'Note added',
      noteUpdateFailed: 'Failed to update note',
      noteUpdated: 'Note updated',
      profile: 'Profile',
      billing: 'Billing',
      createQuote: 'Create Quote',
      createInvoice: 'Create Invoice',
      addNote: 'Add Note',
      uploadFile: 'Upload File',
      edit: 'Edit',
      delete: 'Delete',
      cancel: 'Cancel',
      saving: 'Saving...',
      saveChanges: 'Save changes',
      deleteTitle: 'Delete client?',
      deleteDesc: 'This permanently deletes the client and its notes. A client with quotes, invoices, tenders or projects cannot be deleted.',
      deleting: 'Deleting...',
      deleteClient: 'Delete client',
      editClient: 'Edit Client',
      editClientDesc: 'Update core profile fields.',
      clientType: 'Client Type',
      companyType: 'Company',
      individualType: 'Individual',
      titleLabel: 'Title',
      firstName: 'First Name',
      lastName: 'Last Name',
      companyNameLabel: 'Company Name',
      vatNumber: 'VAT Number',
      rcsNumber: 'RCS Number',
      businessAuthorizationNumber: 'Business Authorization Number',
      matriculeNumber: 'Matricule Number',
      street: 'Street',
      streetNumber: 'Street Number',
      streetName: 'Street Name',
      postalCode: 'Postal Code',
      city: 'City',
      country: 'Country',
      bankName: 'Bank Name',
      iban: 'IBAN',
      responsibleEmail: 'Responsible Email',
      companyPhone: 'Company Phone',
      privatePhone: 'Private Phone',
      mobilePhone: 'Mobile Phone',
      jobTitle: 'Job title',
      contactPerson: 'Contact person',
      website: 'Website',
      additionalDescription: 'Additional Description',
      name: 'Name',
      email: 'Email',
      phone: 'Phone',
      address: 'Address',
      company: 'Company',
      vatTax: 'VAT / Tax ID',
      billingEmail: 'Billing Email',
      billingAddress: 'Billing Address',
      sameAsMain: 'Same as main',
      addNoteTitle: 'Add Note / Task',
      addNoteDesc: 'This note is automatically linked to this client.',
      title: 'Title',
      description: 'Description',
      followUpDate: 'Follow-up date',
      saveNote: 'Save note',
      editNote: 'Edit Note',
      editNoteDesc: 'Update this client note.',
      noTimeline: 'No activity yet. Create a quote, add a note, or log an interaction.',
      noAttachments: 'No attachments yet. Upload contracts, PDFs, or other files.',
      overdue: 'Overdue',
      totalRevenue: 'Revenue (accepted)',
      totalQuotes: 'Quotes',
      notesLabel: 'Notes',
      dropHere: 'Drop files here or click to browse',
      uploading: 'Uploading...',
      attachmentDeleteTitle: 'Delete file?',
      attachmentDeleteDesc: 'This will permanently remove this file.',
      attachmentDeleted: 'File deleted',
      attachmentDeleteFailed: 'Failed to delete file',
      attachmentUploadFailed: 'Failed to upload file',
      attachmentUploaded: 'File uploaded',
      download: 'Download',
      open: 'Open',
      view: 'View',
      send: 'Send',
      noQuotes: 'No quotes yet for this client.',
      noBillingDetails: 'No billing details set.',
      addBillingNow: 'Add now',
      quoteBadge: 'Quote',
    },
    fr: {
      notFound: 'Client introuvable.',
      loadFailed: 'Impossible de charger les d\u00e9tails du client',
      updateFailed: 'Impossible de mettre \u00e0 jour le client',
      updated: 'Client mis \u00e0 jour',
      deleteFailed: 'Impossible de supprimer le client',
      deleted: 'Client supprim\u00e9',
      noteValidation: 'Le titre et la description sont requis',
      noteAddFailed: "Impossible d'ajouter la note",
      noteAdded: 'Note ajout\u00e9e',
      noteUpdateFailed: 'Impossible de mettre \u00e0 jour la note',
      noteUpdated: 'Note mise \u00e0 jour',
      profile: 'Profil',
      billing: 'Facturation',
      createQuote: 'Cr\u00e9er un devis',
      createInvoice: 'Cr\u00e9er une facture',
      addNote: 'Ajouter une note',
      uploadFile: 'T\u00e9l\u00e9charger fichier',
      edit: 'Modifier',
      delete: 'Supprimer',
      cancel: 'Annuler',
      saving: 'Enregistrement...',
      saveChanges: 'Enregistrer',
      deleteTitle: 'Supprimer le client\u00a0?',
      deleteDesc: 'Cette action supprimera d\u00e9finitivement ce client et ses notes. Un client avec des devis, factures, appels d\u2019offres ou chantiers ne peut pas \u00eatre supprim\u00e9.',
      deleting: 'Suppression...',
      deleteClient: 'Supprimer le client',
      editClient: 'Modifier le client',
      editClientDesc: 'Mettez \u00e0 jour les champs principaux du profil.',
      clientType: 'Type de client',
      companyType: 'Entreprise',
      individualType: 'Particulier',
      titleLabel: 'Civilit\u00e9',
      firstName: 'Pr\u00e9nom',
      lastName: 'Nom',
      companyNameLabel: "Nom de l'entreprise",
      vatNumber: 'Num\u00e9ro TVA',
      rcsNumber: 'Num\u00e9ro RCS',
      businessAuthorizationNumber: 'Num\u00e9ro autorisation commerciale',
      matriculeNumber: 'Matricule',
      street: 'Rue',
      streetNumber: 'Numéro de rue',
      streetName: 'Nom de rue',
      postalCode: 'Code postal',
      city: 'Ville',
      country: 'Pays',
      bankName: 'Nom de la banque',
      iban: 'IBAN',
      responsibleEmail: 'E-mail responsable',
      companyPhone: 'T\u00e9l\u00e9phone entreprise',
      privatePhone: 'T\u00e9l\u00e9phone priv\u00e9',
      mobilePhone: 'T\u00e9l\u00e9phone mobile',
      jobTitle: 'Fonction / poste',
      contactPerson: 'Personne de contact',
      website: 'Site web',
      additionalDescription: 'Description compl\u00e9mentaire',
      name: 'Nom',
      email: 'E-mail',
      phone: 'T\u00e9l\u00e9phone',
      address: 'Adresse',
      company: 'Entreprise',
      vatTax: 'TVA / ID fiscal',
      billingEmail: 'E-mail de facturation',
      billingAddress: 'Adresse de facturation',
      sameAsMain: 'Identique au principal',
      addNoteTitle: 'Ajouter une note / t\u00e2che',
      addNoteDesc: 'Cette note est automatiquement li\u00e9e \u00e0 ce client.',
      title: 'Titre',
      description: 'Description',
      followUpDate: 'Date de suivi',
      saveNote: 'Enregistrer la note',
      editNote: 'Modifier la note',
      editNoteDesc: 'Mettez \u00e0 jour cette note.',
      noTimeline: 'Aucune activit\u00e9. Cr\u00e9ez un devis, ajoutez une note ou enregistrez une interaction.',
      noAttachments: 'Aucune pi\u00e8ce jointe. D\u00e9posez des contrats, PDF ou autres fichiers.',
      overdue: 'En retard',
      totalRevenue: 'Revenu (accept\u00e9)',
      totalQuotes: 'Devis',
      notesLabel: 'Notes',
      dropHere: 'D\u00e9posez les fichiers ici ou cliquez pour parcourir',
      uploading: 'T\u00e9l\u00e9chargement...',
      attachmentDeleteTitle: 'Supprimer le fichier\u00a0?',
      attachmentDeleteDesc: 'Cette action supprimera d\u00e9finitivement ce fichier.',
      attachmentDeleted: 'Fichier supprim\u00e9',
      attachmentDeleteFailed: 'Impossible de supprimer le fichier',
      attachmentUploadFailed: 'Impossible de t\u00e9l\u00e9charger le fichier',
      attachmentUploaded: 'Fichier t\u00e9l\u00e9charg\u00e9',
      download: 'T\u00e9l\u00e9charger',
      open: 'Ouvrir',
      view: 'Voir',
      send: 'Envoyer',
      noQuotes: 'Aucun devis pour ce client.',
      noBillingDetails: 'Aucun d\u00e9tail de facturation.',
      addBillingNow: 'Ajouter',
      quoteBadge: 'Devis',
    },
  }[locale], locale);


  const [clientId, setClientId] = useState('');
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [linkedSupplier, setLinkedSupplier] = useState<LinkedSupplier | null>(null);
  const [timeline, setTimeline] = useState<NoteItem[]>([]);
  const [notesTotal, setNotesTotal] = useState(0);
  const [quotes, setQuotes] = useState<ClientQuote[]>([]);
  const [interactions, setInteractions] = useState<InteractionItem[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isNoteOpen, setIsNoteOpen] = useState(false);
  const [isNoteEditOpen, setIsNoteEditOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isInteractionOpen, setIsInteractionOpen] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [isDeletingClient, setIsDeletingClient] = useState(false);
  const [blockedLinks, setBlockedLinks] = useState<Record<string, number> | null>(null);
  const [isNoteUpdating, setIsNoteUpdating] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const [deletingInteractionId, setDeletingInteractionId] = useState<string | null>(null);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<string | null>(null);
  const [sendTarget, setSendTarget] = useState<ClientQuote | null>(null);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [activeTab, setActiveTab] = useState('timeline');
  // Garage sector: the customer's vehicles tab.
  const { user: authUser } = useAuthMe();
  const vehiclesOn = usesVehicles(authUser);
  const allowed = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit') => hasModuleActionAccess({ role: authUser?.role, modulePermissions: authUser?.modulePermissions, moduleKey, action });
  const canEditVehicles = allowed('clients', 'edit');
  const claimsOn = vehiclesOn && canAccessCrmPath('/claims', authUser?.role, authUser?.modulePermissions, authUser?.featureFlags);
  const canCreateClaims = allowed('projects', 'create');
  const canViewQuotes = allowed('quotes', 'view');
  // 360° profile: everything linked to this contact, with what its roles, the trade and the permissions call for.
  const { overview, error: overviewError, mutate: reloadOverview } = useContactOverview('clients', clientId || null);
  const activityLabels = useActivityLabels(authUser?.terminology);
  const { termLabel } = useTermFor(authUser?.terminology);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [noteForm, setNoteForm] = useState({ title: '', description: '', followUpDate: '' });
  const [editNoteForm, setEditNoteForm] = useState({ title: '', description: '', followUpDate: '' });
  // ─── Data loading ─────────────────────────────────────────────────────────────

  useEffect(() => {
    params.then((resolved) => {
      setClientId(resolved.id);
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab) setActiveTab(tab);
    });
  }, [params]);

  /** The tab is kept in the address: a reload or the browser's back button returns to it. */
  const openTab = useCallback((tab: string) => {
    setActiveTab(tab);
    replaceQueryParam('tab', tab === 'timeline' ? null : tab);
  }, []);

  const loadDetails = useCallback(async () => {
    if (!clientId) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/clients/${clientId}?limit=100`, { cache: 'no-store' });
      const data = (await response.json()) as DetailResponse;
      if (!response.ok || !data.success || !data.data) {
        throw new Error(localizeServerMessage(data.message || t.loadFailed));
      }
      const {
        client: c,
        supplier = null,
        timeline: tl,
        interactions: ints,
        attachments: atts,
        activities: activityItems = [],
      } = data.data;
      setClient(c);
      setLinkedSupplier(supplier);
      setTimeline(tl);
      setNotesTotal(data.pagination?.total ?? tl.length);
      setInteractions(ints);
      setAttachments(atts);
      setActivities(activityItems);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.loadFailed);
      setClient(null);
      setActivities([]);
    } finally {
      setLoading(false);
    }
  }, [clientId, t.loadFailed]);

  const loadQuotes = useCallback(async () => {
    if (!clientId || !canViewQuotes) return;
    setQuotesLoading(true);
    try {
      const res = await fetch(`/api/quotes?contactId=${clientId}&limit=100`, { cache: 'no-store' });
      const data = (await res.json()) as { success?: boolean; data?: ClientQuote[] };
      setQuotes(data.data ?? []);
    } catch {
      setQuotes([]);
    } finally {
      setQuotesLoading(false);
    }
  }, [canViewQuotes, clientId]);

  const refreshAttachments = useCallback(async () => {
    if (!clientId) return;
    try {
      const res = await fetch(`/api/clients/${clientId}/attachments`, { cache: 'no-store' });
      const data = (await res.json()) as { success: boolean; data?: AttachmentItem[] };
      if (data.success) setAttachments(data.data ?? []);
    } catch { /* silent background refresh */ }
  }, [clientId]);

  useEffect(() => { loadDetails(); }, [loadDetails]);
  useEffect(() => { loadQuotes(); }, [loadQuotes]);


  const totalRevenue = useMemo(
    () => quotes.reduce((sum, q) => (q.status === 'accepted' ? sum + q.totalIncludingTax : sum), 0),
    [quotes],
  );

  const today = useMemo(() => new Date(), []);

  const overdueNotes = useMemo(() => pendingNotesOf(timeline, today).overdue, [timeline, today]);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: BUSINESS_TIME_ZONE }),
    [locale],
  );

  const roles = clientRolesOf(client?.roles);
  // Only bought from (supplier, subcontractor): no quote, invoice or vehicle of its own is expected.
  const onlyBoughtFrom = isSupplierSideOnly(roles);
  const sections = profileSections({ overview, roles, siteWork: showsSiteWork(authUser), isHidden: (url) => isNavPathHidden(url, authUser?.hiddenModules) });

  // Client report B7: what still points to this contact (from the 360° overview, or the server's refusal).
  const linkedRows = (() => {
    const fromServer = blockedLinks;
    const count = (section: 'quotes' | 'invoices' | 'tenders' | 'projects', server: number | undefined) => Math.max(overview?.[section]?.total ?? 0, server ?? 0);
    const fr = locale === 'fr';
    const rows = [
      { key: 'quotes', label: fr ? 'devis' : 'quotes', count: count('quotes', fromServer?.quotes) },
      { key: 'invoices', label: fr ? 'factures' : 'invoices', count: count('invoices', fromServer?.invoices) },
      { key: 'tenders', label: fr ? "appels d'offres" : 'tenders', count: count('tenders', fromServer?.tenders) },
      { key: 'projects', label: fr ? 'chantiers / projets' : 'projects', count: count('projects', fromServer?.projects) },
      { key: 'vehicles', label: fr ? 'véhicules' : 'vehicles', count: fromServer?.vehicles ?? 0 },
      { key: 'claims', label: fr ? 'sinistres' : 'claims', count: fromServer?.claims ?? 0 },
    ];
    return rows.filter((row) => row.count > 0);
  })();
  const deleteBlocked = linkedRows.length > 0;

  async function removeClient() {
    if (!client) return;
    setIsDeletingClient(true);
    try {
      const res = await fetch(`/api/clients/${client._id}`, { method: 'DELETE' });
      const data = (await res.json()) as { success: boolean; message?: string; code?: string; linked?: Record<string, number> };
      if (data.code === 'client_has_linked_records' && data.linked) {
        setBlockedLinks(data.linked);
        setIsDeletingClient(false);
        return;
      }
      if (!res.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.deleteFailed));
      toast.success(t.deleted);
      router.push('/clients');
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.deleteFailed));
    } finally {
      setIsDeletingClient(false);
      setIsDeleteConfirmOpen(false);
    }
  }

  async function addNote() {
    if (!client) return;
    if (!noteForm.title.trim() || !noteForm.description.trim()) { toast.error(t.noteValidation); return; }
    setIsSaving(true);
    try {
      const res = await fetch(`/api/clients/${client._id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: noteForm.title, description: noteForm.description, followUpDate: noteForm.followUpDate || null }),
      });
      const data = (await res.json()) as { success: boolean; message?: string };
      if (!res.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.noteAddFailed));
      toast.success(t.noteAdded);
      setIsNoteOpen(false);
      setNoteForm({ title: '', description: '', followUpDate: '' });
      await loadDetails();
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.noteAddFailed));
    } finally {
      setIsSaving(false);
    }
  }

  function openNoteEdit(note: NoteItem) {
    setEditingNoteId(note._id);
    setEditNoteForm({ title: note.title, description: note.description, followUpDate: note.followUpDate ? String(note.followUpDate).slice(0, 10) : '' });
    setIsNoteEditOpen(true);
  }

  async function updateNote() {
    if (!editingNoteId) return;
    if (!editNoteForm.title.trim() || !editNoteForm.description.trim()) { toast.error(t.noteValidation); return; }
    setIsNoteUpdating(true);
    try {
      const res = await fetch(`/api/notes/${editingNoteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: editNoteForm.title, description: editNoteForm.description, followUpDate: editNoteForm.followUpDate || null }),
      });
      const data = (await res.json()) as { success: boolean; message?: string };
      if (!res.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.noteUpdateFailed));
      toast.success(t.noteUpdated);
      setIsNoteEditOpen(false);
      setEditingNoteId(null);
      await loadDetails();
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.noteUpdateFailed));
    } finally {
      setIsNoteUpdating(false);
    }
  }

  async function confirmDeleteAttachment() {
    if (!deletingAttachmentId) return;
    try {
      const res = await fetch(`/api/clients/${clientId}/attachments/${deletingAttachmentId}`, { method: 'DELETE' });
      const data = (await res.json()) as { success: boolean; message?: string };
      if (!res.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.attachmentDeleteFailed));
      toast.success(t.attachmentDeleted);
      await loadDetails();
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.attachmentDeleteFailed));
    } finally {
      setDeletingAttachmentId(null);
    }
  }

  async function uploadFile(file: File) {
    setIsUploading(true);
    try {
      const presignRes = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, fileType: file.type, fileSize: file.size, folder: `clients/${clientId}` }),
      });
      const presignData = (await presignRes.json()) as { success: boolean; uploadUrl?: string; fileUrl?: string; key?: string; message?: string };
      if (!presignRes.ok || !presignData.success || !presignData.uploadUrl || !presignData.fileUrl) throw new Error(localizeServerMessage(presignData.message || t.attachmentUploadFailed));

      const uploadRes = await fetch(presignData.uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
      if (!uploadRes.ok) throw new Error(t.attachmentUploadFailed);

      const saveRes = await fetch(`/api/clients/${clientId}/attachments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName: file.name, fileUrl: presignData.fileUrl, fileType: file.type, fileSize: file.size, s3Key: presignData.key }),
      });
      const saveData = (await saveRes.json()) as { success: boolean; message?: string };
      if (!saveRes.ok || !saveData.success) throw new Error(localizeServerMessage(saveData.message || t.attachmentUploadFailed));

      toast.success(t.attachmentUploaded);
      openTab('documents');
      await refreshAttachments();
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.attachmentUploadFailed));
    } finally {
      setIsUploading(false);
    }
  }

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void uploadFile(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void uploadFile(file);
  }

  const timelineEntries: TimelineEntry[] = [
    ...timeline.map((note) => ({ key: `note-${note._id}`, date: new Date(note.createdAt), node: <TimelineNote note={note} dateFormatter={dateFormatter} onEdit={() => openNoteEdit(note)} /> })),
    ...interactions.map((interaction) => ({
      key: `interaction-${interaction._id}`,
      date: new Date(interaction.date),
      node: <TimelineInteraction interaction={interaction} dateFormatter={dateFormatter} onDelete={() => setDeletingInteractionId(interaction._id)} />,
    })),
    ...quotes.map((quote) => ({
      key: `quote-${quote._id}`,
      date: new Date(quote.date),
      node: <TimelineQuote quote={quote} locale={locale} dateFormatter={dateFormatter} onSend={() => setSendTarget(quote)} quoteBadge={t.quoteBadge} />,
    })),
    ...activities
      .filter((activity) => activity.action !== 'quote_created')
      .map((activity) => ({
        key: `activity-${activity._id}`,
        date: new Date(activity.createdAt),
        node: <TimelineActivity activity={activity} locale={locale} dateFormatter={dateFormatter} viewLabel={t.view} />,
      })),
    ...overviewTimeline(
      overview,
      sections.filter((section) => section !== 'quotes'),
      activityLabels.singular,
      // An invoice already told by the activity log is not listed twice.
      (section, row) => section === 'invoices' && activities.some((activity) => activity.action === 'invoice_created' && activity.entityId === row._id)
    ),
  ];

  const quotesPanel = (
    <>
      {quotesLoading ? (
        <div className="space-y-3">{[1,2,3].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
      ) : quotes.length === 0 ? (
        <EmptyState message={t.noQuotes} />
      ) : (
        <div className="space-y-3">
          {[...quotes]
            .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
            .map((q) => {
              const bg =
                q.status === 'accepted' ? 'bg-green-50/70 dark:bg-green-950/15' :
                q.status === 'refused' || q.status === 'rejected' ? 'bg-red-50/70 dark:bg-red-950/15' :
                q.status === 'sent' ? 'bg-blue-50/70 dark:bg-blue-950/15' :
                '';
              return (
                <article key={q._id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 p-4 shadow-sm ${bg}`}>
                  <div>
                    <p className="text-sm font-semibold">{q.quoteNumber}</p>
                    <p className="text-xs text-muted-foreground">{dateFormatter.format(new Date(q.date))}</p>
                  </div>
                  <QuoteStatusSummary status={q.status} statusChangedAt={q.statusChangedAt} locale={locale as 'en' | 'fr'} />
                  <PriceDisplay cents={q.totalIncludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="text-sm font-semibold" />
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/quotes/${q._id}`}><EyeIcon className="size-3.5" />{t.view}</Link>
                    </Button>
                    {q.status === 'draft' ? (
                      <Button size="sm" onClick={() => setSendTarget(q)}><SendIcon className="size-3.5" />{t.send}</Button>
                    ) : null}
                  </div>
                </article>
              );
            })}
        </div>
      )}
    </>
  );

  const documentsPanel = (
    <div className="space-y-4">
      <div
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 transition-colors ${
          isDragging ? 'border-primary bg-primary/5' : 'border-border/60 hover:border-primary/50 hover:bg-secondary/40'
        }`}
      >
        <UploadCloudIcon className={`size-8 ${isUploading ? 'animate-pulse text-primary' : 'text-muted-foreground/60'}`} />
        <p className="text-sm text-muted-foreground">{isUploading ? t.uploading : t.dropHere}</p>
        <input ref={fileInputRef} type="file" className="hidden" onChange={handleFileSelect} disabled={isUploading} />
      </div>

      {attachments.length === 0 ? (
        <EmptyState message={t.noAttachments} />
      ) : (
        <div className="space-y-2">
          {attachments.map((att) => (
            <AttachmentRow key={att._id} attachment={att} dateFormatter={dateFormatter} onDelete={() => setDeletingAttachmentId(att._id)} downloadLabel={t.download} openLabel={t.open} />
          ))}
        </div>
      )}
      {overview?.documents && sections.includes('documents') && overview.documents.total > 0 ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-muted-foreground">{translate(locale, 'contacts.linkedDocuments')}</h3>
          <ContactActivityList section="documents" list={overview.documents} />
        </div>
      ) : null}
    </div>
  );

  const sectionContent = (section: OverviewSection) => {
    if (section === 'quotes') return quotesPanel;
    if (section === 'invoices') return <ClientInvoicesPanel clientId={clientId} />;
    const newProject =
      section === 'projects' && !onlyBoughtFrom && allowed('projects', 'create') ? (
        <Button size="sm" variant="outline" asChild>
          <Link href={`/projects?new=1&clientId=${clientId}`}><PlusIcon className="size-3.5" />{termLabel(translate(locale, 'projects.ui.newProject'), 'project')}</Link>
        </Button>
      ) : null;
    return <ContactActivityList section={section} list={overview![section]!} action={newProject} />;
  };

  const tabs: ProfileTab[] = [
    { value: 'timeline', label: translate(locale, 'contacts.sections.timeline'), content: <ContactTimeline entries={timelineEntries} empty={t.noTimeline} /> },
    {
      value: 'notes',
      label: translate(locale, 'contacts.sections.notes'),
      count: notesTotal,
      content: <ProfileNotes notes={timeline} total={notesTotal} dateFormatter={dateFormatter} onAdd={() => setIsNoteOpen(true)} onEdit={openNoteEdit} />,
    },
    {
      value: 'interactions',
      label: translate(locale, 'contacts.sections.interactions'),
      count: interactions.length,
      content: <InteractionsPanel interactions={interactions} dateFormatter={dateFormatter} onAdd={() => setIsInteractionOpen(true)} onDelete={setDeletingInteractionId} />,
    },
    ...sections
      .filter((section) => section !== 'documents')
      .map((section) => ({ value: section, label: activityLabels.plural(section), count: overview?.[section]?.total, content: sectionContent(section) })),
    ...(vehiclesOn && !onlyBoughtFrom
      ? [{ value: 'vehicles', label: translate(locale, 'vehicles.entityNamePlural'), content: <VehicleList contactId={clientId} canCreate={canEditVehicles} /> }]
      : []),
    // Garage sector (§16): the fleet of a company customer (vehicles, drivers, maintenance, costs, agreement).
    ...(vehiclesOn && !onlyBoughtFrom && client?.clientType !== 'individual' && !roles.includes('insurer') && !roles.includes('automotive_expert')
      ? [{ value: 'fleet', label: translate(locale, 'garage.fleet.title'), content: <FleetOverview clientId={clientId} canEdit={canEditVehicles} /> }]
      : []),
    // Garage sector (§18): links to the customer portal (vehicles, repairs, quotes, additional work, invoices).
    ...(vehiclesOn && !onlyBoughtFrom && !roles.includes('insurer') && !roles.includes('automotive_expert')
      ? [{ value: 'portal', label: translate(locale, 'garage.portal.title'), content: <PortalAccessPanel target={{ kind: 'customer', clientId }} canEdit={canEditVehicles} /> }]
      : []),
    // Garage sector (§9): claims where this contact is the customer, the insurer or the expert.
    ...(claimsOn && !onlyBoughtFrom
      ? [
          {
            value: 'claims',
            label: translate(locale, 'garage.claims.title'),
            content: (
              <ClaimsList
                scope={{ contactId: clientId }}
                canCreate={canCreateClaims}
                createDefaults={roles.includes('insurer') || roles.includes('automotive_expert') ? undefined : { clientId }}
              />
            ),
          },
        ]
      : []),
    { value: 'documents', label: translate(locale, 'contacts.sections.documents'), count: attachments.length + (sections.includes('documents') ? (overview?.documents?.total ?? 0) : 0), content: documentsPanel },
  ];
  const showQuoteStats = canViewQuotes && !onlyBoughtFrom;

  // ─── Render ──────────────────────────────────────────────────────────────────

  return (
    <>
      <CrmShell title={translate(locale, 'contacts.title')}>
        {error ? <ErrorMessage message={error} /> : null}

        {loading ? (
          <div className="space-y-4">
            <Skeleton className="h-14 w-full" />
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_1fr]">
              <div className="space-y-4">
                <Skeleton className="h-64 w-full" />
                <Skeleton className="h-32 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
              <Skeleton className="h-125 w-full" />
            </div>
          </div>
        ) : !client ? (
          <EmptyState message={t.notFound} />
        ) : (
          <div className="space-y-4">

            {/* ── Hero / Quick Action Bar ───────────────────────────────── */}
            <div className={`overflow-hidden rounded-xl border border-border/60 shadow-sm ${
              client.clientType === 'individual'
                ? 'bg-linear-to-br from-emerald-50 via-card to-card dark:from-emerald-950/25 dark:via-card dark:to-card'
                : 'bg-linear-to-br from-indigo-50 via-card to-card dark:from-indigo-950/25 dark:via-card dark:to-card'
            }`}>
              <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-center sm:justify-between">
                {/* Identity */}
                <div className="flex min-w-0 items-center gap-4">
                  <div className={`flex size-14 shrink-0 items-center justify-center rounded-2xl text-xl font-bold text-white shadow-md ${client.clientType === 'individual' ? 'bg-emerald-500' : 'bg-indigo-500'}`}>
                    {client.fullName.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-xl font-bold text-foreground">{client.fullName}</h1>
                      {/* Client type badge */}
                      <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        client.clientType === 'individual'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                          : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
                      }`}>
                        {client.clientType === 'individual'
                          ? <><UserIcon className="size-2.5" />{t.individualType}</>
                          : <><Building2Icon className="size-2.5" />{t.companyType}</>}
                      </span>
                    </div>
                    <RoleBadges roles={roles} className="mt-1" />
                    {client.companyName && client.companyName !== client.fullName ? <p className="text-sm text-muted-foreground">{client.companyName}</p> : null}
                    {(client.responsibleEmail || client.email) ? (
                      <p className="mt-0.5 text-xs text-muted-foreground/70">{client.responsibleEmail || client.email}</p>
                    ) : null}
                    <WorkflowStepControl
                      entity="client"
                      recordId={clientId}
                      workflowStep={client.workflowStep}
                      locale={locale}
                      onChanged={loadDetails}
                      className="mt-2 w-fit max-w-full"
                    />
                  </div>
                </div>
                {/* Action buttons – horizontally scrollable on small screens */}
                <div data-tour-client-actions className="-mx-5 flex items-center gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:px-0 sm:pb-0">
                  {!onlyBoughtFrom && allowed('quotes', 'create') ? (
                    <Button size="sm" asChild className="shrink-0">
                      <Link href={`/quotes/new?clientId=${clientId}`}>
                        <FilePlusIcon className="size-3.5" />{t.createQuote}
                      </Link>
                    </Button>
                  ) : null}
                  {!onlyBoughtFrom && allowed('invoices', 'create') ? (
                    <Button size="sm" variant="outline" asChild className="shrink-0">
                      <Link href={`/invoices/new?clientId=${clientId}`}>
                        <ReceiptIcon className="size-3.5" />{t.createInvoice}
                      </Link>
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" onClick={() => setIsNoteOpen(true)} className="shrink-0">
                    <StickyNoteIcon className="size-3.5" />{t.addNote}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setIsInteractionOpen(true)} className="shrink-0">
                    <PhoneCallIcon className="size-3.5" />{translate(locale, 'contacts.interactionForm.add')}
                  </Button>
                </div>
              </div>
            </div>

            {/* ── Overdue tasks alert ───────────────────────────────────── */}
            {overdueNotes.length > 0 ? (
              <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 dark:border-red-900/40 dark:bg-red-950/20">
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-red-500" />
                <p className="text-sm">
                  <span className="font-semibold text-red-700 dark:text-red-400">{overdueNotes.length} {t.overdue}</span>
                  <span className="ml-1 text-red-600/80 dark:text-red-400/70">
                    — {overdueNotes.slice(0, 2).map((n) => n.title).join(', ')}
                    {overdueNotes.length > 2 ? ` +${overdueNotes.length - 2}` : ''}
                  </span>
                </p>
              </div>
            ) : null}

            {/* ── Content grid ─────────────────────────────────────────── */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[300px_1fr]">

              {/* ── Details: folded on a phone, so that the activities come first ─── */}
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full justify-between xl:hidden"
                aria-expanded={showDetails}
                aria-controls="contact-details"
                onClick={() => setShowDetails((open) => !open)}
                data-testid="contact-details-toggle"
              >
                {translate(locale, 'contacts.details')}
                <ChevronDownIcon className={`size-4 transition-transform ${showDetails ? 'rotate-180' : ''}`} />
              </Button>
              <div id="contact-details" className={`space-y-4 ${showDetails ? '' : 'max-xl:hidden'}`}>

                {/* Profile */}
                <Card data-tour-client-profile-card>
                  <CardHeader className="border-b pb-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="text-base">{t.profile}</CardTitle>
                        <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          client.clientType === 'individual'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300'
                        }`}>
                          {client.clientType === 'individual'
                            ? <><UserIcon className="size-2.5" />{t.individualType}</>
                            : <><Building2Icon className="size-2.5" />{t.companyType}</>}
                        </span>
                      </div>
                      <div className="flex gap-1.5">
                        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setIsEditOpen(true)}>
                          <PencilIcon className="size-3" />{t.edit}
                        </Button>
                        <Button variant="destructive" size="sm" className="h-7 px-2 text-xs" onClick={() => setIsDeleteConfirmOpen(true)}>
                          <Trash2Icon className="size-3" />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="pt-2 text-sm">
                    {client.clientType === 'individual' ? (
                      <>
                        <InfoRow label={t.titleLabel} value={client.title} />
                        <InfoRow label={t.firstName} value={client.firstName} />
                        <InfoRow label={t.lastName} value={client.lastName} />
                        <InfoRow label={t.responsibleEmail} value={client.responsibleEmail || client.email} />
                        <InfoRow label={t.privatePhone} value={client.privatePhone || client.phone} />
                        <InfoRow label={t.mobilePhone} value={client.mobilePhone} />
                      </>
                    ) : (
                      <>
                        <InfoRow label={t.companyNameLabel} value={client.companyName} />
                        <InfoRow label={t.vatNumber} value={client.vatNumber} />
                        <InfoRow label={t.rcsNumber} value={client.rcsNumber} />
                        {/* Garage report 18 Dec 2026 (FG1): the company's contact person. */}
                        {client.firstName || client.lastName ? (
                          <InfoRow label={t.contactPerson} value={contactPersonName(client, locale === 'en' ? 'en' : 'fr')} />
                        ) : null}
                        <InfoRow label={t.responsibleEmail} value={client.responsibleEmail || client.email} />
                        <InfoRow label={t.companyPhone} value={client.companyPhone || client.phone} />
                        <InfoRow label={t.mobilePhone} value={client.mobilePhone} />
                      </>
                    )}
                    {/* Client report 17 Dec 2026 (R24): job title and website, shown when filled. */}
                    {client.jobTitle ? <InfoRow label={t.jobTitle} value={client.jobTitle} /> : null}
                    {client.website ? <InfoRow label={t.website} value={client.website} href={websiteHref(client.website)} /> : null}
                    {hasStructuredAddress(client.addressDetails)
                      ? <InfoRow label={t.address} value={formatStructuredAddress(client.addressDetails)} multiline />
                      : client.address
                      ? <InfoRow label={t.address} value={client.address} multiline />
                      : null}
                    <CustomFieldValuesList entity="client" values={client.customFields} className="mt-3 border-t pt-3" />
                  </CardContent>
                </Card>

                {/* Billing */}
                <Card data-tour-client-billing-card>
                  <CardHeader className="border-b pb-3">
                    <CardTitle className="text-base">{t.billing}</CardTitle>
                  </CardHeader>
                  <CardContent className="pt-2 text-sm">
                    <InfoRow label={t.billingEmail} value={client.billingEmail} />
                    <InfoRow label={t.billingAddress} value={client.billingAddress} />
                    {!client.billingEmail && !client.billingAddress ? (
                      <p className="text-xs italic text-muted-foreground/60">
                        {t.noBillingDetails}{' '}
                        <button type="button" className="text-primary hover:underline" onClick={() => setIsEditOpen(true)}>{t.addBillingNow}</button>
                      </p>
                    ) : null}
                  </CardContent>
                </Card>

                {/* Supplier record of the same company */}
                {linkedSupplier ? (
                  <Card data-testid="linked-supplier">
                    <CardHeader className="border-b pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <CardTitle className="text-base">{translate(locale, 'contacts.supplierRecord')}</CardTitle>
                        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" asChild>
                          <Link href={`/suppliers/${linkedSupplier._id}`}><TruckIcon className="size-3" />{t.open}</Link>
                        </Button>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-1 pt-2 text-sm">
                      <p className="text-xs text-muted-foreground">{translate(locale, 'contacts.supplierRecordHint')}</p>
                      {linkedSupplier.contactName ? <p>{linkedSupplier.contactName}</p> : null}
                      {linkedSupplier.notes ? <p className="line-clamp-4 whitespace-pre-line text-muted-foreground">{linkedSupplier.notes}</p> : null}
                    </CardContent>
                  </Card>
                ) : null}

                {/* Stats */}
                <div className={`grid gap-2 ${showQuoteStats ? 'grid-cols-3' : 'grid-cols-1'}`}>
                  {showQuoteStats ? (
                    <>
                      <div className="flex flex-col items-center gap-1 rounded-xl border border-border/40 bg-primary/5 p-3 text-center dark:bg-primary/10">
                        <FileTextIcon className="size-5 text-primary/70" />
                        <p className="text-[11px] text-muted-foreground">{t.totalQuotes}</p>
                        <p className="text-base font-bold">{quotes.length}</p>
                      </div>
                      <div className="flex flex-col items-center gap-1 rounded-xl border border-emerald-200/60 bg-emerald-50/60 p-3 text-center dark:border-emerald-900/30 dark:bg-emerald-950/20">
                        <TrendingUpIcon className="size-5 text-emerald-500" />
                        <p className="text-[11px] text-muted-foreground">{t.totalRevenue}</p>
                        <PriceDisplay cents={totalRevenue} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="text-sm font-bold text-emerald-700 dark:text-emerald-400" />
                      </div>
                    </>
                  ) : null}
                  <div className="flex flex-col items-center gap-1 rounded-xl border border-amber-200/60 bg-amber-50/60 p-3 text-center dark:border-amber-900/30 dark:bg-amber-950/20">
                    <ClipboardListIcon className="size-5 text-amber-500" />
                    <p className="text-[11px] text-muted-foreground">{t.notesLabel}</p>
                    <p className="text-base font-bold">{notesTotal}</p>
                  </div>
                </div>
              </div>

              {/* ── Activities ───────────────────────────────────────────── */}
              <div className="min-w-0 space-y-4">
                {overviewError ? (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                    {translate(locale, 'contacts.loadFailed')}
                    <Button size="sm" variant="outline" onClick={() => void reloadOverview()}>{translate(locale, 'contacts.retry')}</Button>
                  </div>
                ) : null}
                <ContactProfileTabs tabs={tabs} active={activeTab} onChange={openTab} data-tour-client-tabs />
              </div>
            </div>
          </div>
        )}
      </CrmShell>

      {isEditOpen && client ? (
        <AddClientModal
          mode="edit"
          clientId={client._id}
          initialData={{
            clientType: client.clientType,
            roles: client.roles ?? null,
            title: client.title,
            firstName: client.firstName,
            lastName: client.lastName,
            companyName: client.companyName,
            vatNumber: client.vatNumber,
            rcsNumber: client.rcsNumber,
            businessAuthorizationNumber: client.businessAuthorizationNumber,
            matriculeNumber: client.matriculeNumber,
            bankName: client.bankName,
            iban: client.iban,
            responsibleEmail: client.responsibleEmail,
            billingEmail: client.billingEmail,
            companyPhone: client.companyPhone,
            privatePhone: client.privatePhone,
            mobilePhone: client.mobilePhone,
            jobTitle: client.jobTitle,
            website: client.website,
            additionalDescription: client.additionalDescription,
            billingAddress: client.billingAddress,
            addressDetails: client.addressDetails,
            customFields: client.customFields ?? null,
          }}
          onClose={() => setIsEditOpen(false)}
          onUpdated={(updatedClient) => {
            setClient(updatedClient as ClientRecord);
          }}
          onSuccess={async () => {
            setIsEditOpen(false);
            await loadDetails();
          }}
        />
      ) : null}

      {/* ── Add Note Sheet ───────────────────────────────────────────────── */}
      <Sheet open={isNoteOpen} onOpenChange={setIsNoteOpen}>
        <SheetContent side="right" className="w-full sm:max-w-lg data-[side=right]:sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{t.addNoteTitle}</SheetTitle>
            <SheetDescription>{t.addNoteDesc}</SheetDescription>
          </SheetHeader>
          <div className="relative flex-1 overflow-y-auto px-4 pb-4">
            <div className="space-y-3">
              <div className="space-y-1.5"><Label>{t.title}</Label><Input value={noteForm.title} onChange={(e) => setNoteForm((p) => ({ ...p, title: e.target.value }))} /></div>
              <div className="space-y-1.5">
                <Label>{t.description}</Label>
                <textarea className="min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" value={noteForm.description} onChange={(e) => setNoteForm((p) => ({ ...p, description: e.target.value }))} />
              </div>
              <div className="space-y-1.5"><Label>{t.followUpDate}</Label><Input type="date" value={noteForm.followUpDate} onChange={(e) => setNoteForm((p) => ({ ...p, followUpDate: e.target.value }))} /></div>
            </div>
          </div>
          <SheetFooter>
            <Button variant="outline" onClick={() => setIsNoteOpen(false)}>{t.cancel}</Button>
            <Button onClick={addNote} disabled={isSaving}>{isSaving ? t.saving : t.saveNote}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* ── Edit Note Sheet ──────────────────────────────────────────────── */}
      <Sheet open={isNoteEditOpen} onOpenChange={(open) => { setIsNoteEditOpen(open); if (!open) setEditingNoteId(null); }}>
        <SheetContent side="right" className="w-full sm:max-w-lg data-[side=right]:sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{t.editNote}</SheetTitle>
            <SheetDescription>{t.editNoteDesc}</SheetDescription>
          </SheetHeader>
          <div className="relative flex-1 overflow-y-auto px-4 pb-4">
            <div className="space-y-3">
              <div className="space-y-1.5"><Label>{t.title}</Label><Input value={editNoteForm.title} onChange={(e) => setEditNoteForm((p) => ({ ...p, title: e.target.value }))} /></div>
              <div className="space-y-1.5">
                <Label>{t.description}</Label>
                <textarea className="min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" value={editNoteForm.description} onChange={(e) => setEditNoteForm((p) => ({ ...p, description: e.target.value }))} />
              </div>
              <div className="space-y-1.5"><Label>{t.followUpDate}</Label><Input type="date" value={editNoteForm.followUpDate} onChange={(e) => setEditNoteForm((p) => ({ ...p, followUpDate: e.target.value }))} /></div>
            </div>
          </div>
          <SheetFooter>
            <Button variant="outline" onClick={() => setIsNoteEditOpen(false)}>{t.cancel}</Button>
            <Button onClick={updateNote} disabled={isNoteUpdating}>{isNoteUpdating ? t.saving : t.saveChanges}</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {clientId ? (
        <>
          <InteractionSheet endpoint={`/api/clients/${clientId}/interactions`} open={isInteractionOpen} onOpenChange={setIsInteractionOpen} onSaved={loadDetails} />
          <DeleteInteractionDialog endpoint={`/api/clients/${clientId}/interactions`} interactionId={deletingInteractionId} onClose={() => setDeletingInteractionId(null)} onDeleted={loadDetails} />
        </>
      ) : null}

      {/* ── Delete Client ────────────────────────────────────────────────── */}
      <AlertDialog open={isDeleteConfirmOpen} onOpenChange={setIsDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteBlocked ? (locale === 'fr' ? 'Impossible de supprimer ce contact' : 'This contact cannot be deleted') : t.deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteBlocked
                ? locale === 'fr'
                  ? 'Ce contact est utilisé par les éléments ci-dessous. Les supprimer laisserait des documents sans client.'
                  : 'This contact is used by the records below. Deleting it would leave documents without a client.'
                : t.deleteDesc}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteBlocked ? (
            <ul className="list-disc space-y-0.5 pl-5 text-sm" data-testid="client-delete-linked">
              {linkedRows.map((row) => (
                <li key={row.key}>
                  <span className="font-semibold tabular-nums">{row.count}</span> {row.label}
                </li>
              ))}
            </ul>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel asChild><Button variant="outline">{deleteBlocked ? (locale === 'fr' ? 'Fermer' : 'Close') : t.cancel}</Button></AlertDialogCancel>
            {deleteBlocked ? null : (
              <AlertDialogAction asChild onClick={(e) => { e.preventDefault(); if (!isDeletingClient) void removeClient(); }}>
                <Button variant="destructive" disabled={isDeletingClient}>{isDeletingClient ? t.deleting : t.deleteClient}</Button>
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={Boolean(deletingAttachmentId)} onOpenChange={(open) => { if (!open) setDeletingAttachmentId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.attachmentDeleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.attachmentDeleteDesc}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild><Button variant="outline">{t.cancel}</Button></AlertDialogCancel>
            <AlertDialogAction asChild onClick={(e) => { e.preventDefault(); void confirmDeleteAttachment(); }}>
              <Button variant="destructive">{t.delete}</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {sendTarget ? (
        <SendQuoteModal
          open={Boolean(sendTarget)}
          onOpenChange={(next) => (!next ? setSendTarget(null) : undefined)}
          quoteId={sendTarget._id}
          quoteNumber={sendTarget.quoteNumber}
          clientEmail={client?.email}
          clientName={client?.fullName}
          companyName={client?.companyName}
          quoteStatus={sendTarget.status}
          locale={locale as 'en' | 'fr'}
          onSent={() => { setSendTarget(null); void loadQuotes(); void reloadOverview(); }}
        />
      ) : null}
    </>
  );
}


/** Client report 17 Dec 2026 (R24): link of a typed website ("www.acme.lu" → https://www.acme.lu); null when not a web address. */
function websiteHref(value: string): string | null {
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  const url = /^https?:\/\//i.test(text) ? text : /^[a-z][a-z0-9+.-]*:/i.test(text) ? null : `https://${text}`;
  if (!url) return null;
  try {
    return new URL(url).protocol.startsWith('http') ? url : null;
  } catch {
    return null;
  }
}

function InfoRow({ label, value, multiline, href }: { label: string; value?: string | null; multiline?: boolean; href?: string | null }) {
  return (
    <div className="flex items-start gap-3 border-b border-border/30 py-1.5 last:border-0">
      <span className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/60">{label}</span>
      <span className={`min-w-0 flex-1 wrap-break-word text-sm${multiline ? ' whitespace-pre-line' : ''}`}>
        {value && href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{value}</a>
        ) : (
          value || <span className="text-muted-foreground/30">—</span>
        )}
      </span>
    </div>
  );
}

function TimelineQuote({ quote, locale, dateFormatter, onSend, quoteBadge }: {
  quote: ClientQuote; locale: 'en' | 'fr'; dateFormatter: Intl.DateTimeFormat;
  onSend: () => void; quoteBadge: string;
}) {
  const accentColor =
    quote.status === 'accepted' ? 'border-l-green-500' :
    quote.status === 'refused' || quote.status === 'rejected' ? 'border-l-red-400' :
    quote.status === 'sent' ? 'border-l-blue-400' : 'border-l-border';
  const bgColor =
    quote.status === 'accepted' ? 'bg-green-50/80 dark:bg-green-950/20' :
    quote.status === 'refused' || quote.status === 'rejected' ? 'bg-red-50/80 dark:bg-red-950/20' :
    quote.status === 'sent' ? 'bg-blue-50/80 dark:bg-blue-950/20' : 'bg-zinc-50/80 dark:bg-zinc-900/20';
  const dotColor =
    quote.status === 'accepted' ? 'bg-green-500' :
    quote.status === 'refused' || quote.status === 'rejected' ? 'bg-red-400' :
    quote.status === 'sent' ? 'bg-blue-400' : 'bg-muted-foreground/40';
  const isConverted = Boolean(quote.convertedToInvoice && quote.invoiceId);
  return (
    <TimelineCard
      dot={dotColor}
      edge={`${accentColor} ${bgColor}`}
      badge={quoteBadge}
      badgeClass="bg-secondary"
      title={quote.quoteNumber}
      date={dateFormatter.format(new Date(quote.date))}
      actions={
        <>
          {isConverted && quote.invoiceId ? (
            <Button variant="ghost" size="sm" asChild>
              <Link href={`/invoices/${quote.invoiceId}`}>{locale === 'fr' ? 'Facture' : 'Invoice'}</Link>
            </Button>
          ) : null}
          <Button variant="ghost" size="icon-sm" asChild>
            <Link href={`/quotes/${quote._id}`} aria-label={`${locale === 'fr' ? 'Voir' : 'View'} ${quote.quoteNumber}`}><EyeIcon className="size-3.5" /></Link>
          </Button>
          {quote.status === 'draft' ? (
            <Button variant="ghost" size="icon-sm" onClick={onSend} aria-label={`${locale === 'fr' ? 'Envoyer' : 'Send'} ${quote.quoteNumber}`}><SendIcon className="size-3.5" /></Button>
          ) : null}
        </>
      }
    >
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <QuoteStatusSummary status={quote.status} statusChangedAt={quote.statusChangedAt} locale={locale} />
        {isConverted ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold leading-none text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {locale === 'fr' ? 'Facture créée' : 'Invoiced'}
          </span>
        ) : null}
        <PriceDisplay cents={quote.totalIncludingTax} locale={locale === 'fr' ? 'fr-FR' : 'en-GB'} className="text-xs font-semibold" />
      </div>
    </TimelineCard>
  );
}

function getActivityPresentation(activity: ActivityItem) {
  if (activity.action === 'invoice_formal_notice_sent') {
    return {
      dotClass: 'bg-red-500',
      containerClass: 'border-l-red-500 bg-red-50/70 dark:bg-red-950/20',
      badgeClass: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
      icon: <AlertTriangleIcon className="size-3.5" />,
    };
  }

  if (activity.action.startsWith('invoice_reminder')) {
    return {
      dotClass: activity.action === 'invoice_reminder_failed' ? 'bg-red-500' : 'bg-amber-500',
      containerClass:
        activity.action === 'invoice_reminder_failed'
          ? 'border-l-red-500 bg-red-50/60 dark:bg-red-950/20'
          : 'border-l-amber-500 bg-amber-50/60 dark:bg-amber-950/20',
      badgeClass:
        activity.action === 'invoice_reminder_failed'
          ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
          : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300',
      icon: <MailIcon className="size-3.5" />,
    };
  }

  if (activity.entityType === 'invoice') {
    return {
      dotClass: 'bg-rose-400',
      containerClass: 'border-l-rose-400 bg-rose-50/60 dark:bg-rose-950/20',
      badgeClass: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300',
      icon: <ReceiptIcon className="size-3.5" />,
    };
  }

  if (activity.entityType === 'quote') {
    return {
      dotClass: 'bg-blue-400',
      containerClass: 'border-l-blue-400 bg-blue-50/60 dark:bg-blue-950/20',
      badgeClass: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
      icon: <FileTextIcon className="size-3.5" />,
    };
  }

  return {
    dotClass: 'bg-slate-400',
    containerClass: 'border-l-slate-400 bg-slate-50/60 dark:bg-slate-950/20',
    badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-900/40 dark:text-slate-300',
    icon: <UserIcon className="size-3.5" />,
  };
}

function buildActivityLink(activity: ActivityItem): string | null {
  if (!activity.entityId) {
    return null;
  }

  if (activity.entityType === 'invoice') {
    return `/invoices/${activity.entityId}`;
  }

  if (activity.entityType === 'quote') {
    return `/quotes/${activity.entityId}`;
  }

  return null;
}

function formatActivityEntity(activity: ActivityItem, locale: 'en' | 'fr'): string {
  if (activity.entityType === 'invoice') {
    return `${locale === 'fr' ? 'Facture' : 'Invoice'} ${formatInvoiceDisplayNumber(locale, activity.entityName)}`;
  }

  if (activity.entityType === 'quote') {
    return `${locale === 'fr' ? 'Devis' : 'Quote'} ${activity.entityName}`;
  }

  if (activity.entityType === 'client') {
    return `${locale === 'fr' ? 'Client' : 'Client'} ${activity.entityName}`;
  }

  return activity.entityName;
}

function formatActivityDetail(activity: ActivityItem, locale: 'en' | 'fr'): string | null {
  const metadata = activity.metadata ?? null;
  if (!metadata) {
    return null;
  }

  if (activity.action === 'quote_sent') {
    const sentTo = typeof metadata.sentTo === 'string' ? metadata.sentTo : null;
    return sentTo
      ? locale === 'fr'
        ? `Envoyé à ${sentTo}`
        : `Sent to ${sentTo}`
      : null;
  }

  if (activity.action === 'quote_status_changed') {
    const from = typeof metadata.from === 'string' ? metadata.from : null;
    const to = typeof metadata.to === 'string' ? metadata.to : null;
    return from && to ? `${from} -> ${to}` : null;
  }

  if (activity.action === 'invoice_formal_notice_sent') {
    const deadline = typeof metadata.deadline === 'string' ? metadata.deadline : null;
    if (!deadline) {
      return null;
    }

    const formattedDeadline = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(new Date(deadline));

    return locale === 'fr'
      ? `Échéance légale ${formattedDeadline}`
      : `Legal deadline ${formattedDeadline}`;
  }

  if (activity.action.startsWith('invoice_reminder')) {
    const levelValue =
      typeof metadata.level === 'number'
        ? metadata.level
        : typeof metadata.skippedLevel === 'number'
          ? metadata.skippedLevel
          : null;
    const recipientEmail = typeof metadata.recipientEmail === 'string' ? metadata.recipientEmail : null;
    const parts = [levelValue ? (locale === 'fr' ? `Niveau ${levelValue}` : `Level ${levelValue}`) : null, recipientEmail]
      .filter((part): part is string => Boolean(part));
    return parts.length > 0 ? parts.join(' • ') : null;
  }

  return null;
}

function TimelineActivity({ activity, locale, dateFormatter, viewLabel }: {
  activity: ActivityItem;
  locale: 'en' | 'fr';
  dateFormatter: Intl.DateTimeFormat;
  viewLabel: string;
}) {
  const presentation = getActivityPresentation(activity);
  const headline = getActivityHeadline(locale, activity.action, activity.metadata);
  const badgeLabel = getActivityBadgeLabel(locale, activity.action);
  const entityLabel = formatActivityEntity(activity, locale);
  const detailLabel = formatActivityDetail(activity, locale);
  const href = buildActivityLink(activity);

  return (
    <TimelineCard
      dot={presentation.dotClass}
      edge={presentation.containerClass}
      badge={<>{presentation.icon}{badgeLabel}</>}
      badgeClass={presentation.badgeClass}
      title={headline}
      date={dateFormatter.format(new Date(activity.createdAt))}
      actions={
        href ? (
          <Button variant="ghost" size="sm" asChild>
            <Link href={href}>{viewLabel}</Link>
          </Button>
        ) : null
      }
    >
      <p className="mt-1 text-sm text-muted-foreground">{entityLabel}</p>
      {detailLabel ? <p className="mt-2 text-xs text-muted-foreground">{detailLabel}</p> : null}
    </TimelineCard>
  );
}

function AttachmentRow({ attachment, dateFormatter, onDelete, downloadLabel, openLabel }: {
  attachment: AttachmentItem; dateFormatter: Intl.DateTimeFormat; onDelete: () => void; downloadLabel: string; openLabel: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/70 bg-card px-4 py-3 shadow-sm">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground">
        {isImageType(attachment.fileType) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={attachment.fileUrl} alt={attachment.fileName} className="size-9 rounded-lg object-cover" />
        ) : (
          <FileTextIcon className="size-4" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{attachment.fileName}</p>
        <p className="text-[11px] text-muted-foreground">
          {dateFormatter.format(new Date(attachment.createdAt))}
          {attachment.fileSize ? ` · ${formatFileSize(attachment.fileSize)}` : ''}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" asChild>
          <a href={attachment.fileUrl} target="_blank" rel="noopener noreferrer">{openLabel}</a>
        </Button>
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" asChild>
          <a href={attachment.fileUrl} target="_blank" rel="noopener noreferrer" download={attachment.fileName}>{downloadLabel}</a>
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onDelete}><Trash2Icon className="size-3.5 text-muted-foreground" /></Button>
      </div>
    </div>
  );
}
