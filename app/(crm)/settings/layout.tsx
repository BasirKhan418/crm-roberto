'use client';

import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { BellIcon, BellRingIcon, CalendarRangeIcon, CarFrontIcon, ChevronLeftIcon, ChevronRightIcon, BlocksIcon, ClipboardCheckIcon, CreditCardIcon, FileCheckIcon, FileTextIcon, HashIcon, LayoutGridIcon, ListPlusIcon, ReceiptTextIcon, ShieldCheckIcon, SparklesIcon, UsersIcon, WorkflowIcon, WrenchIcon } from 'lucide-react';

import CrmShell from '@/components/crm-shell';
import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { usesVehicles } from '@/lib/industry/modules';
import { normalizeRole } from '@/lib/permissions';
import { canAccessCrmPath, canManageRoleMatrix, getDefaultCrmLandingPath, getSettingsLandingPath, hasModuleActionAccess, isNavPathHidden } from '@/lib/route-access';
import { cn } from '@/lib/utils';

type SettingsNavItem = {
  key: 'overview' | 'planning' | 'reminders' | 'stripe' | 'users' | 'expenses' | 'roles' | 'customFields' | 'numbering' | 'workflows' | 'companyDefaults' | 'siteReminders' | 'checklists' | 'maintenance' | 'workshop' | 'modules' | 'subscription' | 'files';
  href: string;
  icon: ReactNode;
  testId?: string;
};

/** M02/F1: company configuration pages; access (permission AND feature) comes from canAccessCrmPath. */
const CONFIGURATION_KEYS = new Set<SettingsNavItem['key']>(['planning', 'customFields', 'numbering', 'workflows', 'companyDefaults', 'siteReminders', 'checklists']);

const settingsNavItems: SettingsNavItem[] = [
  {
    key: 'overview',
    href: '/settings',
    icon: <LayoutGridIcon className="size-4" />,
  },
  {
    key: 'reminders',
    href: '/settings/reminders',
    icon: <BellIcon className="size-4" />,
  },
  {
    key: 'stripe',
    href: '/settings/stripe',
    icon: <CreditCardIcon className="size-4" />,
  },
  {
    key: 'expenses',
    href: '/settings/expenses',
    icon: <ReceiptTextIcon className="size-4" />,
  },
  {
    key: 'users',
    href: '/settings/users',
    icon: <UsersIcon className="size-4" />,
  },
  {
    key: 'roles',
    href: '/settings/roles',
    icon: <ShieldCheckIcon className="size-4" />,
  },
  {
    key: 'customFields',
    href: '/settings/custom-fields',
    icon: <ListPlusIcon className="size-4" />,
    testId: 'settings-nav-custom-fields',
  },
  {
    key: 'numbering',
    href: '/settings/numbering',
    icon: <HashIcon className="size-4" />,
    testId: 'settings-nav-numbering',
  },
  {
    key: 'workflows',
    href: '/settings/workflows',
    icon: <WorkflowIcon className="size-4" />,
    testId: 'settings-nav-workflows',
  },
  {
    key: 'companyDefaults',
    href: '/settings/company-defaults',
    icon: <FileTextIcon className="size-4" />,
    testId: 'settings-nav-company-defaults',
  },
  // Universal Planning spec 18 Dec 2026: working time, departments, teams, internal agenda (every sector).
  {
    key: 'planning',
    href: '/settings/planning',
    icon: <CalendarRangeIcon className="size-4" />,
    testId: 'settings-nav-planning',
  },
  // M05/F4: construction settings (canAccessCrmPath: construction ON + planning:manage / checklists:view).
  {
    key: 'siteReminders',
    href: '/settings/site-reminders',
    icon: <BellRingIcon className="size-4" />,
    testId: 'settings-nav-site-reminders',
  },
  {
    key: 'checklists',
    href: '/settings/checklists',
    icon: <ClipboardCheckIcon className="size-4" />,
    testId: 'settings-nav-checklists',
  },
  // Garages (automotive requirements §13): the maintenance intervals the garage confirmed (settings:view, garages).
  {
    key: 'maintenance',
    href: '/settings/maintenance',
    icon: <CarFrontIcon className="size-4" />,
    testId: 'settings-nav-maintenance',
  },
  // Garages (automotive requirements §5): bays, lifts and workstations (settings:view, garages).
  {
    key: 'workshop',
    href: '/settings/workshop',
    icon: <WrenchIcon className="size-4" />,
    testId: 'settings-nav-workshop',
  },
  // M09/F2: modules, licence and industry template (administrators only).
  // Client report 29 Dec 2026: files missing from the storage, and the originals put back (settings:manage).
  {
    key: 'files',
    href: '/settings/files',
    icon: <FileCheckIcon className="size-4" />,
    testId: 'settings-nav-files',
  },
  {
    key: 'modules',
    href: '/settings/modules',
    icon: <BlocksIcon className="size-4" />,
    testId: 'settings-nav-modules',
  },
  // Free trial status, plans and the subscription request (administrators, and everyone during the trial).
  {
    key: 'subscription',
    href: '/settings/subscription',
    icon: <SparklesIcon className="size-4" />,
    testId: 'settings-nav-subscription',
  },
];

const settingsMessages = {
  en: {
    shellTitle: 'Settings',
    heading: 'Settings',
    subtitle: 'Organize payments, reminders, templates, and recurring invoice workflows in one place.',
    scrollLeft: 'Show previous settings',
    scrollRight: 'Show more settings',
    nav: {
      overview: 'Overview',
      files: 'Files',
      reminders: 'Reminders',
      stripe: 'Payments',
      expenses: 'Expenses',
      users: 'Users',
      roles: 'Role Matrix',
      customFields: 'Custom fields',
      numbering: 'Numbering',
      workflows: 'Workflows',
      companyDefaults: 'Company defaults',
      planning: 'Planning',
      siteReminders: 'Reminders (sites)',
      siteRemindersGarage: 'Reminders (team)',
      checklists: 'Checklists',
      maintenance: 'Maintenance',
      workshop: 'Workshop',
      modules: 'Modules',
      subscription: 'Subscription',
    },
  },
  fr: {
    shellTitle: 'Paramètres',
    heading: 'Paramètres',
    subtitle: 'Organisez les paiements, les relances, les modèles et les flux de facturation récurrente au même endroit.',
    scrollLeft: 'Afficher les paramètres précédents',
    scrollRight: 'Afficher plus de paramètres',
    nav: {
      overview: 'Vue d\'ensemble',
      files: 'Fichiers',
      reminders: 'Relances',
      stripe: 'Paiements',
      expenses: 'Dépenses',
      users: 'Utilisateurs',
      roles: 'Matrice des rôles',
      customFields: 'Champs personnalisés',
      numbering: 'Numérotation',
      workflows: 'Flux de validation',
      companyDefaults: 'Paramètres par défaut',
      planning: 'Planning',
      siteReminders: 'Rappels (chantiers)',
      siteRemindersGarage: 'Rappels (équipe)',
      checklists: 'Check-lists',
      maintenance: 'Entretien',
      workshop: 'Atelier',
      modules: 'Modules',
      subscription: 'Abonnement',
    },
  },
} as const;

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { locale } = useLocale();
  const { user, loading } = useAuthMe();
  const t = settingsMessages[locale];
  const canViewSettings = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'settings', action: 'view' });
  const canViewUsers = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'users', action: 'view' });
  const canViewExpenses =
    user?.featureFlags?.expenses !== false &&
    hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'expenses', action: 'view' });
  const canManageRoles = canManageRoleMatrix(user?.role, user?.featureFlags);
  const normalizedRole = normalizeRole(user?.role);
  const isAdministrator = normalizedRole === 'administrator' || normalizedRole === 'super_admin';
  const settingsLandingPath = getSettingsLandingPath(user?.role, user?.modulePermissions, user?.featureFlags);
  const garage = usesVehicles(user);

  useEffect(() => {
    if (loading) {
      return;
    }

    const fallbackPath = settingsLandingPath || getDefaultCrmLandingPath(user?.role, user?.modulePermissions, user?.featureFlags, user?.hiddenModules);
    const cannotAccessCurrentPath =
      (pathname === '/settings' || pathname.startsWith('/settings/reminders') || pathname.startsWith('/settings/stripe'))
        ? !canViewSettings
        : pathname.startsWith('/settings/users')
          ? !canViewUsers
          : pathname.startsWith('/settings/expenses')
            ? !canViewExpenses
            : pathname.startsWith('/settings/roles')
              ? !canManageRoles
              : pathname.startsWith('/settings/maintenance') || pathname.startsWith('/settings/workshop')
                ? !canViewSettings || !garage
              : pathname.startsWith('/settings/modules')
                ? !isAdministrator
                : settingsNavItems.some((item) => CONFIGURATION_KEYS.has(item.key) && pathname.startsWith(item.href))
                ? !canAccessCrmPath(pathname, user?.role, user?.modulePermissions, user?.featureFlags)
                : false;

    if (cannotAccessCurrentPath && fallbackPath && fallbackPath !== pathname) {
      router.replace(fallbackPath);
      return;
    }

    if (pathname === '/settings' && settingsLandingPath && settingsLandingPath !== pathname && !canViewSettings) {
      router.replace(settingsLandingPath);
    }
  }, [canManageRoles, canViewExpenses, canViewSettings, canViewUsers, garage, isAdministrator, loading, pathname, router, settingsLandingPath, user?.featureFlags, user?.hiddenModules, user?.modulePermissions, user?.role]);

  const navScrollRef = useRef<HTMLDivElement>(null);
  const [navOverflow, setNavOverflow] = useState({ left: false, right: false });

  // Test report v3 I21: from 640 px the tabs wrap onto a second row; on a phone the bar is one row that scrolls
  // sideways: track whether there is more on either side, to show the arrow buttons and edge fades.
  const updateNavOverflow = useCallback(() => {
    const bar = navScrollRef.current;
    if (!bar) return;
    const left = bar.scrollLeft > 1;
    const right = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1;
    setNavOverflow((previous) => (previous.left === left && previous.right === right ? previous : { left, right }));
  }, []);


  // Bring the current tab into view (only the bar scrolls, never the page).
  useEffect(() => {
    const bar = navScrollRef.current;
    const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !active || bar.scrollWidth <= bar.clientWidth) return;
    bar.scrollTo({ left: Math.max(0, active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2), behavior: 'smooth' });
  }, [pathname, loading]);

  const scrollNav = (direction: 1 | -1) => {
    const bar = navScrollRef.current;
    if (!bar) return;
    bar.scrollBy({ left: direction * Math.max(160, bar.clientWidth * 0.6), behavior: 'smooth' });
  };

  const visibleNavItems = settingsNavItems.filter((item) => {
    // M09 (lead): a module the company hid leaves this sub-menu too (menus only; the page stays reachable).
    if (isNavPathHidden(item.href, user?.hiddenModules)) return false;
    if (item.key === 'overview' || item.key === 'reminders' || item.key === 'stripe') return canViewSettings;
    if (item.key === 'maintenance' || item.key === 'workshop') return canViewSettings && garage;
    if (item.key === 'users') return canViewUsers;
    if (item.key === 'expenses') return canViewExpenses;
    if (item.key === 'roles') return canManageRoles;
    if (item.key === 'files') return canAccessCrmPath(item.href, user?.role, user?.modulePermissions, user?.featureFlags);
    if (item.key === 'modules') return isAdministrator;
    if (item.key === 'subscription') return isAdministrator || Boolean(user?.trial);
    if (CONFIGURATION_KEYS.has(item.key)) return canAccessCrmPath(item.href, user?.role, user?.modulePermissions, user?.featureFlags);
    return false;
  });

  const visibleNavCount = visibleNavItems.length;

  useEffect(() => {
    const bar = navScrollRef.current;
    if (!bar) return;
    updateNavOverflow();
    bar.addEventListener('scroll', updateNavOverflow, { passive: true });
    // Re-measure when the bar or any tab changes size (tabs appear once the user's rights load,
    // labels change with the language, fonts finish loading).
    const observer = new ResizeObserver(updateNavOverflow);
    observer.observe(bar);
    Array.from(bar.children).forEach((tab) => observer.observe(tab));
    return () => {
      bar.removeEventListener('scroll', updateNavOverflow);
      observer.disconnect();
    };
  }, [updateNavOverflow, visibleNavCount, locale]);

  return (
    <CrmShell title={t.shellTitle}>
      <div className="space-y-6">
        <div className="space-y-1.5" data-tour-settings-header>
          <h1 className="font-heading text-2xl font-semibold tracking-tight">{t.heading}</h1>
          <p className="text-sm text-muted-foreground">{t.subtitle}</p>
        </div>

        <nav
          className="relative w-full overflow-hidden rounded-2xl border border-border/60 bg-muted/40 shadow-sm"
          aria-label={t.heading}
          data-tour-settings-nav
        >
          <div
            ref={navScrollRef}
            className="no-scrollbar flex items-center gap-1 overflow-x-auto scroll-smooth p-1.5 sm:flex-wrap sm:overflow-x-visible"
          >
            {visibleNavItems.map((item) => {
              const isActive =
                item.href === '/settings'
                  ? pathname === '/settings'
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  data-testid={item.testId}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-all duration-150 [&_svg]:shrink-0',
                    isActive
                      ? 'bg-background text-foreground shadow-sm ring-1 ring-border/40'
                      : 'text-muted-foreground hover:bg-background/60 hover:text-foreground'
                  )}
                >
                  {item.icon}
                  <span className="leading-tight">{item.key === 'siteReminders' && garage ? t.nav.siteRemindersGarage : t.nav[item.key]}</span>
                </Link>
              );
            })}
          </div>

          {navOverflow.left ? (
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center bg-gradient-to-r from-muted from-55% to-transparent pl-1.5 pr-8">
              <button
                type="button"
                onClick={() => scrollNav(-1)}
                aria-label={t.scrollLeft}
                className="pointer-events-auto flex size-8 items-center justify-center rounded-full border border-border/60 bg-background text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
            </div>
          ) : null}
          {navOverflow.right ? (
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center bg-gradient-to-l from-muted from-55% to-transparent pl-8 pr-1.5">
              <button
                type="button"
                onClick={() => scrollNav(1)}
                aria-label={t.scrollRight}
                className="pointer-events-auto flex size-8 items-center justify-center rounded-full border border-border/60 bg-background text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRightIcon className="size-4" />
              </button>
            </div>
          ) : null}
        </nav>

        {children}
      </div>
    </CrmShell>
  );
}