"use client"

import { useOptionalLocale } from "@/components/providers/locale-provider"
import { intlNumberLocale } from "@/lib/i18n/number-format"
import { cn } from "@/lib/utils"

interface PriceDisplayProps {
  cents: number
  currency?: string
  /** Intl locale; by default the user's UI language (fr-FR / en-GB), G-03. */
  locale?: string
  className?: string
  compactAfterDigits?: number
  compactMaximumFractionDigits?: number
}

export function PriceDisplay({
  cents,
  currency = "EUR",
  locale,
  className,
  compactAfterDigits,
  compactMaximumFractionDigits = 1,
}: PriceDisplayProps) {
  const uiLocale = useOptionalLocale()
  const resolvedLocale = locale ?? intlNumberLocale(uiLocale)
  const normalizedCents = Math.abs(Math.round(cents))
  const digitCount = normalizedCents === 0 ? 1 : normalizedCents.toString().length
  const shouldUseCompact = compactAfterDigits !== undefined && digitCount > compactAfterDigits

  const formatted = new Intl.NumberFormat(resolvedLocale, {
    style: "currency",
    currency,
    ...(shouldUseCompact
      ? {
          notation: "compact",
          minimumFractionDigits: 0,
          maximumFractionDigits: compactMaximumFractionDigits,
        }
      : {
          minimumFractionDigits: 2,
        }),
  }).format(cents / 100)

  return <span className={cn(className)}>{formatted}</span>
}
