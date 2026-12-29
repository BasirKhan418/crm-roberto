'use client';

import { useState } from 'react';

import { toast } from 'sonner';

import { RecordPicker } from '@/components/contacts/RecordPicker';
import BaseAddModal from '@/components/modals/BaseAddModal';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useLocale } from '@/components/providers/locale-provider';
import { resolveTranslatedError } from '@/lib/i18n/messages';
import { localizeServerMessage } from "@/lib/i18n/client-locale";
import { companyText } from '@/lib/i18n/company-text';

interface AddNoteModalProps {
  onClose: () => void;
  onSuccess?: () => void;
}

export default function AddNoteModal({ onClose, onSuccess }: AddNoteModalProps) {
  const { locale } = useLocale();
  const t = companyText({
    en: {
      titleRequired: 'Note title is required',
      descriptionRequired: 'Description is required',
      dateRequired: 'Follow-up date is required',
      selectLinked: 'Please select a',
      failedCreate: 'Failed to create note',
      created: 'Note created',
      title: 'Add note',
      description: 'Create a note and schedule a follow-up date.',
      noteTitle: 'Title',
      noteDescription: 'Description',
      linkedType: 'Linked type',
      linkedRecord: 'Linked record',
      select: 'Select',
      client: 'Client',
      supplier: 'Supplier',
      followUp: 'Follow-up date',
      cancel: 'Cancel',
      saving: 'Saving...',
      save: 'Save note',
    },
    fr: {
      titleRequired: 'Le titre de la note est requis',
      descriptionRequired: 'La description est requise',
      dateRequired: 'La date de suivi est requise',
      selectLinked: 'Veuillez sélectionner un',
      failedCreate: 'Impossible de créer la note',
      created: 'Note créée',
      title: 'Ajouter une note',
      description: 'Créez une note et planifiez une date de suivi.',
      noteTitle: 'Titre',
      noteDescription: 'Description',
      linkedType: 'Type lié',
      linkedRecord: 'Élément lié',
      select: 'Sélectionner',
      client: 'Client',
      supplier: 'Fournisseur',
      followUp: 'Date de suivi',
      cancel: 'Annuler',
      saving: 'Enregistrement...',
      save: 'Enregistrer la note',
    },
  }[locale], locale);

  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    linkedType: 'client' as 'client' | 'supplier',
    linkedId: '',
    followUpDate: '',
  });

  async function handleSave() {
    if (!form.title.trim()) {
      toast.error(t.titleRequired);
      return;
    }
    if (!form.description.trim()) {
      toast.error(t.descriptionRequired);
      return;
    }
    if (!form.linkedId) {
      toast.error(`${t.selectLinked} ${form.linkedType === 'client' ? t.client.toLowerCase() : t.supplier.toLowerCase()}`);
      return;
    }
    if (!form.followUpDate) {
      toast.error(t.dateRequired);
      return;
    }

    setLoading(true);
    try {
      const response = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title,
          description: form.description,
          linkedType: form.linkedType,
          linkedId: form.linkedId,
          followUpDate: form.followUpDate,
        }),
      });

      const data = (await response.json()) as { success: boolean; message?: string };
      if (!response.ok || !data.success) {
        throw new Error(localizeServerMessage(data.message || t.failedCreate));
      }

      toast.success(t.created);
      onSuccess?.();
      onClose();
    } catch (error) {
      toast.error(resolveTranslatedError(locale, error, t.failedCreate));
    } finally {
      setLoading(false);
    }
  }

  return (
    <BaseAddModal
      title={t.title}
      description={t.description}
      onClose={onClose}
    >
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label>{t.noteTitle}</Label>
          <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} />
        </div>
        <div className="space-y-1.5">
          <Label>{t.noteDescription}</Label>
          <textarea
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            rows={4}
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>{t.linkedType}</Label>
            <Select
              value={form.linkedType}
              onValueChange={(value: 'client' | 'supplier') =>
                setForm((p) => ({ ...p, linkedType: value, linkedId: '' }))
              }
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="client">{t.client}</SelectItem>
                <SelectItem value="supplier">{t.supplier}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="add-note-linked">{t.linkedRecord}</Label>
            <RecordPicker
              key={form.linkedType}
              source={form.linkedType}
              id="add-note-linked"
              testId="add-note-linked"
              value={form.linkedId}
              onChange={(value) => setForm((p) => ({ ...p, linkedId: value }))}
              noneLabel={`${t.select} ${form.linkedType === 'client' ? t.client.toLowerCase() : t.supplier.toLowerCase()}`}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>{t.followUp}</Label>
          <Input
            type="date"
            value={form.followUpDate}
            onChange={(e) => setForm((p) => ({ ...p, followUpDate: e.target.value }))}
          />
        </div>
      </div>

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>{t.cancel}</Button>
        <Button onClick={handleSave} disabled={loading}>{loading ? t.saving : t.save}</Button>
      </div>
    </BaseAddModal>
  );
}
