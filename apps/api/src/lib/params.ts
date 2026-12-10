import { badRequest } from './http-errors.ts';

const BIOGUIDE_ID = /^[A-Z]\d{6}$/;

export function bioguideIdParam(raw: string): string {
  const id = raw.toUpperCase();
  if (!BIOGUIDE_ID.test(id)) throw badRequest('Invalid bioguide ID');
  return id;
}
