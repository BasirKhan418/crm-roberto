'use client';

import { useLocale } from '@/components/providers/locale-provider';
import { useAuthMe } from '@/hooks/useAuthMe';
import { offeredClientRoles, toggleClientRole, type ClientRole } from '@/lib/clients/roles';
import { translate } from '@/lib/i18n/messages';
import { showsSiteWork, usesVehicles } from '@/lib/industry/modules';
import { hasModuleActionAccess } from '@/lib/route-access';
import { cn } from '@/lib/utils';

/** The roles of a contact (several possible). Building trades and garages also see their own trade roles. */
export function RolePicker({ value, onChange, legend, hint, disabled }: { value: ClientRole[]; onChange: (roles: ClientRole[]) => void; legend?: string; hint?: string; disabled?: boolean }) {
  const { locale } = useLocale();
  const { user } = useAuthMe();
  const canUseSuppliers = hasModuleActionAccess({ role: user?.role, modulePermissions: user?.modulePermissions, moduleKey: 'suppliers', action: 'create' });
  const offered = offeredClientRoles({ buildingTrade: showsSiteWork(user), garageTrade: usesVehicles(user), canUseSuppliers, current: value });
  return (
    <fieldset className="space-y-2" data-testid="client-roles" disabled={disabled}>
      <legend className="text-sm font-medium">{legend ?? translate(locale, 'clientRoles.label')}</legend>
      <div className="flex flex-wrap gap-2">
        {offered.map((role) => {
          const active = value.includes(role);
          return (
            <button
              key={role}
              type="button"
              aria-pressed={active}
              data-testid={`client-role-${role}`}
              onClick={() => onChange(toggleClientRole(value, role))}
              className={cn(
                'min-h-8 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {translate(locale, `clientRoles.${role}`)}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{hint ?? translate(locale, 'clientRoles.hint')}</p>
    </fieldset>
  );
}
