import { readFileSync } from 'node:fs';

/** Responses captured from api.congress.gov (December 2026); they contain no secrets. */
export function fixture(name: string): any {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

export const listMember = (bioguideId: string) =>
  fixture('member-list').members.find((m: any) => m.bioguideId === bioguideId);
