'use client';

/**
 * M09/F6: workspace setup step 1 "Your business": a radio-card group (role="radiogroup") of the PUBLISHED industry
 * templates (GET /api/public/templates) + "Other / skip". Keyboard: one tab stop (roving tabindex), arrows move AND
 * select (native radio behaviour, wrapping), Home / End, Space or Enter selects. Two columns from 360 px.
 * testids: industry-option-<key>, industry-skip, industry-continue.
 */
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import useSWR from 'swr';
import { ArrowRight, BriefcaseIcon, CarIcon, CheckIcon, HammerIcon, HardHatIcon, MonitorIcon, PaintRollerIcon, PaletteIcon, SkipForwardIcon, SparklesIcon, StoreIcon, TreesIcon, WrenchIcon, ZapIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { translate } from '@/lib/i18n/messages';
import { INDUSTRY_SKIP, nextRadioIndex, parsePublicTemplates, type IndustryIconName, type IndustryOption } from '@/lib/templates/industry-options';
import { cn } from '@/lib/utils';

const TEMPLATES_URL = '/api/public/templates';

async function fetchTemplates(url: string): Promise<IndustryOption[]> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parsePublicTemplates(await response.json());
}

/** Static switch (react-hooks/static-components): the seeded lucide icon names. */
function IndustryIcon({ name }: { name: IndustryIconName | 'skip' }) {
  const className = 'size-5';
  switch (name) {
    case 'HardHat':
      return <HardHatIcon className={className} aria-hidden />;
    case 'Store':
      return <StoreIcon className={className} aria-hidden />;
    case 'Palette':
      return <PaletteIcon className={className} aria-hidden />;
    case 'Monitor':
      return <MonitorIcon className={className} aria-hidden />;
    case 'Sparkles':
      return <SparklesIcon className={className} aria-hidden />;
    case 'Zap':
      return <ZapIcon className={className} aria-hidden />;
    case 'Wrench':
      return <WrenchIcon className={className} aria-hidden />;
    case 'PaintRoller':
      return <PaintRollerIcon className={className} aria-hidden />;
    case 'Car':
      return <CarIcon className={className} aria-hidden />;
    case 'Hammer':
      return <HammerIcon className={className} aria-hidden />;
    case 'Trees':
      return <TreesIcon className={className} aria-hidden />;
    case 'skip':
      return <SkipForwardIcon className={className} aria-hidden />;
    default:
      return <BriefcaseIcon className={className} aria-hidden />;
  }
}

type RadioCardProps = {
  id: string;
  testId: string;
  checked: boolean;
  focusable: boolean;
  icon: ReactNode;
  title: string;
  description: string;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

function RadioCard({ id, testId, checked, focusable, icon, title, description, onSelect, onKeyDown }: RadioCardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-labelledby={`${id}-name`}
      aria-describedby={description ? `${id}-description` : undefined}
      tabIndex={focusable ? 0 : -1}
      data-testid={testId}
      data-state={checked ? 'checked' : 'unchecked'}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={cn(
        'relative flex min-h-24 min-w-0 flex-col items-start gap-1.5 rounded-xl border bg-white p-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-[#001e3c]/30',
        checked ? 'border-[#001e3c] bg-[#eef4ff] ring-1 ring-[#001e3c]' : 'border-zinc-200 hover:border-zinc-400'
      )}
    >
      <span className="flex w-full items-center justify-between gap-2 text-[#001e3c]">
        {icon}
        {checked ? <CheckIcon className="size-4" aria-hidden /> : null}
      </span>
      <span id={`${id}-name`} className="break-words text-sm font-semibold text-zinc-900">
        {title}
      </span>
      {description ? (
        <span id={`${id}-description`} className="break-words text-xs text-zinc-600">
          {description}
        </span>
      ) : null}
    </button>
  );
}

export function IndustryStep({
  value,
  onChange,
  onContinue,
  autoFocus = false,
}: {
  value: string | null;
  onChange: (key: string, option: IndustryOption | null) => void;
  onContinue: () => void;
  /** Focus the checked (or first) card once the options are shown: set when the user comes back from step 2. */
  autoFocus?: boolean;
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const { locale } = useLocale();
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `industry.step.${key}`, vars);
  const { data, error, isLoading, mutate } = useSWR(TEMPLATES_URL, fetchTemplates, { revalidateOnFocus: false, shouldRetryOnError: false });
  const options = data ?? [];
  const keys = [...options.map((option) => option.key), INDUSTRY_SKIP];
  const checkedIndex = value ? keys.indexOf(value) : -1;

  function select(key: string) {
    onChange(key, options.find((option) => option.key === key) ?? null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const radios = Array.from(event.currentTarget.closest('[role="radiogroup"]')?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
    const current = radios.indexOf(event.currentTarget);
    const next = nextRadioIndex(event.key, current, radios.length);
    if (next === null) return;
    event.preventDefault();
    radios[next]?.focus();
    const key = keys[next];
    if (key) select(key);
  }

  const focusableIndex = checkedIndex >= 0 ? checkedIndex : 0;

  useEffect(() => {
    if (!autoFocus || isLoading) return;
    groupRef.current?.querySelector<HTMLButtonElement>('[role="radio"][tabindex="0"]')?.focus();
  }, [autoFocus, isLoading]);

  return (
    <section className="space-y-3" aria-labelledby="industry-step-title" data-testid="industry-step">
      <div className="space-y-1">
        <p className="text-xs text-zinc-600">{t('progress', { current: 1, total: 2 })}</p>
        <h2 id="industry-step-title" className="font-heading text-lg font-semibold text-zinc-900">
          {t('title')}
        </h2>
        <p className="text-xs text-zinc-600">{t('subtitle')}</p>
      </div>

      {isLoading ? (
        <div role="status" aria-label={t('loading')} className="grid grid-cols-2 gap-2">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <span className="min-w-0 flex-1">{t('loadError')}</span>
          <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => void mutate()} data-testid="industry-retry">
            {t('retry')}
          </Button>
        </div>
      ) : null}

      {!isLoading ? (
        <div ref={groupRef} role="radiogroup" aria-labelledby="industry-step-title" className="grid grid-cols-2 gap-2" data-testid="industry-options">
          {options.map((option, index) => (
            <RadioCard
              key={option.key}
              id={`industry-${option.key}`}
              testId={`industry-option-${option.key}`}
              checked={value === option.key}
              focusable={index === focusableIndex}
              icon={<IndustryIcon name={option.icon} />}
              title={option.name[locale]}
              description={option.description[locale]}
              onSelect={() => select(option.key)}
              onKeyDown={handleKeyDown}
            />
          ))}
          <RadioCard
            id="industry-skip"
            testId="industry-skip"
            checked={value === INDUSTRY_SKIP}
            focusable={options.length === focusableIndex}
            icon={<IndustryIcon name="skip" />}
            title={t('skip')}
            description={t('skipDescription')}
            onSelect={() => select(INDUSTRY_SKIP)}
            onKeyDown={handleKeyDown}
          />
        </div>
      ) : null}

      <Button
        type="button"
        className="mt-1 h-11 w-full rounded-lg bg-[#001e3c] text-sm font-semibold text-white shadow-sm hover:bg-[#002b54] sm:h-9"
        onClick={onContinue}
        disabled={isLoading}
        data-testid="industry-continue"
      >
        <span className="flex items-center gap-2">
          {t('continue')}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </span>
      </Button>
    </section>
  );
}
