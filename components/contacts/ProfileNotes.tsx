'use client';

/** Notes of a contact: what has to be followed up first, then every note. Shared by the client and supplier profiles. */
import { AlertTriangleIcon, CalendarClockIcon, ClockIcon, PencilIcon, PlusIcon } from 'lucide-react';

import { useLocale } from '@/components/providers/locale-provider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import EmptyState from '@/components/ui/EmptyState';
import { translate } from '@/lib/i18n/messages';
import { labelColon } from '@/lib/i18n/punctuation';

export interface NoteItem {
  _id: string;
  title: string;
  description: string;
  createdAt: string;
  followUpDate?: string | null;
}

/** Notes to follow up, the oldest date first. */
export function pendingNotesOf(notes: NoteItem[], now: Date): { overdue: NoteItem[]; upcoming: NoteItem[] } {
  const dated = notes.filter((note) => note.followUpDate).sort((a, b) => String(a.followUpDate).localeCompare(String(b.followUpDate)));
  return { overdue: dated.filter((note) => new Date(note.followUpDate!) < now), upcoming: dated.filter((note) => new Date(note.followUpDate!) >= now) };
}

export function ProfileNotes({ notes, total, dateFormatter, onAdd, onEdit }: { notes: NoteItem[]; total: number; dateFormatter: Intl.DateTimeFormat; onAdd: () => void; onEdit: (note: NoteItem) => void }) {
  const { locale } = useLocale();
  const t = (key: string) => translate(locale, `contacts.notePanel.${key}`);
  const now = new Date();
  const { overdue, upcoming } = pendingNotesOf(notes, now);
  const editButton = (note: NoteItem) => (
    <Button variant="ghost" size="icon-sm" onClick={() => onEdit(note)} aria-label={t('edit')}>
      <PencilIcon className="size-3.5" />
    </Button>
  );
  return (
    <div className="space-y-4">
      {overdue.length + upcoming.length > 0 ? (
        <Card className="border-amber-200/70 bg-amber-50/40 dark:border-amber-900/30 dark:bg-amber-950/10">
          <CardHeader className="border-b border-amber-200/50 pb-2.5 dark:border-amber-900/30">
            <div className="flex items-center gap-2">
              <CalendarClockIcon className="size-4 text-amber-600 dark:text-amber-400" />
              <CardTitle className="text-sm text-amber-800 dark:text-amber-300">{t('pending')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 pt-3">
            {[...overdue, ...upcoming].map((note) => {
              const late = overdue.includes(note);
              return (
                <div key={note._id} className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${late ? 'border-red-200/60 bg-red-50/40 dark:border-red-900/30 dark:bg-red-950/10' : 'border-sky-200/60 bg-sky-50/40 dark:border-sky-900/30 dark:bg-sky-950/10'}`}>
                  <div className="flex items-center gap-2">
                    {late ? <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-red-500" /> : <ClockIcon className="mt-0.5 size-3.5 shrink-0 text-sky-500" />}
                    <div>
                      <p className="text-sm font-medium">{note.title}</p>
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <span className={`font-semibold ${late ? 'text-red-600 dark:text-red-400' : 'text-sky-600 dark:text-sky-400'}`}>{t(late ? 'overdue' : 'upcoming')}</span>· {dateFormatter.format(new Date(note.followUpDate!))}
                      </p>
                    </div>
                  </div>
                  {editButton(note)}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-muted-foreground">{t('all')}</h3>
        <Button size="sm" variant="outline" onClick={onAdd}>
          <PlusIcon className="size-3.5" />
          {t('add')}
        </Button>
      </div>
      {notes.length === 0 ? (
        <EmptyState message={t('empty')} />
      ) : (
        <div className="space-y-3">
          {notes.map((note) => {
            const late = note.followUpDate && new Date(note.followUpDate) < now;
            return (
              <div key={note._id} className="rounded-xl border border-border/70 bg-card p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{note.title}</p>
                    <p className="mt-0.5 whitespace-pre-line text-sm text-muted-foreground">{note.description}</p>
                  </div>
                  {editButton(note)}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">{dateFormatter.format(new Date(note.createdAt))}</span>
                  {note.followUpDate ? (
                    <span className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${late ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300'}`}>
                      {late ? <AlertTriangleIcon className="size-3" /> : <ClockIcon className="size-3" />}
                      {t('followUp')}{labelColon(locale)} {dateFormatter.format(new Date(note.followUpDate))}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {total > notes.length ? <p className="text-xs text-muted-foreground">{translate(locale, 'contacts.shownOf', { count: notes.length, total })}</p> : null}
    </div>
  );
}
