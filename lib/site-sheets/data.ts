/**
 * Client spec 21 Dec 2026 §3.5: the site sheet (« fiche chantier ») of a project, for its site lead — NO prices.
 * Address and access notes, the people (client, site lead, team) with their phones, the dates, the equipment and
 * materials to take (equipment plan, one row per material, resources booked on the project), every line of work with its
 * quantity and instructions, and the accepted extra works with their photos. Server-only.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import mongoose from "mongoose";
import React from "react";

import Amendment from "@/db/models/Amendment";
import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import WorkshopResource from "@/db/models/WorkshopResource";
import { clientReportPhotos } from "@/db/repository/client-progress-report";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { isAddressComplete } from "@/lib/address";
import { dayText } from "@/lib/client-reports/helpers";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { formatQuantity } from "@/lib/materials/ui-format";
import { companyBlock } from "@/lib/pdf/company-block";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { loadPdfPhoto } from "@/lib/pdf/render-daily-report";
import { SiteSheetPdf, type SiteSheetPdfData } from "@/lib/pdf/SiteSheetPdf";
import { roundQty } from "@/lib/money";
import { unitText } from "@/lib/units/display";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
const oid = (value: IdLike) => new mongoose.Types.ObjectId(String(value));
const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const LINE_TEXT_MAX = 2000;
const EXTRA_WORKS_MAX = 20;
const PHOTOS_PER_EXTRA_WORK = 4;
const day = (value: Date | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : null);

type ProjectRow = {
  _id: ObjectIdT;
  number?: string;
  name: string;
  clientId?: ObjectIdT;
  supervisorId?: ObjectIdT | null;
  teamUserIds?: ObjectIdT[];
  startDate?: Date | null;
  endDate?: Date | null;
  siteAddress?: { street?: string | null; postalCode?: string | null; city?: string | null; notes?: string | null } | null;
  equipmentPlan?: Array<{ description?: string; note?: string }>;
  materialsPlan?: Array<{ description?: string; unit?: string; quantity?: number; note?: string }>;
};

export type SiteSheetSource = {
  project: { number: string | null; name: string; address: string | null; accessNotes: string | null; startDay: string | null; endDay: string | null };
  supervisor: { name: string; email: string | null; phone: string | null } | null;
  client: { name: string; phone: string | null } | null;
  team: Array<{ name: string; phone: string | null }>;
  lines: Array<{ number: string | null; description: string; instructions: string | null; unit: string | null; quantity: number | null; section: boolean }>;
  equipment: string[];
  extraWorks: Array<{ title: string; description: string | null; mediaIds: ObjectIdT[] }>;
};

/** What is missing for the people going to the site (client report 24 Dec 2026 P2-18): shown before the sheet leaves. */
export type SiteSheetMissing = { phones: string[]; address: boolean; siteLead: boolean };

export function siteSheetMissing(source: Pick<SiteSheetSource, "project" | "supervisor" | "client" | "team">): SiteSheetMissing {
  const people = [...(source.supervisor ? [source.supervisor] : []), ...(source.client ? [source.client] : []), ...source.team];
  return { phones: people.filter((person) => !has(person.phone)).map((person) => person.name).filter(has), address: !isAddressComplete(source.project.address), siteLead: !source.supervisor };
}

export async function loadSiteSheet(companyIdLike: IdLike, projectIdLike: IdLike, locale: TranslationLocale): Promise<SiteSheetSource | null> {
  const companyId = oid(companyIdLike);
  const projectId = oid(projectIdLike);
  const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null })
    .select("number name clientId supervisorId teamUserIds startDate endDate siteAddress equipmentPlan materialsPlan")
    .lean<ProjectRow | null>();
  if (!project) return null;
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
  const [client, items, requirements, assignments, events, amendments] = await Promise.all([
    project.clientId ? Client.findOne({ _id: project.clientId, companyId }).select("companyName fullName phone mobilePhone").lean<{ companyName?: string; fullName?: string; phone?: string | null; mobilePhone?: string | null } | null>() : null,
    WorkItem.find({ companyId, projectId, deletedAt: null, status: { $ne: "removed" } })
      .sort({ order: 1 })
      .limit(2000)
      .select("kind number description instructions unit contractQuantity")
      .lean<Array<{ _id: ObjectIdT; kind: string; number?: string | null; description?: string; instructions?: string | null; unit?: string | null; contractQuantity?: number }>>(),
    MaterialRequirement.find({ companyId, projectId, deletedAt: null, status: { $ne: "cancelled" } })
      .select("materialId workItemId requiredQty")
      .lean<Array<{ materialId: ObjectIdT; workItemId?: ObjectIdT | null; requiredQty: number }>>(),
    ProjectAssignment.find({ companyId, projectId, deletedAt: null, endDate: { $gte: today } }).select("userId").limit(200).lean<Array<{ userId: ObjectIdT }>>(),
    CalendarEvent.find({ companyId, projectId, deletedAt: null, end: { $gte: today }, $or: [{ resourceId: { $ne: null } }, { "resourceIds.0": { $exists: true } }] })
      .select("resourceId resourceIds")
      .limit(100)
      .lean<Array<{ resourceId?: ObjectIdT | null; resourceIds?: ObjectIdT[] }>>(),
    Amendment.find({ companyId, projectId, deletedAt: null, status: "accepted" })
      .sort({ createdAt: 1 })
      .limit(EXTRA_WORKS_MAX)
      .select("number title description reportMediaIds")
      .lean<Array<{ number?: string | null; title: string; description?: string | null; reportMediaIds?: ObjectIdT[] }>>(),
  ]);
  const userIds = [...new Set([project.supervisorId, ...(project.teamUserIds ?? []), ...assignments.map((row) => row.userId)].filter(Boolean).map(String))];
  const materialIds = [...new Set(requirements.map((row) => String(row.materialId)))];
  const resourceIds = [...new Set(events.flatMap((event) => [event.resourceId, ...(event.resourceIds ?? [])]).filter(Boolean).map(String))];
  const [users, materials, resources] = await Promise.all([
    userIds.length ? User.find({ _id: { $in: userIds.map(oid) } }).select("name email phone").lean<Array<{ _id: ObjectIdT; name?: string; email?: string; phone?: string | null }>>() : [],
    materialIds.length ? Material.find({ _id: { $in: materialIds.map(oid) }, companyId }).select("name unit").lean<Array<{ _id: ObjectIdT; name: string; unit: string }>>() : [],
    // Booked on the planning for this site, or assigned to this site on the fleet (§3.6).
    WorkshopResource.find({ companyId, archivedAt: null, $or: [{ _id: { $in: resourceIds.map(oid) } }, { "currentAssignment.projectId": projectId }] })
      .select("name reference")
      .limit(100)
      .lean<Array<{ _id: ObjectIdT; name: string; reference?: string | null }>>(),
  ]);
  const userById = new Map(users.map((user) => [String(user._id), user]));
  const materialById = new Map(materials.map((material) => [String(material._id), material]));
  const supervisor = project.supervisorId ? userById.get(String(project.supervisorId)) : undefined;
  const site = project.siteAddress;
  const address = site ? [site.street, [site.postalCode, site.city].filter(has).join(" ")].filter(has).join(", ") || null : null;
  const qty = (value: number) => formatQuantity(locale, value);

  // P2-17: one row per material, with the total « prévu » of « Contrôle matériel » (the project's needs). The materials
  // copied from the quote are the same goods: they only show while no need was made for them.
  const planned = new Map<string, number>();
  for (const row of requirements) planned.set(String(row.materialId), roundQty((planned.get(String(row.materialId)) ?? 0) + row.requiredQty));
  const sameText = (value?: string | null) => (value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const neededItems = new Set(requirements.map((row) => String(row.workItemId ?? "")));
  const neededNumbers = new Set(items.filter((item) => neededItems.has(String(item._id)) && has(item.number)).map((item) => item.number as string));
  const neededNames = new Set([...planned.keys()].map((id) => sameText(materialById.get(id)?.name)));
  const planOnly = new Map<string, { label: string; unit: string; quantity: number | null }>();
  for (const row of project.materialsPlan ?? []) {
    // `note` is the quote line's number (materialsPlanFromQuoteLines).
    if (!has(row.description) || neededNames.has(sameText(row.description)) || (has(row.note) && neededNumbers.has(row.note))) continue;
    const unit = unitText(row.unit);
    const key = `${sameText(row.description)}|${unit}`;
    const known = planOnly.get(key);
    const quantity = typeof row.quantity === "number" ? roundQty((known?.quantity ?? 0) + row.quantity) : (known?.quantity ?? null);
    planOnly.set(key, { label: known?.label ?? row.description, unit, quantity });
  }
  const materialRow = (label: string, quantity: number | null, unit: string) => [label, quantity === null ? null : `${qty(quantity)}${unit ? ` ${unit}` : ""}`].filter(has).join(" — ");

  const equipment = [
    ...(project.equipmentPlan ?? []).filter((row) => has(row.description)).map((row) => [row.description, row.note].filter(has).join(" — ")),
    ...[...planned].flatMap(([id, quantity]) => {
      const material = materialById.get(id);
      return material ? [materialRow(material.name, quantity, unitText(material.unit))] : [];
    }),
    ...[...planOnly.values()].map((row) => materialRow(row.label, row.quantity, row.unit)),
    ...resources.map((resource) => [resource.name, resource.reference].filter(has).join(" — ")),
  ];
  return {
    project: { number: project.number ?? null, name: project.name, address, accessNotes: site?.notes ?? null, startDay: day(project.startDate), endDay: day(project.endDate) },
    supervisor: supervisor ? { name: supervisor.name ?? "", email: supervisor.email ?? null, phone: supervisor.phone ?? null } : null,
    client: client ? { name: client.companyName || client.fullName || "", phone: client.phone || client.mobilePhone || null } : null,
    team: userIds
      .filter((id) => id !== String(project.supervisorId ?? ""))
      .map((id) => userById.get(id))
      .filter((user): user is NonNullable<typeof user> => Boolean(user))
      .map((user) => ({ name: user.name ?? "", phone: user.phone ?? null })),
    lines: items.map((item) => ({
      number: item.number ?? null,
      description: (item.description ?? "").trim().slice(0, LINE_TEXT_MAX),
      instructions: has(item.instructions) ? item.instructions.trim() : null,
      unit: item.kind === "item" ? unitText(item.unit) || null : null,
      quantity: item.kind === "item" ? (item.contractQuantity ?? null) : null,
      section: item.kind === "section",
    })),
    equipment,
    extraWorks: amendments.map((row) => ({ title: [row.number, row.title].filter(has).join(" — "), description: has(row.description) ? row.description.trim() : null, mediaIds: row.reportMediaIds ?? [] })),
  };
}

export function siteSheetPdfData(source: SiteSheetSource, company: { name: string; rows: string[]; logoUrl: string | null }, locale: TranslationLocale, photos: ReadonlyMap<string, string> = new Map()): SiteSheetPdfData {
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, `siteSheet.pdf.${key}`, vars);
  const dash = "—";
  return {
    title: t("title"),
    company,
    project: { name: [source.project.number, source.project.name].filter(has).join(" — "), rows: [] },
    facts: [
      { label: t("address"), value: source.project.address ?? dash },
      { label: t("dates"), value: source.project.startDay ? t("from", { start: dayText(source.project.startDay), end: source.project.endDay ? dayText(source.project.endDay) : dash }) : dash },
      ...(source.project.accessNotes ? [{ label: t("access"), value: source.project.accessNotes }] : []),
    ],
    contacts: {
      title: t("contacts"),
      rows: [
        ...(source.supervisor ? [{ role: t("siteLead"), name: source.supervisor.name, phone: source.supervisor.phone ?? dash }] : []),
        ...(source.client ? [{ role: t("client"), name: source.client.name, phone: source.client.phone ?? dash }] : []),
        ...source.team.map((member) => ({ role: t("team"), name: member.name, phone: member.phone ?? dash })),
      ],
    },
    lines: {
      title: t("lines"),
      headers: { number: t("number"), description: t("description"), unit: t("unit"), quantity: t("quantity") },
      rows: source.lines.map((line) => ({ number: line.number ?? "", description: line.description, instructions: line.instructions, unit: unitText(line.unit), quantity: typeof line.quantity === "number" ? formatQuantity(locale, line.quantity) : "", section: line.section })),
      empty: t("noLines"),
    },
    equipment: { title: t("equipment"), rows: source.equipment, empty: t("noEquipment") },
    extraWorks: source.extraWorks.length
      ? { title: t("extraWorks"), rows: source.extraWorks.map((work) => ({ title: work.title, description: work.description, photos: work.mediaIds.map((id) => photos.get(String(id))).filter(has) })) }
      : null,
    footer: [company.name, t("noPrices")].join(" · "),
  };
}

export function siteSheetFileName(source: Pick<SiteSheetSource, "project">): string {
  return `fiche-chantier${source.project.number ? `-${source.project.number}` : ""}.pdf`.replace(/[^A-Za-z0-9._-]+/g, "-");
}

export async function renderSiteSheetPdf(params: { companyId: IdLike; projectId: IdLike; locale: TranslationLocale }): Promise<{ pdf: Buffer; fileName: string; source: SiteSheetSource } | null> {
  const source = await loadSiteSheet(params.companyId, params.projectId, params.locale);
  if (!source) return null;
  const company = await companyBlock(params.companyId);
  const photos = new Map<string, string>();
  for (const work of source.extraWorks) {
    work.mediaIds = work.mediaIds.slice(0, PHOTOS_PER_EXTRA_WORK);
    for (const id of work.mediaIds) {
      const [photo] = await clientReportPhotos(params.companyId, params.projectId, [id]);
      const image = photo ? await loadPdfPhoto(photo) : null;
      if (image) photos.set(String(id), `data:${image.mimeType};base64,${image.bytes.toString("base64")}`);
    }
  }
  const element = (logoUrl: string | null) =>
    React.createElement(SiteSheetPdf, { data: siteSheetPdfData(source, { name: company.name, rows: company.rows, logoUrl }, params.locale, photos) }) as unknown as React.ReactElement<DocumentProps>;
  const finalize = (pdf: Buffer) => finalizeCompanyPdf({ companyId: params.companyId, documentKey: `siteSheet:${String(params.projectId)}`, createdAt: new Date(), pdf });
  let pdf: Buffer;
  try {
    pdf = await finalize(await renderPdfToBuffer(element(company.logoUrl)));
  } catch (error) {
    if ((error as { name?: string } | null)?.name === "TrialLimitError" || !company.logoUrl) throw error;
    pdf = await finalize(await renderPdfToBuffer(element(null)));
  }
  return { pdf, fileName: siteSheetFileName(source), source };
}
