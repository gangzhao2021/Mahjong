import { describe, expect, it } from 'vitest';
import { legalPage } from '../src/legal';

describe('Legal document navigation', () => {
  for (const region of ['china', 'global'] as const) {
    for (const lang of ['zh', 'en'] as const) {
      it(`links related documents and sections in ${region} (${lang})`, () => {
        const locale = region === 'china' ? 'zh' : lang;
        for (const name of ['terms', 'privacy', 'sdks'] as const) {
          const html = legalPage(name, region, lang);
          expect(html).toContain(`href="/legal/${name}?lang=${locale}" aria-current="page"`);
          expect(html.match(/aria-current=/g)).toHaveLength(1);
          if (name === 'sdks') {
            expect(html).toContain('<td data-label=');
          } else {
            const anchors = [...html.matchAll(/href="#(section-\d+)"/g)].map(m => m[1]);
            expect(anchors.length).toBeGreaterThan(0);
            expect(anchors).toEqual([...html.matchAll(/<h2 id="([^"]+)"/g)].map(m => m[1]));
          }
        }
      });
    }
  }
});
