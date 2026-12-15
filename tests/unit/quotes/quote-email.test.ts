/** Test report v3 I25: one greeting only, and Reply-To at the company. */
import { describe, expect, it } from 'vitest';

import { startsWithGreeting } from '@/emails/quoteEmailTemplate';

describe('quote e-mail greeting', () => {
  it('detects a message that already greets the client', () => {
    expect(startsWithGreeting('Bonjour Jean,\n\nVeuillez trouver…')).toBe(true);
    expect(startsWithGreeting('  Madame, Monsieur,')).toBe(true);
    expect(startsWithGreeting('Chère Madame Weber,')).toBe(true);
    expect(startsWithGreeting('Dear Mr Smith,')).toBe(true);
    expect(startsWithGreeting('Veuillez trouver ci-joint notre devis.')).toBe(false);
    expect(startsWithGreeting('Bonjouri')).toBe(false);
  });
});
