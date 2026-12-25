import { expect, it } from 'vitest';
import { idFormat, mobileNumber, smsFormat } from './fields';

it('accepts formatted mobile numbers without accepting a partial number or suffix', () => {
  expect(mobileNumber('+86 138-0000-0000')).toBe('13800000000');
  expect(mobileNumber('8613800000000')).toBe('13800000000');
  for (const input of ['', '12345678901', '1380000000', '13800000000x']) expect(mobileNumber(input)).toBeNull();
});

it('keeps leading zeros and requires six digits for SMS', () => {
  expect(smsFormat('001234')).toBe(true);
  for (const input of ['12345', '1234567', '12345x']) expect(smsFormat(input)).toBe(false);
});

it('only checks the shape of the identity field and allows a final X', () => {
  const prefix = '0'.repeat(17);
  for (const suffix of ['X', 'x', '0']) expect(idFormat(prefix + suffix)).toBe(true);
  for (const suffix of ['', 'XX', 'A']) expect(idFormat(prefix + suffix)).toBe(false);
});
