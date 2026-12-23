/**
 * « Contacts & Entreprises »: one company = one contact (clients collection) with several roles. A contact the company
 * buys from (« Fournisseur », « Sous-traitant ») also has a supplier record (suppliers collection: purchase orders,
 * expenses and materials point to it), linked by Supplier.clientId, so nothing is entered twice:
 *
 * - giving one of these roles links the supplier of the same name or VAT number when there is one, else creates it;
 * - the identity fields then follow each other (a blank never erases a value);
 * - removing the role keeps the supplier record (its orders still need it) but takes it out of the lists.
 *
 * A supplier without any other role is not linked and stays a plain supplier record.
 */
import mongoose from 'mongoose';

import ConnectDb from '@/db/connectDb';
import Client from '@/db/models/Client';
import Expense from '@/db/models/Expense';
import Note from '@/db/models/Note';
import PurchaseOrder from '@/db/models/PurchaseOrder';
import Quote from '@/db/models/Quote';
import Supplier from '@/db/models/Supplier';
import { createClient } from '@/db/repository/client';
import { createSupplier } from '@/db/repository/supplier';
import { assertTrialCapacity } from '@/db/repository/trial';
import { formatStructuredAddress } from '@/lib/address';
import { contactCategoryCondition, type ContactCategory } from '@/lib/contacts/categories';
import { clientRolesOf, supplierSideRolesOf, type ClientRole } from '@/lib/clients/roles';
import { escapeRegex } from '@/lib/custom-fields/values';
import { scopedFilter, type TenantScope } from '@/lib/tenant';
import { buildPagination, type PaginationMeta } from '@/utils/api/query';
import type { CreateClientDTO } from '@/validators/client.schema';
import type { CreateSupplierDTO } from '@/validators/supplier.schema';

type ObjectIdT = mongoose.Types.ObjectId;

export type ContactActor = { scope: TenantScope; companyId: string; userId: string };

type ClientDoc = {
  _id: ObjectIdT;
  fullName: string;
  companyName?: string | null;
  clientType?: string | null;
  roles?: string[] | null;
  email?: string | null;
  phone?: string | null;
  companyPhone?: string | null;
  address?: string | null;
  addressDetails?: Record<'streetNumber' | 'streetName' | 'postalCode' | 'city' | 'country', string | null> | null;
  vatNumber?: string | null;
  iban?: string | null;
};

export type SupplierDoc = {
  _id: ObjectIdT;
  clientId?: ObjectIdT | null;
  contactRoles?: string[] | null;
  fullName: string;
  contactName?: string | null;
  category?: string | null;
  tags?: string[] | null;
  companyName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  streetNumber?: string | null;
  streetName?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country?: string | null;
  vatNumber?: string | null;
  iban?: string | null;
};

/** Upper / lower case and accents do not make two companies ("Béton SARL" = "beton sarl"). */
const SAME_NAME = { locale: 'fr', strength: 1 } as const;

function validId(value: unknown): boolean {
  return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}

const cleaned = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

function identityFilter(nameFields: readonly string[], identity: { name?: string | null; vatNumber?: string | null; email?: string | null }): Record<string, unknown> | null {
  const or: Record<string, unknown>[] = [];
  const name = cleaned(identity.name);
  const vat = cleaned(identity.vatNumber);
  if (name) or.push(...nameFields.map((field) => ({ [field]: name })));
  if (vat) or.push({ vatNumber: vat });
  const email = cleaned(identity.email);
  if (email) or.push({ email });
  return or.length > 0 ? { $or: or } : null;
}

/** Supplier fields known from the contact (blank ones left out). */
function supplierFieldsOf(client: ClientDoc): Partial<CreateSupplierDTO> {
  const details = client.addressDetails ?? null;
  const fields = {
    fullName: cleaned(client.companyName) ?? cleaned(client.fullName),
    companyName: cleaned(client.companyName),
    email: cleaned(client.email),
    phone: cleaned(client.phone) ?? cleaned(client.companyPhone),
    address: cleaned(client.address),
    streetNumber: cleaned(details?.streetNumber),
    streetName: cleaned(details?.streetName),
    postalCode: cleaned(details?.postalCode),
    city: cleaned(details?.city),
    country: cleaned(details?.country),
    vatNumber: cleaned(client.vatNumber),
    iban: cleaned(client.iban),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null)) as Partial<CreateSupplierDTO>;
}

/** Contact fields known from the supplier (blank ones left out). */
function clientFieldsOf(supplier: SupplierDoc): Record<string, unknown> {
  const details = {
    streetNumber: cleaned(supplier.streetNumber),
    streetName: cleaned(supplier.streetName),
    postalCode: cleaned(supplier.postalCode),
    city: cleaned(supplier.city),
    country: cleaned(supplier.country),
  };
  const hasDetails = Object.values(details).some(Boolean);
  const email = cleaned(supplier.email);
  const phone = cleaned(supplier.phone);
  const fields = {
    fullName: cleaned(supplier.fullName),
    companyName: cleaned(supplier.companyName) ?? cleaned(supplier.fullName),
    email,
    responsibleEmail: email,
    phone,
    companyPhone: phone,
    addressDetails: hasDetails ? details : null,
    address: cleaned(supplier.address) ?? (hasDetails ? cleaned(formatStructuredAddress(details)) : null),
    vatNumber: cleaned(supplier.vatNumber),
    iban: cleaned(supplier.iban),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null));
}

/** The supplier record linked to a contact (null without one). */
export async function findLinkedSupplier(scope: TenantScope, clientId: string): Promise<SupplierDoc | null> {
  if (!validId(clientId)) return null;
  await ConnectDb();
  return Supplier.findOne(scopedFilter(scope, 'user', { clientId: new mongoose.Types.ObjectId(clientId) })).lean<SupplierDoc | null>();
}

/** A supplier record not linked yet, for the same company as this contact. */
async function findUnlinkedSupplier(scope: TenantScope, identity: { name?: string | null; vatNumber?: string | null }): Promise<SupplierDoc | null> {
  const same = identityFilter(['fullName', 'companyName'], identity);
  if (!same) return null;
  return Supplier.findOne(scopedFilter(scope, 'user', { $and: [{ clientId: null }, same] }))
    .collation(SAME_NAME)
    .sort({ createdAt: 1 })
    .lean<SupplierDoc | null>();
}

/**
 * True when saving these roles would create a supplier record: the caller then needs suppliers:create, and the free
 * trial must have room for it (TrialLimitError → 402), checked before the contact itself is written.
 */
export async function rolesNeedNewSupplier(params: { scope: TenantScope; clientId?: string | null; roles: unknown; name?: string | null; vatNumber?: string | null }): Promise<boolean> {
  if (supplierSideRolesOf(params.roles).length === 0) return false;
  await ConnectDb();
  if (params.clientId && (await findLinkedSupplier(params.scope, params.clientId))) return false;
  return !(await findUnlinkedSupplier(params.scope, params));
}

export async function assertSupplierCapacity(companyId: string): Promise<void> {
  await assertTrialCapacity(new mongoose.Types.ObjectId(companyId), 'suppliers');
}

/** Brings the supplier record in line with the contact: links, creates or updates it (see the file header). */
export async function syncSupplierOfContact(actor: ContactActor, clientId: string): Promise<SupplierDoc | null> {
  await ConnectDb();
  const client = await Client.findOne(scopedFilter(actor.scope, 'user', { _id: clientId })).lean<ClientDoc | null>();
  if (!client) return null;
  const contactRoles = supplierSideRolesOf(client.roles);
  const fields = supplierFieldsOf(client);
  let supplier = await findLinkedSupplier(actor.scope, String(client._id));

  if (!supplier) {
    if (contactRoles.length === 0) return null;
    supplier = await findUnlinkedSupplier(actor.scope, { name: cleaned(client.companyName) ?? client.fullName, vatNumber: client.vatNumber });
    if (supplier) {
      // Two records of one company become one contact: each one fills the blanks of the other.
      const fromSupplier = clientFieldsOf(supplier);
      const blanks = Object.fromEntries(Object.entries(fromSupplier).filter(([key]) => !(client as unknown as Record<string, unknown>)[key]));
      if (Object.keys(blanks).length > 0) await Client.updateOne(scopedFilter(actor.scope, 'user', { _id: client._id }), { $set: blanks });
    } else {
      const category = contactRoles.includes('supplier') ? 'other' : 'services';
      const created = await createSupplier(
        actor.userId,
        { category, ...fields, fullName: fields.fullName ?? client.fullName, clientId: client._id, contactRoles } as unknown as CreateSupplierDTO,
        actor.companyId
      );
      return created as unknown as SupplierDoc;
    }
  }

  return Supplier.findOneAndUpdate(
    scopedFilter(actor.scope, 'user', { _id: supplier._id }),
    { $set: { ...fields, clientId: client._id, contactRoles } },
    { returnDocument: 'after' }
  ).lean<SupplierDoc | null>();
}

/** The supplier record was edited: its contact follows (blanks never erase a value). */
export async function syncContactOfSupplier(scope: TenantScope, supplier: SupplierDoc): Promise<void> {
  if (!supplier.clientId) return;
  const client = await Client.findOne(scopedFilter(scope, 'user', { _id: supplier.clientId })).lean<ClientDoc | null>();
  if (!client) return;
  const fields = clientFieldsOf(supplier);
  // A private person bought from keeps its own first and last name.
  if (client.clientType === 'individual') delete fields.companyName;
  await Client.updateOne(scopedFilter(scope, 'user', { _id: client._id }), { $set: fields });
}

/** What saving `roles` on a supplier does to the contacts: the contact to join, or a new one to create. */
export async function findContactForSupplier(scope: TenantScope, supplier: SupplierDoc): Promise<{ _id: ObjectIdT; roles: ClientRole[] } | null> {
  await ConnectDb();
  if (supplier.clientId) {
    const linked = await Client.findOne(scopedFilter(scope, 'user', { _id: supplier.clientId })).select('_id roles').lean<ClientDoc | null>();
    if (linked) return { _id: linked._id, roles: clientRolesOf(linked.roles) };
  }
  const same = identityFilter(['fullName', 'companyName'], { name: supplier.fullName, vatNumber: supplier.vatNumber });
  if (!same) return null;
  const taken = (await Supplier.distinct('clientId', scopedFilter(scope, 'user', { clientId: { $ne: null } }))) as ObjectIdT[];
  const match = await Client.findOne(scopedFilter(scope, 'user', { $and: [same, { _id: { $nin: taken } }] }))
    .collation(SAME_NAME)
    .sort({ createdAt: 1 })
    .select('_id roles')
    .lean<ClientDoc | null>();
  return match ? { _id: match._id, roles: clientRolesOf(match.roles) } : null;
}

/**
 * Gives a supplier its other roles (« Client », « Prospect »…): the contact of the same company is joined, else
 * created, and both records become one. Returns the contact's id.
 */
export async function addRolesToSupplier(actor: ContactActor, supplierId: string, roles: ReadonlyArray<ClientRole>): Promise<string | null> {
  if (!validId(supplierId)) return null;
  await ConnectDb();
  const supplier = await Supplier.findOne(scopedFilter(actor.scope, 'user', { _id: supplierId })).lean<SupplierDoc | null>();
  if (!supplier) return null;
  const contact = await findContactForSupplier(actor.scope, supplier);
  // Being given another role, a plain supplier stays a supplier.
  const wanted: ClientRole[] = supplier.clientId || supplierSideRolesOf(roles).length > 0 ? [...roles] : [...roles, 'supplier'];

  let clientId: string;
  if (contact) {
    // A contact without a role is an ordinary client: it stays one.
    const current: ClientRole[] = contact.roles.length > 0 ? contact.roles : ['client'];
    const next = supplier.clientId ? clientRolesOf(wanted) : clientRolesOf([...current, ...wanted]);
    clientId = String(contact._id);
    await Client.updateOne(scopedFilter(actor.scope, 'user', { _id: contact._id }), { $set: { roles: next } });
  } else {
    const created = await createClient(
      actor.userId,
      { clientType: 'company', ...clientFieldsOf(supplier), roles: clientRolesOf(wanted) } as unknown as CreateClientDTO,
      actor.companyId
    );
    clientId = String(created._id);
  }
  await Supplier.updateOne(scopedFilter(actor.scope, 'user', { _id: supplier._id }), { $set: { clientId: new mongoose.Types.ObjectId(clientId) } });
  await syncSupplierOfContact(actor, clientId);
  return clientId;
}

/**
 * The contact is being deleted: its supplier record goes back to being a plain supplier, because purchase orders and
 * expenses point to it. One that is no longer a supplier and that nothing uses is removed with the contact.
 */
export async function releaseSupplierOfContact(scope: TenantScope, clientId: string): Promise<void> {
  const supplier = await findLinkedSupplier(scope, clientId);
  if (!supplier) return;
  if (supplierSideRolesOf(supplier.contactRoles).length === 0) {
    const [order, expense] = await Promise.all([
      PurchaseOrder.exists({ companyId: scope.companyId, supplierId: supplier._id }),
      Expense.exists({ companyId: scope.companyId, supplierId: supplier._id }),
    ]);
    if (!order && !expense) {
      await Note.deleteMany(scopedFilter(scope, 'user', { linkedType: 'supplier', linkedId: supplier._id }));
      await Supplier.deleteOne(scopedFilter(scope, 'user', { _id: supplier._id }));
      return;
    }
  }
  await Supplier.updateOne(scopedFilter(scope, 'user', { _id: supplier._id }), { $set: { clientId: null, contactRoles: [] } });
}

/** The supplier record was deleted: its contact stays, without the supplier roles. */
export async function dropSupplierRoles(scope: TenantScope, clientId: ObjectIdT | null | undefined): Promise<void> {
  if (!clientId) return;
  const client = await Client.findOne(scopedFilter(scope, 'user', { _id: clientId })).select('_id roles').lean<ClientDoc | null>();
  if (!client) return;
  const kept = clientRolesOf(client.roles).filter((role) => role !== 'supplier' && role !== 'subcontractor');
  await Client.updateOne(scopedFilter(scope, 'user', { _id: client._id }), { $set: { roles: kept } });
}

/** An accepted quote makes its prospect a client. Best effort: never blocks a signature. */
export async function promoteProspectOnAcceptance(params: { companyId: string; quoteId: string }): Promise<void> {
  try {
    if (!validId(params.companyId) || !validId(params.quoteId)) return;
    await ConnectDb();
    const companyId = new mongoose.Types.ObjectId(params.companyId);
    const quote = await Quote.findOne({ _id: params.quoteId, companyId, status: 'accepted' }).select('clientId').lean<{ clientId?: ObjectIdT | null } | null>();
    if (!quote?.clientId) return;
    const client = await Client.findOne({ _id: quote.clientId, companyId, roles: 'prospect' }).select('_id roles').lean<ClientDoc | null>();
    if (client) await Client.updateOne({ _id: client._id, companyId }, { $set: { roles: clientRolesOf([...(client.roles ?? []), 'client']) } });
  } catch (error) {
    console.error('[promoteProspectOnAcceptance]', error instanceof Error ? error.message : error);
  }
}

// ── Every contact (clients and suppliers together) ───────────────────────────

export type ContactListItem = {
  _id: string;
  /** Which page opens it: /clients/[id] or /suppliers/[id]. */
  kind: 'client' | 'supplier';
  name: string;
  companyName: string | null;
  clientType: 'company' | 'individual';
  email: string | null;
  phone: string | null;
  address: string | null;
  roles: ClientRole[];
  createdAt: string | null;
};

type UnionRow = Omit<ContactListItem, '_id' | 'roles' | 'createdAt'> & { _id: ObjectIdT; roles?: string[] | null; createdAt?: Date | null };

function searchCondition(fields: readonly string[], search: string | undefined): Record<string, unknown> {
  if (!search) return {};
  const pattern = { $regex: escapeRegex(search), $options: 'i' };
  return { $or: fields.map((field) => ({ [field]: pattern })) };
}

/**
 * Every contact of the company, by name: the clients collection, plus the suppliers that are not linked to a contact
 * (a linked one is already there). Suppliers only with suppliers:view.
 */
export async function listAllContacts(params: { scope: TenantScope; search?: string; page: number; limit: number; includeSuppliers: boolean }): Promise<{ items: ContactListItem[]; pagination: PaginationMeta }> {
  await ConnectDb();
  const clientMatch = scopedFilter(params.scope, 'user', searchCondition(['fullName', 'companyName', 'email', 'phone', 'address', 'vatNumber'], params.search));
  const supplierMatch = scopedFilter(params.scope, 'user', {
    $and: [{ clientId: null }, searchCondition(['fullName', 'companyName', 'contactName', 'email', 'phone', 'address', 'city', 'vatNumber'], params.search)],
  });
  const [result] = await Client.aggregate<{ items: UnionRow[]; total: Array<{ n: number }> }>(
    [
      { $match: clientMatch },
      { $project: { kind: { $literal: 'client' }, name: '$fullName', companyName: 1, clientType: 1, email: 1, phone: 1, address: 1, roles: 1, createdAt: 1 } },
      ...(params.includeSuppliers
        ? [
            {
              $unionWith: {
                coll: Supplier.collection.name,
                pipeline: [
                  { $match: supplierMatch },
                  {
                    $project: {
                      kind: { $literal: 'supplier' },
                      name: '$fullName',
                      companyName: '$contactName',
                      clientType: { $literal: 'company' },
                      email: 1,
                      phone: 1,
                      address: { $ifNull: ['$address', '$city'] },
                      roles: { $literal: ['supplier'] },
                      createdAt: 1,
                    },
                  },
                ],
              },
            },
          ]
        : []),
      { $sort: { name: 1, _id: 1 } },
      { $facet: { items: [{ $skip: (params.page - 1) * params.limit }, { $limit: params.limit }], total: [{ $count: 'n' }] } },
    ],
    { collation: SAME_NAME }
  );
  return {
    items: (result?.items ?? []).map((row) => ({
      _id: String(row._id),
      kind: row.kind,
      name: row.name,
      companyName: row.companyName ?? null,
      clientType: row.clientType === 'individual' ? 'individual' : 'company',
      email: row.email ?? null,
      phone: row.phone ?? null,
      address: row.address ?? null,
      roles: clientRolesOf(row.roles),
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    })),
    pagination: buildPagination(params.page, params.limit, result?.total[0]?.n ?? 0),
  };
}

export type ContactMatch = { _id: string; kind: 'client' | 'supplier'; name: string; roles: ClientRole[] };

/** Contacts that already exist for this name, VAT number or e-mail, asked before a new one is created. */
export async function findContactMatches(params: { scope: TenantScope; name?: string | null; vatNumber?: string | null; email?: string | null; includeClients: boolean; includeSuppliers: boolean }): Promise<ContactMatch[]> {
  const same = identityFilter(['fullName', 'companyName'], params);
  if (!same) return [];
  await ConnectDb();
  const [clients, suppliers] = await Promise.all([
    params.includeClients
      ? Client.find(scopedFilter(params.scope, 'user', same)).collation(SAME_NAME).select('_id fullName roles').limit(5).lean<ClientDoc[]>()
      : Promise.resolve([] as ClientDoc[]),
    params.includeSuppliers
      ? Supplier.find(scopedFilter(params.scope, 'user', { $and: [{ clientId: null }, same] })).collation(SAME_NAME).select('_id fullName').limit(5).lean<SupplierDoc[]>()
      : Promise.resolve([] as SupplierDoc[]),
  ]);
  return [
    ...clients.map((row) => ({ _id: String(row._id), kind: 'client' as const, name: row.fullName, roles: clientRolesOf(row.roles) })),
    ...suppliers.map((row) => ({ _id: String(row._id), kind: 'supplier' as const, name: row.fullName, roles: ['supplier' as const] })),
  ];
}

/** Client list 23 Dec 2026 §9: the one record with this e-mail (null when there is none, or more than one). */
export async function findContactByEmail(params: { scope: TenantScope; email: string }): Promise<{ clientId: ObjectIdT | null; supplierId: ObjectIdT | null } | null> {
  const matches = await findContactMatches({ scope: params.scope, email: params.email, includeClients: true, includeSuppliers: true });
  if (matches.length !== 1) return null;
  const id = new mongoose.Types.ObjectId(matches[0]._id);
  return matches[0].kind === 'client' ? { clientId: id, supplierId: null } : { clientId: null, supplierId: id };
}

/** Category filter of the clients list; unknown values are ignored by the route. */
export function contactCategoryFilter(category: ContactCategory | undefined): Record<string, unknown>[] {
  return category ? [contactCategoryCondition(category)] : [];
}
