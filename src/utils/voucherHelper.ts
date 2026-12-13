/**
 * Shared utilities for optional Voucher / Serial No. tags stored inside `ledger.description`.
 * Keeps Supabase schema 100% unchanged while preserving `|| FEE_ID:` and `[DONATION:...]` tags.
 */

export function extractVoucherNo(description?: string | null): string | null {
  if (!description || typeof description !== 'string') return null;
  const match = description.match(/\[VOUCHER:([^\]]+)\]/);
  if (!match || !match[1]) return null;
  const trimmed = match[1].trim();
  return trimmed ? trimmed : null;
}

export function stripVoucherTag(description?: string | null): string {
  if (!description || typeof description !== 'string') return '';
  return description.replace(/\s*\[VOUCHER:[^\]]+\]/g, '').trim();
}

export function appendVoucherTag(description: string, voucherNo?: string | null): string {
  const clean = (voucherNo || '').replace(/[\[\]]/g, '').trim();
  if (!clean) return description;
  const base = stripVoucherTag(description);
  return base ? `${base} [VOUCHER:${clean}]` : `[VOUCHER:${clean}]`;
}
