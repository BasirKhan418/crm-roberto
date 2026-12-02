'use client';

import { useState } from 'react';
import useSWR from 'swr';

import { Loader2Icon, PlusIcon, XIcon } from 'lucide-react';
import { toast } from 'sonner';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import ErrorMessage from '@/components/ui/ErrorMessage';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { apiFieldErrors, apiMessageText, sendBusinessRequest } from '@/hooks/business-query';
import { fetchJson } from '@/hooks/useCustomFields';
import { translate, type TranslationLocale } from '@/lib/i18n/messages';
import {
  normalizeOffsets,
  REMINDER_CHANNELS,
  REMINDER_OFFSET_MAX,
  REMINDER_OFFSET_MIN,
  REMINDER_OFFSET_PRESETS,
  REMINDER_OFFSETS_MAX_COUNT,
  REMINDER_RECIPIENTS,
  type ReminderRuleValue,
  type SiteReminderEvent,
} from '@/lib/reminders/constants';

type RulesResponse = { success: boolean; items: ReminderRuleValue[]; smsEnabled: boolean };

/** "30 min", "1 h", "1 h 30", "1 day" … in the reader's language. */
export function offsetLabel(locale: TranslationLocale, minutes: number): string {
  const t = (key: string, vars: Record<string, number>) => translate(locale, `siteReminders.ui.offset.${key}`, vars);
  if (minutes % 1440 === 0) return t('days', { count: minutes / 1440 });
  if (minutes < 60) return t('minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? t('hours', { count: hours }) : t('hoursMinutes', { hours, minutes: rest });
}

function RuleEditor({
  rule,
  smsEnabled,
  disabled,
  onChange,
  errors,
}: {
  rule: ReminderRuleValue;
  smsEnabled: boolean;
  disabled: boolean;
  onChange: (next: ReminderRuleValue) => void;
  errors: Record<string, string>;
}) {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `siteReminders.ui.${key}`, vars);
  const [custom, setCustom] = useState('');
  const event = rule.event as SiteReminderEvent;
  const addOffset = (minutes: number) => onChange({ ...rule, offsetsMinutes: normalizeOffsets([...rule.offsetsMinutes, minutes]) });
  const full = rule.offsetsMinutes.length >= REMINDER_OFFSETS_MAX_COUNT;
  const customValue = Number(custom);
  const customValid = Number.isInteger(customValue) && customValue >= REMINDER_OFFSET_MIN && customValue <= REMINDER_OFFSET_MAX;

  return (
    <section className="space-y-4 rounded-2xl border bg-card p-4" aria-labelledby={`rule-${event}-title`} data-testid={`reminder-rule-${event}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={`rule-${event}-title`} className="text-base font-semibold">
            {t(`events.${event}.title`)}
          </h2>
          <p className="text-sm text-muted-foreground">{t(`events.${event}.description`)}</p>
        </div>
        <div className="flex items-center gap-2">
          <Switch id={`rule-${event}-active`} checked={rule.isActive} disabled={disabled} onCheckedChange={(value) => onChange({ ...rule, isActive: value })} data-testid={`reminder-active-${event}`} />
          <Label htmlFor={`rule-${event}-active`}>{t('active')}</Label>
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('offsets')}</legend>
        <ul className="flex flex-wrap gap-2" aria-label={t('offsets')}>
          {rule.offsetsMinutes.map((minutes) => (
            <li key={minutes} className="inline-flex items-center gap-1 rounded-full border bg-background py-0.5 pr-0.5 pl-3 text-sm" data-testid={`reminder-offset-${event}-${minutes}`}>
              {t('before', { offset: offsetLabel(locale, minutes) })}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 rounded-full"
                disabled={disabled || rule.offsetsMinutes.length <= 1}
                aria-label={t('removeOffset', { offset: offsetLabel(locale, minutes) })}
                onClick={() => onChange({ ...rule, offsetsMinutes: rule.offsetsMinutes.filter((value) => value !== minutes) })}
              >
                <XIcon className="size-3.5" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          {REMINDER_OFFSET_PRESETS.filter((preset) => !rule.offsetsMinutes.includes(preset)).map((preset) => (
            <Button key={preset} type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" disabled={disabled || full} onClick={() => addOffset(preset)} data-testid={`reminder-preset-${event}-${preset}`}>
              <PlusIcon className="size-3.5" aria-hidden />
              {offsetLabel(locale, preset)}
            </Button>
          ))}
          <div className="flex items-end gap-1">
            <div className="space-y-1">
              <Label htmlFor={`rule-${event}-custom`} className="text-xs">
                {t('customOffset')}
              </Label>
              <input
                id={`rule-${event}-custom`}
                type="number"
                inputMode="numeric"
                min={REMINDER_OFFSET_MIN}
                max={REMINDER_OFFSET_MAX}
                step={5}
                className="h-11 w-28 rounded-md border bg-background px-2 text-sm sm:h-8"
                value={custom}
                disabled={disabled || full}
                onChange={(event_) => setCustom(event_.target.value)}
                data-testid={`reminder-offset-input-${event}`}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-8"
              disabled={disabled || full || !customValid}
              onClick={() => {
                addOffset(customValue);
                setCustom('');
              }}
              data-testid={event === 'assignment_start' ? 'reminder-offset-add' : `reminder-offset-add-${event}`}
            >
              {t('add')}
            </Button>
          </div>
        </div>
        {errors.offsetsMinutes ? <p className="text-xs text-red-700 dark:text-red-300">{errors.offsetsMinutes}</p> : null}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('channels')}</legend>
        <TooltipProvider>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {REMINDER_CHANNELS.map((channel) => {
            const smsBlocked = channel === 'sms' && !smsEnabled;
            const box = (
              <div className="flex min-h-11 items-center gap-2" key={channel}>
                <Checkbox
                  id={`rule-${event}-${channel}`}
                  checked={rule.channels.includes(channel)}
                  disabled={disabled || smsBlocked}
                  aria-describedby={smsBlocked ? `rule-${event}-sms-hint` : undefined}
                  onCheckedChange={(value) =>
                    onChange({ ...rule, channels: value === true ? [...new Set([...rule.channels, channel])] : rule.channels.filter((entry) => entry !== channel) })
                  }
                  data-testid={`reminder-channel-${event}-${channel}`}
                />
                <Label htmlFor={`rule-${event}-${channel}`} className="font-normal">
                  {t(`channelNames.${channel}`)}
                </Label>
              </div>
            );
            return smsBlocked ? (
              <Tooltip key={channel}>
                <TooltipTrigger asChild>
                  <span className="inline-flex">{box}</span>
                </TooltipTrigger>
                <TooltipContent>{t('smsDisabled')}</TooltipContent>
              </Tooltip>
            ) : (
              box
            );
          })}
        </div>
        </TooltipProvider>
        {!smsEnabled ? (
          <p id={`rule-${event}-sms-hint`} className="text-xs text-muted-foreground">
            {t('smsDisabled')}
          </p>
        ) : null}
        {errors.channels ? <p className="text-xs text-red-700 dark:text-red-300">{errors.channels}</p> : null}
      </fieldset>

      {event === 'checklist_incomplete' ? (
        <div className="space-y-1.5 sm:max-w-xs">
          <Label htmlFor={`rule-${event}-recipients`}>{t('recipients')}</Label>
          <select
            id={`rule-${event}-recipients`}
            className="h-10 w-full rounded-md border bg-background px-2 text-sm"
            value={rule.recipients}
            disabled={disabled}
            onChange={(event_) => onChange({ ...rule, recipients: event_.target.value as ReminderRuleValue['recipients'] })}
            data-testid={`reminder-recipients-${event}`}
          >
            {REMINDER_RECIPIENTS.map((value) => (
              <option key={value} value={value}>
                {t(`recipientNames.${value}`)}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t('personalReminder')}</p>
      )}
    </section>
  );
}

/**
 * M05/F4: company site-reminder rules (GET|PUT /api/reminder-rules, planning:manage). One card per event: offsets as
 * chips (presets 30 min, 1 h, 2 h, 1 day + a custom value), channels (SMS disabled unless ROBY enabled it), and the
 * recipients only for the checklist reminder (start / departure always go to the planned person, M05-D21).
 */
export function SiteReminderRules() {
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `siteReminders.ui.${key}`, vars);
  const { data, error, isLoading, mutate } = useSWR<RulesResponse>('/api/reminder-rules', fetchJson, { revalidateOnFocus: false });
  const [draft, setDraft] = useState<ReminderRuleValue[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const rules = draft ?? data?.items ?? null;

  async function save() {
    if (!rules) return;
    setSaving(true);
    setErrors({});
    setFormError(null);
    const result = await sendBusinessRequest<RulesResponse>('/api/reminder-rules', 'PUT', {
      rules: rules.map(({ event, offsetsMinutes, channels, recipients, isActive }) => ({ event, offsetsMinutes, channels, recipients, isActive })),
    });
    setSaving(false);
    if (!result.ok) {
      setErrors(apiFieldErrors(locale, result.errors));
      setFormError(apiMessageText(locale, result.message));
      return;
    }
    await mutate(result.data, { revalidate: false });
    setDraft(null);
    toast.success(t('saved'));
  }

  if (error) {
    return (
      <div className="space-y-2">
        <ErrorMessage message={t('loadFailed')} />
        <Button type="button" variant="outline" size="sm" onClick={() => void mutate()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (isLoading || !rules) {
    return (
      <div className="space-y-3" role="status" aria-busy="true" aria-label={t('loading')}>
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-48 w-full rounded-2xl" />
        ))}
      </div>
    );
  }

  const ruleErrors = (index: number) => {
    const prefix = `rules.${index}.`;
    return Object.fromEntries(Object.entries(errors).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length).split('.')[0], value]));
  };

  return (
    <div className="space-y-4" data-testid="site-reminders">
      <div>
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      {rules.map((rule, index) => (
        <RuleEditor
          key={rule.event}
          rule={rule}
          smsEnabled={Boolean(data?.smsEnabled)}
          disabled={saving}
          errors={ruleErrors(index)}
          onChange={(next) => setDraft(rules.map((entry, position) => (position === index ? next : entry)))}
        />
      ))}
      {formError && Object.keys(errors).length === 0 ? (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {draft ? (
          <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={saving} onClick={() => setDraft(null)}>
            {t('reset')}
          </Button>
        ) : null}
        <Button type="button" className="min-h-11 sm:min-h-9" disabled={saving || !draft} onClick={() => void save()} data-testid="reminder-save">
          {saving ? <Loader2Icon className="size-4 animate-spin" aria-hidden /> : null}
          {t('save')}
        </Button>
      </div>
    </div>
  );
}
