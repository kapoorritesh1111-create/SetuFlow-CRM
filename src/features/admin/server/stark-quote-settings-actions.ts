'use server';

import { revalidatePath } from 'next/cache';
import { MAX_STARK_PAYMENT_QR_BYTES, starkPaymentQrPng } from '@/lib/quotes/stark-payment-qr.server';
import { writeAuditLog } from '@/lib/auditLog';
import { STARK_PACKMATE_ID } from '@/lib/quotes/stark-label-gst';
import { createAdminSupabaseClient } from '@/lib/supabase/admin';
import { requireAdminWorkspace } from '@/lib/workspace/auth';
import { isVerifiedPlatformSupport } from '@/lib/workspace/platform-support';

type BankKey = 'bank_name' | 'account_name' | 'account_number' | 'branch' | 'ifsc' |
  'swift_code' | 'iban' | 'sort_code' | 'currency';

export type StarkQuoteSettings = {
  legal: { cin: string; pan: string };
  dispatch_lines: string[];
  bank: Record<BankKey, string>;
  footer: string;
  payment_qr_png?: string;
};

type Row = { config: StarkQuoteSettings; updated_at: string };
export type StarkQuoteSettingsView = Omit<StarkQuoteSettings, 'payment_qr_png'> & { hasPaymentQr: boolean };
type Result = { status: 'idle' | 'saved' | 'error'; message?: string; revision?: string };
type DbResponse = { data: Row | null; error: { code?: string } | null };
type SelectResult = { maybeSingle(): PromiseLike<DbResponse> };
type UpdateFilter = { eq(column: string, value: string): UpdateFilter; select(columns: string): SelectResult };
type SettingsTable = {
  select(columns: string): { eq(column: string, id: string): SelectResult };
  update(row: Partial<Row> & { updated_by: string }): UpdateFilter;
  insert(row: Row & { organization_id: string; updated_by: string }): { select(columns: string): SelectResult };
};

async function supportedContext(context: Awaited<ReturnType<typeof requireAdminWorkspace>>) {
  // The underlying membership query selects every column; generated types lack this newer flag.
  const member = context.membership as (NonNullable<typeof context.membership> & { is_internal_support?: boolean }) | null;
  if (context.missingEnv || !context.canAccessAdmin || !context.user ||
      context.organization?.id !== STARK_PACKMATE_ID || member?.organization_id !== STARK_PACKMATE_ID ||
      member.is_active !== true || member.user_id !== context.user.id) return false;

  if (member.is_internal_support === false) {
    return context.currentRoles.some((role) => role === 'owner' || role === 'admin');
  }
  if (member.is_internal_support !== true) return false;
  // This is a verified platform account in Stark's active support membership,
  // not a staff profile named Support or an admin in another organization.
  try {
    return (await isVerifiedPlatformSupport(context.user.id)) === true;
  } catch {
    return false;
  }
}

function settingsTable(): SettingsTable | null {
  const admin = createAdminSupabaseClient();
  if (!admin) return null;
  // The private table's generated types will be available after the migration is applied.
  return (admin as unknown as { from(name: string): SettingsTable }).from('stark_quote_document_settings');
}

export async function getStarkQuoteSettings(): Promise<{ config: StarkQuoteSettingsView | null; revision: string } | null> {
  const context = await requireAdminWorkspace();
  if (!(await supportedContext(context))) return null;
  const table = settingsTable();
  if (!table) return null;
  const { data, error } = await table.select('config,updated_at').eq('organization_id', STARK_PACKMATE_ID).maybeSingle();
  if (error) return null;
  const config = data?.config;
  const view = config ? { legal: config.legal, dispatch_lines: config.dispatch_lines, bank: config.bank,
    footer: config.footer, hasPaymentQr: Boolean(config.payment_qr_png) } : null;
  return { config: view, revision: data?.updated_at ?? '' };
}

function field(form: FormData, key: string, maxLength: number, multiline = false) {
  const value = form.get(key);
  if (typeof value !== 'string') return '';
  const cleaned = value.replace(/\r\n?/g, '\n').trim();
  if (cleaned.length > maxLength || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(cleaned) ||
      (!multiline && cleaned.includes('\n'))) throw new Error('Check the field lengths and use plain text.');
  return cleaned;
}

function parseConfig(form: FormData): StarkQuoteSettings {
  const cin = field(form, 'cin', 21).toUpperCase();
  const pan = field(form, 'pan', 10).toUpperCase();
  if (cin && !/^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(cin))
    throw new Error('Enter the 21-character CIN from the company registration.');
  if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) throw new Error('Enter the 10-character PAN as registered.');

  const dispatch_lines = field(form, 'dispatch_lines', 640, true).split('\n').map((line) => line.trim()).filter(Boolean);
  if (dispatch_lines.length > 5 || dispatch_lines.some((line) => line.length > 120))
    throw new Error('Use up to five dispatch address lines of 120 characters each.');

  const bank = {
    bank_name: field(form, 'bank_name', 100),
    account_name: field(form, 'account_name', 120),
    account_number: field(form, 'account_number', 40),
    branch: field(form, 'branch', 100),
    ifsc: field(form, 'ifsc', 11).toUpperCase(),
    swift_code: field(form, 'swift_code', 11).toUpperCase(),
    iban: field(form, 'iban', 34).replace(/ /g, '').toUpperCase(),
    sort_code: field(form, 'sort_code', 8),
    currency: field(form, 'currency', 3).toUpperCase(),
  };
  if (Object.values(bank).some((value) => value) && form.get('bank_publication_confirmed') !== 'on')
    throw new Error('Confirm that the saved payment information is authorized for customer quotations.');
  const hasBankDetails = [bank.bank_name, bank.account_name, bank.account_number, bank.branch, bank.ifsc,
    bank.swift_code, bank.iban, bank.sort_code, bank.currency].some(Boolean);
  if (hasBankDetails && (!bank.bank_name || !bank.account_name || !(bank.account_number || bank.iban) || !bank.currency))
    throw new Error('Bank instructions need the bank name, beneficiary, account number or IBAN, and currency.');
  if ((bank.account_number && !/^[A-Za-z0-9 -]+$/.test(bank.account_number)) ||
      (bank.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifsc)) ||
      (bank.swift_code && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bank.swift_code)) ||
      (bank.iban && !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(bank.iban)) ||
      (bank.sort_code && !/^\d{2}-?\d{2}-?\d{2}$/.test(bank.sort_code)) ||
      (bank.currency && !/^[A-Z]{3}$/.test(bank.currency)))
    throw new Error('Check the format of the account number, IFSC, SWIFT, IBAN, sort code and currency.');
  return { legal: { cin, pan }, dispatch_lines, bank, footer: field(form, 'footer', 225, true) };
}

export async function saveStarkQuoteSettings(_previous: Result, form: FormData): Promise<Result> {
  const context = await requireAdminWorkspace();
  if (!(await supportedContext(context)) || !context.user) return { status: 'error', message: 'Stark owner, admin, or verified support access required.' };
  const table = settingsTable();
  if (!table) return { status: 'error', message: 'Quotation settings are unavailable.' };
  let config: StarkQuoteSettings;
  let revision: string;
  try {
    config = parseConfig(form);
    revision = field(form, 'revision', 40);
    if (revision && !Number.isFinite(Date.parse(revision))) return { status: 'error', message: 'Reload the settings before saving.' };
    const file = form.get('payment_qr_file');
    const replacing = file && typeof file !== 'string' && file.size > 0 ? file : null;
    const removing = form.get('remove_payment_qr') === 'on';
    if (replacing && removing) throw new Error('Choose either a replacement QR or remove the existing QR.');
    if (replacing) {
      if (config.bank.currency !== 'INR' || form.get('payment_qr_confirmed') !== 'on')
        throw new Error('Use an INR account and confirm you verified the bank-issued payment QR.');
      if (replacing.type !== 'image/png' || replacing.size > MAX_STARK_PAYMENT_QR_BYTES)
        throw new Error('Use a square payment QR PNG under 160 KB.');
      const image = Buffer.from(await replacing.arrayBuffer());
      if (!starkPaymentQrPng(image)) throw new Error('Use a readable square payment QR PNG between 128 and 1024 pixels.');
      config.payment_qr_png = image.toString('base64');
    } else if (revision && !removing) {
      const current = await table.select('config,updated_at').eq('organization_id', STARK_PACKMATE_ID).maybeSingle();
      if (current.error || current.data?.updated_at !== revision) throw new Error('Another admin changed these settings. Reload before saving again.');
      const old = current.data.config;
      if (old.payment_qr_png) {
        if ((Object.keys(config.bank) as BankKey[]).some(key => config.bank[key] !== old.bank?.[key]))
          throw new Error('Replace or remove the payment QR before changing its bank instructions.');
        config.payment_qr_png = old.payment_qr_png;
      }
    }
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : 'Check the quotation settings.' };
  }
  const row = { config, updated_at: new Date().toISOString(), updated_by: context.user.id };
  const result = revision
    ? await table.update(row).eq('organization_id', STARK_PACKMATE_ID).eq('updated_at', revision)
      .select('updated_at').maybeSingle()
    : await table.insert({ organization_id: STARK_PACKMATE_ID, ...row }).select('updated_at').maybeSingle();
  if (result.error?.code === '23505' || (!result.error && !result.data))
    return { status: 'error', message: 'Another admin changed these settings. Reload before saving again.' };
  if (result.error || !result.data)
    return { status: 'error', message: 'Quotation settings could not be saved.' };

  await writeAuditLog({
    organizationId: STARK_PACKMATE_ID, actorUserId: context.user.id, action: 'organization_profile_updated',
    entityType: 'organization', entityId: STARK_PACKMATE_ID, payload: { source: 'stark_quote_document_settings' },
  });
  revalidatePath('/admin/organization');
  return { status: 'saved', message: 'Quotation settings saved.', revision: result.data.updated_at };
}
