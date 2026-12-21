/**
 * Client spec 21 Dec 2026 §3.5: the site sheet (« fiche chantier ») of a project, for its site lead — NO prices.
 * Address and access notes, the people (client, site lead, team) with their phones, the dates, the equipment and
 * materials to take (equipment plan, materials plan, open material requirements, resources booked on the project),
 * and the quote lines with their quantities. Server-only.
 */
import type { DocumentProps } from "@react-pdf/renderer";
import mongoose from "mongoose";
import React from "react";

import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Material from "@/db/models/Material";
import MaterialRequirement from "@/db/models/MaterialRequirement";
import Project from "@/db/models/Project";
import ProjectAssignment from "@/db/models/ProjectAssignment";
import User from "@/db/models/User";
import WorkItem from "@/db/models/WorkItem";
import WorkshopResource from "@/db/models/WorkshopResource";
import { finalizeCompanyPdf } from "@/db/repository/trial-documents";
import { dayText } from "@/lib/client-reports/helpers";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { formatQuantity } from "@/lib/materials/ui-format";
import { companyBlock } from "@/lib/pdf/company-block";
import { renderPdfToBuffer } from "@/lib/pdf/pdfkit-sync-deflate";
import { SiteSheetPdf, type SiteSheetPdfData } from "@/lib/pdf/SiteSheetPdf";

type IdLike = string | mongoose.Types.ObjectId;
type ObjectIdT = mongoose.Types.ObjectId;
const oid = (value: IdLike) => new mongoose.Types.ObjectId(String(value));
const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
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
  lines: Array<{ number: string | null; description: string; unit: string | null; quantity: number | null; section: boolean }>;
  equipment: string[];
};

export async function loadSiteSheet(companyIdLike: IdLike, projectIdLike: IdLike, locale: TranslationLocale): Promise<SiteSheetSource | null> {
  const companyId = oid(companyIdLike);
  const projectId = oid(projectIdLike);
  const project = await Project.findOne({ _id: projectId, companyId, deletedAt: null })
    .select("number name clientId supervisorId teamUserIds startDate endDate siteAddress equipmentPlan materialsPlan")
    .lean<ProjectRow | null>();
  if (!project) return null;
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
  const [client, items, requirements, assignments, events] = await Promise.all([
    project.clientId ? Client.findOne({ _id: project.clientId, companyId }).select("companyName fullName phone").lean<{ companyName?: string; fullName?: string; phone?: string | null } | null>() : null,
    WorkItem.find({ companyId, projectId, deletedAt: null, status: { $ne: "removed" }, kind: { $in: ["section", "item"] } })
      .sort({ order: 1 })
      .limit(2000)
      .select("kind number description unit contractQuantity")
      .lean<Array<{ kind: string; number?: string | null; description?: string; unit?: string | null; contractQuantity?: number }>>(),
    MaterialRequirement.find({ companyId, projectId, deletedAt: null, status: { $nin: ["cancelled", "consumed"] } })
      .select("materialId requiredQty consumedQty")
      .limit(200)
      .lean<Array<{ materialId: ObjectIdT; requiredQty: number; consumedQty?: number }>>(),
    ProjectAssignment.find({ companyId, projectId, deletedAt: null, endDate: { $gte: today } }).select("userId").limit(200).lean<Array<{ userId: ObjectIdT }>>(),
    CalendarEvent.find({ companyId, projectId, deletedAt: null, end: { $gte: today }, $or: [{ resourceId: { $ne: null } }, { "resourceIds.0": { $exists: true } }] })
      .select("resourceId resourceIds")
      .limit(100)
      .lean<Array<{ resourceId?: ObjectIdT | null; resourceIds?: ObjectIdT[] }>>(),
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

  const equipment = [
    ...(project.equipmentPlan ?? []).filter((row) => has(row.description)).map((row) => [row.description, row.note].filter(has).join(" — ")),
    ...(project.materialsPlan ?? []).filter((row) => has(row.description)).map((row) => [row.description, typeof row.quantity === "number" ? `${qty(row.quantity)}${row.unit ? ` ${row.unit}` : ""}` : null, row.note].filter(has).join(" — ")),
    ...requirements
      .map((row) => {
        const material = materialById.get(String(row.materialId));
        const remaining = Math.max(0, row.requiredQty - (row.consumedQty ?? 0));
        return material && remaining > 0 ? `${material.name} — ${qty(remaining)} ${material.unit}` : null;
      })
      .filter(has),
    ...resources.map((resource) => [resource.name, resource.reference].filter(has).join(" — ")),
  ];
  return {
    project: { number: project.number ?? null, name: project.name, address, accessNotes: site?.notes ?? null, startDay: day(project.startDate), endDay: day(project.endDate) },
    supervisor: supervisor ? { name: supervisor.name ?? "", email: supervisor.email ?? null, phone: supervisor.phone ?? null } : null,
    client: client ? { name: client.companyName || client.fullName || "", phone: client.phone ?? null } : null,
    team: userIds
      .filter((id) => id !== String(project.supervisorId ?? ""))
      .map((id) => userById.get(id))
      .filter((user): user is NonNullable<typeof user> => Boolean(user))
      .map((user) => ({ name: user.name ?? "", phone: user.phone ?? null })),
    lines: items.map((item) => ({
      number: item.number ?? null,
      description: (item.description ?? "").split("\n")[0].slice(0, 300),
      unit: item.kind === "section" ? null : (item.unit ?? null),
      quantity: item.kind === "section" ? null : (item.contractQuantity ?? null),
      section: item.kind === "section",
    })),
    equipment,
  };
}

export function siteSheetPdfData(source: SiteSheetSource, company: { name: string; rows: string[]; logoUrl: string | null }, locale: TranslationLocale): SiteSheetPdfData {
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
      rows: source.lines.map((line) => ({ number: line.number ?? "", description: line.description, unit: line.unit ?? "", quantity: typeof line.quantity === "number" ? formatQuantity(locale, line.quantity) : "", section: line.section })),
      empty: t("noLines"),
    },
    equipment: { title: t("equipment"), rows: source.equipment, empty: t("noEquipment") },
    notes: null,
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
  const element = (logoUrl: string | null) =>
    React.createElement(SiteSheetPdf, { data: siteSheetPdfData(source, { name: company.name, rows: company.rows, logoUrl }, params.locale) }) as unknown as React.ReactElement<DocumentProps>;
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
