'use client';

import { useEffect, useRef, useState } from 'react';
import { useDirtySnapshot, useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard';

import { ArrowUpRightIcon, BanknoteIcon, BuildingIcon, CreditCardIcon, SaveIcon, ShieldCheckIcon, Trash2Icon, UploadIcon } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { toast } from 'sonner';

import { CompanyAdminDocuments } from '@/components/profile/CompanyAdminDocuments';
import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { resolveTranslatedError, translate } from '@/lib/i18n/messages';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { CountrySelect } from '@/components/ui/country-select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthMe } from '@/hooks/useAuthMe';
import { showsSiteWork } from '@/lib/industry/modules';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyLogoSrc } from '@/lib/storage/public-asset';

type StripeConnectStatus = {
  connected: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  onboardingComplete: boolean;
};

interface ProfileForm {
  companyName: string;
  ownerName: string;
  phone: string;
  businessEmail: string;
  streetNumber: string;
  streetName: string;
  postalCode: string;
  city: string;
  country: string;
  vatNumber: string;
  rcsNumber: string;
  businessAuthorizationNumber: string;
  matriculeNumber: string;
  iban: string;
  bankName: string;
  legalIdentifier: string;
  decennaleInsurer: string;
  decennalePolicyNumber: string;
  decennaleValidUntil: string;
  rcInsurer: string;
  rcPolicyNumber: string;
  rcValidUntil: string;
  qualifications: string;
}

const ALLOWED_LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];
const MAX_LOGO_SIZE = 5 * 1024 * 1024; 

const emptyForm: ProfileForm = {
  companyName: '',
  ownerName: '',
  phone: '',
  businessEmail: '',
  streetNumber: '',
  streetName: '',
  postalCode: '',
  city: '',
  country: '',
  vatNumber: '',
  rcsNumber: '',
  businessAuthorizationNumber: '',
  matriculeNumber: '',
  iban: '',
  bankName: '',
  legalIdentifier: '',
  decennaleInsurer: '',
  decennalePolicyNumber: '',
  decennaleValidUntil: '',
  rcInsurer: '',
  rcPolicyNumber: '',
  rcValidUntil: '',
  qualifications: '',
};

export default function ProfilePage() {
  const { locale } = useLocale();
  // Garage QA report 18 Dec 2026 (G9): the ten-year (décennale) insurance and the Qualibat / RGE example belong to
  // building trades; other trades keep their liability insurance and their own qualifications.
  const { user } = useAuthMe();
  const buildingTrade = showsSiteWork(user);
  const t = {
    en: {
      loadFailed: 'Failed to load profile',
      accountHint: 'Your password, notifications and the platform tour are on',
      accountLink: 'My account',
      insuranceTitle: 'Insurance and qualifications',
      insuranceHint: 'Printed on your quotes and invoices when filled in.',
      decennale: 'Ten-year liability insurance',
      rc: 'Professional liability insurance',
      insurer: 'Insurer',
      policyNumber: 'Policy number',
      validUntil: 'Valid until',
      qualifications: 'Qualifications and approvals',
      qualificationsPlaceholder: 'e.g. Qualibat 3311, RGE…',
      qualificationsPlaceholderOther: 'e.g. master mechatronics technician, air-conditioning approval…',
      saveFailed: 'Failed to save profile',
      saved: 'Company profile saved',
      shellTitle: 'Company profile',
      heading: 'Company profile',
      subtitle: 'Configure your business identity and contact details.',
      updateTitle: 'Update company profile',
      createTitle: 'Create company profile',
      viewTitle: 'Company information',
      readOnlyNotice: 'Only company administrators can edit the company profile.',
      notConfiguredNotice: 'Your company administrator has not completed the company profile yet.',
      companyName: 'Company name',
      ownerName: 'Owner name',
      phone: 'Phone',
      businessEmail: 'Business email',
      address: 'Address',
      streetNumber: 'Street number',
      streetName: 'Street name',
      postalCode: 'Postal code',
      city: 'City',
      country: 'Country',
      vat: 'VAT number',
      rcsNumber: 'RCS number',
      businessAuthorizationNumber: 'Business authorization number',
      matriculeNumber: 'Matricule number',
      iban: 'IBAN',
      bankName: 'Bank name',
      legalIdentifier: 'Additional legal identifier',
      saving: 'Saving...',
      saveProfile: 'Save profile',
      logoTitle: 'Company Logo',
      logoSubtitle: 'Used on quotes and invoices. Max 5 MB — JPEG, PNG, WebP or SVG.',
      uploadLogo: 'Upload logo',
      replaceLogo: 'Replace logo',
      deleteLogo: 'Delete logo',
      deleteLogoTitle: 'Delete company logo?',
      deleteLogoDesc: 'The logo will be permanently removed from your profile and future documents.',
      cancel: 'Cancel',
      confirm: 'Delete',
      uploading: 'Uploading...',
      deleting: 'Deleting...',
      logoUploaded: 'Logo uploaded',
      logoDeleted: 'Logo deleted',
      logoUploadFailed: 'Failed to upload logo',
      logoDeleteFailed: 'Failed to delete logo',
      logoTypeError: 'Invalid file type. Accepted: JPEG, PNG, WebP, SVG',
      logoSizeError: 'File too large. Maximum size is 5 MB',
      stripeTitle: 'Stripe payments',
      stripeSubtitle: 'Connect Stripe to receive online invoice payments directly to your bank account.',
      stripeConnectedBadge: 'Connected',
      stripePendingBadge: 'Pending verification',
      stripeDisconnectedBadge: 'Not connected',
      stripeCta: 'Manage Stripe settings',
      stripeFeatureSettlement: 'Direct settlement to your bank account',
      stripeFeatureSecurity: 'Secure checkout hosted by Stripe',
      stripeFeatureAutomation: 'Automatic invoice payment tracking',
    },
    fr: {
      loadFailed: 'Impossible de charger le profil',
      accountHint: 'Votre mot de passe, vos notifications et la visite guidée sont dans',
      accountLink: 'Mon compte',
      insuranceTitle: 'Assurances et qualifications',
      insuranceHint: 'Imprimées sur vos devis et factures lorsqu’elles sont renseignées.',
      decennale: 'Assurance décennale',
      rc: 'Responsabilité civile professionnelle',
      insurer: 'Assureur',
      policyNumber: 'N° de police',
      validUntil: 'Valable jusqu’au',
      qualifications: 'Qualifications et agréments',
      qualificationsPlaceholder: 'ex. Qualibat 3311, RGE…',
      qualificationsPlaceholderOther: 'ex. brevet de maîtrise mécatronicien automobile, agrément climatisation…',
      saveFailed: "Impossible d'enregistrer le profil",
      saved: "Profil d'entreprise enregistr\u00e9",
      shellTitle: "Profil d'entreprise",
      heading: "Profil d'entreprise",
      subtitle: "Configurez l'identit\u00e9 de votre entreprise et les coordonn\u00e9es.",
      updateTitle: 'Mettre \u00e0 jour le profil entreprise',
      createTitle: 'Cr\u00e9er le profil entreprise',
      viewTitle: 'Informations entreprise',
      readOnlyNotice: 'Seuls les administrateurs de l\'entreprise peuvent modifier le profil entreprise.',
      notConfiguredNotice: 'L\'administrateur de votre entreprise n\'a pas encore complété le profil entreprise.',
      companyName: "Nom de l'entreprise",
      ownerName: 'Nom du propri\u00e9taire',
      phone: 'T\u00e9l\u00e9phone',
      businessEmail: 'E-mail professionnel',
      address: 'Adresse',
      streetNumber: 'Numéro de rue',
      streetName: 'Nom de rue',
      postalCode: 'Code postal',
      city: 'Ville',
      country: 'Pays',
      vat: 'Num\u00e9ro de TVA',
      rcsNumber: 'Num\u00e9ro RCS',
      businessAuthorizationNumber: "Num\u00e9ro d'autorisation d'\u00e9tablissement",
      matriculeNumber: 'Num\u00e9ro matricule',
      iban: 'IBAN',
      bankName: 'Banque',
      legalIdentifier: 'Identifiant l\u00e9gal suppl\u00e9mentaire',
      saving: 'Enregistrement...',
      saveProfile: 'Enregistrer le profil',
      logoTitle: 'Logo entreprise',
      logoSubtitle: 'Utilis\u00e9 sur les devis et factures. Max 5 Mo \u2014 JPEG, PNG, WebP ou SVG.',
      uploadLogo: 'T\u00e9l\u00e9charger le logo',
      replaceLogo: 'Remplacer le logo',
      deleteLogo: 'Supprimer le logo',
      deleteLogoTitle: 'Supprimer le logo entreprise\u00a0?',
      deleteLogoDesc: 'Le logo sera d\u00e9finitivement supprim\u00e9 de votre profil et des futurs documents.',
      cancel: 'Annuler',
      confirm: 'Supprimer',
      uploading: 'T\u00e9l\u00e9chargement...',
      deleting: 'Suppression...',
      logoUploaded: 'Logo t\u00e9l\u00e9charg\u00e9',
      logoDeleted: 'Logo supprim\u00e9',
      logoUploadFailed: 'Impossible de t\u00e9l\u00e9charger le logo',
      logoDeleteFailed: 'Impossible de supprimer le logo',
      logoTypeError: 'Type de fichier invalide. Accept\u00e9\u00a0: JPEG, PNG, WebP, SVG',
      logoSizeError: 'Fichier trop volumineux. Taille maximale\u00a0: 5 Mo',
      stripeTitle: 'Paiements Stripe',
      stripeSubtitle: 'Connectez Stripe pour recevoir les paiements de factures en ligne directement sur votre compte bancaire.',
      stripeConnectedBadge: 'Connecté',
      stripePendingBadge: 'Vérification en attente',
      stripeDisconnectedBadge: 'Non connecté',
      stripeCta: 'G\u00e9rer les param\u00e8tres Stripe',
      stripeFeatureSettlement: 'Versement direct vers votre compte bancaire',
      stripeFeatureSecurity: 'Paiement s\u00e9curis\u00e9 h\u00e9berg\u00e9 par Stripe',
      stripeFeatureAutomation: 'Suivi automatique des paiements de factures',
    },
  }[locale];

  const [form, setForm] = useState<ProfileForm>(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [canEdit, setCanEdit] = useState(false);

  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoDeleting, setLogoDeleting] = useState(false);
  const [showDeleteLogoDialog, setShowDeleteLogoDialog] = useState(false);
  const [stripeStatus, setStripeStatus] = useState<StripeConnectStatus | null>(null);
  const [stripeStatusLoading, setStripeStatusLoading] = useState(true);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const stripeMode = !stripeStatus?.connected
    ? 'disconnected'
    : !stripeStatus.onboardingComplete
      ? 'pending'
      : 'connected';


  useEffect(() => {
    async function loadProfile() {
      setLoading(true);
      setError(null);

      try {
        const response = await fetch('/api/cprofile', { cache: 'no-store' });
        const data = (await response.json()) as {
          success: boolean;
          message?: string;
          profile?: Partial<ProfileForm>;
          canEdit?: boolean;
        };

        setCanEdit(data.canEdit === true);

        if (!response.ok || !data.success) {
          setExists(false);
          setForm(emptyForm);
          setLoading(false);
          return;
        }

        setExists(true);
        setForm({
          companyName: data.profile?.companyName || '',
          ownerName: data.profile?.ownerName || '',
          phone: data.profile?.phone || '',
          businessEmail: data.profile?.businessEmail || '',
          streetNumber: data.profile?.streetNumber || '',
          streetName: data.profile?.streetName || '',
          postalCode: data.profile?.postalCode || '',
          city: data.profile?.city || '',
          country: data.profile?.country || '',
          vatNumber: data.profile?.vatNumber || '',
          rcsNumber: data.profile?.rcsNumber || '',
          businessAuthorizationNumber: data.profile?.businessAuthorizationNumber || '',
          matriculeNumber: data.profile?.matriculeNumber || '',
          iban: data.profile?.iban || '',
          bankName: data.profile?.bankName || '',
          legalIdentifier: data.profile?.legalIdentifier || '',
          decennaleInsurer: data.profile?.decennaleInsurer || '',
          decennalePolicyNumber: data.profile?.decennalePolicyNumber || '',
          decennaleValidUntil: data.profile?.decennaleValidUntil || '',
          rcInsurer: data.profile?.rcInsurer || '',
          rcPolicyNumber: data.profile?.rcPolicyNumber || '',
          rcValidUntil: data.profile?.rcValidUntil || '',
          qualifications: data.profile?.qualifications || '',
        });
        setLogoUrl((data.profile as Record<string, unknown>)?.logoUrl as string | null ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : t.loadFailed);
      } finally {
        setLoading(false);
      }
    }

    loadProfile();
  }, [t.loadFailed]);

  useEffect(() => {
    let cancelled = false;

    async function loadStripeStatus() {
      setStripeStatusLoading(true);

      try {
        const response = await fetch('/api/stripe/connect/status', { method: 'GET', cache: 'no-store' });
        const payload = (await response.json()) as Partial<StripeConnectStatus>;

        if (!response.ok) {
          throw new Error('Failed to load Stripe status');
        }

        if (!cancelled) {
          setStripeStatus({
            connected: Boolean(payload.connected),
            chargesEnabled: Boolean(payload.chargesEnabled),
            payoutsEnabled: Boolean(payload.payoutsEnabled),
            onboardingComplete: Boolean(payload.onboardingComplete),
          });
        }
      } catch {
        if (!cancelled) {
          setStripeStatus(null);
        }
      } finally {
        if (!cancelled) {
          setStripeStatusLoading(false);
        }
      }
    }

    void loadStripeStatus();

    return () => {
      cancelled = true;
    };
  }, []);

  function handleLogoFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
      toast.error(t.logoTypeError);
      e.target.value = '';
      return;
    }
    if (file.size > MAX_LOGO_SIZE) {
      toast.error(t.logoSizeError);
      e.target.value = '';
      return;
    }
    void uploadLogo(file);
    e.target.value = '';
  }

  async function uploadLogo(file: File) {
    setLogoUploading(true);
    try {
      const presignResponse = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          fileType: file.type,
          fileSize: file.size,
          folder: 'logos',
        }),
      });

      const presignData = (await presignResponse.json()) as {
        success: boolean;
        message?: string;
        uploadUrl?: string;
        fileUrl?: string;
        key?: string;
      };

      if (!presignResponse.ok || !presignData.success || !presignData.uploadUrl || !presignData.fileUrl || !presignData.key) {
        throw new Error(localizeServerMessage(presignData.message || t.logoUploadFailed));
      }

      const uploadResponse = await fetch(presignData.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type },
        body: file,
      });

      if (!uploadResponse.ok) {
        throw new Error(t.logoUploadFailed);
      }

      const updateResponse = await fetch('/api/cprofile/logo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ logoUrl: presignData.fileUrl, logoKey: presignData.key }),
      });
      const updateData = (await updateResponse.json()) as { success: boolean; message?: string; logoUrl?: string };

      if (!updateResponse.ok || !updateData.success) {
        throw new Error(localizeServerMessage(updateData.message || t.logoUploadFailed));
      }

      setLogoUrl(updateData.logoUrl ?? presignData.fileUrl ?? null);
      toast.success(t.logoUploaded);
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.logoUploadFailed));
    } finally {
      setLogoUploading(false);
    }
  }

  async function deleteLogo() {
    setLogoDeleting(true);
    try {
      const response = await fetch('/api/cprofile/logo', { method: 'DELETE' });
      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.logoDeleteFailed));
      setLogoUrl(null);
      toast.success(t.logoDeleted);
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.logoDeleteFailed));
    } finally {
      setLogoDeleting(false);
      setShowDeleteLogoDialog(false);
    }
  }

  // Client spec 21 Dec 2026 §1.1 (G1): leaving the profile with unsaved changes asks first.
  const formSnapshot = useDirtySnapshot(form, loading ? null : 'loaded');
  useUnsavedChangesGuard({ isDirty: formSnapshot.dirty, onSave: () => saveProfile() });

  async function saveProfile(): Promise<boolean> {
    setSaving(true);

    try {
      const response = await fetch('/api/cprofile', {
        method: exists ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });

      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) {
        throw new Error(localizeServerMessage(data.message || 'Failed to save profile'));
      }

      setExists(true);
      formSnapshot.markClean();
      toast.success(t.saved);
      return true;
    } catch (err) {
      toast.error(resolveTranslatedError(locale, err, t.saveFailed));
      return false;
    } finally {
      setSaving(false);
    }
  }


  return (
    <CrmShell title={t.shellTitle}>
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{t.heading}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      {/* Hidden file input for logo */}
      <input
        ref={logoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/svg+xml"
        className="hidden"
        onChange={handleLogoFileChange}
      />

      {/* Logo card */}
      <Card id="company-logo" data-tour-profile-logo-card className="scroll-mt-20">
        <CardHeader className="border-b">
          <CardTitle>{t.logoTitle}</CardTitle>
          <p className="text-sm text-muted-foreground">{t.logoSubtitle}</p>
        </CardHeader>
        <CardContent className="pt-4">
          {loading ? (
            <div className="flex items-center gap-4">
              <Skeleton className="size-24 rounded-xl" />
              <Skeleton className="h-9 w-32" />
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              {/* Preview */}
              <div className="relative flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted">
                {logoUrl ? (
                  <Image
                    src={companyLogoSrc(logoUrl) ?? logoUrl}
                    alt={translate(locale, 'common.companyLogo')}
                    fill
                    className="object-contain p-1"
                    unoptimized
                  />
                ) : (
                  <BuildingIcon className="size-10 text-muted-foreground/40" />
                )}
              </div>

              {/* Actions */}
              {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  data-tour-profile-logo-upload
                  className=''
                  size="sm"
                  disabled={logoUploading || logoDeleting}
                  onClick={() => logoInputRef.current?.click()}
                >
                  <UploadIcon />
                  {logoUploading ? t.uploading : logoUrl ? t.replaceLogo : t.uploadLogo}
                </Button>

                {logoUrl && (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={logoDeleting || logoUploading}
                    onClick={() => setShowDeleteLogoDialog(true)}
                  >
                    <Trash2Icon />
                    {t.deleteLogo}
                  </Button>
                )}
              </div>
              ) : null}

            </div>
          )}
        </CardContent>
      </Card>

      {canEdit ? (
      <Card id="stripe-payments" data-tour-profile-stripe-card className="scroll-mt-20 overflow-hidden border-primary/20 bg-linear-to-br from-sky-50/70 via-background to-indigo-50/40 pt-0 dark:from-sky-950/20 dark:to-indigo-950/20">
        <CardHeader className="border-b">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <CardTitle>{t.stripeTitle}</CardTitle>
              <p className="text-sm text-muted-foreground">{t.stripeSubtitle}</p>
            </div>
            {stripeStatusLoading ? (
              <Skeleton className="h-5 w-28 rounded-full" />
            ) : stripeMode === 'connected' ? (
              <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                {t.stripeConnectedBadge}
              </Badge>
            ) : stripeMode === 'pending' ? (
              <Badge className="bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                {t.stripePendingBadge}
              </Badge>
            ) : (
              <Badge variant="outline">{t.stripeDisconnectedBadge}</Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="pt-4">
          <div className="grid gap-4 rounded-2xl border border-sky-200/70 bg-white/80 p-4 shadow-sm backdrop-blur-sm dark:border-sky-900/60 dark:bg-slate-950/40 md:grid-cols-[1fr_auto] md:items-center">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full border border-sky-300/70 bg-sky-100/70 px-3 py-1 text-xs font-medium text-sky-800 dark:border-sky-800 dark:bg-sky-900/30 dark:text-sky-200">
                <CreditCardIcon className="size-3.5" />
                Stripe Connect
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-200/80 bg-background/80 p-3 dark:border-slate-800">
                  <div className="mb-1 inline-flex size-7 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
                    <BanknoteIcon className="size-4" />
                  </div>
                  <p className="text-xs text-muted-foreground">{t.stripeFeatureSettlement}</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-background/80 p-3 dark:border-slate-800">
                  <div className="mb-1 inline-flex size-7 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300">
                    <ShieldCheckIcon className="size-4" />
                  </div>
                  <p className="text-xs text-muted-foreground">{t.stripeFeatureSecurity}</p>
                </div>
                <div className="rounded-xl border border-slate-200/80 bg-background/80 p-3 dark:border-slate-800">
                  <div className="mb-1 inline-flex size-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300">
                    <BuildingIcon className="size-4" />
                  </div>
                  <p className="text-xs text-muted-foreground">{t.stripeFeatureAutomation}</p>
                </div>
              </div>
            </div>

            <Button asChild data-tour-profile-stripe-cta className="h-11 min-w-52 rounded-xl px-5">
              <Link href="/settings/stripe">
                {t.stripeCta}
                <ArrowUpRightIcon className="size-4" />
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
      ) : null}

      {/* Delete logo confirmation */}
      <AlertDialog open={showDeleteLogoDialog} onOpenChange={setShowDeleteLogoDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.deleteLogoTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.deleteLogoDesc}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="outline">{t.cancel}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="destructive"
                disabled={logoDeleting}
                onClick={(e) => { e.preventDefault(); void deleteLogo(); }}
              >
                {logoDeleting ? t.deleting : t.confirm}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card id="company-profile" data-tour-profile-company-card className="scroll-mt-20">
        <CardHeader className="border-b">
          <CardTitle>{!canEdit ? t.viewTitle : exists ? t.updateTitle : t.createTitle}</CardTitle>
        </CardHeader>
        <CardContent className="pt-4">
          {error ? <ErrorMessage message={error} /> : null}

          {!loading && !canEdit ? (
            <p className="mb-4 rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
              {exists ? t.readOnlyNotice : t.notConfiguredNotice}
            </p>
          ) : null}

          {loading ? (
            <div className="space-y-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <Skeleton key={idx} className="h-10 w-full" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-company-name">{t.companyName}</Label>
                <Input id="profile-company-name" disabled={!canEdit} value={form.companyName} onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-owner-name">{t.ownerName}</Label>
                <Input id="profile-owner-name" disabled={!canEdit} value={form.ownerName} onChange={(e) => setForm((p) => ({ ...p, ownerName: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-phone">{t.phone}</Label>
                <Input id="profile-phone" disabled={!canEdit} value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-business-email">{t.businessEmail}</Label>
                <Input id="profile-business-email" type="email" disabled={!canEdit} value={form.businessEmail} onChange={(e) => setForm((p) => ({ ...p, businessEmail: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-street-number">{t.streetNumber}</Label>
                <Input id="profile-street-number" disabled={!canEdit} value={form.streetNumber} onChange={(e) => setForm((p) => ({ ...p, streetNumber: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-street-name">{t.streetName}</Label>
                <Input id="profile-street-name" disabled={!canEdit} value={form.streetName} onChange={(e) => setForm((p) => ({ ...p, streetName: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-postal-code">{t.postalCode}</Label>
                <Input id="profile-postal-code" disabled={!canEdit} value={form.postalCode} onChange={(e) => setForm((p) => ({ ...p, postalCode: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-city">{t.city}</Label>
                <Input id="profile-city" disabled={!canEdit} value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-country">{t.country}</Label>
                <CountrySelect id="profile-country" testId="profile-country" disabled={!canEdit} value={form.country} onChange={(country) => setForm((p) => ({ ...p, country }))} locale={locale === 'en' ? 'en' : 'fr'} mode="name" />
              </div>
              <div data-tour-profile-legal-fields className="grid grid-cols-1 gap-3 md:col-span-2 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="profile-vat">{t.vat}</Label>
                  <Input id="profile-vat" disabled={!canEdit} value={form.vatNumber} onChange={(e) => setForm((p) => ({ ...p, vatNumber: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-rcs-number">{t.rcsNumber}</Label>
                  <Input id="profile-rcs-number" disabled={!canEdit} value={form.rcsNumber} onChange={(e) => setForm((p) => ({ ...p, rcsNumber: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-business-authorization-number">{t.businessAuthorizationNumber}</Label>
                  <Input id="profile-business-authorization-number" disabled={!canEdit} value={form.businessAuthorizationNumber} onChange={(e) => setForm((p) => ({ ...p, businessAuthorizationNumber: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-matricule-number">{t.matriculeNumber}</Label>
                  <Input id="profile-matricule-number" disabled={!canEdit} value={form.matriculeNumber} onChange={(e) => setForm((p) => ({ ...p, matriculeNumber: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-iban">{t.iban}</Label>
                  <Input id="profile-iban" disabled={!canEdit} value={form.iban} onChange={(e) => setForm((p) => ({ ...p, iban: e.target.value }))} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="profile-bank-name">{t.bankName}</Label>
                  <Input id="profile-bank-name" disabled={!canEdit} value={form.bankName} onChange={(e) => setForm((p) => ({ ...p, bankName: e.target.value }))} />
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <Label htmlFor="profile-legal-identifier">{t.legalIdentifier}</Label>
                  <Input id="profile-legal-identifier" disabled={!canEdit} value={form.legalIdentifier} onChange={(e) => setForm((p) => ({ ...p, legalIdentifier: e.target.value }))} />
                </div>
              </div>
              {/* Test report v3 I17: insurance and qualifications, printed on quotes and invoices. */}
              <fieldset className="space-y-3 md:col-span-2" data-testid="profile-insurance">
                <legend className="text-sm font-semibold">{t.insuranceTitle}</legend>
                <p className="text-xs text-muted-foreground">{t.insuranceHint}</p>
                {([
                  ['decennale', t.decennale, 'decennaleInsurer', 'decennalePolicyNumber', 'decennaleValidUntil'],
                  ['rc', t.rc, 'rcInsurer', 'rcPolicyNumber', 'rcValidUntil'],
                ] as const).filter(([key]) => buildingTrade || key !== 'decennale' || Boolean(form.decennaleInsurer || form.decennalePolicyNumber)).map(([key, label, insurer, policy, until]) => (
                  <div key={key} className="grid grid-cols-1 gap-3 rounded-lg border border-border/70 p-3 md:grid-cols-3">
                    <p className="text-sm font-medium md:col-span-3">{label}</p>
                    <div className="space-y-1.5">
                      <Label htmlFor={`profile-${key}-insurer`}>{t.insurer}</Label>
                      <Input id={`profile-${key}-insurer`} disabled={!canEdit} value={form[insurer]} maxLength={120} onChange={(e) => setForm((p) => ({ ...p, [insurer]: e.target.value }))} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`profile-${key}-policy`}>{t.policyNumber}</Label>
                      <Input id={`profile-${key}-policy`} disabled={!canEdit} value={form[policy]} maxLength={60} onChange={(e) => setForm((p) => ({ ...p, [policy]: e.target.value }))} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`profile-${key}-until`}>{t.validUntil}</Label>
                      <Input id={`profile-${key}-until`} type="date" disabled={!canEdit} value={form[until]} onChange={(e) => setForm((p) => ({ ...p, [until]: e.target.value }))} />
                    </div>
                  </div>
                ))}
                <div className="space-y-1.5">
                  <Label htmlFor="profile-qualifications">{t.qualifications}</Label>
                  <Input id="profile-qualifications" disabled={!canEdit} value={form.qualifications} maxLength={500} placeholder={buildingTrade ? t.qualificationsPlaceholder : t.qualificationsPlaceholderOther} onChange={(e) => setForm((p) => ({ ...p, qualifications: e.target.value }))} />
                </div>
              </fieldset>
            </div>
          )}

          {canEdit ? (
            <div className="mt-4">
              <Button data-tour-profile-save onClick={saveProfile} disabled={saving || loading} className='h-10 w-full lg:w-auto md:w-auto '>
                <SaveIcon />
                {saving ? t.saving : t.saveProfile}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {/* Client spec 21 Dec 2026 §2.6: insurance and certificates with their expiry date. */}
      <CompanyAdminDocuments canEdit={canEdit} />

      {/* Test report v3 I17: password, notifications and the tour are personal: they live on « Mon compte ». */}
      <p className="text-sm text-muted-foreground" data-testid="profile-account-link">
        {t.accountHint}{' '}
        <Link href="/account" className="font-medium text-primary underline-offset-2 hover:underline">
          {t.accountLink}
        </Link>
      </p>
    </CrmShell>
  );
}
