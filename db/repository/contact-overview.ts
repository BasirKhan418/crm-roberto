/**
 * 360° profile: everything linked to one contact, current and previous, read from the existing records (nothing is
 * stored here). A contact is a client record, a supplier record, or both (db/repository/contact.ts).
 *
 * - Its own projects are those it ordered, pays for or designed (clientId, billToClientId, architectClientId); work
 *   orders, planning, purchase orders and documents follow those projects.
 * - As a supplier it is also linked to the projects it was ordered for, billed on or invited to.
 *
 * Each section is read only when the caller may open its module, with that module's visibility rules
 * (lib/contacts/overview-access.ts).
 */
import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import CalendarEvent from '@/db/models/CalendarEvent';
import Expense from '@/db/models/Expense';
import ExternalParticipant from '@/db/models/ExternalParticipant';
import Invoice from '@/db/models/Invoice';
import Project from '@/db/models/Project';
import ProjectAssignment from '@/db/models/ProjectAssignment';
import PurchaseOrder from '@/db/models/PurchaseOrder';
import Quote from '@/db/models/Quote';
import Supplier from '@/db/models/Supplier';
import Task from '@/db/models/Task';
import TenderDocument from '@/db/models/TenderDocument';
import Ticket from '@/db/models/Ticket';
import User from '@/db/models/User';
import { eventVisibilityFilter } from '@/db/repository/calendar';
import { listDocuments } from '@/db/repository/document';
import { projectVisibilityFilter } from '@/db/repository/project';
import { taskVisibilityFilter } from '@/db/repository/task';
import type { OverviewAccess } from '@/lib/contacts/overview-access';
import { OVERVIEW_SECTION_LIMIT, type ContactOverview, type OverviewList, type OverviewRelation, type OverviewRow, type OverviewSection } from '@/lib/contacts/overview';
import { isOpenTaskStatus } from '@/lib/tasks/constants';
import { scopedFilter, type TenantScope } from '@/lib/tenant';

type ObjectIdT = mongoose.Types.ObjectId;
type Filter = Record<string, unknown>;

type ContactRefs = {
  scope: TenantScope;
  access: OverviewAccess;
  clientId: ObjectIdT | null;
  supplierId: ObjectIdT | null;
  /** Projects the contact ordered, pays for or designed. */
  ownProjects: ObjectIdT[];
  quoteIds: ObjectIdT[];
  invoiceIds: ObjectIdT[];
};

const iso = (value: Date | string | null | undefined): string | null => (value ? new Date(value).toISOString() : null);
const joined = (...parts: Array<string | null | undefined>): string => parts.filter(Boolean).join(' · ');
const oid = (value: string | null): ObjectIdT | null => (value && /^[a-f0-9]{24}$/i.test(value) ? new mongoose.Types.ObjectId(value) : null);

/** The `fields` of a record that may point to this contact, as one condition. */
function pointsTo(id: ObjectIdT | null, fields: readonly string[]): Filter[] {
  return id ? fields.map((field) => ({ [field]: id })) : [];
}

async function page<T>(model: mongoose.Model<unknown>, filter: Filter, sort: Record<string, 1 | -1>, select: string): Promise<{ rows: T[]; total: number }> {
  const [rows, total] = await Promise.all([
    model.find(filter).sort(sort).limit(OVERVIEW_SECTION_LIMIT).select(select).lean<T[]>(),
    model.countDocuments(filter),
  ]);
  return { rows, total };
}

const asModel = (model: unknown) => model as mongoose.Model<unknown>;

async function projectNames(ids: ReadonlyArray<ObjectIdT | null | undefined>): Promise<(id: ObjectIdT | null | undefined) => string | null> {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (wanted.length === 0) return () => null;
  const rows = await Project.find({ _id: { $in: wanted } }).select('_id number name').lean<Array<{ _id: ObjectIdT; number?: string; name?: string }>>();
  const names = new Map(rows.map((row) => [String(row._id), joined(row.number, row.name)]));
  return (id) => (id ? names.get(String(id)) ?? null : null);
}

async function userNames(ids: ReadonlyArray<ObjectIdT | null | undefined>): Promise<(id: ObjectIdT | null | undefined) => string | null> {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (wanted.length === 0) return () => null;
  const rows = await User.find({ _id: { $in: wanted } }).select('_id name').lean<Array<{ _id: ObjectIdT; name?: string }>>();
  const names = new Map(rows.map((row) => [String(row._id), row.name ?? null]));
  return (id) => (id ? names.get(String(id)) ?? null : null);
}

// ── sections ─────────────────────────────────────────────────────────────────

async function tendersOf(refs: ContactRefs): Promise<OverviewList> {
  const or: Filter[] = [...pointsTo(refs.clientId, ['clientId']), { projectId: { $in: refs.ownProjects } }, { quoteId: { $in: refs.quoteIds } }];
  type Row = { _id: ObjectIdT; title: string; status: string; projectId?: ObjectIdT | null; createdAt?: Date; original?: { fileName?: string } };
  const { rows, total } = await page<Row>(asModel(TenderDocument), { companyId: refs.scope.companyId, deletedAt: null, $or: or }, { createdAt: -1 }, '_id title status projectId createdAt original.fileName');
  const projectOf = await projectNames(rows.map((row) => row.projectId));
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/tenders/${String(row._id)}/review`,
      title: row.title,
      detail: projectOf(row.projectId) ?? row.original?.fileName ?? null,
      status: row.status,
      current: !['validated', 'archived'].includes(row.status),
      date: iso(row.createdAt),
    })),
  };
}

/** Projects a supplier works on: ordered for, billed on, or invited to (as a supplier, subcontractor or architect). */
async function supplierProjectIds(refs: ContactRefs): Promise<{ supplied: ObjectIdT[]; invited: ObjectIdT[] }> {
  const companyId = refs.scope.companyId;
  const invitedBy = [...pointsTo(refs.clientId, ['clientId']), ...pointsTo(refs.supplierId, ['supplierId'])];
  const [ordered, billed, invited] = await Promise.all([
    refs.supplierId ? PurchaseOrder.distinct('projectId', { companyId, supplierId: refs.supplierId, deletedAt: null, projectId: { $ne: null } }) : [],
    refs.supplierId ? Expense.distinct('projectId', { companyId, supplierId: refs.supplierId, deletedAt: null, projectId: { $ne: null } }) : [],
    invitedBy.length > 0 ? ExternalParticipant.distinct('projectId', { companyId, $or: invitedBy }) : [],
  ]);
  return { supplied: [...ordered, ...billed] as ObjectIdT[], invited: invited as ObjectIdT[] };
}

async function projectsOf(refs: ContactRefs): Promise<OverviewList> {
  const access = refs.access.projects!;
  const { supplied, invited } = await supplierProjectIds(refs);
  const visibility = projectVisibilityFilter(access);
  type Row = {
    _id: ObjectIdT; number: string; name: string; status: string; workflowStep?: string | null; startDate?: Date | null; endDate?: Date | null; createdAt?: Date;
    clientId: ObjectIdT; billToClientId?: ObjectIdT | null; architectClientId?: ObjectIdT | null; siteAddress?: { city?: string | null } | null;
  };
  const filter: Filter = { companyId: refs.scope.companyId, deletedAt: null, $and: [{ _id: { $in: [...refs.ownProjects, ...supplied, ...invited] } }, ...(visibility ? [visibility] : [])] };
  const { rows, total } = await page<Row>(asModel(Project), filter, { createdAt: -1 }, '_id number name status workflowStep startDate endDate createdAt clientId billToClientId architectClientId siteAddress.city');
  const me = refs.clientId ? String(refs.clientId) : '';
  const suppliedSet = new Set(supplied.map(String));
  const invitedSet = new Set(invited.map(String));
  const relationsOf = (row: Row): OverviewRelation[] => {
    const relations: OverviewRelation[] = [];
    if (me && String(row.clientId) === me) relations.push('client');
    if (me && String(row.billToClientId ?? '') === me) relations.push('bill_to');
    if (me && String(row.architectClientId ?? '') === me) relations.push('architect');
    if (suppliedSet.has(String(row._id))) relations.push('supplier');
    if (relations.length === 0 && invitedSet.has(String(row._id))) relations.push('participant');
    return relations;
  };
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/projects/${String(row._id)}`,
      title: joined(row.number, row.name),
      detail: row.siteAddress?.city ?? null,
      status: row.status,
      step: row.workflowStep ?? null,
      current: !['completed', 'cancelled'].includes(row.status),
      date: iso(row.startDate ?? row.createdAt),
      endDate: iso(row.endDate),
      relations: relationsOf(row),
    })),
  };
}

async function tasksOf(refs: ContactRefs): Promise<OverviewList> {
  const related = (relatedType: string, ids: ReadonlyArray<ObjectIdT>): Filter => ({ relatedType, relatedId: { $in: ids } });
  const or: Filter[] = [
    { projectId: { $in: refs.ownProjects } },
    related('project', refs.ownProjects),
    related('quote', refs.quoteIds),
    related('invoice', refs.invoiceIds),
    ...(refs.clientId ? [related('client', [refs.clientId])] : []),
    ...(refs.supplierId ? [related('supplier', [refs.supplierId])] : []),
  ];
  const visibility = await taskVisibilityFilter(refs.scope.companyId, refs.access.tasks!);
  type Row = { _id: ObjectIdT; title: string; status: string; projectId?: ObjectIdT | null; assigneeId?: ObjectIdT | null; dueDate?: Date | null; createdAt?: Date };
  const filter: Filter = { companyId: refs.scope.companyId, deletedAt: null, $and: [{ $or: or }, ...(visibility ? [visibility] : [])] };
  const { rows, total } = await page<Row>(asModel(Task), filter, { createdAt: -1 }, '_id title status projectId assigneeId dueDate createdAt');
  const [projectOf, nameOf] = await Promise.all([projectNames(rows.map((row) => row.projectId)), userNames(rows.map((row) => row.assigneeId))]);
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/tasks?task=${String(row._id)}`,
      title: row.title,
      detail: joined(projectOf(row.projectId), nameOf(row.assigneeId)) || null,
      status: row.status,
      current: isOpenTaskStatus(row.status),
      date: iso(row.createdAt),
      endDate: iso(row.dueDate),
    })),
  };
}

/** Appointments of the contact and of its projects, plus who is planned on those projects. */
async function planningOf(refs: ContactRefs, now: Date): Promise<OverviewList> {
  const companyId = refs.scope.companyId;
  type EventRow = { _id: ObjectIdT; title: string; type: string; start: Date; end: Date; allDay?: boolean; location?: string | null; projectId?: ObjectIdT | null };
  type AssignmentRow = { _id: ObjectIdT; projectId: ObjectIdT; userId: ObjectIdT; role: string; startDate: Date; endDate: Date };
  const events = async () => {
    if (!refs.access.calendar) return { rows: [] as EventRow[], total: 0 };
    const visibility = eventVisibilityFilter(refs.access.calendar);
    const or = [...pointsTo(refs.clientId, ['clientId']), { projectId: { $in: refs.ownProjects } }];
    return page<EventRow>(asModel(CalendarEvent), { companyId, deletedAt: null, $and: [{ $or: or }, ...(visibility ? [visibility] : [])] }, { start: -1 }, '_id title type start end allDay location projectId');
  };
  const assignments = async () => {
    const reachable = refs.access.reachableProjects;
    const allowed = reachable ? new Set(reachable.map(String)) : null;
    const projectIds = allowed ? refs.ownProjects.filter((id) => allowed.has(String(id))) : refs.ownProjects;
    if (!refs.access.planning || projectIds.length === 0) return { rows: [] as AssignmentRow[], total: 0 };
    return page<AssignmentRow>(asModel(ProjectAssignment), { companyId, deletedAt: null, projectId: { $in: projectIds } }, { startDate: -1 }, '_id projectId userId role startDate endDate');
  };
  const [eventPage, assignmentPage] = await Promise.all([events(), assignments()]);
  const [projectOf, nameOf] = await Promise.all([
    projectNames([...eventPage.rows, ...assignmentPage.rows].map((row) => row.projectId)),
    userNames(assignmentPage.rows.map((row) => row.userId)),
  ]);
  // Assignments end with a day: the person is still on site during that day.
  const dayEnd = (value: Date) => new Date(new Date(value).getTime() + 24 * 60 * 60 * 1000);
  const items: OverviewRow[] = [
    ...eventPage.rows.map((row) => ({
      _id: String(row._id),
      href: `/calendar?event=${String(row._id)}`,
      title: row.title,
      detail: joined(projectOf(row.projectId), row.location) || null,
      status: row.type,
      current: new Date(row.end) >= now,
      date: iso(row.start),
      endDate: iso(row.end),
      kind: 'event' as const,
      allDay: Boolean(row.allDay),
    })),
    ...assignmentPage.rows.map((row) => ({
      _id: String(row._id),
      href: `/projects/${String(row.projectId)}`,
      title: nameOf(row.userId) ?? '—',
      detail: projectOf(row.projectId),
      status: row.role,
      current: dayEnd(row.endDate) > now,
      date: iso(row.startDate),
      endDate: iso(row.endDate),
      kind: 'assignment' as const,
      allDay: true,
    })),
  ];
  items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return { total: eventPage.total + assignmentPage.total, items: items.slice(0, OVERVIEW_SECTION_LIMIT) };
}

async function quotesOf(refs: ContactRefs): Promise<OverviewList> {
  type Row = { _id: ObjectIdT; quoteNumber: string; subject?: string | null; status: string; date?: Date; createdAt?: Date; totalIncludingTax?: number };
  const { rows, total } = await page<Row>(asModel(Quote), scopedFilter(refs.scope, 'user', { _id: { $in: refs.quoteIds } }), { date: -1, createdAt: -1 }, '_id quoteNumber subject status date createdAt totalIncludingTax');
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/quotes/${String(row._id)}`,
      title: row.quoteNumber,
      detail: row.subject ?? null,
      status: row.status,
      current: ['draft', 'sent'].includes(row.status),
      date: iso(row.date ?? row.createdAt),
      amountCents: row.totalIncludingTax ?? 0,
    })),
  };
}

async function invoicesOf(refs: ContactRefs): Promise<OverviewList> {
  type Row = { _id: ObjectIdT; invoiceNumber: string; invoiceKind?: string | null; status: string; date?: Date; dueDate?: Date | null; totalIncludingTax?: number; clientSnapshot?: { fullName?: string } };
  const { rows, total } = await page<Row>(asModel(Invoice), scopedFilter(refs.scope, 'userId', { _id: { $in: refs.invoiceIds } }), { date: -1, createdAt: -1 }, '_id invoiceNumber invoiceKind status date dueDate totalIncludingTax clientSnapshot.fullName');
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/invoices/${String(row._id)}`,
      title: row.invoiceNumber,
      detail: row.clientSnapshot?.fullName ?? null,
      status: row.status,
      current: row.status !== 'paid' && row.invoiceKind !== 'credit_note',
      date: iso(row.date),
      endDate: iso(row.dueDate),
      amountCents: row.totalIncludingTax ?? 0,
    })),
  };
}

async function purchaseOrdersOf(refs: ContactRefs): Promise<OverviewList> {
  const reachable = refs.access.reachableProjects;
  const filter: Filter = {
    companyId: refs.scope.companyId,
    deletedAt: null,
    $and: [{ $or: [...pointsTo(refs.supplierId, ['supplierId']), { projectId: { $in: refs.ownProjects } }] }, ...(reachable ? [{ projectId: { $in: [null, ...reachable] } }] : [])],
  };
  type Row = { _id: ObjectIdT; number: string; status: string; projectId?: ObjectIdT | null; supplierId: ObjectIdT; expectedDeliveryDate?: Date | null; createdAt?: Date; totalInclTax?: number };
  const { rows, total } = await page<Row>(asModel(PurchaseOrder), filter, { createdAt: -1 }, '_id number status projectId supplierId expectedDeliveryDate createdAt totalInclTax');
  const projectOf = await projectNames(rows.map((row) => row.projectId));
  // On the profile of a project's client, the supplier is what tells the orders apart.
  const others = rows.filter((row) => String(row.supplierId) !== String(refs.supplierId)).map((row) => row.supplierId);
  const suppliers = others.length > 0 ? await Supplier.find(scopedFilter(refs.scope, 'user', { _id: { $in: others } })).select('_id fullName').lean<Array<{ _id: ObjectIdT; fullName?: string }>>() : [];
  const supplierNames = new Map(suppliers.map((row) => [String(row._id), row.fullName ?? null]));
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/purchase-orders/${String(row._id)}`,
      title: row.number,
      detail: joined(supplierNames.get(String(row.supplierId)), projectOf(row.projectId)) || null,
      status: row.status,
      current: !['received', 'cancelled'].includes(row.status),
      date: iso(row.createdAt),
      endDate: iso(row.expectedDeliveryDate),
      // Purchase orders are stored in euros.
      ...(refs.access.purchaseOrders!.showCost ? { amountCents: Math.round((row.totalInclTax ?? 0) * 100) } : {}),
    })),
  };
}

async function expensesOf(refs: ContactRefs): Promise<OverviewList> {
  const or = [...pointsTo(refs.supplierId, ['supplierId']), ...pointsTo(refs.clientId, ['clientId'])];
  const filter: Filter = { companyId: refs.scope.companyId, deletedAt: null, $or: or };
  if (refs.access.expenses!.ownOnly) filter.createdBy = oid(refs.access.userId);
  type Row = { _id: ObjectIdT; supplierRef?: string | null; notes?: string | null; status?: string; paymentStatus: string; projectId?: ObjectIdT | null; expenseDate?: Date; dueDate?: Date | null; amountInclVatCents?: number };
  const { rows, total } = await page<Row>(asModel(Expense), filter, { expenseDate: -1 }, '_id supplierRef notes status paymentStatus projectId expenseDate dueDate amountInclVatCents');
  const projectOf = await projectNames(rows.map((row) => row.projectId));
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/expenses/${String(row._id)}`,
      title: row.supplierRef || row.notes || '',
      detail: projectOf(row.projectId),
      // Client report 27 Dec 2026 BUG-07: a draft reads « Brouillon », not « Impayée » (nothing is owed yet).
      status: row.status === 'draft' ? 'draft' : row.paymentStatus,
      current: row.paymentStatus !== 'paid',
      date: iso(row.expenseDate),
      endDate: iso(row.dueDate),
      amountCents: row.amountInclVatCents ?? 0,
    })),
  };
}

async function ticketsOf(refs: ContactRefs): Promise<OverviewList> {
  const linked = (linkedType: string, ids: ReadonlyArray<ObjectIdT>): Filter => ({ linkedType, linkedId: { $in: ids } });
  const or: Filter[] = [
    linked('invoice', refs.invoiceIds),
    ...(refs.clientId ? [linked('client', [refs.clientId])] : []),
    ...(refs.supplierId ? [linked('supplier', [refs.supplierId])] : []),
  ];
  const me = oid(refs.access.userId);
  const mine: Filter[] = refs.access.tickets!.ownOrAssignedOnly ? [{ $or: [{ createdBy: me }, { assignedTo: me }] }] : [];
  type Row = { _id: ObjectIdT; title: string; status: string; updatedAt?: Date; createdAt?: Date };
  const { rows, total } = await page<Row>(asModel(Ticket), { companyId: refs.scope.companyId, $and: [{ $or: or }, ...mine] }, { updatedAt: -1 }, '_id title status updatedAt createdAt');
  return {
    total,
    items: rows.map((row) => ({
      _id: String(row._id),
      href: `/tickets/${String(row._id)}`,
      title: row.title,
      detail: null,
      status: row.status,
      current: !['resolved', 'archived'].includes(row.status),
      date: iso(row.createdAt),
    })),
  };
}

async function documentsOf(refs: ContactRefs): Promise<OverviewList> {
  const result = await listDocuments({
    companyId: refs.scope.companyId,
    scope: refs.scope,
    access: refs.access.documents!,
    query: { page: 1, limit: OVERVIEW_SECTION_LIMIT, sort: "recent" },
    contact: { clientId: refs.clientId ? String(refs.clientId) : null, supplierId: refs.supplierId ? String(refs.supplierId) : null, projectIds: refs.ownProjects },
  });
  return {
    total: result.pagination.total,
    items: result.items
      .filter((item) => item.downloadUrl)
      .map((item) => ({
        _id: item._id,
        href: item.downloadUrl!,
        title: item.name,
        detail: item.project?.label ?? null,
        status: item.category,
        current: true,
        date: item.updatedAt,
        external: true,
      })),
  };
}

// ── profile ──────────────────────────────────────────────────────────────────

/** Every section the caller may see, in parallel. `clientId` and `supplierId` must already be the company's records. */
export async function contactOverview(params: { scope: TenantScope; access: OverviewAccess; clientId: string | null; supplierId: string | null; now?: Date }): Promise<ContactOverview> {
  await ConnectDb();
  const { scope, access } = params;
  const clientId = oid(params.clientId);
  const supplierId = oid(params.supplierId);
  const ids = (found: Promise<unknown[]>) => found as Promise<ObjectIdT[]>;
  const [ownProjects, quoteIds, invoiceIds] = clientId
    ? await Promise.all([
        ids(Project.distinct('_id', { companyId: scope.companyId, deletedAt: null, $or: pointsTo(clientId, ['clientId', 'billToClientId', 'architectClientId']) })),
        ids(Quote.distinct('_id', scopedFilter(scope, 'user', { $or: pointsTo(clientId, ['clientId', 'billToClientId']) }))),
        ids(Invoice.distinct('_id', scopedFilter(scope, 'userId', { $or: pointsTo(clientId, ['clientId', 'ownerClientId']) }))),
      ])
    : [[], [], []];
  const refs: ContactRefs = { scope, access, clientId, supplierId, ownProjects, quoteIds, invoiceIds };
  const now = params.now ?? new Date();

  const readers: Array<[OverviewSection, boolean, () => Promise<OverviewList>]> = [
    ['tenders', access.tenders, () => tendersOf(refs)],
    ['projects', Boolean(access.projects), () => projectsOf(refs)],
    ['tasks', Boolean(access.tasks), () => tasksOf(refs)],
    ['planning', Boolean(access.calendar) || access.planning, () => planningOf(refs, now)],
    ['quotes', access.quotes, () => quotesOf(refs)],
    ['invoices', access.invoices, () => invoicesOf(refs)],
    ['purchaseOrders', Boolean(access.purchaseOrders), () => purchaseOrdersOf(refs)],
    ['expenses', Boolean(access.expenses), () => expensesOf(refs)],
    ['tickets', Boolean(access.tickets), () => ticketsOf(refs)],
    ['documents', Boolean(access.documents), () => documentsOf(refs)],
  ];
  const lists = await Promise.all(readers.filter(([, allowed]) => allowed).map(async ([section, , read]) => [section, await read()] as const));
  return Object.fromEntries(lists);
}
