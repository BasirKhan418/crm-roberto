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
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import { useOpenFeedback } from "@/components/feedback/feedback-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspaceSwitcher } from "@/components/workspace-switcher"
import { ActivityIcon, ForkliftIcon, BadgeCheckIcon, BellRingIcon, ClipboardPenIcon, FileQuestionIcon, ScaleIcon, ScanSearchIcon, BoxesIcon, Building2Icon, CarFrontIcon, ChevronRightIcon, LifeBuoyIcon, CalendarIcon, CalendarClockIcon, CalendarOffIcon, ClipboardCheckIcon, CalendarRangeIcon, ClipboardListIcon, CompassIcon, DiscIcon, DraftingCompassIcon, HandshakeIcon, HardHatIcon, IdCardIcon, CircleUserRoundIcon, ClockIcon, KeyRoundIcon, SearchCheckIcon, ShieldCheckIcon, CheckSquareIcon, FileDownIcon, FileSpreadsheetIcon, FileMinusIcon, FilesIcon, FileTextIcon, FolderKanbanIcon, LandmarkIcon, LayoutDashboardIcon, LayoutGridIcon, MessageSquareIcon, NotebookPenIcon, PackageSearchIcon, ReceiptTextIcon, SettingsIcon, ShieldAlertIcon, SunriseIcon, TruckIcon, UserPlusIcon, UsersIcon, WalletCardsIcon, WrenchIcon } from "lucide-react"
import { useLocale } from "@/components/providers/locale-provider"
import { useAuthMe } from "@/hooks/useAuthMe"
import { canAccessCrmPath, getSettingsLandingPath, isNavPathHidden } from "@/lib/route-access"
import { useTermFor } from "@/hooks/useTerm"
import { useSidebarBadges } from "@/hooks/useSidebarBadges"
import { CountBadge, CountBadgeRow, type CountBadgeTone } from "@/components/ui/count-badge"
import { useBusinessCenterNav } from "@/hooks/useBusinessCenterNav"
import { useContactCategories } from "@/hooks/useContactCategories"
import { BuildVersion } from "@/components/build-version"
import { ALL_CONTACTS_URL, CONTACT_CATEGORY_URLS, isContactCategory } from "@/lib/contacts/categories"
import { translate } from "@/lib/i18n/messages"
import { isFieldServiceUser, showsSiteWork, usesVehicles } from "@/lib/industry/modules"
import { companyText } from "@/lib/i18n/company-text"
import { NAV_GROUPS_STORAGE_KEY, navGroupsFor, activeNavUrl, isGroupOpen, parseNavGroupState, type NavEntryKey, type NavGroupKey, type NavGroupState } from "@/lib/navigation/sidebar-groups"
import { cn } from "@/lib/utils"

const ICONS: Record<NavEntryKey, React.ReactNode> = {
  field: <SunriseIcon />,
  dashboard: <LayoutDashboardIcon />,
  calendar: <CalendarIcon />,
  prospects: <UserPlusIcon />,
  clients: <UsersIcon />,
  owners: <LandmarkIcon />,
  project_managers: <CompassIcon />,
  architects: <DraftingCompassIcon />,
  insurers: <ShieldCheckIcon />,
  experts: <SearchCheckIcon />,
  leasing_companies: <KeyRoundIcon />,
  suppliers: <TruckIcon />,
  subcontractors: <WrenchIcon />,
  partners: <HandshakeIcon />,
  vehicles: <CarFrontIcon />,
  maintenance: <CalendarClockIcon />,
  tyres: <DiscIcon />,
  inspections: <ClipboardCheckIcon />,
  workshopBoard: <LayoutGridIcon />,
  claims: <ShieldAlertIcon />,
  receptions: <ClipboardPenIcon />,
  repairTracking: <ActivityIcon />,
  qualityControl: <BadgeCheckIcon />,
  customerReminders: <BellRingIcon />,
  expertises: <ScanSearchIcon />,
  coverageRequests: <FileQuestionIcon />,
  claimDecisions: <ScaleIcon />,
  construction: <HardHatIcon />,
  projects: <FolderKanbanIcon />,
  tenders: <FileSpreadsheetIcon />,
  tasks: <CheckSquareIcon />,
  planning: <CalendarRangeIcon />,
  catalogue: <PackageSearchIcon />,
  quotes: <ReceiptTextIcon />,
  invoices: <FileTextIcon />,
  creditNotes: <FileMinusIcon />,
  materials: <BoxesIcon />,
  priceRequests: <ScaleIcon />,
  purchaseOrders: <ClipboardListIcon />,
  expenses: <WalletCardsIcon />,
  documents: <FilesIcon />,
  tickets: <MessageSquareIcon />,
  absences: <CalendarOffIcon />,
  fleet: <ForkliftIcon />,
  hr: <IdCardIcon />,
  hrTime: <ClockIcon />,
  myHr: <CircleUserRoundIcon />,
  notes: <NotebookPenIcon />,
  exports: <FileDownIcon />,
  settings: <SettingsIcon />,
  companyProfile: <Building2Icon />,
}

/**
 * Entries opened by canAccessCrmPath (permission, plus the licence where the module needs one). The contact categories
 * come from useContactCategories; projects, tasks, calendar and documents from GET /api/sidebar (checked server-side).
 */
const PATH_ENTRIES: ReadonlyArray<{ key: NavEntryKey; url: string }> = [
  { key: "field", url: "/field" },
  { key: "dashboard", url: "/dashboard" },
  { key: "construction", url: "/construction" },
  { key: "vehicles", url: "/vehicles" },
  { key: "tyres", url: "/vehicles/tyres" },
  { key: "maintenance", url: "/vehicles/maintenance" },
  { key: "inspections", url: "/vehicles/inspections" },
  { key: "workshopBoard", url: "/planning/workshop" },
  { key: "receptions", url: "/projects/receptions" },
  { key: "repairTracking", url: "/projects/tracking" },
  { key: "qualityControl", url: "/projects/quality" },
  { key: "customerReminders", url: "/vehicles/customer-reminders" },
  { key: "claims", url: "/claims" },
  { key: "expertises", url: "/claims/expertises" },
  { key: "coverageRequests", url: "/claims/coverage" },
  { key: "claimDecisions", url: "/claims/decisions" },
  { key: "catalogue", url: "/catalogue" },
  { key: "tenders", url: "/tenders" },
  { key: "planning", url: "/planning" },
  { key: "absences", url: "/team/absences" },
  // Fleet & equipment (client request 18 Dec 2026): every sector, planning:view.
  { key: "fleet", url: "/fleet" },
  // Human resources (29 Dec 2026): every sector; « My HR space » once an employee file is linked to the account.
  { key: "hr", url: "/hr" },
  { key: "hrTime", url: "/hr/time" },
  { key: "myHr", url: "/my-hr" },
  { key: "quotes", url: "/quotes" },
  { key: "invoices", url: "/invoices" },
  // Client report 16 Dec 2026: every credit note in one place.
  { key: "creditNotes", url: "/invoices/credit-notes" },
  { key: "materials", url: "/materials" },
  // Client report 24 Dec 2026 P3-20: the price requests to suppliers have their own entry.
  { key: "priceRequests", url: "/purchase-orders/price-requests" },
  { key: "purchaseOrders", url: "/purchase-orders" },
  { key: "tickets", url: "/tickets" },
  { key: "expenses", url: "/expenses" },
  { key: "exports", url: "/exports" },
  { key: "notes", url: "/notes" },
]

/** Entries of trades with vehicles (garages) only. */
const GARAGE_ONLY_ENTRIES = new Set<NavEntryKey>(["vehicles", "tyres", "maintenance", "inspections", "customerReminders", "workshopBoard", "receptions", "repairTracking", "qualityControl", "claims", "expertises", "coverageRequests", "claimDecisions"])

/** Entries whose label is a company term (useTerm termOr: unchanged without terminology). */
const TERM_LABELS: Partial<Record<NavEntryKey, { labelKey: string; term: string }>> = {
  projects: { labelKey: "projects.entityNamePlural", term: "project" },
  tasks: { labelKey: "tasks.entityNamePlural", term: "task" },
}
/** Garages: the automotive name of an entry (i18n key), instead of the general one. */
const GARAGE_LABELS: Partial<Record<NavEntryKey, string>> = {
  planning: "garage.nav.planning",
  materials: "garage.nav.materials",
  maintenance: "garage.nav.maintenance",
  tyres: "garage.nav.tyres",
  inspections: "garage.nav.inspections",
  workshopBoard: "garage.nav.workshopBoard",
  receptions: "garage.nav.receptions",
  repairTracking: "garage.nav.repairTracking",
  qualityControl: "garage.nav.qualityControl",
  customerReminders: "garage.nav.customerReminders",
  claims: "garage.nav.claims",
  expertises: "garage.nav.expertises",
  coverageRequests: "garage.nav.coverageRequests",
  claimDecisions: "garage.nav.claimDecisions",
}
const MODULE_LABELS: Partial<Record<NavEntryKey, string>> = {
  calendar: "calendar.title",
  documents: "documents.entityNamePlural",
  materials: "materials.entityNamePlural",
  priceRequests: "purchasing.requests.listTitle",
  purchaseOrders: "purchaseOrders.entityNamePlural",
}

type BadgeItem = { count: number; tone: CountBadgeTone; title: string }

// Fixed widths (no Math.random): the placeholder is rendered on the server too, so it must hydrate identically.
const NAV_SKELETON_WIDTHS = ["55%", "48%", "62%", "44%", "58%", "50%", "66%", "46%", "60%", "52%"] as const

const sidebarMessages = {
  en: {
    tagline: "Business context, always ready",
    support: "Support",
    badgeTitles: {
      accepted: (n: number) => `${n} new accepted`,
      quoteAccepted: (n: number) => `${n} accepted quote${n === 1 ? '' : 's'} not opened yet`,
      quotePending: (n: number) => `${n} sent quote${n === 1 ? '' : 's'} awaiting the client's reply, not opened yet`,
      quoteRejected: (n: number) => `${n} declined quote${n === 1 ? '' : 's'} not opened yet`,
      pending: (n: number) => `${n} new pending`,
      rejected: (n: number) => `${n} new rejected`,
      // Client report 17 Dec 2026 (R13): explicit, pluralised texts (shown in the badges' tooltips).
      paid: (n: number) => `${n} paid invoice${n === 1 ? '' : 's'} not opened yet`,
      overdue: (n: number) => `${n} overdue invoice${n === 1 ? '' : 's'} not opened yet`,
      invoicePending: (n: number) => `${n} invoice${n === 1 ? '' : 's'} awaiting payment, not opened yet`,
      unreadTickets: (n: number) => `${n} unread ticket${n === 1 ? '' : 's'}`,
      unpaidExpenses: (n: number) => `${n} unpaid expense${n === 1 ? '' : 's'}`,
      overdueExpenses: (n: number) => `${n} overdue expense${n === 1 ? '' : 's'}`,
    },
    nav: {
      field: "My day",
      dashboard: "Dashboard",
      construction: translate("en", "construction.nav"),
      vehicles: "Vehicles",
      catalogue: "Products & Services",
      tenders: "Tenders",
      planning: "Planning",
      absences: "Absences",
      fleet: "Fleet & equipment",
      hr: "Human resources",
      hrTime: "Working hours",
      myHr: "My HR space",
      quotes: "Quotes",
      notes: "Notes",
      expenses: "Expenses",
      exports: "Exports",
      settings: "Settings",
      invoices: "Invoices",
      creditNotes: "Credit notes",
      tickets: "Tickets",
      companyProfile: "Company profile",
    },
  },
  fr: {
    tagline: "Contexte métier, toujours prêt",
    support: "Support",
    badgeTitles: {
      accepted: (n: number) => `${n} nouveau(x) accepté(s)`,
      quoteAccepted: (n: number) => `${n} devis accepté${n > 1 ? 's' : ''} pas encore ouvert${n > 1 ? 's' : ''}`,
      quotePending: (n: number) => `${n} devis envoyé${n > 1 ? 's' : ''} en attente de réponse du client, pas encore ouvert${n > 1 ? 's' : ''}`,
      quoteRejected: (n: number) => `${n} devis refusé${n > 1 ? 's' : ''} pas encore ouvert${n > 1 ? 's' : ''}`,
      pending: (n: number) => `${n} nouveau(x) en attente`,
      rejected: (n: number) => `${n} nouveau(x) refusé(s)`,
      // Client report 17 Dec 2026 (R13): textes explicites et accordés (affichés dans l'infobulle des pastilles).
      paid: (n: number) => `${n} facture${n > 1 ? 's' : ''} payée${n > 1 ? 's' : ''} pas encore ouverte${n > 1 ? 's' : ''}`,
      overdue: (n: number) => `${n} facture${n > 1 ? 's' : ''} en retard pas encore ouverte${n > 1 ? 's' : ''}`,
      invoicePending: (n: number) => `${n} facture${n > 1 ? 's' : ''} en attente de paiement, pas encore ouverte${n > 1 ? 's' : ''}`,
      unreadTickets: (n: number) => `${n} ticket${n > 1 ? 's' : ''} non lu${n > 1 ? 's' : ''}`,
      unpaidExpenses: (n: number) => `${n} dépense${n > 1 ? 's' : ''} impayée${n > 1 ? 's' : ''}`,
      overdueExpenses: (n: number) => `${n} dépense${n > 1 ? 's' : ''} en retard`,
    },
    nav: {
      field: "Ma journée",
      dashboard: "Tableau de bord",
      construction: translate("fr", "construction.nav"),
      vehicles: "Véhicules",
      catalogue: "Produits & Services",
      tenders: "Appels d'offres",
      planning: "Planning",
      absences: "Absences",
      fleet: "Flotte & matériel",
      hr: "Ressources humaines",
      hrTime: "Heures de travail",
      myHr: "Mon espace RH",
      quotes: "Devis",
      notes: "Notes",
      expenses: "Dépenses",
      exports: "Exports",
      settings: "Paramètres",
      invoices: "Factures",
      creditNotes: "Avoirs",
      tickets: "Tickets",
      companyProfile: "Profil d'entreprise",
    },
  },
} as const

/** Open and closed groups, kept on the device. Read after the first render, so the server and the browser agree. */
function useNavGroups() {
  const [state, setState] = React.useState<NavGroupState>({})
  React.useEffect(() => {
    let stored: NavGroupState = {}
    try {
      stored = parseNavGroupState(window.localStorage.getItem(NAV_GROUPS_STORAGE_KEY))
    } catch {
      // Storage refused: the default groups are used.
    }
    if (Object.keys(stored).length > 0) setState((current) => ({ ...stored, ...current }))
  }, [])
  const setOpen = React.useCallback((group: NavGroupKey, open: boolean) => {
    setState((current) => {
      if (isGroupOpen(current, group) === open) return current
      const next = { ...current, [group]: open }
      try {
        window.localStorage.setItem(NAV_GROUPS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Storage refused: the choice lasts until the page is reloaded.
      }
      return next
    })
  }, [])
  return { state, setOpen }
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const pathname = usePathname()
  const { locale } = useLocale()
  const t = companyText(sidebarMessages[locale], locale)
  const { user, loading: authLoading } = useAuthMe()
  const { termOr } = useTermFor(user?.terminology)
  const hiddenModules = user?.hiddenModules
  const { badges } = useSidebarBadges()
  const openFeedback = useOpenFeedback()
  const contactCategories = useContactCategories()
  // Phones: the menu is a sheet over the page; it closes once a page is chosen (also the current one).
  const { isMobile, setOpenMobile } = useSidebar()
  React.useEffect(() => {
    setOpenMobile(false)
  }, [pathname, setOpenMobile])
  const closeOnLink = (event: React.MouseEvent<HTMLElement>) => {
    if (isMobile && (event.target as HTMLElement).closest("a[href]")) setOpenMobile(false)
  }
  const settingsUrl = getSettingsLandingPath(user?.role, user?.modulePermissions, user?.featureFlags)
  const { items: businessCenterItems, ready: businessCenterReady } = useBusinessCenterNav(Boolean(user))
  const showNavPlaceholder = (authLoading && !user) || (Boolean(user) && !businessCenterReady)

  // ── what this user may open ────────────────────────────────────────────────
  // M09/F1: modules the company hid leave the MENU only (hidden ≠ disabled: pages and APIs stay reachable).
  const urls = new Map<NavEntryKey, string>()
  for (const category of contactCategories) urls.set(category, CONTACT_CATEGORY_URLS[category])
  for (const entry of businessCenterItems) if (!isNavPathHidden(entry.url, hiddenModules)) urls.set(entry.key, entry.url)
  for (const { key, url } of PATH_ENTRIES) {
    if (isNavPathHidden(url, hiddenModules)) continue
    // Garage sector: the vehicles page for trades with vehicles only; field-service trades (garage) have no
    // construction-site dashboard nor tenders.
    if (GARAGE_ONLY_ENTRIES.has(key) && !usesVehicles(user)) continue
    // Workshop lists of repair orders: the construction module too (repair orders are construction projects).
    if ((key === "receptions" || key === "repairTracking" || key === "qualityControl") && user?.featureFlags?.construction !== true) continue
    if ((key === "construction" || key === "tenders") && isFieldServiceUser(user)) continue
    if (key === "myHr" && !user?.hasEmployeeFile) continue
    if (canAccessCrmPath(url, user?.role, user?.modulePermissions, user?.featureFlags)) urls.set(key, url)
  }
  if (settingsUrl) urls.set("settings", settingsUrl)
  urls.set("companyProfile", "/profile")

  // ── current page ───────────────────────────────────────────────────────────
  // A contact opens on one page whatever its role: the menu stays on the category it was opened from.
  const [visited, setVisited] = React.useState<{ pathname: string; categoryUrl: string | null }>({ pathname: "", categoryUrl: null })
  if (visited.pathname !== pathname) {
    const isCategoryPage = Object.values(CONTACT_CATEGORY_URLS).includes(pathname)
    const isRecord = pathname.startsWith("/clients/") || pathname.startsWith("/suppliers/")
    setVisited({ pathname, categoryUrl: isCategoryPage ? pathname : isRecord ? visited.categoryUrl : null })
  }
  const settingsPage = settingsUrl !== null && (pathname === "/settings" || pathname.startsWith("/settings/"))
  const activeUrl = settingsPage ? settingsUrl : (visited.categoryUrl ?? activeNavUrl(pathname, [...urls.values()]))

  // ── labels and badges ──────────────────────────────────────────────────────
  const garage = usesVehicles(user)
  const labelOf = (key: NavEntryKey): string => {
    if (isContactCategory(key)) return translate(locale, `contacts.categories.${key}`)
    // Garages: the automotive names of the shared screens (requirements §1).
    if (garage && GARAGE_LABELS[key]) return translate(locale, GARAGE_LABELS[key])
    const term = TERM_LABELS[key]
    if (term) return termOr(translate(locale, term.labelKey), term.term, { plural: true })
    const moduleLabel = MODULE_LABELS[key]
    return moduleLabel ? translate(locale, moduleLabel) : t.nav[key as keyof typeof t.nav]
  }
  const badgesOf = (key: NavEntryKey): BadgeItem[] => {
    const list: BadgeItem[] = (() => {
      switch (key) {
        case "quotes":
          return [
            { count: badges.quotes.accepted, tone: "green", title: t.badgeTitles.quoteAccepted(badges.quotes.accepted) },
            { count: badges.quotes.pending, tone: "orange", title: t.badgeTitles.quotePending(badges.quotes.pending) },
            { count: badges.quotes.rejected, tone: "red", title: t.badgeTitles.quoteRejected(badges.quotes.rejected) },
          ]
        case "invoices":
          return [
            { count: badges.invoices.paid, tone: "green", title: t.badgeTitles.paid(badges.invoices.paid) },
            { count: badges.invoices.pending, tone: "orange", title: t.badgeTitles.invoicePending(badges.invoices.pending) },
            { count: badges.invoices.overdue, tone: "red", title: t.badgeTitles.overdue(badges.invoices.overdue) },
          ]
        case "tickets":
          return [{ count: badges.tickets.unread, tone: "red", title: t.badgeTitles.unreadTickets(badges.tickets.unread) }]
        case "expenses":
          return [
            { count: badges.expenses.unpaid, tone: "orange", title: t.badgeTitles.unpaidExpenses(badges.expenses.unpaid) },
            { count: badges.expenses.overdue, tone: "red", title: t.badgeTitles.overdueExpenses(badges.expenses.overdue) },
          ]
        case "purchaseOrders": {
          const count = badges.purchaseOrders.pendingApproval
          return [{ count, tone: "orange", title: translate(locale, "purchaseOrders.ui.pendingApprovalBadge", { count }) }]
        }
        case "tasks": {
          const badge = businessCenterItems.find((entry) => entry.key === "tasks")?.badge
          if (!badge) return []
          return [
            { count: badge.open - badge.overdue, tone: "blue", title: translate(locale, "tasks.badge.open", { count: badge.open }) },
            { count: badge.overdue, tone: "red", title: translate(locale, "tasks.badge.overdue", { count: badge.overdue }) },
          ]
        }
        default:
          return []
      }
    })()
    return list.filter((item) => item.count > 0)
  }
  const groupLabel = (key: NavGroupKey): string => {
    if (key === "contacts") return translate(locale, "contacts.title")
    if (key === "workshop" || key === "maintenance" || key === "claims" || (garage && key === "purchasing")) return translate(locale, `garage.menu.${key}`)
    if (key !== "projects") return translate(locale, `contacts.menu.${key}`)
    if (showsSiteWork(user)) return translate(locale, "contacts.menu.sites")
    const names = { projects: labelOf("projects"), tasks: labelOf("tasks") }
    return translate(locale, urls.has("planning") ? "contacts.menu.withPlanning" : "contacts.menu.withTasks", names)
  }

  const groups = navGroupsFor({ garage }).map((group) => {
    const entries = (group.entries as ReadonlyArray<NavEntryKey>).flatMap((key) => {
      const url = urls.get(key)
      return url ? [{ key, url, active: url === activeUrl, badges: badgesOf(key) }] : []
    })
    return { key: group.key, entries, pending: entries.flatMap((entry) => entry.badges).reduce((sum, item) => sum + item.count, 0) }
  }).filter((group) => group.entries.length > 0)

  // ── open groups ────────────────────────────────────────────────────────────
  // The group of the current page is open, unless the user closes it while on that page; the others stay as the user
  // left them. A group opened only by going to its page closes again afterwards, so the menu stays short on a phone.
  const { state: groupState, setOpen } = useNavGroups()
  const [closedOnPage, setClosedOnPage] = React.useState<string | null>(null)
  // « Tous les contacts » has no entry of its own, but belongs to the contacts.
  const activeGroup = groups.find((group) => group.entries.some((entry) => entry.active))?.key ?? (pathname.startsWith(ALL_CONTACTS_URL) ? "contacts" : null)
  const isOpen = (key: NavGroupKey) => (key === activeGroup ? closedOnPage !== pathname : isGroupOpen(groupState, key))
  const toggleGroup = (key: NavGroupKey) => {
    const next = !isOpen(key)
    if (key === activeGroup) setClosedOnPage(next ? null : pathname)
    setOpen(key, next)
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
  }, [pathname, activeGroup, showNavPlaceholder])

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
                <span className="text-xs text-muted-foreground tracking-wide">{t.tagline}</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        <div className="px-1 empty:hidden">
          <WorkspaceSwitcher portal="crm" />
        </div>
      </SidebarHeader>
      <SidebarContent ref={contentRef} onClickCapture={closeOnLink} className="gap-0">
        {/* First load only (nothing cached yet): neutral placeholders instead of a menu that fills in piece by piece. */}
        {showNavPlaceholder ? (
          <SidebarGroup className="pt-1">
            <SidebarMenu className="px-2">
              {NAV_SKELETON_WIDTHS.map((width, index) => (
                <SidebarMenuItem key={`nav-skeleton-${index}`} aria-hidden="true" data-testid="nav-skeleton">
                  <div className="flex h-10 items-center gap-2 px-2">
                    <Skeleton className="size-4 rounded-md" />
                    <Skeleton className="h-4" style={{ width }} />
                  </div>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ) : (
          groups.map((group) => {
            const open = isOpen(group.key)
            const panelId = `nav-group-panel-${group.key}`
            return (
              <SidebarGroup key={group.key} className="py-0.5">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  data-testid={`nav-group-${group.key}`}
                  onClick={() => toggleGroup(group.key)}
                  className={cn(
                    "flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] font-semibold text-sidebar-foreground outline-hidden ring-sidebar-ring transition-colors hover:bg-sidebar-accent focus-visible:ring-2",
                    group.key === activeGroup && !open && "text-(--color-text-info)"
                  )}
                >
                  <ChevronRightIcon aria-hidden="true" className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90")} />
                  <span className="min-w-0 flex-1 truncate">{groupLabel(group.key)}</span>
                  {/* A closed group still says that something inside is waiting. */}
                  {!open ? <CountBadge count={group.pending} tone="slate" title={translate(locale, "contacts.menu.pending", { count: group.pending })} /> : null}
                </button>
                <div id={panelId} hidden={!open}>
                  <SidebarMenu className="mt-0.5 ml-4 w-auto border-l border-sidebar-border pl-2">
                    {group.entries.map((entry) => (
                      <SidebarMenuItem key={entry.key}>
                        <SidebarMenuButton
                          asChild
                          isActive={entry.active}
                          className="h-9 bg-transparent text-(--color-text-secondary) hover:bg-transparent hover:text-(--color-text-secondary) data-[active=true]:bg-(--color-background-info) data-[active=true]:text-(--color-text-info)"
                        >
                          <Link href={entry.url} aria-current={entry.active ? "page" : undefined} data-testid={`nav-${entry.key}`}>
                            {ICONS[entry.key]}
                            <span>{labelOf(entry.key)}</span>
                            {/* Client report 17 Dec 2026 (R13): the dots explain themselves on hover / focus. */}
                            <CountBadgeRow items={entry.badges} tooltip />
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </div>
              </SidebarGroup>
            )
          })
        )}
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
        <BuildVersion />
      </SidebarFooter>
    </Sidebar>
  )
}
