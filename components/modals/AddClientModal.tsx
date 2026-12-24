'use client';

import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { toast } from 'sonner';

import { CustomFieldsSection, extractCustomFieldErrors, type CustomFieldErrors } from '@/components/custom-fields/CustomFieldsSection';
import { DuplicateContactNotice } from '@/components/contacts/DuplicateContactNotice';
import { RolePicker } from '@/components/contacts/RolePicker';
import BaseAddModal from '@/components/modals/BaseAddModal';
import { Button } from '@/components/ui/button';
import { CountrySelect } from '@/components/ui/country-select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useLocale } from '@/components/providers/locale-provider';
import { clientRolesOf, type ClientRole } from '@/lib/clients/roles';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import { resolveTranslatedError } from '@/lib/i18n/messages';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';
import { noAutofill } from '@/lib/no-autofill';

type ClientType = 'company' | 'individual';

const TITLE_PRESETS = ['Mr', 'Mrs'] as const;

type TitlePreset = (typeof TITLE_PRESETS)[number];
type TitleSelectValue = TitlePreset | 'Other';

function isTitlePreset(value: string): value is TitlePreset {
  return TITLE_PRESETS.includes(value as TitlePreset);
}

function FieldLabel({
  text,
  required = false,
  action,
  htmlFor,
}: {
  text: string;
  required?: boolean;
  action?: ReactNode;
  /** M02/T7: id of the control this label names (axe "label"). */
  htmlFor?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Label htmlFor={htmlFor}>
        {text}
        {required ? <span className="ml-1 text-red-600 dark:text-red-400">*</span> : null}
      </Label>
      {action}
    </div>
  );
}

function FieldActionButton({
  text,
  onClick,
  disabled = false,
}: {
  text: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="h-auto px-0 text-xs"
      onClick={onClick}
      disabled={disabled}
    >
      {text}
    </Button>
  );
}

interface AddClientModalProps {
  onClose: () => void;
  onSuccess?: () => void;
  mode?: 'create' | 'edit';
  clientId?: string;
  /** New contact: the role of the category it is added from (« Prospects », « Architectes »…). */
  defaultRole?: ClientRole;
  /** Title of the form for that category. */
  createTitle?: string;
  /** The contact already exists and is used instead (client picker of a quote). */
  onUseExisting?: (clientId: string) => void;
  initialData?: {
    customFields?: CustomFieldValues | null;
    clientType?: ClientType | null;
    /** What the contact is for the company (lib/clients/roles.ts); several are possible. */
    roles?: string[] | null;
    title?: string | null;
    // Client report 17 Dec 2026 (R24): job title and website.
    jobTitle?: string | null;
    website?: string | null;
    firstName?: string | null;
    lastName?: string | null;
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
    addressDetails?: {
      streetNumber?: string | null;
      streetName?: string | null;
      postalCode?: string | null;
      city?: string | null;
      country?: string | null;
    } | null;
  };
  onCreated?: (client: {
    _id: string;
    clientType?: ClientType;
    fullName: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    companyName?: string | null;
    vatNumber?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    title?: string | null;
    jobTitle?: string | null;
    website?: string | null;
    rcsNumber?: string | null;
    businessAuthorizationNumber?: string | null;
    matriculeNumber?: string | null;
    bankName?: string | null;
    iban?: string | null;
    responsibleEmail?: string | null;
    companyPhone?: string | null;
    privatePhone?: string | null;
    mobilePhone?: string | null;
    additionalDescription?: string | null;
    addressDetails?: {
      streetNumber?: string | null;
      streetName?: string | null;
      postalCode?: string | null;
      city?: string | null;
      country?: string | null;
    } | null;
  }) => void;
  onUpdated?: (client: {
    _id: string;
    clientType?: ClientType;
    fullName: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    companyName?: string | null;
    vatNumber?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    title?: string | null;
    jobTitle?: string | null;
    website?: string | null;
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
    addressDetails?: {
      streetNumber?: string | null;
      streetName?: string | null;
      postalCode?: string | null;
      city?: string | null;
      country?: string | null;
    } | null;
  }) => void;
}

export default function AddClientModal({
  onClose,
  onSuccess,
  mode = 'create',
  clientId,
  defaultRole,
  createTitle,
  onUseExisting,
  initialData,
  onCreated,
  onUpdated,
}: AddClientModalProps) {
  const isEditMode = mode === 'edit';
  const { locale } = useLocale();
  const t = companyText({
    en: {
      typeRequired: 'Client type is required',
      companyNameRequired: 'Company name is required',
      firstNameRequired: 'First name is required',
      lastNameRequired: 'Last name is required',
      missingClientId: 'Client id is missing for edit',
      failedCreate: 'Failed to create client',
      failedUpdate: 'Failed to update client',
      created: 'Contact created',
      updated: 'Contact updated',
      addTitle: 'Add client',
      addDescription: 'Create the record once, then give it its roles.',
      editTitle: 'Edit client',
      editDescription: 'Update this client information.',
      type: 'Client type',
      companyType: 'Company',
      individualType: 'Individual',
      titleLabel: 'Title',
      otherTitle: 'Other',
      customTitle: 'Custom title',
      customTitlePlaceholder: 'Enter custom title',
      firstName: 'First Name',
      lastName: 'Last Name',
      companyName: 'Company Name',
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
      billingEmail: 'Billing Email',
      companyPhone: 'Company Phone',
      privatePhone: 'Private Phone',
      mobilePhone: 'Mobile Phone',
      sameAsMain: 'Same as main',
      jobTitle: 'Job title',
      contactPerson: 'Contact person',
      contactPersonHint: 'Optional: the person you deal with at this company (e.g. fleet manager). Printed as "Attn:" on quotes and invoices; their e-mail is the main e-mail and their phone the mobile below.',
      website: 'Website',
      additionalDescription: 'Additional Description',
      cancel: 'Cancel',
      saving: 'Saving...',
      saveCreate: 'Save contact',
      saveEdit: 'Save changes',
    },
    fr: {
      typeRequired: 'Le type de client est requis',
      companyNameRequired: "Le nom de l'entreprise est requis",
      firstNameRequired: 'Le pr\u00e9nom est requis',
      lastNameRequired: 'Le nom est requis',
      missingClientId: 'Identifiant du client manquant pour la modification',
      failedCreate: 'Impossible de cr\u00e9er le client',
      failedUpdate: 'Impossible de modifier le client',
      created: 'Contact cr\u00e9\u00e9',
      updated: 'Contact mis \u00e0 jour',
      addTitle: 'Ajouter un client',
      addDescription: 'Cr\u00e9ez la fiche une seule fois, puis donnez-lui ses r\u00f4les.',
      editTitle: 'Modifier le client',
      editDescription: 'Mettez \u00e0 jour les informations de ce client.',
      type: 'Type de client',
      companyType: 'Entreprise',
      individualType: 'Particulier',
      titleLabel: 'Civilit\u00e9',
      otherTitle: 'Autre',
      customTitle: 'Civilit\u00e9 personnalis\u00e9e',
      customTitlePlaceholder: 'Saisissez une civilit\u00e9',
      firstName: 'Pr\u00e9nom',
      lastName: 'Nom',
      companyName: "Nom de l'entreprise",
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
      billingEmail: 'E-mail de facturation',
      companyPhone: 'T\u00e9l\u00e9phone entreprise',
      privatePhone: 'T\u00e9l\u00e9phone priv\u00e9',
      mobilePhone: 'T\u00e9l\u00e9phone mobile',
      sameAsMain: 'Identique au principal',
      jobTitle: 'Fonction / poste',
      contactPerson: 'Personne de contact',
      contactPersonHint: 'Facultatif : votre interlocuteur dans la société (ex. gestionnaire de flotte). Imprimé « À l’attention de » sur les devis et factures ; son e-mail est l’e-mail responsable et son téléphone le mobile ci-dessous.',
      website: 'Site web',
      additionalDescription: 'Description compl\u00e9mentaire',
      cancel: 'Annuler',
      saving: 'Enregistrement...',
      saveCreate: 'Enregistrer le contact',
      saveEdit: 'Enregistrer les modifications',
    },
  }[locale], locale);

  const [loading, setLoading] = useState(false);
  const [customFields, setCustomFields] = useState<CustomFieldValues>(() => ({ ...(initialData?.customFields ?? {}) }));
  const [customFieldErrors, setCustomFieldErrors] = useState<CustomFieldErrors | null>(null);
  const [titleSelection, setTitleSelection] = useState<TitleSelectValue>('Mr');
  const [customTitle, setCustomTitle] = useState('');
  // An existing contact without a role is an ordinary client: the form says so.
  const [roles, setRoles] = useState<ClientRole[]>(() => {
    const current = clientRolesOf(initialData?.roles);
    return current.length > 0 ? current : [isEditMode ? 'client' : (defaultRole ?? 'client')];
  });
  const [form, setForm] = useState({
    clientType: '' as '' | ClientType,
    title: 'Mr',
    firstName: '',
    lastName: '',
    companyName: '',
    vatNumber: '',
    rcsNumber: '',
    businessAuthorizationNumber: '',
    matriculeNumber: '',
    streetNumber: '',
    streetName: '',
    postalCode: '',
    city: '',
    country: '',
    bankName: '',
    iban: '',
    responsibleEmail: '',
    billingEmail: '',
    companyPhone: '',
    privatePhone: '',
    mobilePhone: '',
    jobTitle: '',
    website: '',
    additionalDescription: '',
  });
  const initializedClientIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isEditMode) {
      initializedClientIdRef.current = null;
    }

    if (!isEditMode || !initialData) {
      setTitleSelection('Mr');
      setCustomTitle('');
      return;
    }

    const currentClientId = clientId || null;
    if (initializedClientIdRef.current === currentClientId) {
      return;
    }
    initializedClientIdRef.current = currentClientId;

    const initialTitle = initialData.title?.trim() || '';
    const initialTitleSelection: TitleSelectValue = initialTitle
      ? (isTitlePreset(initialTitle) ? initialTitle : 'Other')
      : 'Mr';

    setTitleSelection(initialTitleSelection);
    setCustomTitle(initialTitleSelection === 'Other' ? initialTitle : '');

    setForm({
      clientType: (initialData.clientType as '' | ClientType | undefined) || '',
      title: initialTitleSelection === 'Other' ? initialTitle : initialTitle || 'Mr',
      firstName: initialData.firstName || '',
      lastName: initialData.lastName || '',
      companyName: initialData.companyName || '',
      vatNumber: initialData.vatNumber || '',
      rcsNumber: initialData.rcsNumber || '',
      businessAuthorizationNumber: initialData.businessAuthorizationNumber || '',
      matriculeNumber: initialData.matriculeNumber || '',
      streetNumber: initialData.addressDetails?.streetNumber || '',
      streetName: initialData.addressDetails?.streetName || '',
      postalCode: initialData.addressDetails?.postalCode || '',
      city: initialData.addressDetails?.city || '',
      country: initialData.addressDetails?.country || '',
      bankName: initialData.bankName || '',
      iban: initialData.iban || '',
      responsibleEmail: initialData.responsibleEmail || '',
      billingEmail: initialData.billingEmail || '',
      companyPhone: initialData.companyPhone || '',
      privatePhone: initialData.privatePhone || '',
      mobilePhone: initialData.mobilePhone || '',
      jobTitle: initialData.jobTitle || '',
      website: initialData.website || '',
      additionalDescription: initialData.additionalDescription || '',
    });
  }, [clientId, initialData, isEditMode]);

  function handleTitleSelectionChange(value: TitleSelectValue) {
    setTitleSelection(value);
    setForm((prev) => ({
      ...prev,
      title: value === 'Other' ? (customTitle || (isTitlePreset(prev.title) ? '' : prev.title)) : value,
    }));
  }

  function handleCustomTitleChange(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setCustomTitle(value);
    setForm((prev) => ({
      ...prev,
      title: value,
    }));
  }

  // Client spec 21 Dec 2026 §1.1 (G1): closing the sheet (or leaving the page) with changes asks first.
  const snapshot = useDirtySnapshot({ form, customFields, titleSelection, customTitle }, 'open');
  const leaveGuard = useUnsavedChangesGuard({ isDirty: snapshot.dirty, onSave: () => handleSave() });
  const requestClose = () => leaveGuard.requestLeave(onClose);

  async function handleSave(): Promise<boolean> {
    if (!form.clientType) {
      toast.error(t.typeRequired);
      return false;
    }
    if (form.clientType === 'company' && !form.companyName.trim()) {
      toast.error(t.companyNameRequired);
      return false;
    }
    if (form.clientType === 'individual' && !form.firstName.trim()) {
      toast.error(t.firstNameRequired);
      return false;
    }
    if (form.clientType === 'individual' && !form.lastName.trim()) {
      toast.error(t.lastNameRequired);
      return false;
    }

    setLoading(true);
    try {
      if (isEditMode && !clientId) {
        throw new Error(t.missingClientId);
      }

      const valueOr = (value: string, whenEmpty: null | undefined) => {
        const trimmed = value.trim();
        return trimmed ? trimmed : whenEmpty;
      };
      const emptyValue = isEditMode ? null : undefined;

      const payload = {
        clientType: form.clientType,
        fullName:
          form.clientType === 'company'
            ? form.companyName.trim()
            : `${form.firstName} ${form.lastName}`.trim(),
        companyName: form.clientType === 'company' ? valueOr(form.companyName, emptyValue) : emptyValue,
        // Garage report 18 Dec 2026 (FG1): a company keeps its contact person (civility, first / last name).
        title:
          form.clientType === 'individual' || form.firstName.trim() || form.lastName.trim() ? valueOr(form.title, emptyValue) : emptyValue,
        firstName: valueOr(form.firstName, emptyValue),
        lastName: valueOr(form.lastName, emptyValue),
        vatNumber: form.clientType === 'company' ? valueOr(form.vatNumber, emptyValue) : emptyValue,
        rcsNumber: form.clientType === 'company' ? valueOr(form.rcsNumber, emptyValue) : emptyValue,
        businessAuthorizationNumber:
          form.clientType === 'company' ? valueOr(form.businessAuthorizationNumber, emptyValue) : emptyValue,
        matriculeNumber: form.clientType === 'company' ? valueOr(form.matriculeNumber, emptyValue) : emptyValue,
        addressDetails: {
          streetNumber: valueOr(form.streetNumber, emptyValue),
          streetName: valueOr(form.streetName, emptyValue),
          postalCode: valueOr(form.postalCode, emptyValue),
          city: valueOr(form.city, emptyValue),
          country: valueOr(form.country, emptyValue),
        },
        bankName: valueOr(form.bankName, emptyValue),
        iban: valueOr(form.iban, emptyValue),
        responsibleEmail: valueOr(form.responsibleEmail, emptyValue),
        billingEmail: valueOr(form.billingEmail, emptyValue),
        companyPhone: form.clientType === 'company' ? valueOr(form.companyPhone, emptyValue) : emptyValue,
        privatePhone: form.clientType === 'individual' ? valueOr(form.privatePhone, emptyValue) : emptyValue,
        mobilePhone: valueOr(form.mobilePhone, emptyValue),
        // Client report 17 Dec 2026 (R24).
        jobTitle: valueOr(form.jobTitle, emptyValue),
        website: valueOr(form.website, emptyValue),
        additionalDescription: valueOr(form.additionalDescription, emptyValue),
        roles,
        billingAddress: isEditMode ? (initialData?.billingAddress ?? null) : undefined,
        customFields,
      };

      const endpoint = isEditMode ? `/api/clients/${clientId}` : '/api/clients';
      const method = isEditMode ? 'PATCH' : 'POST';

      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as {
        success: boolean;
        message?: string;
        data?: {
          _id: string;
          clientType?: ClientType;
          fullName: string;
          email?: string | null;
          phone?: string | null;
          address?: string | null;
          companyName?: string | null;
          vatNumber?: string | null;
          firstName?: string | null;
          lastName?: string | null;
          title?: string | null;
          jobTitle?: string | null;
          website?: string | null;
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
          addressDetails?: {
            streetNumber?: string | null;
            streetName?: string | null;
            postalCode?: string | null;
            city?: string | null;
            country?: string | null;
          } | null;
        };
      };
      if (!response.ok || !data.success) {
        setCustomFieldErrors(extractCustomFieldErrors(data));
        throw new Error(localizeServerMessage(data.message || (isEditMode ? t.failedUpdate : t.failedCreate)));
      }
      setCustomFieldErrors(null);

      toast.success(isEditMode ? t.updated : t.created);
      if (data.data) {
        if (isEditMode) {
          onUpdated?.(data.data);
        } else {
          onCreated?.(data.data);
        }
      }
      onSuccess?.();
      leaveGuard.allowLeave();
      onClose();
      return true;
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, isEditMode ? t.failedUpdate : t.failedCreate));
      return false;
    } finally {
      setLoading(false);
    }
  }

  const showCustomTitleField =
    form.clientType === 'individual' &&
    (titleSelection === 'Other' || (form.title.trim().length > 0 && !isTitlePreset(form.title.trim())));

  return (
    <BaseAddModal
      title={isEditMode ? t.editTitle : (createTitle ?? t.addTitle)}
      description={isEditMode ? t.editDescription : t.addDescription}
      onClose={requestClose}
      guard={false}
      panelClassName="sm:max-w-3xl"
    >
      <div className="mx-auto w-full max-w-2xl space-y-4">
        <div className="space-y-1.5">
          <FieldLabel text={t.type} required />
          <div className="mx-auto grid w-full max-w-sm grid-cols-1 gap-2 sm:max-w-none sm:grid-cols-2">
            <Button
              type="button"
              variant={form.clientType === 'company' ? 'default' : 'outline'}
              className="w-full"
              onClick={() => setForm((p) => ({ ...p, clientType: 'company' }))}
            >
              {t.companyType}
            </Button>
            <Button
              type="button"
              variant={form.clientType === 'individual' ? 'default' : 'outline'}
              className="w-full"
              onClick={() => setForm((p) => ({ ...p, clientType: 'individual' }))}
            >
              {t.individualType}
            </Button>
          </div>
        </div>

        {form.clientType ? <RolePicker value={roles} onChange={setRoles} disabled={loading} /> : null}
        {!isEditMode && form.clientType ? (
          <DuplicateContactNotice
            name={form.clientType === 'company' ? form.companyName : `${form.firstName} ${form.lastName}`.trim()}
            vatNumber={form.clientType === 'company' ? form.vatNumber : undefined}
            roles={roles}
            onDone={onClose}
            onUseExisting={onUseExisting}
          />
        ) : null}

        {form.clientType === 'company' ? (
          <>
            <div className="space-y-1.5"><FieldLabel text={t.companyName} required htmlFor="client-field-companyName" /><Input id="client-field-companyName" {...noAutofill('client-companyName')} value={form.companyName} onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))} /></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.vatNumber} htmlFor="client-field-vatNumber" /><Input id="client-field-vatNumber" value={form.vatNumber} onChange={(e) => setForm((p) => ({ ...p, vatNumber: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.rcsNumber} htmlFor="client-field-rcsNumber" /><Input id="client-field-rcsNumber" value={form.rcsNumber} onChange={(e) => setForm((p) => ({ ...p, rcsNumber: e.target.value }))} /></div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.businessAuthorizationNumber} htmlFor="client-field-businessAuthorizationNumber" /><Input id="client-field-businessAuthorizationNumber" value={form.businessAuthorizationNumber} onChange={(e) => setForm((p) => ({ ...p, businessAuthorizationNumber: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.matriculeNumber} htmlFor="client-field-matriculeNumber" /><Input id="client-field-matriculeNumber" value={form.matriculeNumber} onChange={(e) => setForm((p) => ({ ...p, matriculeNumber: e.target.value }))} /></div>
            </div>
            {/* Garage report 18 Dec 2026 (FG1): the person to contact at the company (fleet manager…), printed on
                documents as « À l'attention de ». Their e-mail is the « E-mail responsable », their phone the mobile. */}
            <fieldset className="space-y-3 rounded-lg border p-3" data-testid="client-contact-person">
              <legend className="px-1 text-sm font-medium">{t.contactPerson}</legend>
              <p className="text-xs text-muted-foreground">{t.contactPersonHint}</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <FieldLabel text={t.titleLabel} htmlFor="client-field-contact-title" />
                  <Select value={titleSelection} onValueChange={(value) => handleTitleSelectionChange(value as TitleSelectValue)}>
                    <SelectTrigger id="client-field-contact-title" className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Mr">Mr</SelectItem>
                      <SelectItem value="Mrs">Mrs</SelectItem>
                      <SelectItem value="Other">{t.otherTitle}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5"><FieldLabel text={t.firstName} htmlFor="client-field-contact-firstName" /><Input id="client-field-contact-firstName" {...noAutofill('client-contact-firstName')} value={form.firstName} onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))} data-testid="client-contact-firstName" /></div>
                <div className="space-y-1.5"><FieldLabel text={t.lastName} htmlFor="client-field-contact-lastName" /><Input id="client-field-contact-lastName" {...noAutofill('client-contact-lastName')} value={form.lastName} onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))} data-testid="client-contact-lastName" /></div>
              </div>
              {showCustomTitleField ? (
                <div className="space-y-1.5">
                  <FieldLabel text={t.customTitle} htmlFor="client-field-contact-customTitle" />
                  <Input id="client-field-contact-customTitle" value={customTitle} placeholder={t.customTitlePlaceholder} onChange={handleCustomTitleChange} />
                </div>
              ) : null}
            </fieldset>
          </>
        ) : null}

        {form.clientType === 'individual' ? (
          <>
            <div className="space-y-1.5">
              <FieldLabel text={t.titleLabel} htmlFor="client-field-title" />
              <Select value={titleSelection} onValueChange={(value) => handleTitleSelectionChange(value as TitleSelectValue)}>
                <SelectTrigger id="client-field-title" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Mr">Mr</SelectItem>
                  <SelectItem value="Mrs">Mrs</SelectItem>
                  <SelectItem value="Other">{t.otherTitle}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {showCustomTitleField ? (
              <div className="space-y-1.5">
                <FieldLabel text={t.customTitle} htmlFor="client-field-customTitle" />
                <Input
                  id="client-field-customTitle"
                  value={customTitle}
                  placeholder={t.customTitlePlaceholder}
                  onChange={handleCustomTitleChange}
                />
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.firstName} required htmlFor="client-field-firstName" /><Input id="client-field-firstName" {...noAutofill('client-firstName')} value={form.firstName} onChange={(e) => setForm((p) => ({ ...p, firstName: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.lastName} required htmlFor="client-field-lastName" /><Input id="client-field-lastName" {...noAutofill('client-lastName')} value={form.lastName} onChange={(e) => setForm((p) => ({ ...p, lastName: e.target.value }))} /></div>
            </div>
          </>
        ) : null}

        {form.clientType ? (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.streetNumber} htmlFor="client-field-streetNumber" /><Input id="client-field-streetNumber" {...noAutofill('client-streetNumber')} value={form.streetNumber} onChange={(e) => setForm((p) => ({ ...p, streetNumber: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.streetName} htmlFor="client-field-streetName" /><Input id="client-field-streetName" {...noAutofill('client-streetName')} value={form.streetName} onChange={(e) => setForm((p) => ({ ...p, streetName: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.postalCode} htmlFor="client-field-postalCode" /><Input id="client-field-postalCode" {...noAutofill('client-postalCode')} value={form.postalCode} onChange={(e) => setForm((p) => ({ ...p, postalCode: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.city} htmlFor="client-field-city" /><Input id="client-field-city" {...noAutofill('client-city')} value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} /></div>
              <div className="space-y-1.5 sm:col-span-2"><FieldLabel text={t.country} htmlFor="client-field-country" /><CountrySelect id="client-field-country" testId="client-field-country" value={form.country} onChange={(country) => setForm((p) => ({ ...p, country }))} locale={locale === 'en' ? 'en' : 'fr'} mode="name" /></div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.bankName} htmlFor="client-field-bankName" /><Input id="client-field-bankName" value={form.bankName} onChange={(e) => setForm((p) => ({ ...p, bankName: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.iban} htmlFor="client-field-iban" /><Input id="client-field-iban" value={form.iban} onChange={(e) => setForm((p) => ({ ...p, iban: e.target.value }))} /></div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.responsibleEmail} htmlFor="client-field-responsibleEmail" /><Input id="client-field-responsibleEmail" type="email" value={form.responsibleEmail} onChange={(e) => setForm((p) => ({ ...p, responsibleEmail: e.target.value }))} /></div>
              <div className="space-y-1.5">
                <FieldLabel
                  text={t.billingEmail}
                  htmlFor="client-field-billingEmail"
                  action={
                    <FieldActionButton
                      text={t.sameAsMain}
                      onClick={() => setForm((p) => ({ ...p, billingEmail: p.responsibleEmail }))}
                      disabled={!form.responsibleEmail.trim()}
                    />
                  }
                />
                <Input id="client-field-billingEmail" type="email" value={form.billingEmail} onChange={(e) => setForm((p) => ({ ...p, billingEmail: e.target.value }))} />
              </div>
            </div>
            {form.clientType === 'company' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5"><FieldLabel text={t.companyPhone} htmlFor="client-field-companyPhone" /><Input id="client-field-companyPhone" value={form.companyPhone} onChange={(e) => setForm((p) => ({ ...p, companyPhone: e.target.value }))} /></div>
                <div className="space-y-1.5">
                  <FieldLabel
                    text={t.mobilePhone}
                    htmlFor="client-field-mobilePhone"
                    action={
                      <FieldActionButton
                        text={t.sameAsMain}
                        onClick={() => setForm((p) => ({ ...p, mobilePhone: p.companyPhone }))}
                        disabled={!form.companyPhone.trim()}
                      />
                    }
                  />
                  <Input id="client-field-mobilePhone" value={form.mobilePhone} onChange={(e) => setForm((p) => ({ ...p, mobilePhone: e.target.value }))} />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5"><FieldLabel text={t.privatePhone} htmlFor="client-field-privatePhone" /><Input id="client-field-privatePhone" value={form.privatePhone} onChange={(e) => setForm((p) => ({ ...p, privatePhone: e.target.value }))} /></div>
                <div className="space-y-1.5">
                  <FieldLabel
                    text={t.mobilePhone}
                    htmlFor="client-field-mobilePhone"
                    action={
                      <FieldActionButton
                        text={t.sameAsMain}
                        onClick={() => setForm((p) => ({ ...p, mobilePhone: p.privatePhone }))}
                        disabled={!form.privatePhone.trim()}
                      />
                    }
                  />
                  <Input id="client-field-mobilePhone" value={form.mobilePhone} onChange={(e) => setForm((p) => ({ ...p, mobilePhone: e.target.value }))} />
                </div>
              </div>
            )}
            {/* Client report 17 Dec 2026 (R24): job title (fonction / poste) and website. */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><FieldLabel text={t.jobTitle} htmlFor="client-field-jobTitle" /><Input id="client-field-jobTitle" value={form.jobTitle} onChange={(e) => setForm((p) => ({ ...p, jobTitle: e.target.value }))} /></div>
              <div className="space-y-1.5"><FieldLabel text={t.website} htmlFor="client-field-website" /><Input id="client-field-website" inputMode="url" placeholder="https://" value={form.website} onChange={(e) => setForm((p) => ({ ...p, website: e.target.value }))} /></div>
            </div>
            <div className="space-y-1.5">
              <FieldLabel text={t.additionalDescription} htmlFor="client-field-additionalDescription" />
              <textarea
                id="client-field-additionalDescription"
                className="min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                value={form.additionalDescription}
                onChange={(e) => setForm((p) => ({ ...p, additionalDescription: e.target.value }))}
              />
            </div>
          </>
        ) : null}
        {form.clientType ? (
          <CustomFieldsSection entity="client" value={customFields} onChange={setCustomFields} errors={customFieldErrors} disabled={loading} />
        ) : null}
      </div>

      <div className="mx-auto mt-5 flex w-full max-w-2xl flex-col-reverse items-stretch justify-center gap-2 sm:flex-row sm:justify-end">
        <Button className="w-full sm:w-auto" variant="outline" onClick={requestClose}>{t.cancel}</Button>
        <Button className="w-full sm:w-auto" onClick={handleSave} disabled={loading}>{loading ? t.saving : isEditMode ? t.saveEdit : t.saveCreate}</Button>
      </div>
    </BaseAddModal>
  );
}
