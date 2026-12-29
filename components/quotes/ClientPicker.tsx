'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

import { Building2Icon, ChevronDownIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react';

import AddClientModal from '@/components/modals/AddClientModal';
import { useLocale } from '@/components/providers/locale-provider';
import { useClients, type ClientOption } from '@/hooks/useClients';
import { Input } from '@/components/ui/input';
import { matchesSearch } from '@/lib/contacts/record-options';
import { companyText } from '@/lib/i18n/company-text';
import { noAutofill } from '@/lib/no-autofill';

const INLINE_DROPDOWN_STYLE: CSSProperties = { position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, maxHeight: 288 };

/** The list scrolls; beyond this many the person types more of the name. */
const SHOWN = 50;

interface ClientPickerProps {
  value: string;
  onChange: (clientId: string) => void;
  onClientSelected: (client: ClientOption | null) => void;
  compact?: boolean;
  emailDisplayMode?: 'default' | 'billing-first';
  /**
   * M03/F2: render the dropdown inside the picker (no portal, no "new client" modal). Needed inside a Radix
   * Sheet/Drawer, which blocks pointer events outside its content and closes on outside clicks.
   */
  inline?: boolean;
  /** M03/F2: id of the search input, so a <Label htmlFor> can name it. */
  inputId?: string;
  /** v3 I14: change it to reload the client list (a client was created outside the picker). */
  refreshKey?: number;
}

export default function ClientPicker({
  value,
  onChange,
  onClientSelected,
  compact = false,
  emailDisplayMode = 'default',
  inline = false,
  inputId,
  refreshKey = 0,
}: ClientPickerProps) {
  const { locale } = useLocale();
  const t = companyText({
    en: {
      searchPlaceholder: 'Search client by name or company',
      searchPlaceholderShort: 'Search a client',
      loading: 'Loading...',
      noClients: 'No clients found',
      newClient: 'New client',
      clientInfo: 'Client info',
      name: 'Name',
      company: 'Company',
      phone: 'Phone',
      email: 'Email',
      address: 'Address',
      vat: 'VAT',
      noCompany: 'No company',
      change: 'Change',
      emptyField: '-',
    },
    fr: {
      searchPlaceholder: 'Rechercher un client par nom ou entreprise',
      searchPlaceholderShort: 'Rechercher un client',
      loading: 'Chargement...',
      noClients: 'Aucun client trouv\u00e9',
      newClient: 'Nouveau client',
      clientInfo: 'Infos client',
      name: 'Nom',
      company: 'Entreprise',
      phone: 'T\u00e9l\u00e9phone',
      email: 'E-mail',
      address: 'Adresse',
      vat: 'TVA',
      noCompany: 'Sans entreprise',
      change: 'Changer',
      emptyField: '-',
    },
  }[locale], locale);

  const listId = useId();
  const [search, setSearch] = useState('');
  // Client report 28 Dec 2026 UX-24: the search runs among all the clients, not among the first 100.
  const { clients, loading, refetch } = useClients({ search: value ? '' : search, selectedId: value || null });
  useEffect(() => {
    if (refreshKey > 0) void refetch();
  }, [refreshKey, refetch]);
  const [isOpen, setIsOpen] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [dropdownStyle, setDropdownStyle] = useState<CSSProperties | null>(null);
  const [isInfoExpanded, setIsInfoExpanded] = useState(false);
  const [compactDetailsOpen, setCompactDetailsOpen] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const dropdownAnchorRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasAdjustedOpenRef = useRef(false);

  function updateDropdownPosition() {
    const anchor = dropdownAnchorRef.current;
    if (!anchor) {
      return;
    }

    const rect = anchor.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportHeight = viewport?.height ?? window.innerHeight;
    const viewportWidth = viewport?.width ?? window.innerWidth;
    const viewportOffsetTop = viewport?.offsetTop ?? 0;
    const viewportOffsetLeft = viewport?.offsetLeft ?? 0;
    const horizontalPadding = 8;
    const verticalPadding = 8;
    const gap = 8;
    const availableBelow = Math.max(
      0,
      viewportOffsetTop + viewportHeight - rect.bottom - gap - verticalPadding
    );
    const left = Math.max(
      viewportOffsetLeft + horizontalPadding,
      Math.min(rect.left, viewportOffsetLeft + viewportWidth - rect.width - horizontalPadding)
    );

    setDropdownStyle({
      position: 'fixed',
      top: rect.bottom + gap,
      left,
      width: rect.width,
      maxHeight: Math.max(96, Math.min(260, availableBelow)),
    });
  }

  // Nudge the page only when there is not enough visible room below the input
  // for the dropdown. The global keyboard manager already handles the main
  // focus scroll, so this correction needs to stay small.
  function scrollAnchorIntoView() {
    const anchor = dropdownAnchorRef.current;
    if (!anchor) return;

    const vp = window.visualViewport;
    const vpHeight = vp?.height ?? window.innerHeight;
    const vpOffsetTop = vp?.offsetTop ?? 0;
    const rect = anchor.getBoundingClientRect();

    const desiredDropdownSpace = Math.min(220, Math.max(160, vpHeight * 0.38));
    const currentSpaceBelow = vpOffsetTop + vpHeight - rect.bottom - 16;
    const missingSpace = desiredDropdownSpace - currentSpaceBelow;

    if (missingSpace > 24) {
      window.scrollBy({
        top: Math.min(missingSpace, 180),
        behavior: 'smooth',
      });
    }
  }

  function openDropdown({ adjustViewport = false }: { adjustViewport?: boolean } = {}) {
    setIsOpen(true);
    if (!adjustViewport || hasAdjustedOpenRef.current) {
      return;
    }

    hasAdjustedOpenRef.current = true;
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = setTimeout(() => {
      scrollAnchorIntoView();
    }, 380);
  }

  const selectedClient = useMemo(() => clients.find((client) => client._id === value) || null, [clients, value]);
  const selectedClientEmail = selectedClient
    ? emailDisplayMode === 'billing-first'
      ? selectedClient.billingEmail || selectedClient.email
      : selectedClient.email || selectedClient.billingEmail
    : null;
  const inputValue = selectedClient ? (isOpen ? search : selectedClient.fullName) : search;

  // What was just typed narrows the list at once; the server's answer follows with the clients that were not in it.
  const filtered = useMemo(
    () => clients.filter((client) => matchesSearch(search, client.fullName, client.companyName, client.email, client.phone, client.address, client.vatNumber, client.rcsNumber, client.matriculeNumber)),
    [clients, search],
  );

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDropdownStyle(null);
      return;
    }

    updateDropdownPosition();

    let recheckTimer: ReturnType<typeof setTimeout> | null = null;
    const handleUpdate = () => updateDropdownPosition();
    const viewport = window.visualViewport;

    recheckTimer = setTimeout(handleUpdate, 420);

    window.addEventListener('resize', handleUpdate);
    document.addEventListener('scroll', handleUpdate, true);
    viewport?.addEventListener('resize', handleUpdate);
    viewport?.addEventListener('scroll', handleUpdate);

    return () => {
      if (recheckTimer) {
        clearTimeout(recheckTimer);
      }
      window.removeEventListener('resize', handleUpdate);
      document.removeEventListener('scroll', handleUpdate, true);
      viewport?.removeEventListener('resize', handleUpdate);
      viewport?.removeEventListener('scroll', handleUpdate);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      hasAdjustedOpenRef.current = false;
    }
  }, [isOpen]);

  // The list is read again at each search: the same client is announced once, not at every answer.
  const announced = useRef<{ record: string; to: typeof onClientSelected } | null>(null);
  useEffect(() => {
    if (selectedClient) {
      const record = JSON.stringify(selectedClient);
      if (announced.current?.record === record && announced.current.to === onClientSelected) return;
      announced.current = { record, to: onClientSelected };
      onClientSelected(selectedClient);
    } else if (!value) {
      announced.current = null;
      onClientSelected(null);
    }
  }, [selectedClient, value, onClientSelected]);

  useEffect(() => {
    function handleOutside(event: PointerEvent) {
      if (!rootRef.current) {
        return;
      }

      const target = event.target as Node;
      if (!rootRef.current.contains(target) && !dropdownRef.current?.contains(target)) {
        setIsOpen(false);
      }
    }

    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  function handleSelect(client: ClientOption) {
    onChange(client._id);
    onClientSelected(client);
    setSearch(client.fullName);
    setIsOpen(false);
    setIsInfoExpanded(false);
    setCompactDetailsOpen(false);

    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
  }

  async function handleClientCreated(createdClient: ClientOption) {
    await refetch();
    onChange(createdClient._id);
    onClientSelected(createdClient);
    setSearch(createdClient.fullName);
    setIsOpen(false);
  }

  /** The contact typed in the form already exists: it is chosen instead of being created twice. */
  async function handleExistingClient(clientId: string) {
    const response = await fetch(`/api/clients/${clientId}`, { cache: 'no-store' });
    const body = (await response.json()) as { data?: { client?: ClientOption } };
    if (body.data?.client) await handleClientCreated(body.data.client);
  }

  const dropdown = (
            <div
              ref={dropdownRef}
              className="z-70 flex flex-col overflow-hidden rounded-lg border border-border bg-background p-1.5 shadow-lg"
              style={inline ? INLINE_DROPDOWN_STYLE : dropdownStyle ?? undefined}
            >
              <div id={listId} className="min-h-0 overflow-auto overscroll-contain">
                {loading && filtered.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">{t.loading}</p>
                ) : filtered.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">{t.noClients}</p>
                ) : (
                  filtered.slice(0, SHOWN).map((client) => (
                    <button
                      key={client._id}
                      type="button"
                      className="w-full rounded-md border border-transparent px-2 py-2 text-left transition-colors hover:border-border hover:bg-muted/70"
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      onClick={() => handleSelect(client)}
                    >
                      <p className="text-sm font-medium text-foreground">{client.fullName}</p>
                      <p className="text-xs text-muted-foreground">{client.companyName || t.noCompany}</p>
                    </button>
                  ))
                )}
              </div>

              {inline ? null : <button
                type="button"
                className="mt-1 inline-flex w-full items-center gap-1 rounded-md border border-dashed border-border px-2 py-1.5 text-sm text-(--color-text-info) hover:bg-muted"
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                onClick={() => {
                  setShowAddModal(true);
                  setIsOpen(false);
                }}
              >
                <PlusIcon className="size-3.5" />
                {t.newClient}
              </button>}
            </div>
  );

  return (
    <div ref={rootRef} className="space-y-2">
      <div ref={dropdownAnchorRef} className="relative">
        <SearchIcon className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={inputId}
          role="combobox"
          aria-expanded={isOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          {...noAutofill('records')}
          value={inputValue}
          onFocus={() => {
            if (selectedClient) {
              setSearch(selectedClient.fullName);
            }
            openDropdown({ adjustViewport: true });
          }}
          onChange={(event) => {
            setSearch(event.target.value);
            if (value) {
              onChange('');
            }
            openDropdown();
          }}
          // A compact (narrow) picker gets the short wording, so its placeholder is never cut off.
          placeholder={compact ? t.searchPlaceholderShort : t.searchPlaceholder}
          title={t.searchPlaceholder}
          className="pl-9"
        />
        {isOpen && inline ? dropdown : null}
      </div>

      {isOpen && !inline && dropdownStyle ? createPortal(dropdown, document.body) : null}

      {selectedClient && !compact ? (
        <div className="rounded-xl border border-border/70 bg-muted/30">
          {/* Compact header — always visible */}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <Building2Icon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate text-sm font-medium">{selectedClient.fullName}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => setIsInfoExpanded((v) => !v)}
                aria-expanded={isInfoExpanded}
              >
                {t.clientInfo}
                <ChevronDownIcon className={`size-3 transition-transform ${isInfoExpanded ? 'rotate-180' : ''}`} />
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => {
                  onChange('');
                  onClientSelected(null);
                  setSearch('');
                  setIsInfoExpanded(false);
                  setIsOpen(true);
                }}
              >
                <XIcon className="size-3" />
                {t.change}
              </button>
            </div>
          </div>

          {/* Collapsible details */}
          {isInfoExpanded ? (
            <div className="border-t border-border/60 px-3 py-2.5">
              <div className="space-y-1.5 rounded-lg border border-border/60 bg-background/90 px-3 py-2.5 text-sm">
                <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                  <p className="text-muted-foreground">{t.company}</p>
                  <p className="min-w-0 font-medium break-all">{selectedClient.companyName || t.noCompany}</p>
                </div>
                <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                  <p className="text-muted-foreground">{t.phone}</p>
                  <p className="min-w-0 font-medium break-all">{selectedClient.phone || t.emptyField}</p>
                </div>
                <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                  <p className="text-muted-foreground">{t.email}</p>
                  <p className="min-w-0 font-medium break-all">{selectedClientEmail || t.emptyField}</p>
                </div>
                <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                  <p className="text-muted-foreground">{t.address}</p>
                  <p className="min-w-0 font-medium break-all">{selectedClient.address || t.emptyField}</p>
                </div>
                <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                  <p className="text-muted-foreground">{t.vat}</p>
                  <p className="min-w-0 font-medium break-all">{selectedClient.vatNumber || t.emptyField}</p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {selectedClient && compact ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/20 px-2.5 py-1.5">
          <p className="truncate text-xs text-muted-foreground">{selectedClient.fullName}</p>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="inline-flex h-7 items-center rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => setCompactDetailsOpen(true)}
            >
              {t.clientInfo}
            </button>
            <button
              type="button"
              className="inline-flex h-7 items-center rounded px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={() => {
                onChange('');
                onClientSelected(null);
                setSearch('');
                setIsOpen(true);
                setCompactDetailsOpen(false);
              }}
            >
              {t.change}
            </button>
          </div>
        </div>
      ) : null}

      {selectedClient && compact && compactDetailsOpen
        ? createPortal(
            <div className="fixed inset-0 z-60 flex items-center justify-center p-4" role="dialog" aria-modal="true">
              <div className="absolute inset-0 bg-black/40" onClick={() => setCompactDetailsOpen(false)} />
              <div className="relative z-10 w-full max-w-md rounded-xl border border-border bg-background p-4 shadow-xl">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="font-heading text-base font-semibold">{t.clientInfo}</h3>
                  <button
                    type="button"
                    className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => setCompactDetailsOpen(false)}
                    aria-label={t.change}
                  >
                    <XIcon className="size-4" />
                  </button>
                </div>
                <div className="space-y-1.5 rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5 text-sm">
                  <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                    <p className="text-muted-foreground">{t.name}</p>
                    <p className="min-w-0 break-all font-medium">{selectedClient.fullName || t.emptyField}</p>
                  </div>
                  <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                    <p className="text-muted-foreground">{t.company}</p>
                    <p className="min-w-0 break-all font-medium">{selectedClient.companyName || t.noCompany}</p>
                  </div>
                  <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                    <p className="text-muted-foreground">{t.phone}</p>
                    <p className="min-w-0 break-all font-medium">{selectedClient.phone || t.emptyField}</p>
                  </div>
                  <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                    <p className="text-muted-foreground">{t.email}</p>
                    <p className="min-w-0 break-all font-medium">{selectedClientEmail || t.emptyField}</p>
                  </div>
                  <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                    <p className="text-muted-foreground">{t.address}</p>
                    <p className="min-w-0 break-all font-medium">{selectedClient.address || t.emptyField}</p>
                  </div>
                  <div className="grid grid-cols-[90px_minmax(0,1fr)] gap-2">
                    <p className="text-muted-foreground">{t.vat}</p>
                    <p className="min-w-0 break-all font-medium">{selectedClient.vatNumber || t.emptyField}</p>
                  </div>
                </div>
              </div>
            </div>,
            document.body
          )
        : null}

      {showAddModal ? (
        <AddClientModal
          onClose={() => setShowAddModal(false)}
          onCreated={handleClientCreated}
          onUseExisting={(clientId) => void handleExistingClient(clientId)}
        />
      ) : null}
    </div>
  );
}
