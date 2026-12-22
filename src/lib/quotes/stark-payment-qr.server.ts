import { parsePdfImage } from '../pdf/organization-logo';

export const MAX_STARK_PAYMENT_QR_BYTES = 160_000;

// Keep the original bank-issued QR. SETU must not infer a payment destination,
// fixed amount, or transaction credentials from the saved transfer details.
export function starkPaymentQrPng(bytes: Buffer) {
  if (bytes.length < 33 || bytes.length > MAX_STARK_PAYMENT_QR_BYTES ||
      bytes.subarray(0, 16).toString('hex') !== '89504e470d0a1a0a0000000d49484452') return null;
  const size = bytes.readUInt32BE(16);
  if (size < 128 || size > 1024 || size !== bytes.readUInt32BE(20)) return null;
  try {
    return parsePdfImage(bytes, 'image/png');
  } catch {
    return null;
  }
}

export function readStarkPaymentQr(data: unknown, currency: string) {
  if (currency !== 'INR' || typeof data !== 'string' || data.length > Math.ceil(MAX_STARK_PAYMENT_QR_BYTES / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null;
  return starkPaymentQrPng(Buffer.from(data, 'base64'));
}
