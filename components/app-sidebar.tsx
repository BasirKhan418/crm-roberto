"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useOpenFeedback } from "@/components/feedback/feedback-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspaceSwitcher } from "@/components/workspace-switcher"
import { BoxesIcon, Building2Icon, CarFrontIcon, LifeBuoyIcon, CalendarIcon, CalendarOffIcon, CalendarRangeIcon, ClipboardListIcon, HardHatIcon, CheckSquareIcon, FileDownIcon, FileSpreadsheetIcon, FilesIcon, FileTextIcon, FolderKanbanIcon, LayoutDashboardIcon, MessageSquareIcon, NotebookPenIcon, PackageSearchIcon, ReceiptTextIcon, SettingsIcon, TruckIcon, UsersIcon, WalletCardsIcon } from "lucide-react"
import { useLocale } from "@/components/providers/locale-provider"
import { useAuthMe } from "@/hooks/useAuthMe"
import { canAccessCrmPath, getSettingsLandingPath, isNavPathHidden } from "@/lib/route-access"
import { useTermFor } from "@/hooks/useTerm"
import { useSidebarBadges } from "@/hooks/useSidebarBadges"
import { CountBadgeRow } from "@/components/ui/count-badge"
import { useBusinessCenterNav } from "@/hooks/useBusinessCenterNav"
import type { BusinessCenterNavKey } from "@/lib/business-center/nav"
import { translate } from "@/lib/i18n/messages"
import { isFieldServiceUser, usesVehicles } from "@/lib/industry/modules"
import { companyText } from "@/lib/i18n/company-text"

// M03/F1: Business Center entries come from GET /api/sidebar (feature + view permission checked server-side).
const BUSINESS_CENTER_ICONS: Record<BusinessCenterNavKey, React.ReactNode> = {
  projects: <FolderKanbanIcon />,
  tasks: <CheckSquareIcon />,
  calendar: <CalendarIcon />,
  documents: <FilesIcon />,
}

// Label keys: projects.entityNamePlural is the single entity-name key M09 terminology wraps (termOr below).
const BUSINESS_CENTER_LABEL_KEYS: Record<BusinessCenterNavKey, string> = {
  projects: "projects.entityNamePlural",
  tasks: "tasks.entityNamePlural",
  calendar: "calendar.title",
  documents: "documents.entityNamePlural",
}

// M09/F1: entries whose label is a company term (useTerm termOr: unchanged without terminology).
const BUSINESS_CENTER_TERM_KEYS: Partial<Record<BusinessCenterNavKey, string>> = {
  projects: "project",
  tasks: "task",
}
const NAV_TERM_KEYS: Partial<Record<NavKey, string>> = {
  clients: "client",
}

type NavKey =
  | "dashboard"
  | "construction"
  | "field"
  | "clients"
  | "vehicles"
  | "suppliers"
  | "catalogue"
  | "tenders"
  | "planning"
  | "absences"
  | "quotes"
  | "invoices"
  | "tickets"
  | "expenses"
  | "exports"
  | "notes"
  | "settings"
  | "companyProfile"

const navItems: ReadonlyArray<{
  key: NavKey
  url: string
  icon: React.ReactNode
}> = [
  // M05/F3: "My day" (/field) for construction companies (canAccessCrmPath).
  { key: "field", url: "/field", icon: <HardHatIcon /> },
  { key: "dashboard", url: "/dashboard", icon: <LayoutDashboardIcon /> },
  // M08/B4: global construction dashboard, right after Dashboard (construction feature AND constructionDashboard:view).
  { key: "construction", url: "/construction", icon: <HardHatIcon /> },
  { key: "clients", url: "/clients", icon: <UsersIcon /> },
  // Garage sector: customer vehicles (trades whose template has the "vehicles" capability; clients:view).
  { key: "vehicles", url: "/vehicles", icon: <CarFrontIcon /> },
  { key: "suppliers", url: "/suppliers", icon: <TruckIcon /> },
  { key: "catalogue", url: "/catalogue", icon: <PackageSearchIcon /> },
  // M04/F1: shown only with tenders:view AND the construction feature (canAccessCrmPath).
  { key: "tenders", url: "/tenders", icon: <FileSpreadsheetIcon /> },
  // M05/F1: planning:view AND the construction feature (canAccessCrmPath), like tenders (M04-D29).
  { key: "planning", url: "/planning", icon: <CalendarRangeIcon /> },
  // M05/F2: absences:view AND the construction feature.
  { key: "absences", url: "/team/absences", icon: <CalendarOffIcon /> },
  { key: "quotes", url: "/quotes", icon: <ReceiptTextIcon /> },
  { key: "invoices", url: "/invoices", icon: <FileTextIcon /> },
  { key: "tickets", url: "/tickets", icon: <MessageSquareIcon /> },
  { key: "expenses", url: "/expenses", icon: <WalletCardsIcon /> },
  { key: "exports", url: "/exports", icon: <FileDownIcon /> },
  { key: "notes", url: "/notes", icon: <NotebookPenIcon /> },
  { key: "settings", url: "/settings", icon: <SettingsIcon /> },
  { key: "companyProfile", url: "/profile", icon: <Building2Icon /> },
]

// M06/F1–F2: "Construction" group. Each entry needs the construction feature AND the module's view permission
// (canAccessCrmPath); labels come from the materials / purchaseOrders i18n namespaces.
type ConstructionNavKey = "materials" | "purchaseOrders"
const constructionNavItems: ReadonlyArray<{ key: ConstructionNavKey; url: string; icon: React.ReactNode; labelKey: string }> = [
  { key: "materials", url: "/materials", icon: <BoxesIcon />, labelKey: "materials.entityNamePlural" },
  { key: "purchaseOrders", url: "/purchase-orders", icon: <ClipboardListIcon />, labelKey: "purchaseOrders.entityNamePlural" },
]

// Fixed widths (no Math.random): the placeholder is rendered on the server too, so it must hydrate identically.
const NAV_SKELETON_WIDTHS = ["55%", "48%", "62%", "44%", "58%", "50%", "66%", "46%", "60%", "52%"] as const

const sidebarMessages = {
  en: {
    tagline: "Business context, always ready",
    support: "Support",
    workspace: "Workspace",
    badgeTitles: {
      accepted: (n: number) => `${n} new accepted`,
      quoteAccepted: (n: number) => `${n} accepted quote${n === 1 ? '' : 's'} not opened yet`,
      quotePending: (n: number) => `${n} sent quote${n === 1 ? '' : 's'} awaiting the client's reply, not opened yet`,
      quoteRejected: (n: number) => `${n} declined quote${n === 1 ? '' : 's'} not opened yet`,
      pending: (n: number) => `${n} new pending`,
      rejected: (n: number) => `${n} new rejected`,
      paid: (n: number) => `${n} new paid`,
      overdue: (n: number) => `${n} new overdue`,
      unreadTickets: (n: number) => `${n} unread tickets`,
      unpaidExpenses: (n: number) => `${n} unpaid expenses`,
      overdueExpenses: (n: number) => `${n} overdue expenses`,
    },
    nav: {
      field: "My day",
      dashboard: "Dashboard",
      construction: translate("en", "construction.nav"),
      clients: "Clients",
      vehicles: "Vehicles",
      suppliers: "Suppliers",
      catalogue: "Products & Services",
      tenders: "Tenders",
      planning: "Planning",
      absences: "Absences",
      quotes: "Quotes",
      notes: "Notes",
      expenses: "Expenses",
      exports: "Exports",
      settings: "Settings",
      invoices: "Invoices",
      tickets: "Tickets",
      companyProfile: "Company profile",
    },
  },
  fr: {
    tagline: "Contexte métier, toujours prêt",
    support: "Support",
    workspace: "Espace de travail",
    badgeTitles: {
      accepted: (n: number) => `${n} nouveau(x) accepté(s)`,
      quoteAccepted: (n: number) => `${n} devis accepté${n > 1 ? 's' : ''} pas encore ouvert${n > 1 ? 's' : ''}`,
      quotePending: (n: number) => `${n} devis envoyé${n > 1 ? 's' : ''} en attente de réponse du client, pas encore ouvert${n > 1 ? 's' : ''}`,
      quoteRejected: (n: number) => `${n} devis refusé${n > 1 ? 's' : ''} pas encore ouvert${n > 1 ? 's' : ''}`,
      pending: (n: number) => `${n} nouveau(x) en attente`,
      rejected: (n: number) => `${n} nouveau(x) refusé(s)`,
      paid: (n: number) => `${n} nouvelle(s) payée(s)`,
      overdue: (n: number) => `${n} nouvelle(s) en retard`,
      unreadTickets: (n: number) => `${n} ticket(s) non lu(s)`,
      unpaidExpenses: (n: number) => `${n} dépense(s) impayée(s)`,
      overdueExpenses: (n: number) => `${n} dépense(s) en retard`,
    },
    nav: {
      field: "Ma journée",
      dashboard: "Tableau de bord",
      construction: translate("fr", "construction.nav"),
      clients: "Clients",
      vehicles: "Véhicules",
      suppliers: "Fournisseurs",
      catalogue: "Produits & Services",
      tenders: "Appels d'offres",
      planning: "Planning",
      absences: "Absences",
      quotes: "Devis",
      notes: "Notes",
      expenses: "Dépenses",
      exports: "Exports",
      settings: "Paramètres",
      invoices: "Factures",
      tickets: "Tickets",
      companyProfile: "Profil d'entreprise",
    },
  },
} as const

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const pathname = usePathname()
  const { locale } = useLocale()
  const t = companyText(sidebarMessages[locale], locale)
  const { user, loading: authLoading } = useAuthMe()
  const { termOr } = useTermFor(user?.terminology)
  const withTerm = (label: string, termKey: string | undefined) => (termKey ? termOr(label, termKey, { plural: true }) : label)
  const hiddenModules = user?.hiddenModules
  const { badges } = useSidebarBadges()
  const openFeedback = useOpenFeedback()
  // Phones: the menu is a sheet over the page; it closes once a page is chosen (also the current one).
  const { isMobile, setOpenMobile } = useSidebar()
  React.useEffect(() => {
    setOpenMobile(false)
  }, [pathname, setOpenMobile])
  const closeOnLink = (event: React.MouseEvent<HTMLElement>) => {
    if (isMobile && (event.target as HTMLElement).closest("a[href]")) setOpenMobile(false)
  }
  const settingsUrl = getSettingsLandingPath(user?.role, user?.modulePermissions, user?.featureFlags)
  const resolvedNavItems = navItems.map((item) =>
    item.key === "settings" && settingsUrl ? { ...item, url: settingsUrl } : item
  )
  const { items: allBusinessCenterItems, ready: businessCenterReady } = useBusinessCenterNav(Boolean(user))
  // M09/F1: modules the company hid leave the MENU only (hidden ≠ disabled: pages and APIs stay reachable).
  const showNavPlaceholder = (authLoading && !user) || (Boolean(user) && !businessCenterReady)
  const businessCenterItems = allBusinessCenterItems.filter((entry) => !isNavPathHidden(entry.url, hiddenModules))
  const visibleNavItems = resolvedNavItems.filter((item) => {
    if (item.key === "settings" && !settingsUrl) {
      return false
    }

    if (item.key !== "settings" && item.key !== "companyProfile" && isNavPathHidden(item.url, hiddenModules)) {
      return false
    }

    // Garage sector: the vehicles page for trades with vehicles only; field-service trades (garage) have no
    // construction-site dashboard nor tenders.
    if (item.key === "vehicles" && !usesVehicles(user)) return false
    if ((item.key === "construction" || item.key === "tenders") && isFieldServiceUser(user)) return false

    return canAccessCrmPath(item.url, user?.role, user?.modulePermissions, user?.featureFlags)
  })
  // Business Center entries follow the construction dashboard (M08/B4), else the dashboard, else they open the list.
  const businessCenterAnchor: NavKey = visibleNavItems.some((entry) => entry.key === "construction")
    ? "construction"
    : visibleNavItems.some((entry) => entry.key === "dashboard")
      ? "dashboard"
      : "clients"
  const visibleConstructionItems = constructionNavItems.filter(
    (item) => !isNavPathHidden(item.url, hiddenModules) && canAccessCrmPath(item.url, user?.role, user?.modulePermissions, user?.featureFlags)
  )
  // Test report v3 (display): Materials and Purchase orders sat at the very bottom in a faint group of their own.
  // They now follow the projects entry; the separate group is kept only when there is no projects entry.
  const constructionFollowsProjects = businessCenterItems.some((entry) => entry.key === "projects")
  const renderConstructionItem = (item: (typeof constructionNavItems)[number]) => {
    const isActive = pathname === item.url || pathname.startsWith(`${item.url}/`)
    const pendingApproval = item.key === "purchaseOrders" ? badges.purchaseOrders.pendingApproval : 0
    return (
      <SidebarMenuItem key={item.key}>
        <SidebarMenuButton
          asChild
          isActive={isActive}
          className="h-10 bg-transparent text-(--color-text-secondary) hover:bg-transparent hover:text-(--color-text-secondary) data-[active=true]:bg-(--color-background-info) data-[active=true]:text-(--color-text-info)"
        >
          <Link href={item.url} data-testid={`nav-${item.key}`}>
            {item.icon}
            <span>{translate(locale, item.labelKey)}</span>
            {pendingApproval > 0 ? (
              <CountBadgeRow
                items={[{ count: pendingApproval, tone: "orange", title: translate(locale, "purchaseOrders.ui.pendingApprovalBadge", { count: pendingApproval }) }]}
              />
            ) : null}
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    )
  }

  // Keep the current page's menu item in view (e.g. Settings, at the bottom of a long menu). The sidebar
  // stays mounted between pages, so it scrolls only as far as needed and never jumps back to the top.
  const contentRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (showNavPlaceholder) return
    const container = contentRef.current
    const active = container?.querySelector<HTMLElement>('[data-sidebar="menu-button"][data-active="true"]')
    if (!container || !active) return
    const box = container.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    if (item.top < box.top || item.bottom > box.bottom) {
      active.scrollIntoView({ block: "nearest" })
    }
  }, [pathname, showNavPlaceholder])

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu className="px-1 pt-1">
          <SidebarMenuItem>
            <SidebarMenuButton
              className="h-auto rounded-xl border border-sidebar-border/60 bg-sidebar-accent/40 px-3 py-3 data-[slot=sidebar-menu-button]:p-3! hover:bg-sidebar-accent/60"
            >
              <div className="flex w-full flex-col items-center gap-1.5">
                <Image
                  src="/logo.png"
                  alt="Roby"
                  width={110}
                  height={38}
                  style={{ height: "auto" }}
                  className="mix-blend-multiply dark:mix-blend-normal dark:brightness-0 dark:invert"
                />
                <span className="text-[11px] text-muted-foreground tracking-wide">{t.tagline}</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="px-1 empty:hidden">
          <WorkspaceSwitcher portal="crm" />
        </div>
      </SidebarHeader>
      <SidebarContent ref={contentRef} onClickCapture={closeOnLink}>
        <SidebarGroup className="pt-1">
          <SidebarGroupLabel>{t.workspace}</SidebarGroupLabel>
          <SidebarMenu className="px-2">
            {/* First load only (nothing cached yet): neutral placeholders instead of a menu that fills in piece by piece. */}
            {showNavPlaceholder
              ? NAV_SKELETON_WIDTHS.map((width, index) => (
                  <SidebarMenuItem key={`nav-skeleton-${index}`} aria-hidden="true" data-testid="nav-skeleton">
                    <div className="flex h-10 items-center gap-2 px-2">
                      <Skeleton className="size-4 rounded-md" />
                      <Skeleton className="h-4" style={{ width }} />
                    </div>
                  </SidebarMenuItem>
                ))
              : null}
            {showNavPlaceholder ? null : visibleNavItems.flatMap((item) => {
              const businessEntries =
                item.key === businessCenterAnchor
                  ? businessCenterItems.flatMap((entry) => {
                      const isActive = pathname === entry.url || pathname.startsWith(`${entry.url}/`)
                      const badge = entry.badge
                      const following = entry.key === "projects" ? visibleConstructionItems.map(renderConstructionItem) : []
                      return [
                        <SidebarMenuItem key={entry.key}>
                          <SidebarMenuButton
                            asChild
                            isActive={isActive}
                            className="h-10 bg-transparent text-(--color-text-secondary) hover:bg-transparent hover:text-(--color-text-secondary) data-[active=true]:bg-(--color-background-info) data-[active=true]:text-(--color-text-info)"
                          >
                            <Link href={entry.url} data-testid={`nav-${entry.key}`}>
                              {BUSINESS_CENTER_ICONS[entry.key]}
                              <span>{withTerm(translate(locale, BUSINESS_CENTER_LABEL_KEYS[entry.key]), BUSINESS_CENTER_TERM_KEYS[entry.key])}</span>
                              {badge && badge.open > 0 ? (
                                <CountBadgeRow
                                  items={[
                                    { count: badge.open - badge.overdue, tone: "blue", title: translate(locale, "tasks.badge.open", { count: badge.open }) },
                                    { count: badge.overdue, tone: "red", title: translate(locale, "tasks.badge.overdue", { count: badge.overdue }) },
                                  ]}
                                />
                              ) : null}
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>,
                        ...following,
                      ]
                    })
                  : []
              const node = (() => {
              const isActive = pathname === item.url || pathname.startsWith(`${item.url}/`)

              let badgeNode: React.ReactNode = null
              if (item.key === "quotes") {
                const { accepted, pending, rejected } = badges.quotes
                if (accepted + pending + rejected > 0) {
                  badgeNode = (
                    <CountBadgeRow
                      items={[
                        { count: accepted, tone: "green", title: t.badgeTitles.quoteAccepted(accepted) },
                        { count: pending, tone: "orange", title: t.badgeTitles.quotePending(pending) },
                        { count: rejected, tone: "red", title: t.badgeTitles.quoteRejected(rejected) },
                      ]}
                    />
                  )
                }
              } else if (item.key === "invoices") {
                const { paid, pending, overdue } = badges.invoices
                if (paid + pending + overdue > 0) {
                  badgeNode = (
                    <CountBadgeRow
                      items={[
                        { count: paid, tone: "green", title: t.badgeTitles.paid(paid) },
                        { count: pending, tone: "orange", title: t.badgeTitles.pending(pending) },
                        { count: overdue, tone: "red", title: t.badgeTitles.overdue(overdue) },
                      ]}
                    />
                  )
                }
              } else if (item.key === "tickets") {
                const unread = badges.tickets.unread
                if (unread > 0) {
                  badgeNode = (
                    <CountBadgeRow items={[{ count: unread, tone: "red", title: t.badgeTitles.unreadTickets(unread) }]} />
                  )
                }
              } else if (item.key === "expenses") {
                const { unpaid, overdue } = badges.expenses
                if (unpaid + overdue > 0) {
                  badgeNode = (
                    <CountBadgeRow
                      items={[
                        { count: unpaid, tone: "orange", title: t.badgeTitles.unpaidExpenses(unpaid) },
                        { count: overdue, tone: "red", title: t.badgeTitles.overdueExpenses(overdue) },
                      ]}
                    />
                  )
                }
              }

              return (
                <SidebarMenuItem key={item.key}>
                  <SidebarMenuButton
                    asChild
                    isActive={isActive}
                    className="h-10 bg-transparent text-(--color-text-secondary) hover:bg-transparent hover:text-(--color-text-secondary) data-[active=true]:bg-(--color-background-info) data-[active=true]:text-(--color-text-info)"
                  >
                    <Link href={item.url} data-testid={item.key === "tenders" || item.key === "planning" || item.key === "absences" || item.key === "field" || item.key === "construction" ? `nav-${item.key}` : undefined}>
                      {item.icon}
                      <span>{withTerm(t.nav[item.key], NAV_TERM_KEYS[item.key])}</span>
                      {badgeNode}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )
              })()
              // Business Center entries follow the dashboard (or open the list when there is no dashboard). M08/B4: the
              // construction dashboard sits right after Dashboard, so the Business Center entries follow it instead.
              return item.key === "clients" ? [...businessEntries, node] : [node, ...businessEntries]
            })}
          </SidebarMenu>
        </SidebarGroup>
        {!showNavPlaceholder && !constructionFollowsProjects && visibleConstructionItems.length > 0 ? (
          <SidebarGroup className="pt-0">
            <SidebarGroupLabel>{translate(locale, "materials.ui.navGroup")}</SidebarGroupLabel>
            <SidebarMenu className="px-2">{visibleConstructionItems.map(renderConstructionItem)}</SidebarMenu>
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu className="px-1 pb-1">
          <SidebarMenuItem>
            <SidebarMenuButton
              type="button"
              className="h-10 text-(--color-text-secondary)"
              onClick={() => {
                if (isMobile) setOpenMobile(false)
                openFeedback()
              }}
              data-testid="nav-support"
            >
              <LifeBuoyIcon />
              <span>{t.support}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}
