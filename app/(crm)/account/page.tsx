'use client';
/**
 * « Mon compte » (test report v3 I17 / I9): the signed-in person's settings — notifications and SMS number, password,
 * platform tour — apart from the company profile (/profile).
 */
import CrmShell from '@/components/crm-shell';
import { PasswordCard, PlatformTourCard } from '@/components/profile/AccountCards';
import { NotificationPrefsCard } from '@/components/profile/notification-prefs-card';
import { useLocale } from '@/components/providers/locale-provider';

const TEXTS = {
  en: { title: 'My account', subtitle: 'Your notifications, password and the platform tour.' },
  fr: { title: 'Mon compte', subtitle: 'Vos notifications, votre mot de passe et la visite guidée.' },
} as const;

export default function AccountPage() {
  const { locale } = useLocale();
  const t = TEXTS[locale];
  return (
    <CrmShell title={t.title}>
      <div className="space-y-1" data-testid="account-page">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <NotificationPrefsCard />
      <PasswordCard />
      <PlatformTourCard />
    </CrmShell>
  );
}
