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

it('describes other players, model memory and retained ledger entries in both languages', () => {
  for (const region of ['china', 'global'] as const) {
    expect(legalPage('terms', region)).toContain('真人玩家');
    expect(legalPage('terms', region)).not.toContain('均为 AI');
    expect(legalPage('privacy', region)).toContain('金币流水');
    expect(legalPage('sdks', region)).toContain('对局记忆摘要');
    expect(legalPage('sdks', region)).toContain('Sign in with Apple');
  }
  expect(legalPage('terms', 'global', 'en')).toContain('other people');
  expect(legalPage('privacy', 'global', 'en')).toContain('retain coin transactions');
  expect(legalPage('sdks', 'global', 'en')).toContain('summaries of past games');
  expect(legalPage('privacy', 'china')).toContain('完整出生日期');
  expect(legalPage('privacy', 'china')).toContain('身份证号的带密钥哈希值');
  expect(legalPage('privacy', 'global')).not.toContain('身份证号');
});
