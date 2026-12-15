'use client';
/**
 * Test report v3 I17 / I9: what belongs to the person, not the company — password and the platform tour — on « Mon
 * compte » (/account), apart from the company profile. The current-password field is never filled in by the browser.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CompassIcon, SaveIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { localizeServerMessage } from '@/lib/i18n/client-locale';
import { resolveTranslatedError } from '@/lib/i18n/messages';

const TEXTS = {
  en: {
    passwordTitle: 'Password',
    currentPassword: 'Current password',
    newPassword: 'New password',
    confirmPassword: 'Confirm the new password',
    passwordRequired: 'All password fields are required.',
    passwordMismatch: 'The new password and its confirmation do not match.',
    passwordUpdateFailed: 'Could not update the password.',
    passwordUpdated: 'Password updated.',
    updating: 'Updating…',
    updatePassword: 'Update password',
    tourTitle: 'Platform tour',
    tourHint: 'Shows the onboarding tips again and starts the guided tour from the dashboard.',
    restartTour: 'Start the tour',
    restartingTour: 'Preparing the tour…',
    restartTourSuccess: 'Tour reset. Opening the dashboard…',
    restartTourFailed: 'Could not restart the tour.',
  },
  fr: {
    passwordTitle: 'Mot de passe',
    currentPassword: 'Mot de passe actuel',
    newPassword: 'Nouveau mot de passe',
    confirmPassword: 'Confirmer le nouveau mot de passe',
    passwordRequired: 'Tous les champs du mot de passe sont requis.',
    passwordMismatch: 'Le nouveau mot de passe et sa confirmation ne correspondent pas.',
    passwordUpdateFailed: 'Impossible de mettre à jour le mot de passe.',
    passwordUpdated: 'Mot de passe mis à jour.',
    updating: 'Mise à jour…',
    updatePassword: 'Mettre à jour le mot de passe',
    tourTitle: 'Visite guidée',
    tourHint: 'Réaffiche les conseils de démarrage et relance la visite depuis le tableau de bord.',
    restartTour: 'Lancer la visite',
    restartingTour: 'Préparation de la visite…',
    restartTourSuccess: 'Visite réinitialisée. Ouverture du tableau de bord…',
    restartTourFailed: 'Impossible de relancer la visite.',
  },
} as const;

export function PasswordCard() {
  const { locale } = useLocale();
  const t = TEXTS[locale];
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [saving, setSaving] = useState(false);

  async function submit() {
    if (!form.currentPassword || !form.newPassword || !form.confirmPassword) {
      toast.error(t.passwordRequired);
      return;
    }
    if (form.newPassword !== form.confirmPassword) {
      toast.error(t.passwordMismatch);
      return;
    }
    setSaving(true);
    try {
      const response = await fetch('/api/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) throw new Error(localizeServerMessage(data.message || t.passwordUpdateFailed));
      toast.success(t.passwordUpdated);
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t.passwordUpdateFailed));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card id="password-security" data-tour-profile-password-card className="scroll-mt-20">
      <CardHeader className="border-b">
        <CardTitle>{t.passwordTitle}</CardTitle>
      </CardHeader>
      <CardContent className="pt-4">
        {/* autoComplete="off" + a field name browsers do not take for a login form: no saved password pre-filled (C2). */}
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
        >
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor="account-current-password">{t.currentPassword}</Label>
            <Input
              id="account-current-password"
              name="account-check-current"
              type="password"
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              data-bwignore="true"
              data-form-type="other"
              readOnly={!form.currentPassword}
              onFocus={(event) => event.currentTarget.removeAttribute('readonly')}
              value={form.currentPassword}
              onChange={(event) => setForm((previous) => ({ ...previous, currentPassword: event.target.value }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="account-new-password">{t.newPassword}</Label>
            <Input id="account-new-password" type="password" autoComplete="new-password" value={form.newPassword} onChange={(event) => setForm((previous) => ({ ...previous, newPassword: event.target.value }))} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="account-confirm-password">{t.confirmPassword}</Label>
            <Input id="account-confirm-password" type="password" autoComplete="new-password" value={form.confirmPassword} onChange={(event) => setForm((previous) => ({ ...previous, confirmPassword: event.target.value }))} />
          </div>
          <div className="md:col-span-2">
            <Button type="submit" disabled={saving} className="h-10 w-full md:w-auto">
              <SaveIcon />
              {saving ? t.updating : t.updatePassword}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function PlatformTourCard() {
  const router = useRouter();
  const { locale } = useLocale();
  const t = TEXTS[locale];
  const [resetting, setResetting] = useState(false);

  async function restart() {
    setResetting(true);
    try {
      const response = await fetch('/api/onboarding/guide', { method: 'DELETE' });
      const payload = (await response.json()) as { success?: boolean; message?: string };
      if (!response.ok || !payload.success) throw new Error(localizeServerMessage(payload.message || t.restartTourFailed));
      toast.success(t.restartTourSuccess);
      router.push('/dashboard');
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t.restartTourFailed));
    } finally {
      setResetting(false);
    }
  }

  return (
    <Card id="platform-tour" className="scroll-mt-20">
      <CardHeader className="border-b">
        <CardTitle>{t.tourTitle}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">{t.tourHint}</p>
        <Button type="button" variant="outline" data-tour-profile-restart-tour disabled={resetting} onClick={() => void restart()}>
          <CompassIcon className="size-4" />
          {resetting ? t.restartingTour : t.restartTour}
        </Button>
      </CardContent>
    </Card>
  );
}
