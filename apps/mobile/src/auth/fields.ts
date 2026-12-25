/** Mirror the SMS provider's accepted display formats. The server validates credentials. */
export function mobileNumber(raw: string): string | null {
  const phone = raw.replace(/[\s-]/g, '').replace(/^\+?86/, '');
  return /^1[3-9]\d{9}$/.test(phone) ? phone : null;
}

export const smsFormat = (code: string) => /^\d{6}$/.test(code);
export const idFormat = (id: string) => /^\d{17}[\dX]$/i.test(id);
