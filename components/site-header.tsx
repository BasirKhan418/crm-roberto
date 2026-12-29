"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useMemo } from "react"

import { ArrowLeftIcon, BuildingIcon, CircleUserRoundIcon, KeyRoundIcon, LifeBuoyIcon, LogOutIcon, PlusIcon } from "lucide-react"
import { useState } from "react"

import { LanguageThemeToggle } from "@/components/language-theme-toggle"
import { NotificationsBell } from "@/components/notifications-bell"
import { useLocale } from "@/components/providers/locale-provider"
import { useOpenFeedback } from "@/components/feedback/feedback-dialog"
import { CreateTicketDialog } from "@/components/tickets/create-ticket-dialog"
import { GlobalTicketCreate, useCanCreateTicket } from "@/components/tickets/global-ticket-create"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { useAuthMe } from "@/hooks/useAuthMe"
import { useNavigationGuard } from "@/components/navigation/NavigationGuardProvider"
import { userInitials as initialsOf } from "@/lib/user-initials"
import { cn } from "@/lib/utils"

const NAVIGATION_STACK_KEY = "crm-navigation-stack"
const MAX_STACK_LENGTH = 24

const headerMessages = {
  en: {
    back: "Back",
    backLabel: "Go to the previous page",
    account: "My account",
    companyProfile: "Company profile",
    changePassword: "Change password",
    logout: "Logout",
    userFallback: "User",
    quickActions: "Quick actions",
    support: "Support",
  },
  fr: {
    back: "Retour",
    backLabel: "Revenir à la page précédente",
    account: "Mon compte",
    companyProfile: "Profil d’entreprise",
    changePassword: "Changer le mot de passe",
    logout: "Déconnexion",
    userFallback: "Utilisateur",
    quickActions: "Actions rapides",
    support: "Support",
  },
} as const

function readNavigationStack(): string[] {
  if (typeof window === "undefined") {
    return []
  }

  try {
    const storedStack = window.sessionStorage.getItem(NAVIGATION_STACK_KEY)
    if (!storedStack) {
      return []
    }

    const parsedStack = JSON.parse(storedStack)
    if (!Array.isArray(parsedStack)) {
      return []
    }

    return parsedStack
      .filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
      .slice(-MAX_STACK_LENGTH)
  } catch {
    return []
  }
}

function writeNavigationStack(stack: string[]) {
  if (typeof window === "undefined") {
    return
  }

  window.sessionStorage.setItem(NAVIGATION_STACK_KEY, JSON.stringify(stack.slice(-MAX_STACK_LENGTH)))
}

function getBackFallbackHref(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean)

  if (segments.length <= 1) {
    return "/dashboard"
  }

  return `/${segments[0]}`
}

export function SiteHeader({ title = "Documents" }: { title?: string }) {
  const pathname = usePathname()
  const router = useRouter()
  const navigationGuard = useNavigationGuard()
  const { user } = useAuthMe()
  const { locale } = useLocale()
  const t = headerMessages[locale]
  const openFeedback = useOpenFeedback()
  const canCreateTicket = useCanCreateTicket()
  const [ticketOpen, setTicketOpen] = useState(false)
  const isDashboard = pathname === "/dashboard"

  const backFallbackHref = useMemo(() => getBackFallbackHref(pathname), [pathname])
  const userDisplayName = user?.name?.trim() || t.userFallback
  const userInitials = initialsOf(userDisplayName)

  useEffect(() => {
    // Compute the current route inside the effect so the first client render
    // matches SSR output exactly (avoids a hydration mismatch that would
    // otherwise blank the whole header tree in React 19).
    const search = typeof window !== "undefined" ? window.location.search : ""
    const currentRoute = search ? `${pathname}${search}` : pathname

    const stack = readNavigationStack()
    let nextStack = stack

    if (stack.length === 0) {
      nextStack = [currentRoute]
    } else if (stack[stack.length - 1] === currentRoute) {
      nextStack = stack
    } else if (stack[stack.length - 2] === currentRoute) {
      nextStack = stack.slice(0, -1)
    } else {
      nextStack = [...stack, currentRoute]
    }

    writeNavigationStack(nextStack)
  }, [pathname])

  function handleBack() {
    // Client spec 21 Dec 2026 §1.1: the Back button asks first when the screen has unsaved changes.
    navigationGuard.requestLeave(goBack)
  }

  function goBack() {
    const stack = readNavigationStack()

    if (stack.length > 1) {
      const previousRoute = stack[stack.length - 2]
      writeNavigationStack(stack.slice(0, -1))
      router.push(previousRoute ?? backFallbackHref)
      return
    }

    router.push(backFallbackHref)
  }

  return (
    <header className="shrink-0 border-b bg-background/95 transition-[width,height] ease-linear supports-backdrop-filter:bg-background/80">
      <div className="flex min-h-(--header-height) w-full flex-wrap items-center gap-2 px-4 py-3 lg:gap-3 lg:px-6">
        <div className="order-1 flex shrink-0 items-center gap-2">
          <SidebarTrigger className="-ml-1 shrink-0" />
          <Separator
            orientation="vertical"
            className="mx-1 hidden data-[orientation=vertical]:h-4 lg:block"
          />
        </div>

        {/* On phones the page title sits next to « Retour », on its own row: beside the buttons it was cut (« Détail de… »). */}
        <div
          className={cn(
            "flex min-w-0 items-center gap-3 lg:order-2 lg:flex-1 lg:basis-0 lg:flex-row-reverse lg:justify-between",
            isDashboard ? "order-1 flex-1" : "order-3 basis-full",
          )}
        >
          {!isDashboard ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleBack}
              title={t.backLabel}
              className="h-9 shrink-0 rounded-full px-3"
            >
              <ArrowLeftIcon />
              <span>{t.back}</span>
            </Button>
          ) : null}
          <h1 className={cn("min-w-0 font-semibold lg:truncate lg:text-base lg:font-medium", isDashboard ? "line-clamp-2 text-sm leading-tight" : "truncate text-base")} title={title}>{title}</h1>
        </div>

        <div className="order-2 ml-auto flex shrink-0 items-center gap-2 lg:order-3">
          {/* Test report v3 (display): one back link, and no « Nouvelle dépense » shortcut on every page. */}
          {canCreateTicket ? (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 w-9 shrink-0 rounded-full p-0 lg:hidden"
                aria-label={t.quickActions}
                data-testid="header-quick-actions"
              >
                <PlusIcon className="size-4" />
                <span className="sr-only">{t.quickActions}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48 lg:hidden">
              <DropdownMenuGroup>
                {/* The dialog lives outside the menu: the menu's content unmounts when it closes. */}
                <GlobalTicketCreate trigger="menu-item" onSelect={() => window.setTimeout(() => setTicketOpen(true), 0)} />
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          ) : null}
          {canCreateTicket ? <CreateTicketDialog open={ticketOpen} onOpenChange={setTicketOpen} locale={locale} /> : null}

          <div className="hidden items-center gap-2 lg:flex">
            <GlobalTicketCreate />
            <Button type="button" variant="outline" size="sm" className="h-9 shrink-0 rounded-full px-3" onClick={openFeedback} data-testid="header-support">
              <LifeBuoyIcon className="size-4" />
              <span>{t.support}</span>
            </Button>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 w-9 shrink-0 rounded-full p-0 lg:hidden"
            onClick={openFeedback}
            aria-label={t.support}
            data-testid="header-support-mobile"
          >
            <LifeBuoyIcon className="size-4" />
          </Button>

          <NotificationsBell />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                className="h-10 w-10 rounded-full border border-border bg-background p-0 hover:bg-muted"
              >
                <span className="sr-only">{userDisplayName}</span>
                <Avatar aria-hidden="true" className="size-8 rounded-full" data-testid="header-avatar">
                  <AvatarFallback className="bg-primary text-xs font-semibold tracking-wide text-primary-foreground">{userInitials}</AvatarFallback>
                </Avatar>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuGroup>
                <DropdownMenuItem asChild>
                  <Link href="/account">
                    <CircleUserRoundIcon className="size-4" />
                    {t.account}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/profile#company-profile">
                    <BuildingIcon className="size-4" />
                    {t.companyProfile}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/account#password-security">
                    <KeyRoundIcon className="size-4" />
                    {t.changePassword}
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuItem onSelect={openFeedback}>
                <LifeBuoyIcon className="size-4" />
                {t.support}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild variant="destructive">
                <Link href="/logout">
                  <LogOutIcon className="size-4" />
                  {t.logout}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <LanguageThemeToggle className="shrink-0" />
        </div>
      </div>
    </header>
  )
}
