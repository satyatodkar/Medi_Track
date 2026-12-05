import { z } from 'zod';

export const SAFE_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
export const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DAY_YYYYMMDD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const PHONE_INPUT_REGEX = /^[0-9+\-\s()]{8,20}$/;

export const ALLOWED_PRESCRIPTION_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
] as const;

export const MAX_PRESCRIPTION_BYTES = 10 * 1024 * 1024;
export const MAX_QUANTITY = 10_000;
export const MAX_UNITS_PER_DOSE = 100;

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function isValidCalendarDay(day: string): boolean {
  if (!DAY_YYYYMMDD_REGEX.test(day)) return false;
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeIndianOrIntlPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1).length === 10 ? `91${digits.slice(1)}` : '';
  }
  if (digits.length === 10) return `91${digits}`;
  if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('00')) return digits;
  return '';
}

export const safeIdSchema = z.string().regex(SAFE_ID_REGEX, 'Invalid identifier format.');

export const daySchema = z
  .string()
  .refine(isValidCalendarDay, 'Date must be a valid YYYY-MM-DD calendar date.');

export const timeSchema = z.string().regex(TIME_HHMM_REGEX, 'Time must be HH:MM (24-hour).');

export const phoneSchema = z
  .string()
  .trim()
  .regex(PHONE_INPUT_REGEX, 'Phone number must be 8-20 valid characters.')
  .refine(val => normalizeIndianOrIntlPhone(val).length > 0, 'Phone number is invalid.');

export const optionalPhoneSchema = z
  .string()
  .trim()
  .max(20)
  .refine(val => val === '' || (PHONE_INPUT_REGEX.test(val) && normalizeIndianOrIntlPhone(val).length > 0), 'Phone number is invalid.');

export const timezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine(isValidTimezone, 'Invalid IANA timezone.');

export const userSettingsSchema = z
  .object({
    theme: z.enum(['system', 'light', 'dark']).default('system'),
    textSize: z.enum(['normal', 'large', 'xlarge']).default('normal'),
    sound: z.enum(['voice', 'chime', 'alert', 'default']).default('voice')
  })
  .strict();

export const upsertUserSchema = z
  .object({
    timezone: timezoneSchema.optional(),
    settings: userSettingsSchema.partial().optional()
  })
  .strict();

export const patientCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    age: z.number().int().min(1).max(120),
    phone: phoneSchema,
    emergencyName: z.string().trim().max(80).default(''),
    emergencyPhone: optionalPhoneSchema.default('')
  })
  .strict();

export const patientUpdateSchema = patientCreateSchema
  .partial()
  .strict()
  .refine(data => Object.keys(data).length > 0, 'At least one field must be provided.');

const quantitySchema = z
  .number()
  .finite()
  .min(0)
  .max(MAX_QUANTITY)
  .refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Quantity supports up to 2 decimal places.');

const doseAmountSchema = z
  .number()
  .finite()
  .gt(0)
  .max(MAX_UNITS_PER_DOSE)
  .refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Units per dose supports up to 2 decimal places.');

const timesArraySchema = z
  .array(timeSchema)
  .min(1)
  .max(6)
  .refine(times => new Set(times).size === times.length, 'Duplicate reminder times are not allowed.')
  .transform(times => [...times].sort());

const instructionsSchema = z.enum(['', 'before', 'after', 'with', 'empty', 'bedtime']).default('');

export const medicineCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    remaining: quantitySchema,
    unitsPerDose: doseAmountSchema,
    start: daySchema,
    expiry: daySchema,
    times: timesArraySchema,
    instructions: instructionsSchema,
    doctor: z.string().trim().max(100).default(''),
    prescription: z.string().trim().max(500).default('')
  })
  .strict()
  .refine(data => data.expiry >= data.start, {
    message: 'Expiry date cannot be before starting date.',
    path: ['expiry']
  });

export const medicineUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    remaining: quantitySchema.optional(),
    unitsPerDose: doseAmountSchema.optional(),
    start: daySchema.optional(),
    expiry: daySchema.optional(),
    times: timesArraySchema.optional(),
    instructions: z.enum(['', 'before', 'after', 'with', 'empty', 'bedtime']).optional(),
    doctor: z.string().trim().max(100).optional(),
    prescription: z.string().trim().max(500).optional()
  })
  .strict()
  .refine(data => Object.keys(data).length > 0, 'At least one field must be provided.');

export const recordDoseSchema = z
  .object({
    medicineId: safeIdSchema,
    scheduledDay: daySchema,
    slot: timeSchema,
    source: z.enum(['app', 'notification']).default('app')
  })
  .strict();

export const refillMedicineSchema = z
  .object({
    units: z
      .number()
      .finite()
      .gt(0)
      .max(MAX_QUANTITY)
      .refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Refill units support up to 2 decimal places.'),
    expiry: daySchema.optional()
  })
  .strict();

export const listDosesQuerySchema = z
  .object({
    medicineId: safeIdSchema.optional(),
    fromDay: daySchema.optional(),
    toDay: daySchema.optional(),
    limit: z.coerce.number().int().min(1).max(300).default(100)
  })
  .strict();

export const prescriptionCreateSchema = z
  .object({
    medicineId: safeIdSchema,
    name: z.string().trim().min(1).max(200),
    contentType: z.enum(ALLOWED_PRESCRIPTION_MIME_TYPES),
    sizeBytes: z.number().int().min(1).max(MAX_PRESCRIPTION_BYTES)
  })
  .strict();

export const patientParamsSchema = z.object({ patientId: safeIdSchema }).strict();
export const medicineParamsSchema = z.object({ patientId: safeIdSchema, medicineId: safeIdSchema }).strict();
export const doseParamsSchema = z.object({ patientId: safeIdSchema, doseId: safeIdSchema }).strict();
export const prescriptionParamsSchema = z.object({ patientId: safeIdSchema, fileId: safeIdSchema }).strict();
