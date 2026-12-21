'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { CustomFieldsSection, extractCustomFieldErrors, type CustomFieldErrors } from '@/components/custom-fields/CustomFieldsSection';
import type { CustomFieldValues } from '@/lib/custom-fields/constants';
import { Loader2, PaperclipIcon, UploadIcon } from 'lucide-react';

import { createCatalogueItemSchema, updateCatalogueItemSchema } from '@/validators/catalogue.schema';
import { resolveTranslatedText } from '@/lib/i18n/messages';
import { amountInputText, formatPercentNumber, parseLocaleDecimal } from '@/lib/i18n/number-format';
import { eurosToCents } from '@/lib/price';
import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { useCompanyDefaults } from '@/hooks/useCompanyDefaults';
import { hasModuleActionAccess } from '@/lib/route-access';
import { Button } from '@/components/ui/button';
import { Thumbnail } from '@/components/ui/thumbnail';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UNIT_DATALIST_ID, UnitDatalist } from '@/components/ui/unit-datalist';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';
import { publicAssetSrc } from '@/lib/storage/public-asset';

type CatalogueType = 'product' | 'service';
type CatalogueCurrency = 'EUR';
// Luxembourg rates, the company default (Settings → Company defaults may narrow or change them).
const VAT_PRESET_OPTIONS: readonly number[] = [17, 14, 8, 3, 0];
const DEFAULT_VAT_RATE = 17;
const ALLOWED_ATTACHMENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
] as const;
const MAX_ATTACHMENT_SIZE = 8 * 1024 * 1024;

export interface CatalogueItemFormValue {
  _id: string;
  name: string;
  type: CatalogueType;
  priceExcludingTax: number;
  priceIncludingTax: number;
  vatRate: number;
  currency: CatalogueCurrency;
  description?: string | null;
  unit?: string | null;
  attachmentUrl?: string | null;
  attachmentKey?: string | null;
  attachmentMimeType?: string | null;
  attachmentName?: string | null;
  customFields?: CustomFieldValues | null;
  /** M03/F6: cents excl. VAT; absent without catalogue:manage or projectFinancials:view (stripped by the API). */
  costPriceExcludingTax?: number | null;
  marginPct?: number | null;
}

interface CatalogueItemModalProps {
  open: boolean;
  mode: 'add' | 'edit';
  item?: CatalogueItemFormValue | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  /** M03/F6: shows the cost price field (catalogue:manage or projectFinancials:view, M03-D42). */
  canViewCost?: boolean;
}

interface FieldErrors {
  name?: string;
  type?: string;
  priceInput?: string;
  costInput?: string;
  vatRate?: string;
  currency?: string;
  description?: string;
  unit?: string;
  attachment?: string;
}

function issueToField(path: PropertyKey[]): keyof FieldErrors | null {
  const first = path[0];
  if (typeof first !== 'string') {
    return null;
  }

  if (first === 'name') return 'name';
  if (first === 'type') return 'type';
  if (first === 'vatRate') return 'vatRate';
  if (first === 'description') return 'description';
  if (first === 'unit') return 'unit';
  if (first === 'priceExcludingTax') return 'priceInput';
  if (first === 'costPriceExcludingTax') return 'costInput';
  if (first === 'currency') return 'currency';
  if (first === 'attachmentUrl' || first === 'attachmentKey' || first === 'attachmentMimeType' || first === 'attachmentName') {
    return 'attachment';
  }
  return null;
}

export default function CatalogueItemModal({ open, mode, item, onClose, onSaved, canViewCost = false }: CatalogueItemModalProps) {
  const { locale } = useLocale();
  const t = companyText({
    en: {
      newTitle: 'New product/service',
      editTitle: 'Edit',
      close: 'Close modal',
      subtitleAdd: 'Create a reusable catalogue item for quotes.',
      subtitleEdit: 'Update this catalogue item.',
      name: 'Name',
      type: 'Type',
      product: 'Product',
      service: 'Service',
      priceExcludingTax: 'Unit price excl. VAT',
      costPrice: 'Cost price excl. VAT',
      // G-02: the rule is stated with the figure: margin on the sale price excl. VAT, not a markup on the cost.
      marginPreview: (amount: string, pct: string) => `Margin: €${amount} excl. VAT per unit, ${pct} of the sale price`,
      marginUnknown: 'Margin shown once a cost price is entered.',
      invalidAmount: 'Enter an amount such as 120 or 120.50',
      priceIncludingTax: 'Unit price incl. VAT',
      vatRate: 'VAT rate',
      vatCustom: 'Custom VAT',
      vatOther: 'Other',
      currency: 'Currency',
      currencyEur: 'Euro (EUR, €)',
      currencyHint: 'All catalogue prices are in euros.',
      attachment: 'Attachment',
      viewAttachment: 'View file',
      replaceAttachment: 'Replace file',
      uploadAttachment: 'Upload file',
      removeAttachment: 'Remove file',
      uploading: 'Uploading...',
      attachmentHint: 'PNG, JPG, WEBP, GIF or PDF (max 8 MB)',
      description: 'Description',
      descriptionPlaceholder: 'Optional details about this item',
      unit: 'Unit',
      unitHint: 'Used on quote lines (m², hour, lump sum…)',
      cancel: 'Cancel',
      saveAdd: 'Save item',
      saveEdit: 'Save changes',
      saving: 'Saving...',
      genericError: 'Failed to save item',
      requiredName: 'Name is required',
      requiredType: 'Type is required',
      requiredPrice: 'Price is required',
      requiredVat: 'VAT rate is required',
      attachmentTypeError: 'Unsupported file type',
      attachmentSizeError: 'File is too large (max 8 MB)',
      attachmentUploadError: 'Failed to upload file',
    },
    fr: {
      newTitle: 'Nouveau produit/service',
      editTitle: 'Modifier',
      close: 'Fermer la fenêtre',
      subtitleAdd: 'Créez un élément catalogue réutilisable pour les devis.',
      subtitleEdit: 'Mettez à jour cet élément catalogue.',
      name: 'Nom',
      type: 'Type',
      product: 'Produit',
      service: 'Service',
      priceExcludingTax: 'Prix unitaire HT',
      costPrice: 'Prix de revient HT',
      marginPreview: (amount: string, pct: string) => `Marge : ${amount}\u00a0€ HT par unité, soit ${pct} du prix de vente`,
      marginUnknown: 'La marge s’affiche dès qu’un prix de revient est saisi.',
      invalidAmount: 'Saisissez un montant, par exemple 120 ou 120,50',
      priceIncludingTax: 'Prix unitaire TTC',
      vatRate: 'Taux de TVA',
      vatCustom: 'TVA personnalisée',
      vatOther: 'Autre',
      currency: 'Devise',
      currencyEur: 'Euro (EUR, €)',
      currencyHint: 'Tous les prix du catalogue sont en euros.',
      attachment: 'Pièce jointe',
      viewAttachment: 'Voir le fichier',
      replaceAttachment: 'Remplacer le fichier',
      uploadAttachment: 'Ajouter une pièce jointe',
      removeAttachment: 'Retirer la pièce jointe',
      uploading: 'Téléchargement...',
      attachmentHint: 'PNG, JPG, WEBP, GIF ou PDF (max 8 Mo)',
      description: 'Description',
      descriptionPlaceholder: 'Détails optionnels sur cet élément',
      unit: 'Unité',
      unitHint: 'Reprise sur les lignes de devis (m², heure, forfait…)',
      cancel: 'Annuler',
      saveAdd: "Enregistrer l'élément",
      saveEdit: 'Enregistrer les modifications',
      saving: 'Enregistrement...',
      genericError: "Impossible d'enregistrer l'élément",
      requiredName: 'Le nom est requis',
      requiredType: 'Le type est requis',
      requiredPrice: 'Le prix est requis',
      requiredVat: 'Le taux TVA est requis',
      attachmentTypeError: 'Type de fichier non supporté',
      attachmentSizeError: 'Le fichier est trop volumineux (max 8 Mo)',
      attachmentUploadError: 'Impossible de télécharger la pièce jointe',
    },
  }[locale], locale);

  const [name, setName] = useState('');
  const [type, setType] = useState<CatalogueType | ''>('');
  const [priceInput, setPriceInput] = useState('');
  const [costInput, setCostInput] = useState('');
  const { user } = useAuthMe();
  const canReadDefaults = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'view' });
  const { data: companyDefaults } = useCompanyDefaults(canReadDefaults);
  // The rates the company allows (Settings → Company defaults), highest first; the built-in list without access.
  const vatPresets = useMemo<readonly number[]>(() => {
    const allowed = companyDefaults?.defaults.allowedVatRates;
    return allowed && allowed.length > 0 ? [...allowed].sort((a, b) => b - a) : VAT_PRESET_OPTIONS;
  }, [companyDefaults]);
  const newItemVatRate = companyDefaults?.defaults.defaultVatRate ?? DEFAULT_VAT_RATE;
  const [vatRate, setVatRate] = useState(String(DEFAULT_VAT_RATE));
  const [vatMode, setVatMode] = useState<'preset' | 'custom'>('preset');
  const vatTouchedRef = useRef(false);
  // A rate outside the list (an older item, or one the company no longer offers) shows in the "Other" field.
  const vatIsCustom = vatMode === 'custom' || !vatPresets.includes(Number(vatRate));
  const [currency, setCurrency] = useState<CatalogueCurrency>('EUR');
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [attachmentKey, setAttachmentKey] = useState<string | null>(null);
  const [attachmentMimeType, setAttachmentMimeType] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [description, setDescription] = useState('');
  const [unit, setUnit] = useState('');
  const [saving, setSaving] = useState(false);
  // G-01: a second click before React re-renders with saving=true must not send a second POST.
  const submittingRef = useRef(false);
  const [customFields, setCustomFields] = useState<CustomFieldValues>({});
  const [customFieldErrors, setCustomFieldErrors] = useState<CustomFieldErrors | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const initializedSessionKeyRef = useRef<string | null>(null);

  const unitPriceExcludingTax = useMemo(() => {
    const parsed = parseLocaleDecimal(priceInput);
    return parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [priceInput]);

  // M03/F6: live margin preview, same formula as lib/financials/catalogue.ts catalogueMarginPct.
  // G-02: a blank cost is "unknown" (no margin); 0 is a real cost (100 % margin).
  const costMargin = useMemo(() => {
    const cost = parseLocaleDecimal(costInput);
    if (cost === null || !Number.isFinite(cost) || cost < 0 || unitPriceExcludingTax <= 0) return null;
    return {
      pct: ((unitPriceExcludingTax - cost) / unitPriceExcludingTax) * 100,
      cents: Math.round(unitPriceExcludingTax * 100) - Math.round(cost * 100),
    };
  }, [costInput, unitPriceExcludingTax]);

  // Same rounding as the server (db/repository/catalogue.ts toPriceIncludingTax): from cents, so 120,50 € HT at 17 % shows 140,99 €.
  const unitPriceIncludingTaxCents = useMemo(
    () => Math.round(Math.round(unitPriceExcludingTax * 100) * (1 + Number(vatRate || 0) / 100)),
    [unitPriceExcludingTax, vatRate]
  );

  useEffect(() => {
    if (!open) {
      initializedSessionKeyRef.current = null;
      return;
    }

    const sessionKey = `${mode}:${item?._id || 'new-item'}`;
    if (initializedSessionKeyRef.current === sessionKey) {
      return;
    }
    initializedSessionKeyRef.current = sessionKey;

    if (mode === 'edit' && item) {
      setName(item.name);
      setType(item.type);
      setPriceInput(amountInputText(item.priceExcludingTax, locale));
      setCostInput(typeof item.costPriceExcludingTax === 'number' ? amountInputText(item.costPriceExcludingTax, locale) : '');
      setVatRate(String(item.vatRate));
      setVatMode('preset');
      setCurrency(item.currency ?? 'EUR');
      setAttachmentUrl(item.attachmentUrl ?? null);
      setAttachmentKey(item.attachmentKey ?? null);
      setAttachmentMimeType(item.attachmentMimeType ?? null);
      setAttachmentName(item.attachmentName ?? null);
      setDescription(item.description ?? '');
      setUnit(item.unit ?? '');
      setCustomFields({ ...(item.customFields ?? {}) });
    } else {
      setName('');
      setType('');
      setPriceInput('');
      setCostInput('');
      setVatRate(String(DEFAULT_VAT_RATE));
      setVatMode('preset');
      setCurrency('EUR');
      setAttachmentUrl(null);
      setAttachmentKey(null);
      setAttachmentMimeType(null);
      setAttachmentName(null);
      setDescription('');
      setUnit('');
      setCustomFields({});
    }

    vatTouchedRef.current = false;
    setCustomFieldErrors(null);
    setApiError(null);
    setErrors({});
  }, [open, mode, item, locale]);

  // A new item starts at the company's default VAT rate once the company defaults are known (unless changed by hand).
  useEffect(() => {
    if (open && mode === 'add' && !vatTouchedRef.current) {
      setVatRate(String(newItemVatRate));
      setVatMode('preset');
    }
  }, [open, mode, newItemVatRate]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function scrollFieldIntoView(target: EventTarget | null) {
      const container = modalBodyRef.current;
      if (!(target instanceof HTMLElement) || !container || !container.contains(target)) {
        return;
      }

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
          const targetRect = target.getBoundingClientRect();
          const desiredBottom = viewportHeight - 88;

          if (targetRect.bottom > desiredBottom || targetRect.top < 16) {
            target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
          }
        });
      });
    }

    function handleFocusIn(event: FocusEvent) {
      scrollFieldIntoView(event.target);
    }

    function handleViewportChange() {
      scrollFieldIntoView(document.activeElement);
    }

    const viewport = window.visualViewport;

    document.addEventListener('focusin', handleFocusIn);
    viewport?.addEventListener('resize', handleViewportChange);
    viewport?.addEventListener('scroll', handleViewportChange);

    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      viewport?.removeEventListener('resize', handleViewportChange);
      viewport?.removeEventListener('scroll', handleViewportChange);
    };
  }, [open]);

  const title = useMemo(() => {
    if (mode === 'edit' && item?.name) {
      return `${t.editTitle} ${item.name}`;
    }

    return t.newTitle;
  }, [mode, item, t]);

  async function handleAttachmentFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setErrors((prev) => ({ ...prev, attachment: undefined }));

    if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type as (typeof ALLOWED_ATTACHMENT_TYPES)[number])) {
      setErrors((prev) => ({ ...prev, attachment: t.attachmentTypeError }));
      event.target.value = '';
      return;
    }

    if (file.size > MAX_ATTACHMENT_SIZE) {
      setErrors((prev) => ({ ...prev, attachment: t.attachmentSizeError }));
      event.target.value = '';
      return;
    }

    setUploadingAttachment(true);
    try {
      const presignRes = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          folder: 'catalogue',
        }),
      });

      const presignJson = (await presignRes.json()) as {
        success?: boolean;
        message?: string;
        uploadUrl?: string;
        fileUrl?: string;
        key?: string;
      };

      if (!presignRes.ok || !presignJson.success || !presignJson.uploadUrl || !presignJson.fileUrl || !presignJson.key) {
        throw new Error(localizeServerMessage(presignJson.message || t.attachmentUploadError));
      }

      const uploadRes = await fetch(presignJson.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error(t.attachmentUploadError);
      }

      setAttachmentUrl(presignJson.fileUrl);
      setAttachmentKey(presignJson.key);
      setAttachmentMimeType(file.type);
      setAttachmentName(file.name);
    } catch (error) {
      setErrors((prev) => ({
        ...prev,
        attachment: error instanceof Error ? error.message : t.attachmentUploadError,
      }));
    } finally {
      setUploadingAttachment(false);
      event.target.value = '';
    }
  }

  function removeAttachment() {
    setAttachmentUrl(null);
    setAttachmentKey(null);
    setAttachmentMimeType(null);
    setAttachmentName(null);
    setErrors((prev) => ({ ...prev, attachment: undefined }));
  }

  // Client spec 21 Dec 2026 §1.1 (G1): closing the product sheet (or leaving the page) with changes asks first.
  const snapshot = useDirtySnapshot(
    { name, type, priceInput, costInput, vatRate, currency, attachmentKey, description, unit, customFields },
    open ? `${mode}:${item?._id ?? 'new'}` : null,
  );
  const leaveGuard = useUnsavedChangesGuard({ isDirty: open && snapshot.dirty, onSave: () => handleSubmit() });
  const requestClose = () => leaveGuard.requestLeave(onClose);

  async function handleSubmit(): Promise<boolean> {
    if (submittingRef.current) {
      return false;
    }
    setErrors({});
    setApiError(null);

    if (!name.trim() || !priceInput.trim() || !vatRate.trim()) {
      setErrors({
        name: !name.trim() ? t.requiredName : undefined,
        type: !type ? t.requiredType : undefined,
        priceInput: !priceInput.trim() ? t.requiredPrice : undefined,
        vatRate: !vatRate.trim() ? t.requiredVat : undefined,
      });
      return false;
    }

    const priceCents = eurosToCents(priceInput);
    const costCents = costInput.trim() ? eurosToCents(costInput) : null;
    if (!Number.isFinite(priceCents) || priceCents < 0 || (costCents !== null && (!Number.isFinite(costCents) || costCents < 0))) {
      setErrors({
        priceInput: !Number.isFinite(priceCents) || priceCents < 0 ? t.invalidAmount : undefined,
        costInput: costCents !== null && (!Number.isFinite(costCents) || costCents < 0) ? t.invalidAmount : undefined,
      });
      return false;
    }

    const payload = {
      name,
      type,
      priceExcludingTax: priceCents,
      // M03/F6: empty clears the cost (null); the key is omitted when the user cannot see it.
      ...(canViewCost ? { costPriceExcludingTax: costCents } : {}),
      vatRate: Number(vatRate),
      currency,
      attachmentUrl,
      attachmentKey,
      attachmentMimeType,
      attachmentName,
      description: description.trim() ? description : undefined,
      // Client report 16 Dec 2026: blank clears it on edit (null) and omits it on create.
      unit,
      customFields,
    };

    const parsed = mode === 'add'
      ? createCatalogueItemSchema.safeParse(payload)
      : updateCatalogueItemSchema.safeParse(payload);

    if (!parsed.success) {
      const nextErrors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const field = issueToField(issue.path);
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setErrors(nextErrors);
      return false;
    }

    submittingRef.current = true;
    setSaving(true);
    let saved = false;
    try {
      const endpoint = mode === 'add' ? '/api/catalogue' : `/api/catalogue/${item?._id}`;
      const method = mode === 'add' ? 'POST' : 'PATCH';

      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });

      const data = (await response.json()) as {
        success?: boolean;
        message?: string;
        fieldErrors?: Record<string, string[]>;
      };

      if (!response.ok || !data.success) {
        const apiFieldErrors = data.fieldErrors ?? {};
        setErrors((prev) => ({
          ...prev,
          name: apiFieldErrors.name?.[0] ?? prev.name,
          priceInput: apiFieldErrors.priceExcludingTax?.[0] ?? prev.priceInput,
          costInput: apiFieldErrors.costPriceExcludingTax?.[0] ?? prev.costInput,
          vatRate: apiFieldErrors.vatRate?.[0] ?? prev.vatRate,
          currency: apiFieldErrors.currency?.[0] ?? prev.currency,
          type: apiFieldErrors.type?.[0] ?? prev.type,
          description: apiFieldErrors.description?.[0] ?? prev.description,
          attachment:
            apiFieldErrors.attachmentUrl?.[0] ??
            apiFieldErrors.attachmentKey?.[0] ??
            apiFieldErrors.attachmentMimeType?.[0] ??
            apiFieldErrors.attachmentName?.[0] ??
            prev.attachment,
        }));
        setCustomFieldErrors(extractCustomFieldErrors(data));
        throw new Error(localizeServerMessage(data.message || t.genericError));
      }

      saved = true;
    } catch (error) {
      setApiError(error instanceof Error ? error.message : t.genericError);
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }

    if (saved) {
      snapshot.markClean();
      leaveGuard.allowLeave();
      // The item exists now: close even if the list refresh fails, so it cannot be saved twice.
      onClose();
      try {
        await onSaved();
      } catch {
        // The list reloads on its next fetch.
      }
    }
    return saved;
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? requestClose() : undefined)}>
      <DialogContent className="flex w-[calc(100vw-1rem)] max-w-2xl max-h-[calc(100dvh-1rem-var(--app-safe-area-top)-var(--app-safe-area-bottom))] flex-col gap-2.5 overflow-hidden p-3.5 [&_input[data-slot=input]]:focus-visible:ring-2 [&_input[data-slot=input]]:focus-visible:ring-inset [&_select]:focus-visible:ring-2 [&_select]:focus-visible:ring-inset [&_textarea]:focus-visible:ring-2 [&_textarea]:focus-visible:ring-inset sm:max-h-[calc(100dvh-2rem-var(--app-safe-area-top)-var(--app-safe-area-bottom))] sm:p-5">
        <DialogHeader className="gap-1 px-1">
          <DialogTitle className="pr-8 text-base sm:text-lg">{title}</DialogTitle>
          <DialogDescription className="text-xs sm:text-sm">{mode === 'add' ? t.subtitleAdd : t.subtitleEdit}</DialogDescription>
        </DialogHeader>

        {apiError ? <ErrorMessage message={apiError} /> : null}

        <div ref={modalBodyRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-1 pt-0.5 text-sm">
          <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-2.5 sm:gap-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="catalogue-name" className="text-xs">{t.name}</Label>
              <Input
                id="catalogue-name"
                className="text-sm md:text-sm"
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={Boolean(errors.name)}
              />
              {errors.name ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.name)}</p> : null}
            </div>
            {/* Client report 16 Dec 2026: the unit a quote line takes when this item is picked. */}
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="catalogue-unit" className="text-xs">{t.unit}</Label>
              <UnitDatalist locale={locale === 'fr' ? 'fr' : 'en'} />
              <Input
                id="catalogue-unit"
                className="text-sm md:text-sm"
                value={unit}
                maxLength={20}
                list={UNIT_DATALIST_ID}
                title={t.unitHint}
                autoComplete="off"
                onChange={(e) => setUnit(e.target.value)}
                aria-invalid={Boolean(errors.unit)}
              />
              {errors.unit ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.unit)}</p> : null}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{t.type}</Label>
            <div className={`grid grid-cols-2 rounded-lg border p-1.5 ${errors.type ? 'border-destructive' : 'border-border'}`}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={`${
                  type === 'product'
                    ? 'bg-(--color-background-info) text-(--color-text-info) hover:bg-(--color-background-info) hover:text-(--color-text-info)'
                    : 'text-foreground/75 hover:bg-muted/60 hover:text-foreground'
                }`}
                onClick={() => setType('product')}
              >
                {t.product}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className={`${
                  type === 'service'
                    ? 'bg-[#EEEDFE] text-[#2E245F] hover:bg-[#EEEDFE] hover:text-[#2E245F]'
                    : 'text-foreground/75 hover:bg-muted/60 hover:text-foreground'
                }`}
                onClick={() => setType('service')}
              >
                {t.service}
              </Button>
            </div>
            {errors.type ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.type)}</p> : null}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="catalogue-price" className="text-xs">{t.priceExcludingTax}</Label>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-muted-foreground">€</span>
                <Input
                  id="catalogue-price"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  className="no-number-spinner pl-6.5 text-sm md:text-sm"
                  value={priceInput}
                  onChange={(e) => setPriceInput(e.target.value)}
                  aria-invalid={Boolean(errors.priceInput)}
                />
              </div>
              {errors.priceInput ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.priceInput)}</p> : null}
            </div>

            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="catalogue-vat-select" className="text-xs">{t.vatRate}</Label>
              <select
                id="catalogue-vat-select"
                className="flex h-8 w-full rounded-md border border-input bg-transparent px-2.5 py-1 text-sm leading-none shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                value={vatIsCustom ? 'other' : vatRate}
                onChange={(event) => {
                  vatTouchedRef.current = true;
                  const next = event.target.value;
                  if (next === 'other') {
                    setVatMode('custom');
                    if (vatPresets.includes(Number(vatRate))) {
                      setVatRate('');
                    }
                    return;
                  }

                  setVatMode('preset');
                  setVatRate(next);
                }}
              >
                {vatPresets.map((value) => (
                  <option key={value} value={String(value)}>
                    {value}%
                  </option>
                ))}
                <option value="other">{t.vatOther}</option>
              </select>
              {vatIsCustom ? (
                <div className="relative">
                  <Input
                    id="catalogue-vat-custom"
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    className="no-number-spinner pr-6.5 text-sm md:text-sm"
                    value={vatRate}
                    onChange={(e) => {
                      vatTouchedRef.current = true;
                      setVatMode('custom');
                      setVatRate(e.target.value);
                    }}
                    placeholder={t.vatCustom}
                    aria-invalid={Boolean(errors.vatRate)}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[13px] text-muted-foreground">%</span>
                </div>
              ) : null}
              {errors.vatRate ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.vatRate)}</p> : null}
            </div>

            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="catalogue-price-ttc" className="text-xs">{t.priceIncludingTax}</Label>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-muted-foreground">€</span>
                <Input
                  id="catalogue-price-ttc"
                  value={amountInputText(unitPriceIncludingTaxCents, locale)}
                  readOnly
                  className="pl-6.5 text-sm md:text-sm bg-muted/30"
                />
              </div>
            </div>

            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="catalogue-currency" className="text-xs">{t.currency}</Label>
              {/* G-10: the currency spelled out (only euros today); the stored value stays the ISO code. */}
              <Input
                id="catalogue-currency"
                value={currency === 'EUR' ? t.currencyEur : currency}
                readOnly
                aria-describedby="catalogue-currency-hint"
                className="text-sm md:text-sm bg-muted/30"
              />
              <p id="catalogue-currency-hint" className="text-xs text-muted-foreground">{t.currencyHint}</p>
              {errors.currency ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.currency)}</p> : null}
            </div>
          </div>

          {canViewCost ? (
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="catalogue-cost-price" className="text-xs">{t.costPrice}</Label>
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-muted-foreground">€</span>
                  <Input
                    id="catalogue-cost-price"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className="no-number-spinner pl-6.5 text-sm md:text-sm"
                    value={costInput}
                    onChange={(e) => setCostInput(e.target.value)}
                    aria-invalid={Boolean(errors.costInput)}
                    data-testid="catalogue-cost-price"
                  />
                </div>
                {errors.costInput ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.costInput)}</p> : null}
              </div>
              {costMargin !== null ? (
                <p className="self-end pb-1.5 text-xs text-muted-foreground" data-testid="catalogue-margin-preview">
                  {t.marginPreview(amountInputText(costMargin.cents, locale), formatPercentNumber(locale, costMargin.pct, 1, 1))}
                </p>
              ) : !costInput.trim() ? (
                <p className="self-end pb-1.5 text-xs text-muted-foreground" data-testid="catalogue-margin-unknown">
                  {t.marginUnknown}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2">
            <Label className="text-xs">{t.attachment}</Label>
            <div className="rounded-lg border border-border/70 bg-background px-3 py-2">
              {attachmentUrl ? (
                <div className="flex flex-col gap-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Thumbnail
                      src={attachmentUrl}
                      mimeType={attachmentMimeType}
                      alt={attachmentName || t.attachment}
                      icon={PaperclipIcon}
                      className="size-10"
                    />
                    <p className="truncate text-xs text-foreground/90">{attachmentName || attachmentUrl}</p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <a
                      href={publicAssetSrc(attachmentUrl) ?? attachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center justify-center rounded-md border border-input px-2.5 text-xs hover:bg-muted/60"
                    >
                      {t.viewAttachment}
                    </a>

                    <label className="inline-flex">
                      <input
                        type="file"
                        className="hidden"
                        accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                        onChange={handleAttachmentFileChange}
                        disabled={uploadingAttachment || saving}
                      />
                      <span className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-input px-2.5 text-xs hover:bg-muted/60">
                        {uploadingAttachment ? <Loader2 className="size-3.5 animate-spin" /> : <UploadIcon className="size-3.5" />}
                        {uploadingAttachment ? t.uploading : t.replaceAttachment}
                      </span>
                    </label>

                    <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={removeAttachment} disabled={saving || uploadingAttachment}>
                      {t.removeAttachment}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-muted-foreground">{t.attachmentHint}</p>
                  <label className="inline-flex">
                    <input
                      type="file"
                      className="hidden"
                      accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                      onChange={handleAttachmentFileChange}
                      disabled={uploadingAttachment || saving}
                    />
                    <span className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-input px-2.5 text-xs hover:bg-muted/60">
                      {uploadingAttachment ? <Loader2 className="size-3.5 animate-spin" /> : <UploadIcon className="size-3.5" />}
                      {uploadingAttachment ? t.uploading : t.uploadAttachment}
                    </span>
                  </label>
                </div>
              )}
            </div>
            {errors.attachment ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.attachment)}</p> : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="catalogue-description" className="text-xs">{t.description}</Label>
            <textarea
              id="catalogue-description"
              className="min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive sm:text-sm"
              placeholder={t.descriptionPlaceholder}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            {errors.description ? <p className="text-xs text-destructive">{resolveTranslatedText(locale, errors.description)}</p> : null}
          </div>
          <CustomFieldsSection entity="catalogue" value={customFields} onChange={setCustomFields} errors={customFieldErrors} disabled={saving} />
        </div>

        <DialogFooter className="border-t border-border/70 bg-popover px-1 pt-2.5 flex-col gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" size="sm" className="w-full sm:w-auto" onClick={requestClose} disabled={saving}>
            {t.cancel}
          </Button>
          <Button type="button" size="sm" className="w-full sm:w-auto" onClick={handleSubmit} disabled={saving}>
            {saving ? t.saving : mode === 'add' ? t.saveAdd : t.saveEdit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
