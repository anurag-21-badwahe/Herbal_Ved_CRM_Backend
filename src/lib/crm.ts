import type { AuthenticatedUser } from "../modules/auth/auth.types.js";
import type { Request } from "express";
import { z } from "zod";

export function parsePagination(pageValue: unknown, limitValue: unknown) {
  const pageNumber = Number(pageValue);
  const limitNumber = Number(limitValue);
  const page = Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : 1;
  const limit = Number.isInteger(limitNumber) && limitNumber > 0 ? Math.min(limitNumber, 100) : 20;
  return { page, limit, skip: (page - 1) * limit };
}

export function parseDateRange(fromValue: unknown, toValue: unknown) {
  const validDate = (value: unknown): Date | undefined => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return undefined;
    return date.toISOString().slice(0, 10) === value ? date : undefined;
  };

  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const from = fromValue === undefined
    ? new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), 1))
    : validDate(fromValue);
  const to = toValue === undefined ? todayUtc : validDate(toValue);

  if (!from || !to || from > to) {
    throw Object.assign(new Error("Use valid YYYY-MM-DD dates with from on or before to"), { statusCode: 400 });
  }

  return { from, toExclusive: new Date(to.getTime() + 24 * 60 * 60 * 1000) };
}

export function canReadAll(auth: AuthenticatedUser, permission: string): boolean {
  return auth.permissions.includes(permission);
}

export function getPathParam(req: Request, key: string): string {
  const value = req.params[key];
  const parsed = z.string().uuid().safeParse(value);
  if (!parsed.success) {
    throw Object.assign(new Error(`Invalid ${key} path parameter`), { statusCode: 400 });
  }
  return parsed.data;
}
