/** Test report v3 I24: the tender list says "Échec de lecture" for 0 articles and "À vérifier (n)" in review. */
import { describe, expect, it } from 'vitest';

import { tenderDisplay } from '@/components/tenders/TenderStatusBadge';
import { translate } from '@/lib/i18n/messages';

describe('tenderDisplay', () => {
  it('shows a tender in review without articles as a reading failure', () => {
    expect(tenderDisplay('review', { itemCount: 0, issueCount: 0 })).toEqual({ style: 'failed', key: 'tenders.ui.noArticles' });
  });

  it('counts the lines still to check', () => {
    const display = tenderDisplay('review', { itemCount: 12, issueCount: 3 });
    expect(display).toEqual({ style: 'review', key: 'tenders.ui.toCheckBadge', vars: { count: 3 } });
    expect(translate('fr', display!.key, display!.vars)).toContain('3');
  });

  it('leaves the plain status otherwise', () => {
    expect(tenderDisplay('review', { itemCount: 12, issueCount: 0 })).toBeNull();
    expect(tenderDisplay('extracting', { itemCount: 0 })).toBeNull();
    expect(tenderDisplay('validated', null)).toBeNull();
  });
});
