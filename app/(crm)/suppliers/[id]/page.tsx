'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { PencilIcon, PhoneCallIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { toast } from 'sonner';

import { ContactActivityList } from '@/components/contacts/ContactActivityList';
import { ContactProfileTabs, type ProfileTab } from '@/components/contacts/ContactProfileTabs';
import { ContactTimeline, TimelineInteraction, TimelineNote, overviewTimeline } from '@/components/contacts/ContactTimeline';
import { DeleteInteractionDialog, InteractionSheet, InteractionsPanel, type InteractionItem } from '@/components/contacts/interactions';
import { ProfileNotes, type NoteItem } from '@/components/contacts/ProfileNotes';
import { RoleBadges } from '@/components/contacts/RoleBadges';
import { RolePicker } from '@/components/contacts/RolePicker';
import CrmShell from '@/components/crm-shell';
import { DocumentUploadPanel } from '@/components/documents/DocumentUploadPanel';
import { useLocale } from '@/components/providers/locale-provider';
import { replaceQueryParam } from '@/hooks/business-query';
import { useActivityLabels } from '@/hooks/useActivityLabels';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useContactOverview } from '@/hooks/useContactOverview';
import { clientRolesOf, supplierSideRolesOf, type ClientRole } from '@/lib/clients/roles';
import type { OverviewSection } from '@/lib/contacts/overview';
import { profileSections } from '@/lib/contacts/profile-tabs';
import { resolveTranslatedError, translate } from '@/lib/i18n/messages';
import { labelColon } from '@/lib/i18n/punctuation';
import { showsSiteWork } from '@/lib/industry/modules';
import { SupplierCataloguePanel } from '@/components/purchasing/SupplierCataloguePanel';
import type { PermissionModuleKey } from '@/lib/permissions';
import { hasModuleActionAccess, isNavPathHidden } from '@/lib/route-access';
import { hasStructuredAddress, formatStructuredAddress } from '@/lib/address';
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
import { CustomFieldsSection, extractCustomFieldErrors, type CustomFieldErrors } from '@/components/custom-fields/CustomFieldsSection';
import { CustomFieldValuesList } from '@/components/custom-fields/CustomFieldValuesList';
import { WorkflowStepControl } from '@/components/workflows/WorkflowStepControl';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import EmptyState from '@/components/ui/EmptyState';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { localizeServerMessage } from "@/lib/i18n/client-locale";

interface SupplierRecord {
  _id: string;
  fullName: string;
  contactName?: string | null;
  category: 'materials' | 'logistics' | 'services' | 'technology' | 'other';
  tags?: Array<'important' | 'pending' | 'partner'>;
  email?: string | null;
  phone?: string | null;
  streetNumber?: string | null;
  streetName?: string | null;
  address?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  vatNumber?: string | null;
  iban?: string | null;
  notes?: string | null;
  customFields?: CustomFieldValues | null;
  workflowStep?: string | null;
  /** The contact of the same company, when it has other roles too. */
  clientId?: string | null;
  contactRoles?: string[] | null;
}

interface DetailResponse {
  success: boolean;
  message?: string;
  data?: {
    supplier: SupplierRecord;
    timeline: NoteItem[];
    interactions?: InteractionItem[];
  };
  pagination?: { total: number };
}

type SupplierTag = 'important' | 'pending' | 'partner';
const SUPPLIER_TAGS: SupplierTag[] = ['important', 'pending', 'partner'];

function tagBadgeClass(tag: SupplierTag): string {
  if (tag === 'important') {
    return 'border border-rose-200 bg-rose-100 text-rose-700 dark:border-rose-800/60 dark:bg-rose-900/40 dark:text-rose-300';
  }

  if (tag === 'pending') {
    return 'border border-amber-200 bg-amber-100 text-amber-700 dark:border-amber-800/60 dark:bg-amber-900/40 dark:text-amber-300';
  }

  return 'border border-emerald-200 bg-emerald-100 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-900/40 dark:text-emerald-300';
}

/** A plain supplier record is a supplier, whatever its age. */
function recordRoles(supplier: SupplierRecord): ClientRole[] {
  const roles = supplierSideRolesOf(supplier.contactRoles);
  return roles.length > 0 ? roles : ['supplier'];
}

export default function SupplierDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { locale } = useLocale();
  const t = {
    en: {
      loadFailed: 'Failed to load supplier details',
      updateFailed: 'Failed to update supplier',
      updated: 'Supplier updated',
      deleteFailed: 'Failed to delete supplier',
      deleted: 'Supplier deleted',
      noteValidation: 'Title and description are required',
      noteDateRequired: 'Follow-up date is required',
      noteAddFailed: 'Failed to add note',
      noteAdded: 'Note added',
      noteUpdateFailed: 'Failed to update note',
      noteUpdated: 'Note updated',
      notFound: 'Supplier not found.',
      email: 'Email',
      phone: 'Phone',
      address: 'Address',
      streetNumber: 'Street number',
      streetName: 'Street name',
      contactName: 'Contact name',
      postalCode: 'Postal code',
      city: 'City',
      country: 'Country',
      category: 'Category',
      materials: 'Materials',
      logistics: 'Logistics',
      services: 'Services',
      technology: 'Technology',
      other: 'Other',
      vat: 'VAT',
      edit: 'Edit',
      editSupplier: 'Edit supplier',
      editSupplierDesc: 'Update supplier information.',
      legalName: 'Company legal name',
      vatTax: 'VAT/Tax ID',
      iban: 'IBAN',
      tags: 'Tags',
      notes: 'Notes',
      tagImportant: 'Important',
      tagPending: 'Pending',
      tagPartner: 'Partner',
      tagsHint: 'Use tags to quickly identify supplier priority and relationship state.',
      notesHint: 'Add longer business context, payment notes, or negotiation history.',
      cancel: 'Cancel',
      saving: 'Saving...',
      saveChanges: 'Save changes',
      delete: 'Delete',
      deleteTitle: 'Delete supplier?',
      deleteDesc: 'This will permanently delete this supplier and linked notes.',
      deleting: 'Deleting...',
      deleteSupplier: 'Delete supplier',
      addNote: 'Add note',
      addNoteTitle: 'Add note',
      addNoteDesc: 'This note is automatically linked to this supplier.',
      title: 'Title',
      description: 'Description',
      followUpDate: 'Follow-up date',
      saveNote: 'Save note',
      editNote: 'Edit note',
      editNoteDesc: 'Update this supplier note.',
    },
    fr: {
      loadFailed: 'Impossible de charger les d\u00e9tails du fournisseur',
      updateFailed: 'Impossible de mettre \u00e0 jour le fournisseur',
      updated: 'Fournisseur mis \u00e0 jour',
      deleteFailed: 'Impossible de supprimer le fournisseur',
      deleted: 'Fournisseur supprim\u00e9',
      noteValidation: 'Le titre et la description sont requis',
      noteDateRequired: 'La date de suivi est requise',
      noteAddFailed: "Impossible d'ajouter la note",
      noteAdded: 'Note ajout\u00e9e',
      noteUpdateFailed: 'Impossible de mettre \u00e0 jour la note',
      noteUpdated: 'Note mise \u00e0 jour',
      notFound: 'Fournisseur introuvable.',
      email: 'E-mail',
      phone: 'T\u00e9l\u00e9phone',
      address: 'Adresse',
      streetNumber: 'Numéro de rue',
      streetName: 'Nom de rue',
      contactName: 'Nom du contact',
      postalCode: 'Code postal',
      city: 'Ville',
      country: 'Pays',
      category: 'Catégorie',
      materials: 'Matériaux',
      logistics: 'Logistique',
      services: 'Services',
      technology: 'Technologie',
      other: 'Autre',
      vat: 'TVA',
      edit: 'Modifier',
      editSupplier: 'Modifier le fournisseur',
      editSupplierDesc: 'Mettez \u00e0 jour les informations du fournisseur.',
      legalName: 'Raison sociale',
      vatTax: 'TVA/ID fiscal',
      iban: 'IBAN',
      tags: 'Tags',
      notes: 'Notes',
      tagImportant: 'Important',
      tagPending: 'En attente',
      tagPartner: 'Partenaire',
      tagsHint: 'Utilisez des tags pour identifier rapidement la priorite et le statut de relation.',
      notesHint: 'Ajoutez du contexte metier, des notes de paiement ou un historique de negociation.',
      cancel: 'Annuler',
      saving: 'Enregistrement...',
      saveChanges: 'Enregistrer les modifications',
      delete: 'Supprimer',
      deleteTitle: 'Supprimer le fournisseur\u00a0?',
      deleteDesc: 'Cette action supprimera d\u00e9finitivement ce fournisseur et ses notes li\u00e9es.',
      deleting: 'Suppression...',
      deleteSupplier: 'Supprimer le fournisseur',
      addNote: 'Ajouter une note',
      addNoteTitle: 'Ajouter une note',
      addNoteDesc: 'Cette note est automatiquement li\u00e9e \u00e0 ce fournisseur.',
      title: 'Titre',
      description: 'Description',
      followUpDate: 'Date de suivi',
      saveNote: 'Enregistrer la note',
      editNote: 'Modifier la note',
      editNoteDesc: 'Mettez \u00e0 jour cette note fournisseur.',
    },
  }[locale];

  const [supplierId, setSupplierId] = useState('');
  const [supplier, setSupplier] = useState<SupplierRecord | null>(null);
  const [timeline, setTimeline] = useState<NoteItem[]>([]);
  const [notesTotal, setNotesTotal] = useState(0);
  const [interactions, setInteractions] = useState<InteractionItem[]>([]);
  const [roles, setRoles] = useState<ClientRole[]>([]);
  const [savingRoles, setSavingRoles] = useState(false);
  const [activeTab, setActiveTab] = useState('timeline');
  const [isInteractionOpen, setIsInteractionOpen] = useState(false);
  const [deletingInteractionId, setDeletingInteractionId] = useState<string | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isNoteOpen, setIsNoteOpen] = useState(false);
  const [isNoteEditOpen, setIsNoteEditOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [customFields, setCustomFields] = useState<CustomFieldValues>({});
  const [customFieldErrors, setCustomFieldErrors] = useState<CustomFieldErrors | null>(null);
  const [isDeletingSupplier, setIsDeletingSupplier] = useState(false);
  const [isNoteUpdating, setIsNoteUpdating] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  const [editForm, setEditForm] = useState({
    fullName: '',
    contactName: '',
    category: 'other' as SupplierRecord['category'],
    email: '',
    phone: '',
    streetNumber: '',
    streetName: '',
    address: '',
    postalCode: '',
    city: '',
    country: '',
    vatNumber: '',
    iban: '',
    tags: [] as SupplierTag[],
    notes: '',
  });

  const [noteForm, setNoteForm] = useState({ title: '', description: '', followUpDate: '' });
  const [editNoteForm, setEditNoteForm] = useState({ title: '', description: '', followUpDate: '' });

  const { user: authUser } = useAuthMe();
  const allowed = (moduleKey: PermissionModuleKey, action: 'view' | 'create' | 'edit') => hasModuleActionAccess({ role: authUser?.role, modulePermissions: authUser?.modulePermissions, moduleKey, action });
  const { overview, error: overviewError, mutate: reloadOverview } = useContactOverview('suppliers', supplierId || null);
  const activityLabels = useActivityLabels(authUser?.terminology);

  useEffect(() => {
    params.then((resolved) => {
      setSupplierId(resolved.id);
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab) setActiveTab(tab);
    });
  }, [params]);

  /** The tab is kept in the address: a reload or the browser's back button returns to it. */
  const openTab = useCallback((tab: string) => {
    setActiveTab(tab);
    replaceQueryParam('tab', tab === 'timeline' ? null : tab);
  }, []);

  const endpoint = useMemo(() => (supplierId ? `/api/suppliers/${supplierId}` : ''), [supplierId]);

  const loadDetails = useCallback(async () => {
    if (!endpoint) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`${endpoint}?limit=100`, { cache: 'no-store' });
      const data = (await response.json()) as DetailResponse;

      if (!response.ok || !data.success || !data.data) {
        throw new Error(localizeServerMessage(data.message || t.loadFailed));
      }

      setSupplier(data.data.supplier);
      setTimeline(data.data.timeline);
      setNotesTotal(data.pagination?.total ?? data.data.timeline.length);
      setInteractions(data.data.interactions ?? []);
      setRoles(recordRoles(data.data.supplier));
      setEditForm({
        fullName: data.data.supplier.fullName || '',
        contactName: data.data.supplier.contactName || '',
        category: data.data.supplier.category || 'other',
        email: data.data.supplier.email || '',
        phone: data.data.supplier.phone || '',
        streetNumber: data.data.supplier.streetNumber || '',
        streetName: data.data.supplier.streetName || '',
        address: data.data.supplier.address || '',
        postalCode: data.data.supplier.postalCode || '',
        city: data.data.supplier.city || '',
        country: data.data.supplier.country || '',
        vatNumber: data.data.supplier.vatNumber || '',
        iban: data.data.supplier.iban || '',
        tags: Array.isArray(data.data.supplier.tags) ? data.data.supplier.tags : [],
        notes: data.data.supplier.notes || '',
      });
      setCustomFields({ ...(data.data.supplier.customFields ?? {}) });
      setCustomFieldErrors(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.loadFailed);
      setSupplier(null);
      setTimeline([]);
    } finally {
      setLoading(false);
    }
  }, [endpoint, t.loadFailed]);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  // Client spec 21 Dec 2026 §1.1 (G1): the supplier edit sheet asks before closing / leaving with changes.
  const editSnapshot = useDirtySnapshot({ editForm, customFields }, isEditOpen ? 'edit' : null);
  const editGuard = useUnsavedChangesGuard({ isDirty: isEditOpen && editSnapshot.dirty, onSave: () => saveSupplier() });
  const requestCloseEdit = () => editGuard.requestLeave(() => setIsEditOpen(false));

  async function saveSupplier(): Promise<boolean> {
    if (!supplier) {
      return false;
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/suppliers/${supplier._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...editForm, customFields }),
      });

      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) {
        setCustomFieldErrors(extractCustomFieldErrors(data));
        throw new Error(localizeServerMessage(data.message || t.updateFailed));
      }
      setCustomFieldErrors(null);

      toast.success(t.updated);
      editGuard.allowLeave();
      setIsEditOpen(false);
      await loadDetails();
      return true;
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.updateFailed));
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  async function saveRoles() {
    if (!supplier) return;
    setSavingRoles(true);
    try {
      const response = await fetch(`/api/suppliers/${supplier._id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roles }) });
      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.updateFailed));
      toast.success(translate(locale, 'contacts.rolesSaved'));
      await loadDetails();
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.updateFailed));
    } finally {
      setSavingRoles(false);
    }
  }

  async function removeSupplier() {
    if (!supplier) {
      return;
    }

    setIsDeletingSupplier(true);
    try {
      const response = await fetch(`/api/suppliers/${supplier._id}`, { method: 'DELETE' });
      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) {
        throw new Error(localizeServerMessage(data.message || t.deleteFailed));
      }
      toast.success(t.deleted);
      router.push('/suppliers');
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.deleteFailed));
    } finally {
      setIsDeletingSupplier(false);
      setIsDeleteConfirmOpen(false);
    }
  }

  async function addNote() {
    if (!supplier) {
      return;
    }
    if (!noteForm.title.trim() || !noteForm.description.trim()) {
      toast.error(t.noteValidation);
      return;
    }
    if (!noteForm.followUpDate) {
      toast.error(t.noteDateRequired);
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/suppliers/${supplier._id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: noteForm.title,
          description: noteForm.description,
          followUpDate: noteForm.followUpDate,
        }),
      });
      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) {
        throw new Error(localizeServerMessage(data.message || t.noteAddFailed));
      }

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
    setEditNoteForm({
      title: note.title,
      description: note.description,
      followUpDate: note.followUpDate ? String(note.followUpDate).slice(0, 10) : '',
    });
    setIsNoteEditOpen(true);
  }

  async function updateNote() {
    if (!editingNoteId) {
      return;
    }
    if (!editNoteForm.title.trim() || !editNoteForm.description.trim()) {
      toast.error(t.noteValidation);
      return;
    }
    if (!editNoteForm.followUpDate) {
      toast.error(t.noteDateRequired);
      return;
    }

    setIsNoteUpdating(true);
    try {
      const response = await fetch(`/api/notes/${editingNoteId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editNoteForm.title,
          description: editNoteForm.description,
          followUpDate: editNoteForm.followUpDate,
        }),
      });
      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) {
        throw new Error(localizeServerMessage(data.message || t.noteUpdateFailed));
      }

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

  const dateFormatter = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const sections = profileSections({ overview, roles: clientRolesOf(supplier ? recordRoles(supplier) : ['supplier']), siteWork: showsSiteWork(authUser), isHidden: (url) => isNavPathHidden(url, authUser?.hiddenModules) });
  const sectionAction = (section: OverviewSection) =>
    section === 'documents' && allowed('documents', 'create') ? (
      <Button size="sm" variant="outline" onClick={() => setIsUploadOpen(true)}><PlusIcon />{translate(locale, 'contacts.uploadDocument')}</Button>
    ) : null;
  const tabs: ProfileTab[] = [
    {
      value: 'timeline',
      label: translate(locale, 'contacts.sections.timeline'),
      content: (
        <ContactTimeline
          empty={translate(locale, 'contacts.timelineEmpty')}
          entries={[
            ...timeline.map((note) => ({ key: `note-${note._id}`, date: new Date(note.createdAt), node: <TimelineNote note={note} dateFormatter={dateFormatter} onEdit={() => openNoteEdit(note)} /> })),
            ...interactions.map((interaction) => ({
              key: `interaction-${interaction._id}`,
              date: new Date(interaction.date),
              node: <TimelineInteraction interaction={interaction} dateFormatter={dateFormatter} onDelete={() => setDeletingInteractionId(interaction._id)} />,
            })),
            ...overviewTimeline(overview, sections, activityLabels.singular),
          ]}
        />
      ),
    },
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
      content: <InteractionsPanel interactions={interactions} dateFormatter={dateFormatter} onAdd={allowed('suppliers', 'edit') ? () => setIsInteractionOpen(true) : undefined} onDelete={setDeletingInteractionId} />,
    },
    // Client spec 21 Dec 2026 §5.1: the supplier's catalogue (import of its price list, negotiated prices).
    ...(supplier
      ? [
          {
            value: 'catalogue',
            label: translate(locale, 'purchasing.catalogue.tab'),
            content: <SupplierCataloguePanel supplierId={supplier._id} canEdit={allowed('suppliers', 'edit')} />,
          },
        ]
      : []),
    ...sections.map((section) => ({
      value: section,
      label: activityLabels.plural(section),
      count: overview?.[section]?.total,
      content: <ContactActivityList section={section} list={overview![section]!} action={sectionAction(section)} />,
    })),
  ];

  return (
    <CrmShell title={translate(locale, 'contacts.title')}>
      {error ? <ErrorMessage message={error} /> : null}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      ) : !supplier ? (
        <EmptyState message={t.notFound} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[360px_1fr]">
          {/* On a phone: the supplier, then its activities, then its other roles. */}
          <div className="space-y-4 max-xl:contents">
          <Card data-tour-supplier-profile>
            <CardHeader className="border-b">
              <div className="flex items-center gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-amber-100 text-base font-bold text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                  {supplier.fullName.charAt(0).toUpperCase()}
                </div>
                <div>
                  <CardTitle className="text-xl">{supplier.fullName}</CardTitle>
                  <RoleBadges roles={recordRoles(supplier)} className="mt-1" />
                </div>
              </div>
              <WorkflowStepControl
                entity="supplier"
                recordId={supplier._id}
                workflowStep={supplier.workflowStep}
                locale={locale}
                onChanged={loadDetails}
                className="mt-3 w-fit max-w-full"
              />
            </CardHeader>
            <CardContent className="space-y-2 pt-4 text-sm">
              <p><span className="text-muted-foreground">{t.email}{labelColon(locale)}</span> {supplier.email || '-'}</p>
              <p><span className="text-muted-foreground">{t.phone}{labelColon(locale)}</span> {supplier.phone || '-'}</p>
              <p className="whitespace-pre-line"><span className="text-muted-foreground">{t.address}{labelColon(locale)}</span>{' '}
                {(() => {
                  const structured = hasStructuredAddress({ streetNumber: supplier.streetNumber, streetName: supplier.streetName, postalCode: supplier.postalCode, city: supplier.city, country: supplier.country });
                  return structured
                    ? formatStructuredAddress({ streetNumber: supplier.streetNumber, streetName: supplier.streetName, postalCode: supplier.postalCode, city: supplier.city, country: supplier.country })
                    : supplier.address || '-';
                })()}
              </p>
              <p><span className="text-muted-foreground">{t.category}{labelColon(locale)}</span> {
                supplier.category === 'materials'
                  ? t.materials
                  : supplier.category === 'logistics'
                  ? t.logistics
                  : supplier.category === 'services'
                  ? t.services
                  : supplier.category === 'technology'
                  ? t.technology
                  : t.other
              }</p>
              <p><span className="text-muted-foreground">{t.vat}{labelColon(locale)}</span> {supplier.vatNumber || '-'}</p>
                  <p><span className="text-muted-foreground">{t.iban}{labelColon(locale)}</span> <span className="font-mono text-xs break-all">{supplier.iban || '-'}</span></p>
                  <p>
                    <span className="text-muted-foreground">{t.tags}{labelColon(locale)}</span>{' '}
                    {(supplier.tags?.length ?? 0) > 0 ? (
                      <span className="inline-flex flex-wrap gap-1 align-middle">
                        {(supplier.tags ?? []).map((tag) => (
                          <span key={`profile-tag-${tag}`} className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${tagBadgeClass(tag)}`}>
                            {tag === 'important' ? t.tagImportant : tag === 'pending' ? t.tagPending : t.tagPartner}
                          </span>
                        ))}
                      </span>
                    ) : '-'}
                  </p>
                  <p>
                    <span className="text-muted-foreground">{t.notes}{labelColon(locale)}</span>{' '}
                    <span className="whitespace-pre-wrap wrap-break-word">{supplier.notes || '-'}</span>
                  </p>
                  <CustomFieldValuesList entity="supplier" values={supplier.customFields} className="border-t pt-3" />

              <div data-tour-supplier-actions className="flex flex-wrap gap-2 pt-3">
                <Sheet open={isEditOpen} onOpenChange={(next) => (next ? setIsEditOpen(true) : requestCloseEdit())}>
                  <SheetTrigger asChild>
                    <Button variant="outline" size="sm"><PencilIcon />{t.edit}</Button>
                  </SheetTrigger>
                  <SheetContent side="right" className="w-full p-0 sm:max-w-xl data-[side=right]:sm:max-w-xl">
                    <SheetHeader>
                      <SheetTitle>{t.editSupplier}</SheetTitle>
                      <SheetDescription>{t.editSupplierDesc}</SheetDescription>
                    </SheetHeader>
                    <div className="max-h-[calc(100svh-10rem)] space-y-3 overflow-y-auto px-4 pb-4 sm:px-6">
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-full-name">{t.legalName}</Label>
                        <Input id="supplier-edit-full-name" value={editForm.fullName} onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-contact-name">{t.contactName}</Label>
                        <Input id="supplier-edit-contact-name" value={editForm.contactName} onChange={(e) => setEditForm((p) => ({ ...p, contactName: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-email">{t.email}</Label>
                        <Input id="supplier-edit-email" type="email" value={editForm.email} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-phone">{t.phone}</Label>
                        <Input id="supplier-edit-phone" value={editForm.phone} onChange={(e) => setEditForm((p) => ({ ...p, phone: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-street-number">{t.streetNumber}</Label>
                        <Input id="supplier-edit-street-number" value={editForm.streetNumber} onChange={(e) => setEditForm((p) => ({ ...p, streetNumber: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-street-name">{t.streetName}</Label>
                        <Input id="supplier-edit-street-name" value={editForm.streetName} onChange={(e) => setEditForm((p) => ({ ...p, streetName: e.target.value }))} />
                      </div>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="supplier-edit-postal">{t.postalCode}</Label>
                          <Input id="supplier-edit-postal" value={editForm.postalCode} onChange={(e) => setEditForm((p) => ({ ...p, postalCode: e.target.value }))} />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="supplier-edit-city">{t.city}</Label>
                          <Input id="supplier-edit-city" value={editForm.city} onChange={(e) => setEditForm((p) => ({ ...p, city: e.target.value }))} />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-country">{t.country}</Label>
                        <Input id="supplier-edit-country" value={editForm.country} onChange={(e) => setEditForm((p) => ({ ...p, country: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-category">{t.category}</Label>
                        <select
                          id="supplier-edit-category"
                          value={editForm.category}
                          onChange={(e) => setEditForm((p) => ({ ...p, category: e.target.value as SupplierRecord['category'] }))}
                          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none"
                        >
                          <option value="materials">{t.materials}</option>
                          <option value="logistics">{t.logistics}</option>
                          <option value="services">{t.services}</option>
                          <option value="technology">{t.technology}</option>
                          <option value="other">{t.other}</option>
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-vat">{t.vatTax}</Label>
                        <Input id="supplier-edit-vat" value={editForm.vatNumber} onChange={(e) => setEditForm((p) => ({ ...p, vatNumber: e.target.value }))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-iban">{t.iban}</Label>
                        <Input
                          id="supplier-edit-iban"
                          className="font-mono"
                          value={editForm.iban}
                          onChange={(e) => setEditForm((p) => ({ ...p, iban: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>{t.tags}</Label>
                        <div className="flex flex-wrap gap-2">
                          {SUPPLIER_TAGS.map((tag) => {
                            const active = editForm.tags.includes(tag);
                            return (
                              <Button
                                key={tag}
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setEditForm((prev) => ({
                                    ...prev,
                                    tags: prev.tags.includes(tag)
                                      ? prev.tags.filter((item) => item !== tag)
                                      : [...prev.tags, tag],
                                  }));
                                }}
                                className={`h-8 rounded-full px-3 text-xs ${active ? tagBadgeClass(tag) : ''}`}
                              >
                                {tag === 'important' ? t.tagImportant : tag === 'pending' ? t.tagPending : t.tagPartner}
                              </Button>
                            );
                          })}
                        </div>
                        <p className="text-xs text-muted-foreground">{t.tagsHint}</p>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="supplier-edit-notes">{t.notes}</Label>
                        <textarea
                          id="supplier-edit-notes"
                          className="min-h-32 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                          value={editForm.notes}
                          onChange={(e) => setEditForm((p) => ({ ...p, notes: e.target.value }))}
                        />
                        <p className="text-xs text-muted-foreground">{t.notesHint}</p>
                      </div>
                      <CustomFieldsSection entity="supplier" value={customFields} onChange={setCustomFields} errors={customFieldErrors} disabled={isSaving} />
                    </div>
                    <SheetFooter>
                      <Button variant="outline" onClick={requestCloseEdit}>{t.cancel}</Button>
                      <Button onClick={saveSupplier} disabled={isSaving}>{isSaving ? t.saving : t.saveChanges}</Button>
                    </SheetFooter>
                  </SheetContent>
                </Sheet>

                <Button variant="destructive" size="sm" onClick={() => setIsDeleteConfirmOpen(true)}><Trash2Icon />{t.delete}</Button>

                <AlertDialog open={isDeleteConfirmOpen} onOpenChange={setIsDeleteConfirmOpen}>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>{t.deleteTitle}</AlertDialogTitle>
                      <AlertDialogDescription>
                        {t.deleteDesc}
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel asChild>
                        <Button variant="outline">{t.cancel}</Button>
                      </AlertDialogCancel>
                      <AlertDialogAction
                        asChild
                        onClick={(event) => {
                          event.preventDefault();
                          if (isDeletingSupplier) {
                            return;
                          }
                          void removeSupplier();
                        }}
                      >
                        <Button variant="destructive" disabled={isDeletingSupplier}>
                          {isDeletingSupplier ? t.deleting : t.deleteSupplier}
                        </Button>
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>

                {allowed('suppliers', 'edit') ? (
                  <Button size="sm" variant="outline" onClick={() => setIsInteractionOpen(true)}><PhoneCallIcon />{translate(locale, 'contacts.interactionForm.add')}</Button>
                ) : null}

                <Sheet open={isNoteOpen} onOpenChange={setIsNoteOpen}>
                  <SheetTrigger asChild>
                    <Button size="sm"><PlusIcon />{t.addNote}</Button>
                  </SheetTrigger>
                  <SheetContent side="right" className="w-full sm:max-w-lg data-[side=right]:sm:max-w-lg">
                    <SheetHeader>
                      <SheetTitle>{t.addNoteTitle}</SheetTitle>
                      <SheetDescription>{t.addNoteDesc}</SheetDescription>
                    </SheetHeader>
                    <div className="space-y-3 px-4">
                      <div className="space-y-1.5"><Label>{t.title}</Label><Input value={noteForm.title} onChange={(e) => setNoteForm((p) => ({ ...p, title: e.target.value }))} /></div>
                      <div className="space-y-1.5">
                        <Label>{t.description}</Label>
                        <textarea
                          className="min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                          value={noteForm.description}
                          onChange={(e) => setNoteForm((p) => ({ ...p, description: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-1.5"><Label>{t.followUpDate}</Label><Input type="date" value={noteForm.followUpDate} onChange={(e) => setNoteForm((p) => ({ ...p, followUpDate: e.target.value }))} /></div>
                    </div>
                    <SheetFooter>
                      <Button variant="outline" onClick={() => setIsNoteOpen(false)}>{t.cancel}</Button>
                      <Button onClick={addNote} disabled={isSaving}>{isSaving ? t.saving : t.saveNote}</Button>
                    </SheetFooter>
                  </SheetContent>
                </Sheet>

                <Sheet
                  open={isNoteEditOpen}
                  onOpenChange={(open) => {
                    setIsNoteEditOpen(open);
                    if (!open) {
                      setEditingNoteId(null);
                    }
                  }}
                >
                  <SheetContent side="right" className="w-full sm:max-w-lg data-[side=right]:sm:max-w-lg">
                    <SheetHeader>
                      <SheetTitle>{t.editNote}</SheetTitle>
                      <SheetDescription>{t.editNoteDesc}</SheetDescription>
                    </SheetHeader>
                    <div className="space-y-3 px-4">
                      <div className="space-y-1.5"><Label>{t.title}</Label><Input value={editNoteForm.title} onChange={(e) => setEditNoteForm((p) => ({ ...p, title: e.target.value }))} /></div>
                      <div className="space-y-1.5">
                        <Label>{t.description}</Label>
                        <textarea
                          className="min-h-28 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                          value={editNoteForm.description}
                          onChange={(e) => setEditNoteForm((p) => ({ ...p, description: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-1.5"><Label>{t.followUpDate}</Label><Input type="date" value={editNoteForm.followUpDate} onChange={(e) => setEditNoteForm((p) => ({ ...p, followUpDate: e.target.value }))} /></div>
                    </div>
                    <SheetFooter>
                      <Button variant="outline" onClick={() => setIsNoteEditOpen(false)}>{t.cancel}</Button>
                      <Button onClick={updateNote} disabled={isNoteUpdating}>{isNoteUpdating ? t.saving : t.saveChanges}</Button>
                    </SheetFooter>
                  </SheetContent>
                </Sheet>
              </div>
            </CardContent>
          </Card>

          {supplier.clientId ? (
            allowed('clients', 'view') ? (
              <Card data-testid="supplier-full-profile">
                <CardContent className="space-y-3 pt-4 text-sm">
                  <p className="text-muted-foreground">{translate(locale, 'contacts.fullProfileHint')}</p>
                  <Button size="sm" asChild>
                    <Link href={`/clients/${supplier.clientId}`}>{translate(locale, 'contacts.openFullProfile')}</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null
          ) : allowed('suppliers', 'edit') && allowed('clients', 'create') ? (
            <Card data-testid="supplier-roles" className="max-xl:order-last">
              <CardContent className="space-y-3 pt-4">
                <RolePicker value={roles} onChange={setRoles} legend={translate(locale, 'contacts.otherRoles')} hint={translate(locale, 'contacts.otherRolesHint')} disabled={savingRoles} />
                <Button size="sm" onClick={() => void saveRoles()} disabled={savingRoles || roles.join() === recordRoles(supplier).join()} data-testid="supplier-roles-save">
                  {savingRoles ? t.saving : translate(locale, 'contacts.saveRoles')}
                </Button>
              </CardContent>
            </Card>
          ) : null}
          </div>

          <div className="min-w-0 space-y-4">
            {overviewError ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                {translate(locale, 'contacts.loadFailed')}
                <Button size="sm" variant="outline" onClick={() => void reloadOverview()}>{translate(locale, 'contacts.retry')}</Button>
              </div>
            ) : null}
            <ContactProfileTabs tabs={tabs} active={activeTab} onChange={openTab} data-tour-supplier-timeline />
          </div>
        </div>
      )}

      {supplierId ? (
        <>
          <InteractionSheet endpoint={`/api/suppliers/${supplierId}/interactions`} open={isInteractionOpen} onOpenChange={setIsInteractionOpen} onSaved={loadDetails} />
          <DeleteInteractionDialog endpoint={`/api/suppliers/${supplierId}/interactions`} interactionId={deletingInteractionId} onClose={() => setDeletingInteractionId(null)} onDeleted={loadDetails} />
        </>
      ) : null}
      {isUploadOpen ? <DocumentUploadPanel open onOpenChange={setIsUploadOpen} supplierId={supplierId} projects={null} onUploaded={() => reloadOverview()} /> : null}
    </CrmShell>
  );
}
