import type { CompanyFeatureFlags } from '@/lib/company-features';
import type { LicenceSummary } from '@/lib/modules/resolve-entitlements';
import checkMe from '@/utils/middlewares/checkMe';

export interface AuthorizedUser {
  id: string;
  name: string;
  email: string;
  locale?: 'en' | 'fr';
  isOnboardingComplete?: boolean;
  isEmailVerified?: boolean;
  role?: string;
  companyId?: string | null;
  featureFlags?: CompanyFeatureFlags;
  /** M09/B2: modules the company hid from its menus (hidden ≠ disabled: the API stays allowed). */
  hiddenModules?: string[];
  /** M09/B2: licence summary (lib/modules/resolve-entitlements.ts licenceSummary). */
  licence?: LicenceSummary;
}

interface UseMeResult {
  success: boolean;
  message: string;
  user?: AuthorizedUser;
}

const getMe = async (withUserFetch: boolean = true): Promise<UseMeResult> => {
  const result = await checkMe(withUserFetch);

  if (!result.success || !result.user) {
    return {
      success: false,
      message: result.message || 'Unauthorized',
    };
  }

  return {
    success: true,
    message: result.message || 'Authorized',
    user: result.user as AuthorizedUser,
  };
};

export const useMe = getMe;

export default getMe;
