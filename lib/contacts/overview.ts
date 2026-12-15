/**
 * 360° profile: what is linked to a contact, one list per activity (client-safe types).
 * Filled by db/repository/contact-overview.ts, shown by components/contacts/ContactActivityList.tsx.
 */
export const OVERVIEW_SECTIONS = ['tenders', 'projects', 'tasks', 'planning', 'quotes', 'invoices', 'purchaseOrders', 'expenses', 'tickets', 'documents'] as const;
export type OverviewSection = (typeof OVERVIEW_SECTIONS)[number];

/** Rows returned per section; `total` always counts everything. */
export const OVERVIEW_SECTION_LIMIT = 100;

/** Why a project is on the profile. Labels: i18n "contacts.relations.<relation>". */
export type OverviewRelation = 'client' | 'bill_to' | 'architect' | 'supplier' | 'participant';

export type OverviewRow = {
  _id: string;
  href: string;
  /** Number and/or name, as the module shows it. */
  title: string;
  /** Second line: the project, the place, the person in charge… */
  detail: string | null;
  status: string | null;
  /** Still going on (open quote, unpaid invoice, coming appointment…); false = previous. */
  current: boolean;
  date: string | null;
  endDate?: string | null;
  /** Cents; absent when there is no amount or when the user may not see it. */
  amountCents?: number;
  relations?: OverviewRelation[];
  /** Projects: the step of their path. */
  step?: string | null;
  /** Planning: an appointment or a person's presence on a site. */
  kind?: 'event' | 'assignment';
  allDay?: boolean;
  /** Documents: the module opens the file itself. */
  external?: boolean;
};

export type OverviewList = { total: number; items: OverviewRow[] };

/** Only the sections the user may open are present. */
export type ContactOverview = Partial<Record<OverviewSection, OverviewList>>;
