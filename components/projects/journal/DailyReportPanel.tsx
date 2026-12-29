"use client";

import { useState } from "react";

import {
  CheckCheckIcon,
  FileDownIcon,
  LockIcon,
  LockOpenIcon,
  PencilIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { toast } from "sonner";

import { ResponsivePanel } from "@/components/business/ResponsivePanel";
import { DailyReportForm } from "@/components/projects/journal/DailyReportForm";
import {
  ReportPhotoImage,
  StatusBadge,
  WeatherIcon,
  instantText,
  journalT,
  longDay,
} from "@/components/projects/journal/journal-shared";
import { useNavigationGuard } from "@/components/navigation/NavigationGuardProvider";
import { useLocale } from "@/components/providers/locale-provider";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import ErrorMessage from "@/components/ui/ErrorMessage";
import { Skeleton } from "@/components/ui/skeleton";
import { apiMessageText } from "@/hooks/business-query";
import { dailyReportHeadcountText, translatePlural } from "@/lib/i18n/plural";
import {
  dailyReportPdfUrl,
  deleteDailyReport,
  unlockDailyReport,
  useDailyReport,
  validateDailyReport,
  type DailyReportDetailItem,
} from "@/hooks/useDailyReports";
import { dayScreen, reportWorkItemLabel, temperatureText } from "@/lib/daily-reports/helpers";
import type { TranslationLocale } from "@/lib/i18n/messages";

type UserOption = { _id: string; name: string };

/**
 * Site journal: the panel of one day (bottom drawer on phones, side sheet on desktop). A day with a report opens on its
 * read view (actions: edit, validate, unlock for managers, delete a draft, PDF); a day without one opens the form
 * directly (when the caller may write). A validated report is read-only.
 *
 * Client report 24 Dec 2026 P1-11: closing the panel (X, click outside, Escape, swipe down) with anything typed or any
 * photo not saved asks with the common 3-button window, like leaving the page.
 */
export function DailyReportPanel({
  projectId,
  day,
  canWrite,
  isFuture,
  users,
  onOpenChange,
  onChanged,
}: {
  projectId: string;
  day: string | null;
  canWrite: boolean;
  isFuture: boolean;
  users: UserOption[] | null;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const { locale } = useLocale();
  const t = journalT(locale);
  const guard = useNavigationGuard();
  return (
      <ResponsivePanel
        open={Boolean(day)}
        // The form registers its own guard (DailyReportForm): it knows what was saved and how to save.
        guard={false}
        onOpenChange={(open) => (open ? onOpenChange(true) : guard.requestLeave(() => onOpenChange(false)))}
        title={
          day
            ? t("ui.reportOf", { date: longDay(locale, day) })
            : t("entityName")
        }
        testId="daily-report-panel"
      >
        {day ? (
          <DayContent
            key={day}
            projectId={projectId}
            day={day}
            canWrite={canWrite}
            isFuture={isFuture}
            users={users}
            onChanged={onChanged}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </ResponsivePanel>
  );
}

function DayContent({
  projectId,
  day,
  canWrite,
  isFuture,
  users,
  onChanged,
  onClose,
}: {
  projectId: string;
  day: string;
  canWrite: boolean;
  isFuture: boolean;
  users: UserOption[] | null;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const t = journalT(locale);
  const { item, loaded, error, mutate } = useDailyReport(projectId, day);
  // Client report 28 Dec 2026 BUG-12: once the form is on screen it stays there until it is saved. The day is read again
  // by itself (photos being processed, network back, a colleague's report): a failed or different answer used to take
  // the form away with everything typed, while the question about the unsaved changes was open.
  const [editing, setEditing] = useState(false);
  /** The form was opened on a day without a report (a report that appears meanwhile is somebody else's). */
  const [openedOnReport, setOpenedOnReport] = useState(false);
  const [saved, setSaved] = useState(false);
  const startedEmpty = !openedOnReport && !saved;
  const [confirm, setConfirm] = useState<"validate" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);

  const screen = dayScreen({ failed: Boolean(error), loaded, hasReport: Boolean(item), writing: editing, canWrite, isFuture });
  // A day without a report opens on the form: from then on it is being written, whatever the next refresh answers.
  if (screen === "form" && !editing) setEditing(true);
  if (screen === "error")
    return <ErrorMessage message={apiMessageText(locale, error?.message ?? null)} />;
  if (screen === "loading") return <Skeleton className="h-64 w-full" />;
  if (screen === "form")
    return (
      <>
        {item && startedEmpty ? (
          <p
            role="status"
            className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
            data-testid="daily-report-meanwhile"
          >
            {t("ui.writtenMeanwhile", { name: item.author?.name || "?" })}
          </p>
        ) : null}
        <DailyReportForm
          projectId={projectId}
          day={day}
          initial={item}
          users={users}
          onSaved={async () => {
            setSaved(true);
            await mutate();
            setEditing(false);
            onChanged();
          }}
        />
      </>
    );
  if (screen === "none" || !item)
    return (
      <p className="pt-2 text-sm text-muted-foreground">
        {isFuture ? t("ui.futureDay") : t("notFound")}
      </p>
    );

  async function run(action: "validate" | "unlock" | "delete") {
    setBusy(true);
    const result =
      action === "validate"
        ? await validateDailyReport(projectId, day)
        : action === "unlock"
          ? await unlockDailyReport(projectId, day)
          : await deleteDailyReport(projectId, day);
    setBusy(false);
    setConfirm(null);
    if (!result.ok) {
      toast.error(apiMessageText(locale, result.message));
      await mutate();
      return;
    }
    toast.success(
      t(
        action === "validate"
          ? "ui.validatedToast"
          : action === "unlock"
            ? "ui.unlockedToast"
            : "ui.deletedToast",
      ),
    );
    onChanged();
    if (action === "delete") {
      await mutate(null, { revalidate: false });
      onClose();
      return;
    }
    await mutate();
  }

  const addedItems = item.workItems.filter((workItem) =>
    (item.progressLines ?? []).some(
      (line) => line.workItemId === workItem._id && (line.completed || Boolean(line.quantity)),
    ),
  );

  return (
    <div className="space-y-4 pt-2">
      <DailyReportReadView report={item} locale={locale} />
      <div className="flex flex-wrap gap-2 border-t pt-3">
        {canWrite && item.can.edit ? (
          <Button
            type="button"
            className="min-h-11"
            onClick={() => {
              setOpenedOnReport(true);
              setEditing(true);
            }}
            data-testid="daily-report-edit"
          >
            <PencilIcon className="size-4" aria-hidden />
            {t("ui.edit")}
          </Button>
        ) : null}
        {canWrite && item.can.validate ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={busy}
            onClick={() => setConfirm("validate")}
            data-testid="daily-report-validate"
          >
            <CheckCheckIcon className="size-4" aria-hidden />
            {t("ui.validate")}
          </Button>
        ) : null}
        {canWrite && item.can.unlock ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={busy}
            onClick={() => void run("unlock")}
            data-testid="daily-report-unlock"
          >
            <LockOpenIcon className="size-4" aria-hidden />
            {t("ui.unlock")}
          </Button>
        ) : null}
        <Button type="button" variant="outline" className="min-h-11" asChild>
          <a
            href={dailyReportPdfUrl(projectId, day)}
            target="_blank"
            rel="noopener"
            data-testid="daily-report-pdf"
          >
            <FileDownIcon className="size-4" aria-hidden />
            {t("ui.pdf")}
          </a>
        </Button>
        {canWrite && item.can.delete ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 text-destructive"
            disabled={busy}
            onClick={() => setConfirm("delete")}
            data-testid="daily-report-delete"
          >
            <Trash2Icon className="size-4" aria-hidden />
            {t("ui.delete")}
          </Button>
        ) : null}
      </div>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => (open ? null : setConfirm(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "delete"
                ? t("ui.deleteTitle")
                : t("ui.validateTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "delete"
                ? t("ui.deleteDescription", { date: longDay(locale, day) })
                : t("ui.validateDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {/* Client report 24 Dec 2026 P3-18: the quantities this validation adds to the progress. */}
          {confirm === "validate" && addedItems.length > 0 ? (
            <div className="space-y-1 text-sm" data-testid="daily-report-validate-quantities">
              <p className="font-medium">{t("ui.validateQuantities")}</p>
              <ul className="max-h-48 list-disc overflow-y-auto pl-5">
                {addedItems.map((workItem) => (
                  <li key={workItem._id}>
                    {reportWorkItemLabel(workItem, item.progressLines, {
                      locale,
                      doneLabel: t("form.progressCompleted"),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>{t("ui.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() =>
                void run(confirm === "delete" ? "delete" : "validate")
              }
              data-testid="daily-report-confirm"
            >
              {confirm === "delete" ? t("ui.delete") : t("ui.validate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function Section({
  title,
  text,
  empty,
  highlight = false,
}: {
  title: string;
  text: string | null;
  empty: string;
  highlight?: boolean;
}) {
  return (
    <section
      className={
        highlight && text
          ? "rounded-md border-l-4 border-amber-500 bg-amber-50 p-2 dark:bg-amber-950/30"
          : undefined
      }
    >
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      <p className="text-sm whitespace-pre-wrap">
        {text || <span className="text-muted-foreground">{empty}</span>}
      </p>
    </section>
  );
}

/** Read view of one report (also used in the list's expanded card). */
export function DailyReportReadView({
  report,
  locale,
}: {
  report: DailyReportDetailItem;
  locale: TranslationLocale;
}) {
  const t = journalT(locale);
  const temperature = temperatureText(
    report.weather.temperatureMin,
    report.weather.temperatureMax,
    locale,
  );
  return (
    <div className="space-y-4" data-testid="daily-report-read">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={report.status} locale={locale} />
        {report.status === "validated" ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <LockIcon className="size-3.5" aria-hidden />
            {t("ui.lockedBy", {
              name: report.validatedBy?.name || "?",
              date: instantText(locale, report.validatedAt),
            })}
          </span>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-3 rounded-lg border p-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">{t("form.weather")}</dt>
          <dd className="flex items-center gap-1.5">
            <WeatherIcon
              condition={report.weather.condition}
              locale={locale}
              decorative
            />
            {[
              report.weather.condition
                ? t(`weather.${report.weather.condition}`)
                : null,
              temperature,
            ]
              .filter(Boolean)
              .join(" · ") || "—"}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {t("form.stoppage")}
          </dt>
          <dd
            className={
              report.weatherStoppage.stopped
                ? "font-medium text-amber-700 dark:text-amber-400"
                : undefined
            }
          >
            {report.weatherStoppage.stopped
              ? report.weatherStoppage.hours != null
                ? t("pdf.stoppageHours", {
                    hours: `${report.weatherStoppage.hours} h`,
                  })
                : t("pdf.stoppageYes")
              : t("pdf.stoppageNo")}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">
            {t("pdf.headcount")}
          </dt>
          <dd className="flex items-center gap-1.5">
            <UsersIcon className="size-4 shrink-0" aria-hidden />
            {/* Client report 17 Dec 2026 I13/R27: singular / plural agreement. */}
            {dailyReportHeadcountText(locale, report.staffCount)}
          </dd>
        </div>
      </dl>

      {report.staff.length > 0 || report.subcontractors.length > 0 ? (
        <section>
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t("form.staff")}
          </h3>
          {report.staff.length > 0 ? (
            <p className="text-sm">
              {report.staff.map((member) => member.name || "?").join(", ")}
            </p>
          ) : null}
          {report.subcontractors.length > 0 ? (
            <ul className="text-sm">
              {report.subcontractors.map((sub, index) => (
                <li key={index}>
                  {sub.name} ·{" "}
                  {translatePlural(
                    locale,
                    "dailyReports.pdf.people",
                    sub.headcount,
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <Section
        title={t("form.workDone")}
        text={report.workDone}
        // Browser re-test 22 Dec 2026: no « Rien à signaler » above the quote lines recorded that day.
        empty={report.workItems.length > 0 ? "" : t("ui.nothing")}
      />
      {report.workItems.length > 0 ? (
        <ul className="-mt-2 flex flex-wrap gap-1.5">
          {report.workItems.map((item) => (
            <li
              key={item._id}
              className="rounded-full border px-2 py-0.5 text-xs"
              data-testid={`daily-report-work-item-${item._id}`}
            >
              {reportWorkItemLabel(item, report.progressLines, {
                locale,
                doneLabel: t("form.progressCompleted"),
              })}
            </li>
          ))}
        </ul>
      ) : null}
      <Section
        title={t("form.problems")}
        text={report.problems}
        empty={t("ui.nothing")}
        highlight
      />
      <Section
        title={t("form.deliveries")}
        text={report.deliveries}
        empty={t("ui.nothing")}
      />
      <Section
        title={t("form.visitors")}
        text={report.visitors}
        empty={t("ui.nothing")}
      />

      {report.photos.length > 0 ? (
        <section>
          <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t("form.photos")}
          </h3>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {report.photos.map((photo) => (
              <li
                key={photo._id}
                className="aspect-square overflow-hidden rounded-md bg-muted"
              >
                <a
                  href={photo.urls.display ?? photo.urls.original ?? "#"}
                  target="_blank"
                  rel="noopener"
                  className="block size-full"
                >
                  {/* Client report 18 Dec 2026 I13: the original is shown while the thumbnail is not ready. */}
                  <ReportPhotoImage photo={photo} locale={locale} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="text-xs text-muted-foreground">
        {[
          report.author?.name
            ? t("ui.writtenBy", { name: report.author.name })
            : null,
          report.unlockedAt && report.status === "draft"
            ? t("ui.unlockedBy", {
                name: report.unlockedBy?.name || "?",
                date: instantText(locale, report.unlockedAt),
              })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}
