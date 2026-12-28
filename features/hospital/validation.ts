// Form helpers for the hospital screens.
import { z } from "zod";
import { zonedTimeToUtc } from "@/lib/time";

/** "2026-12-17T10:30" from a datetime-local input. */
export const localDateTime = (label = "Date and time") =>
  z.string({ message: `Enter the ${label.toLowerCase()}` }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, `Enter the ${label.toLowerCase()}`);
export const optionalLocalDateTime = z
  .union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, "Enter a valid date and time")])
  .optional()
  .transform((v) => (v ? v : null));

/** The clinic's wall-clock time to an instant. */
export function atClinicTime(value: string, timeZone: string): Date {
  const [date, time] = value.split("T");
  return zonedTimeToUtc(date, time.slice(0, 5), timeZone);
}

/** Not more than a minute in the future. */
export function notFuture(at: Date, label = "The time", now = new Date()): string | null {
  return at.getTime() > now.getTime() + 60_000 ? `${label} cannot be in the future.` : null;
}

export const optionalNum = (min: number, max: number) =>
  z
    .union([z.literal(""), z.coerce.number().min(min).max(max)])
    .optional()
    .transform((v) => (v === "" || v === undefined ? null : v));

/** Vital-sign fields shared by triage and the vitals form. */
export const vitalsFields = {
  temperature: optionalNum(0, 100000),
  pulse: optionalNum(0, 100000),
  systolic: optionalNum(0, 100000),
  diastolic: optionalNum(0, 100000),
  respiratoryRate: optionalNum(0, 100000),
  spo2: optionalNum(0, 100000),
  bloodSugar: optionalNum(0, 100000),
  weight: optionalNum(0, 100000),
};

