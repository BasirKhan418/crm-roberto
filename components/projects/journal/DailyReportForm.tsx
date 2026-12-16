"use client";

import { useMemo, useState } from "react";

import { ImageIcon, Loader2Icon, PlusIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import {
  journalT,
  weatherIconOf,
} from "@/components/projects/journal/journal-shared";
import { MediaUploader } from "@/components/projects/media/MediaUploader";
import { useLocale } from "@/components/providers/locale-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiFieldErrors, apiMessageText } from "@/hooks/business-query";
import {
  saveDailyReport,
  type DailyReportDetailItem,
  type DailyReportItem,
} from "@/hooks/useDailyReports";
import { useWorkItems } from "@/hooks/useWorkItems";
import {
  DAILY_REPORT_TEXT_MAX,
  DAILY_REPORT_WEATHER,
  type DailyReportWeather,
} from "@/lib/daily-reports/constants";
import { staffCount } from "@/lib/daily-reports/helpers";
import { cn } from "@/lib/utils";
import {
  upsertDailyReportSchema,
  type UpsertDailyReportBody,
} from "@/validators/daily-report.schema";

type UserOption = { _id: string; name: string };
type SubRow = { key: number; name: string; headcount: string };

const numberText = (value: number | null | undefined) =>
  typeof value === "number" ? String(value) : "";

/**
 * Site journal: create / edit form of one day's report (mobile first: big touch targets, one column, sticky save).
 * Weather (one condition from the list + optional min / max), weather stoppage (switch + hours), staff present (company
 * users, searchable) and subcontractors (name + headcount), work done (+ linked work items), problems, deliveries,
 * visitors, photos (the project M06 uploader: the created media are attached). PUT …/daily-reports/[day] (upsert).
 */
export function DailyReportForm({
  projectId,
  day,
  initial,
  users,
  onSaved,
}: {
  projectId: string;
  day: string;
  initial: DailyReportDetailItem | null;
  users: UserOption[] | null;
  onSaved: (item: DailyReportItem) => void;
}) {
  const { locale } = useLocale();
  const t = journalT(locale);
  const f = (key: string, vars?: Record<string, string | number>) =>
    t(`form.${key}`, vars);

  const [condition, setCondition] = useState<DailyReportWeather | null>(
    initial?.weather.condition ?? null,
  );
  const [tempMin, setTempMin] = useState(
    numberText(initial?.weather.temperatureMin),
  );
  const [tempMax, setTempMax] = useState(
    numberText(initial?.weather.temperatureMax),
  );
  const [stopped, setStopped] = useState(
    initial?.weatherStoppage.stopped ?? false,
  );
  const [hours, setHours] = useState(
    numberText(initial?.weatherStoppage.hours),
  );
  const [staffIds, setStaffIds] = useState<string[]>(
    initial?.staff.map((member) => member.userId) ?? [],
  );
  const [staffQuery, setStaffQuery] = useState("");
  const [subs, setSubs] = useState<SubRow[]>(() =>
    (initial?.subcontractors ?? []).map((sub, index) => ({
      key: index,
      name: sub.name,
      headcount: String(sub.headcount),
    })),
  );
  const [workDone, setWorkDone] = useState(initial?.workDone ?? "");
  const [workItemIds, setWorkItemIds] = useState<string[]>(
    initial?.workItems.map((item) => item._id) ?? [],
  );
  const [workItemQuery, setWorkItemQuery] = useState("");
  const [problems, setProblems] = useState(initial?.problems ?? "");
  const [deliveries, setDeliveries] = useState(initial?.deliveries ?? "");
  const [visitors, setVisitors] = useState(initial?.visitors ?? "");
  const [mediaIds, setMediaIds] = useState<string[]>(initial?.mediaIds ?? []);
  const [showUploader, setShowUploader] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const { items: workItems } = useWorkItems(projectId);

  // Known people: the company list plus anyone already on the report (a former user keeps their saved name).
  const people = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of initial?.staff ?? [])
      map.set(member.userId, member.name);
    for (const user of users ?? []) map.set(user._id, user.name);
    return [...map.entries()]
      .map(([_id, name]) => ({ _id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [initial, users]);
  const visiblePeople = useMemo(() => {
    const query = staffQuery.trim().toLowerCase();
    return query
      ? people.filter(
          (person) =>
            person.name.toLowerCase().includes(query) ||
            staffIds.includes(person._id),
        )
      : people;
  }, [people, staffQuery, staffIds]);

  const selectableWorkItems = useMemo(() => {
    const query = workItemQuery.trim().toLowerCase();
    return (workItems ?? [])
      .filter((item) => item.kind === "item")
      .filter(
        (item) =>
          !query ||
          `${item.number ?? ""} ${item.description}`
            .toLowerCase()
            .includes(query) ||
          workItemIds.includes(item._id),
      );
  }, [workItems, workItemQuery, workItemIds]);

  const existingPhotos = (initial?.photos ?? []).filter((photo) =>
    mediaIds.includes(photo._id),
  );
  const newPhotoCount = mediaIds.filter(
    (id) => !(initial?.photos ?? []).some((photo) => photo._id === id),
  ).length;
  const total = staffCount({
    staff: staffIds,
    subcontractors: subs.map((sub) => ({
      headcount: Number(sub.headcount) || 0,
    })),
  }).total;

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((value) => value !== id) : [...list, id];
  const fieldError = (name: string) =>
    errors[name] ? (
      <p className="text-sm text-destructive" role="alert">
        {errors[name]}
      </p>
    ) : null;

  async function save() {
    const body: UpsertDailyReportBody = {
      weather: { condition, temperatureMin: tempMin, temperatureMax: tempMax },
      weatherStoppage: { stopped, hours: stopped ? hours : null },
      staffUserIds: staffIds,
      subcontractors: subs
        .filter((sub) => sub.name.trim() || sub.headcount.trim())
        .map((sub) => ({ name: sub.name, headcount: sub.headcount })),
      workDone,
      workItemIds,
      problems,
      deliveries,
      visitors,
      mediaIds,
    };
    const parsed = upsertDailyReportSchema.safeParse(body);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.slice(0, 2).join(".");
        if (!next[key]) next[key] = apiMessageText(locale, issue.message);
      }
      setErrors(next);
      setFormError(Object.values(next)[0] ?? null);
      return;
    }
    setErrors({});
    setFormError(null);
    setSaving(true);
    const result = await saveDailyReport(projectId, day, body);
    setSaving(false);
    if (!result.ok) {
      const fields = apiFieldErrors(locale, result.errors);
      setErrors(fields);
      setFormError(
        Object.values(fields)[0] ?? apiMessageText(locale, result.message),
      );
      return;
    }
    toast.success(t("ui.saved"));
    onSaved(result.data.item);
  }

  return (
    <form
      className="space-y-5 pt-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      data-testid="daily-report-form"
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{f("weather")}</legend>
        <div className="grid grid-cols-5 gap-1.5">
          {DAILY_REPORT_WEATHER.map((value) => {
            const Icon = weatherIconOf(value);
            const active = condition === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => setCondition(active ? null : value)}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-md border px-1 text-[11px] leading-tight font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background hover:bg-accent",
                )}
                data-testid={`daily-report-weather-${value}`}
              >
                <Icon className="size-5" aria-hidden />
                <span className="text-center">{t(`weather.${value}`)}</span>
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="daily-report-temp-min">{f("temperatureMin")}</Label>
            <Input
              id="daily-report-temp-min"
              inputMode="decimal"
              autoComplete="off"
              className="min-h-11"
              value={tempMin}
              onChange={(event) => setTempMin(event.target.value)}
              aria-invalid={Boolean(errors["weather.temperatureMin"])}
            />
            {fieldError("weather.temperatureMin")}
          </div>
          <div className="space-y-1">
            <Label htmlFor="daily-report-temp-max">{f("temperatureMax")}</Label>
            <Input
              id="daily-report-temp-max"
              inputMode="decimal"
              autoComplete="off"
              className="min-h-11"
              value={tempMax}
              onChange={(event) => setTempMax(event.target.value)}
              aria-invalid={Boolean(errors["weather.temperatureMax"])}
            />
            {fieldError("weather.temperatureMax")}
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{f("stoppage")}</legend>
        <div className="flex min-h-11 items-center gap-3">
          <Switch
            id="daily-report-stoppage"
            checked={stopped}
            onCheckedChange={setStopped}
            data-testid="daily-report-stoppage"
          />
          <Label htmlFor="daily-report-stoppage" className="font-normal">
            {f("stoppageSwitch")}
          </Label>
        </div>
        {stopped ? (
          <div className="max-w-40 space-y-1">
            <Label htmlFor="daily-report-stoppage-hours">
              {f("stoppageHours")}
            </Label>
            <Input
              id="daily-report-stoppage-hours"
              inputMode="decimal"
              autoComplete="off"
              className="min-h-11"
              value={hours}
              onChange={(event) => setHours(event.target.value)}
              aria-invalid={Boolean(errors["weatherStoppage.hours"])}
            />
            {fieldError("weatherStoppage.hours")}
          </div>
        ) : null}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="flex w-full items-center justify-between text-sm font-medium">
          <span>{f("staff")}</span>
          <span
            className="text-xs font-normal text-muted-foreground"
            data-testid="daily-report-headcount"
          >
            {f("headcountTotal", { count: total })}
          </span>
        </legend>
        <p className="text-xs text-muted-foreground">
          {f("companyStaff")} · {f("selectedCount", { count: staffIds.length })}
        </p>
        {people.length > 8 ? (
          <Input
            type="search"
            placeholder={f("searchStaff")}
            aria-label={f("searchStaff")}
            className="min-h-11"
            value={staffQuery}
            onChange={(event) => setStaffQuery(event.target.value)}
          />
        ) : null}
        {people.length === 0 ? (
          <p className="text-sm text-muted-foreground">{f("noUsers")}</p>
        ) : (
          <ul
            className="flex max-h-56 flex-wrap gap-1.5 overflow-y-auto"
            aria-label={f("companyStaff")}
          >
            {visiblePeople.map((person) => {
              const active = staffIds.includes(person._id);
              return (
                <li key={person._id}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setStaffIds((list) => toggle(list, person._id))
                    }
                    className={cn(
                      "min-h-10 rounded-full border px-3 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "bg-background hover:bg-accent",
                    )}
                    data-testid={`daily-report-staff-${person._id}`}
                  >
                    {person.name || "?"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {fieldError("staffUserIds")}

        <p className="pt-2 text-xs text-muted-foreground">
          {f("subcontractors")}
        </p>
        <ul className="space-y-2">
          {subs.map((sub, index) => (
            <li key={sub.key} className="flex items-end gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <Label
                  htmlFor={`daily-report-sub-name-${sub.key}`}
                  className="text-xs"
                >
                  {f("subcontractorName")}
                </Label>
                <Input
                  id={`daily-report-sub-name-${sub.key}`}
                  className="min-h-11"
                  value={sub.name}
                  maxLength={120}
                  onChange={(event) =>
                    setSubs((rows) =>
                      rows.map((row) =>
                        row.key === sub.key
                          ? { ...row, name: event.target.value }
                          : row,
                      ),
                    )
                  }
                  aria-invalid={Boolean(errors[`subcontractors.${index}`])}
                />
              </div>
              <div className="w-20 space-y-1">
                <Label
                  htmlFor={`daily-report-sub-count-${sub.key}`}
                  className="text-xs"
                >
                  {f("headcount")}
                </Label>
                <Input
                  id={`daily-report-sub-count-${sub.key}`}
                  inputMode="numeric"
                  className="min-h-11"
                  value={sub.headcount}
                  onChange={(event) =>
                    setSubs((rows) =>
                      rows.map((row) =>
                        row.key === sub.key
                          ? { ...row, headcount: event.target.value }
                          : row,
                      ),
                    )
                  }
                  aria-invalid={Boolean(errors[`subcontractors.${index}`])}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11"
                aria-label={f("removeSubcontractor")}
                onClick={() =>
                  setSubs((rows) => rows.filter((row) => row.key !== sub.key))
                }
              >
                <XIcon className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        {Object.entries(errors)
          .filter(([key]) => key.startsWith("subcontractors"))
          .slice(0, 1)
          .map(([key, message]) => (
            <p key={key} className="text-sm text-destructive" role="alert">
              {message}
            </p>
          ))}
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          onClick={() =>
            setSubs((rows) => [
              ...rows,
              { key: (rows.at(-1)?.key ?? -1) + 1, name: "", headcount: "1" },
            ])
          }
          data-testid="daily-report-add-subcontractor"
        >
          <PlusIcon className="size-4" aria-hidden />
          {f("addSubcontractor")}
        </Button>
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor="daily-report-work-done">{f("workDone")}</Label>
        <Textarea
          id="daily-report-work-done"
          rows={4}
          maxLength={DAILY_REPORT_TEXT_MAX}
          value={workDone}
          onChange={(event) => setWorkDone(event.target.value)}
          data-testid="daily-report-work-done"
        />
        {fieldError("workDone")}
        {(workItems ?? []).some((item) => item.kind === "item") ? (
          <details
            className="rounded-md border p-2"
            open={workItemIds.length > 0}
          >
            <summary className="min-h-9 cursor-pointer text-sm">
              {f("workItems")}{" "}
              {workItemIds.length > 0 ? `(${workItemIds.length})` : ""}
            </summary>
            <div className="space-y-2 pt-2">
              <Input
                type="search"
                placeholder={f("searchWorkItems")}
                aria-label={f("searchWorkItems")}
                className="min-h-10"
                value={workItemQuery}
                onChange={(event) => setWorkItemQuery(event.target.value)}
              />
              <ul className="max-h-56 space-y-1 overflow-y-auto">
                {selectableWorkItems.length === 0 ? (
                  <li className="text-sm text-muted-foreground">
                    {f("noWorkItems")}
                  </li>
                ) : null}
                {selectableWorkItems.map((item) => (
                  <li key={item._id}>
                    <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded px-1 text-sm hover:bg-accent">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={workItemIds.includes(item._id)}
                        onChange={() =>
                          setWorkItemIds((list) => toggle(list, item._id))
                        }
                      />
                      <span className="min-w-0">
                        {item.number ? (
                          <span className="font-mono text-xs text-muted-foreground">
                            {item.number}{" "}
                          </span>
                        ) : null}
                        {item.description}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        ) : null}
        {fieldError("workItemIds")}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="daily-report-problems">{f("problems")}</Label>
        <Textarea
          id="daily-report-problems"
          rows={3}
          maxLength={DAILY_REPORT_TEXT_MAX}
          value={problems}
          onChange={(event) => setProblems(event.target.value)}
          data-testid="daily-report-problems"
        />
        {fieldError("problems")}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="daily-report-deliveries">{f("deliveries")}</Label>
          <Textarea
            id="daily-report-deliveries"
            rows={2}
            maxLength={DAILY_REPORT_TEXT_MAX}
            value={deliveries}
            onChange={(event) => setDeliveries(event.target.value)}
          />
          {fieldError("deliveries")}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="daily-report-visitors">{f("visitors")}</Label>
          <Textarea
            id="daily-report-visitors"
            rows={2}
            maxLength={DAILY_REPORT_TEXT_MAX}
            value={visitors}
            onChange={(event) => setVisitors(event.target.value)}
          />
          {fieldError("visitors")}
        </div>
      </div>

      <section className="space-y-2" aria-label={f("photos")}>
        <p className="text-sm font-medium">{f("photos")}</p>
        {existingPhotos.length > 0 ? (
          <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {existingPhotos.map((photo) => (
              <li
                key={photo._id}
                className="relative aspect-square overflow-hidden rounded-md bg-muted"
              >
                {photo.urls.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element -- presigned private thumbnail (302), lazy
                  <img
                    src={photo.urls.thumb}
                    alt={photo.title ?? ""}
                    loading="lazy"
                    decoding="async"
                    className="size-full object-cover"
                  />
                ) : (
                  <span className="flex size-full items-center justify-center text-muted-foreground">
                    <ImageIcon className="size-5" aria-hidden />
                  </span>
                )}
                <button
                  type="button"
                  className="absolute top-1 right-1 flex size-8 items-center justify-center rounded-full bg-background/90 shadow focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                  aria-label={f("removePhoto")}
                  onClick={() =>
                    setMediaIds((list) => list.filter((id) => id !== photo._id))
                  }
                >
                  <XIcon className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => setShowUploader((value) => !value)}
            aria-expanded={showUploader}
            data-testid="daily-report-photo-toggle"
          >
            <ImageIcon className="size-4" aria-hidden />
            {showUploader ? f("hidePhotos") : f("addPhotos")}
          </Button>
          {newPhotoCount > 0 ? (
            <span
              className="text-sm text-muted-foreground"
              data-testid="daily-report-new-photos"
            >
              {f("newPhotos", { count: newPhotoCount })}
            </span>
          ) : null}
        </div>
        {showUploader ? (
          <MediaUploader
            projectId={projectId}
            onUploaded={(ids) =>
              setMediaIds((current) => [...new Set([...current, ...ids])])
            }
            onDone={() => setShowUploader(false)}
          />
        ) : null}
        {fieldError("mediaIds")}
      </section>

      <div className="sticky bottom-0 -mx-1 space-y-2 border-t bg-background/95 px-1 py-3 backdrop-blur">
        {formError ? (
          <p
            className="text-sm text-destructive"
            role="alert"
            data-testid="daily-report-form-error"
          >
            {formError}
          </p>
        ) : null}
        <Button
          type="submit"
          className="min-h-12 w-full"
          disabled={saving}
          data-testid="daily-report-save"
        >
          {saving ? (
            <Loader2Icon className="size-4 animate-spin" aria-hidden />
          ) : null}
          {saving ? f("saving") : f("save")}
        </Button>
      </div>
    </form>
  );
}
