'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { translate } from '@/lib/i18n/messages';
import { formatBytes, formatBytesAs, secondsToMinutes, usagePercent } from '@/lib/usage/format';
import { cn } from '@/lib/utils';

/** M06/F5: the four usage meters shared by the company usage card and the Super Admin quotas card. */
export type UsageOverview = {
  companyId: string;
  period: string;
  quotas: { storageGb: number; voiceMinutesPerMonth: number; videoGbPerMonth: number; transcriptionMinutesPerMonth: number };
  limits: { storageBytes: number; voiceSeconds: number; videoBytes: number; transcriptionSeconds: number };
  usage: { period: string; storageBytes: number; voiceSeconds: number; videoBytes: number; transcriptionSeconds: number };
  paidOptions: { voiceMessages: boolean; videoMessages: boolean; aiTranscription: boolean };
};

type Meter = { key: string; label: string; used: number; limit: number; text: string };

export function UsageMeters({ overview, idPrefix }: { overview: UsageOverview; idPrefix: string }) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `usage.ui.${key}`, vars);
  const minutes = (seconds: number) => t('minutes', { value: secondsToMinutes(seconds) });
  // Test report v3 I21: an option that is off reads « Désactivé » alone (its usage only when there is some).
  const describe = (used: string, limit: number, limitText: string, usedAmount: number) =>
    limit > 0 ? t('usedOf', { used, limit: limitText }) : usedAmount > 0 ? `${used} · ${t('off')}` : t('off');
  const meters: Meter[] = [
    {
      key: 'storage',
      label: t('storage'),
      used: overview.usage.storageBytes,
      limit: overview.limits.storageBytes,
      text: describe(formatBytesAs(overview.usage.storageBytes, overview.limits.storageBytes, locale), overview.limits.storageBytes, formatBytes(overview.limits.storageBytes, locale), overview.usage.storageBytes),
    },
    { key: 'voice', label: t('voice'), used: overview.usage.voiceSeconds, limit: overview.limits.voiceSeconds, text: describe(minutes(overview.usage.voiceSeconds), overview.limits.voiceSeconds, minutes(overview.limits.voiceSeconds), overview.usage.voiceSeconds) },
    {
      key: 'video',
      label: t('video'),
      used: overview.usage.videoBytes,
      limit: overview.limits.videoBytes,
      text: describe(formatBytesAs(overview.usage.videoBytes, overview.limits.videoBytes, locale), overview.limits.videoBytes, formatBytes(overview.limits.videoBytes, locale), overview.usage.videoBytes),
    },
    {
      key: 'transcription',
      label: t('transcription'),
      used: overview.usage.transcriptionSeconds,
      limit: overview.limits.transcriptionSeconds,
      text: describe(minutes(overview.usage.transcriptionSeconds), overview.limits.transcriptionSeconds, minutes(overview.limits.transcriptionSeconds), overview.usage.transcriptionSeconds),
    },
  ];
  return (
    <ul className="space-y-3">
      {meters.map((meter) => {
        const percent = usagePercent(meter.used, meter.limit);
        const labelId = `${idPrefix}-${meter.key}-label`;
        return (
          <li key={meter.key} className="space-y-1.5" data-testid={`${idPrefix}-${meter.key}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
              <span id={labelId} className="font-medium">
                {meter.label}
              </span>
              <span className="text-muted-foreground">{meter.text}</span>
            </div>
            <div
              role="progressbar"
              aria-labelledby={labelId}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-valuetext={meter.text}
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div className={cn('h-full rounded-full', percent >= 90 ? 'bg-red-600' : 'bg-primary')} style={{ width: `${percent}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
