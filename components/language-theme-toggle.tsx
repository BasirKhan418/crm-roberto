"use client"

import { CheckIcon, ChevronDownIcon, Languages } from "lucide-react"

import { useLocale } from "@/components/providers/locale-provider"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { translate } from "@/lib/i18n/messages"
import { cn } from "@/lib/utils"

type LanguageThemeToggleProps = {
  className?: string
  compactOnMobile?: boolean
}

/** Each language is named in its own language, so it is recognisable whatever the current interface language. */
const LANGUAGES = [
  { code: "fr", short: "FR", name: "Français" },
  { code: "en", short: "EN", name: "English" },
] as const

/**
 * QA A-10: an explicit language selector. The button shows the CURRENT language ("FR" while the interface is in
 * French, with a chevron and the tooltip "Langue : Français"); the menu lists both languages, the current one
 * checked. The former toggle showed the OTHER language, which read as the current one.
 */
export function LanguageThemeToggle({ className, compactOnMobile = false }: LanguageThemeToggleProps) {
  const { locale, setLocale } = useLocale()
  const current = LANGUAGES.find((language) => language.code === locale) ?? LANGUAGES[0]
  const label = translate(locale, "common.languageLabel", { language: current.name })

  return (
    <div className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={cn(
              "text-[11px] font-semibold uppercase tracking-wide text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800",
              compactOnMobile
                ? "h-10 min-w-10 gap-1 rounded-full border border-slate-200/80 bg-white/85 px-2 text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-200 dark:hover:bg-slate-900 sm:h-11 sm:min-w-11 sm:gap-1.5 sm:px-3"
                : "h-8 gap-1.5 px-2.5"
            )}
            // The accessible name starts with the visible code (WCAG 2.5.3 label in name).
            aria-label={`${current.short} – ${label}`}
            title={label}
            data-testid="language-selector"
          >
            <Languages className={cn("h-3.5 w-3.5", compactOnMobile ? "hidden sm:block" : "")} aria-hidden />
            <span>{current.short}</span>
            <ChevronDownIcon className="h-3 w-3 opacity-60" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{translate(locale, "common.languageMenuTitle")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {LANGUAGES.map((language) => {
            const selected = language.code === locale
            return (
              <DropdownMenuItem
                key={language.code}
                lang={language.code}
                onSelect={() => {
                  if (!selected) setLocale(language.code)
                }}
                aria-current={selected ? "true" : undefined}
                className="gap-2"
                data-testid={`language-option-${language.code}`}
              >
                <span className="w-6 text-[11px] font-semibold text-muted-foreground">{language.short}</span>
                <span className="flex-1">{language.name}</span>
                {selected ? <CheckIcon className="h-4 w-4 text-primary" aria-hidden /> : null}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
