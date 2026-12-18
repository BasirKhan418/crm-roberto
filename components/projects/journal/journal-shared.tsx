"use client";

import {
  CloudFogIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudRainIcon,
  CloudSnowIcon,
  CloudSunIcon,
  ImageIcon,
  Loader2Icon,
  SnowflakeIcon,
  SunIcon,
  ThermometerSunIcon,
  WindIcon,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type {
  DailyReportStatus,
  DailyReportWeather,
} from "@/lib/daily-reports/constants";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import type { MediaItem } from "@/lib/media/ui-gallery";
import { cn } from "@/lib/utils";

/** Translator of the dailyReports namespace. */
export function journalT(locale: TranslationLocale) {
  return (key: string, vars?: Record<string, string | number>) =>
    translate(locale, `dailyReports.${key}`, vars);
}

const WEATHER_ICONS: Record<DailyReportWeather, LucideIcon> = {
  sunny: SunIcon,
  partly_cloudy: CloudSunIcon,
  cloudy: CloudIcon,
  rain: CloudRainIcon,
  storm: CloudLightningIcon,
  snow: CloudSnowIcon,
  wind: WindIcon,
  frost: SnowflakeIcon,
  fog: CloudFogIcon,
  heat: ThermometerSunIcon,
};

/** Weather icon with an accessible label (or decorative when `decorative`). */
export function WeatherIcon({
  condition,
  locale,
  className,
  decorative = false,
}: {
  condition: DailyReportWeather | null;
  locale: TranslationLocale;
  className?: string;
  decorative?: boolean;
}) {
  if (!condition) return null;
  const Icon = WEATHER_ICONS[condition];
  const label = translate(locale, `dailyReports.weather.${condition}`);
  return decorative ? (
    <Icon className={cn("size-4 shrink-0", className)} aria-hidden />
  ) : (
    <Icon
      className={cn("size-4 shrink-0", className)}
      role="img"
      aria-label={label}
    />
  );
}

export function weatherIconOf(condition: DailyReportWeather): LucideIcon {
  return WEATHER_ICONS[condition];
}

export function StatusBadge({
  status,
  locale,
}: {
  status: DailyReportStatus;
  locale: TranslationLocale;
}) {
  return (
    <Badge
      variant={status === "validated" ? "default" : "outline"}
      data-testid="daily-report-status"
    >
      {translate(locale, `dailyReports.status.${status}`)}
    </Badge>
  );
}

const intlLocale = (locale: TranslationLocale) =>
  locale === "fr" ? "fr-FR" : "en-GB";

/** "lundi 15 décembre 2026" of a "YYYY-MM-DD" day (used inside sentences: « Rapport du lundi… », no capital). */
export function longDay(locale: TranslationLocale, day: string): string {
  const text = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00.000Z`));
  return text;
}

/** "lun. 15 déc." of a "YYYY-MM-DD" day. */
export function shortDay(locale: TranslationLocale, day: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(`${day}T00:00:00.000Z`));
}

/** "décembre 2026" of "YYYY-MM" (capitalised). */
export function monthLabel(locale: TranslationLocale, month: string): string {
  const text = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(new Date(`${month}-01T00:00:00.000Z`));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Monday-first short weekday names. */
export function weekdayNames(locale: TranslationLocale): string[] {
  // 2024-01-01 is a Monday.
  return Array.from({ length: 7 }, (_, index) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      timeZone: "UTC",
      weekday: "short",
    }).format(new Date(Date.UTC(2024, 0, 1 + index))),
  );
}

/** "15/12/2026 14:30" (Luxembourg) of an instant. */
export function instantText(
  locale: TranslationLocale,
  iso: string | null,
): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "Europe/Luxembourg",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(iso));
}

/**
 * Client report 18 Dec 2026 I13: the picture of a report photo (read view and edit form). The server gives the
 * thumbnail, or the original itself while the thumbnail does not exist (photo not processed yet, worker down), so a
 * JPEG / PNG / WebP is always visible. A photo that cannot be shown yet (e.g. an iPhone HEIC being converted) shows
 * its file name and what is happening: never an anonymous grey square that looks like a lost photo.
 */
export function ReportPhotoImage({
  photo,
  locale,
}: {
  photo: Pick<MediaItem, "urls" | "title" | "file" | "processingStatus">;
  locale: TranslationLocale;
}) {
  const t = journalT(locale);
  const name = photo.title || photo.file?.originalName || "";
  if (photo.urls.thumb)
    return (
      // eslint-disable-next-line @next/next/no-img-element -- presigned private image (302), lazy
      <img
        src={photo.urls.thumb}
        alt={name}
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
        data-testid="daily-report-photo-image"
      />
    );
  const pending = photo.processingStatus === "pending";
  return (
    <span
      className="flex size-full flex-col items-center justify-center gap-1 p-1 text-center text-[11px] leading-tight text-muted-foreground"
      data-testid="daily-report-photo-placeholder"
    >
      {pending ? (
        <Loader2Icon className="size-5 animate-spin" aria-hidden />
      ) : (
        <ImageIcon className="size-5" aria-hidden />
      )}
      <span className="line-clamp-2 break-all text-foreground">{name}</span>
      <span>
        {pending ? t("form.photoProcessing") : t("form.photoNoPreview")}
      </span>
    </span>
  );
}
