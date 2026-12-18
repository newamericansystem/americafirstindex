import { STATE_NAMES, federalBillId, federalBillIdentifier, toMapDistKey } from '@afi/shared';

export type Chamber = 'house' | 'senate';

/** Fields available from the member list endpoint. */
export type NormalizedMember = {
  bioguideId: string;
  fullName: string;
  party: string | null;
  state: string;
  district: number | null;
  distKey: string | null;
  chamber: Chamber;
  imageUrl: string | null;
  termStartYear: number | null;
  congressGovUrl: string;
};

/** List fields plus what only the member detail endpoint returns. */
export type NormalizedMemberDetail = NormalizedMember & {
  firstName: string | null;
  lastName: string | null;
  officialUrl: string | null;
  phone: string | null;
  officeAddress: string | null;
  isCurrent: boolean;
};

export type NormalizedBill = {
  congress: number;
  billType: string;
  billNumber: string;
  title: string;
  introducedDate: string | null;
  latestActionText: string | null;
  latestActionDate: string | null;
  url: string | null;
};

/** Non-state jurisdictions with a House delegate. They are stored but never get a map district key. */
export const DELEGATE_JURISDICTIONS: Readonly<Record<string, string>> = {
  DC: 'District of Columbia',
  PR: 'Puerto Rico',
  GU: 'Guam',
  VI: 'Virgin Islands',
  AS: 'American Samoa',
  MP: 'Northern Mariana Islands',
};

const USPS_BY_NAME: Record<string, string> = Object.fromEntries(
  Object.entries({ ...STATE_NAMES, ...DELEGATE_JURISDICTIONS }).map(([usps, name]) => [name.toLowerCase(), usps]),
);

/** "Texas" or "TX" → "TX"; null if unknown. */
export function toUsps(state: string | null | undefined): string | null {
  if (!state) return null;
  const s = state.trim();
  if (/^[A-Za-z]{2}$/.test(s)) {
    const usps = s.toUpperCase();
    return usps in STATE_NAMES || usps in DELEGATE_JURISDICTIONS ? usps : null;
  }
  return USPS_BY_NAME[s.toLowerCase()] ?? null;
}

/** "Last, First M." → "First M. Last"; "King, Angus S., Jr." → "Angus S. King Jr." */
export function parseName(raw: string | null | undefined): string {
  if (!raw) return '';
  const [last = '', first = '', ...suffixes] = raw.split(',').map((p) => p.trim());
  return [first, last, ...suffixes].filter(Boolean).join(' ');
}

function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function congressGovMemberUrl(bioguideId: string, fullName: string): string {
  return `https://www.congress.gov/member/${slug(fullName) || 'member'}/${bioguideId}`;
}

const BILL_TYPE_PATHS: Record<string, string> = {
  HR: 'house-bill',
  S: 'senate-bill',
  HRES: 'house-resolution',
  SRES: 'senate-resolution',
  HJRES: 'house-joint-resolution',
  SJRES: 'senate-joint-resolution',
  HCONRES: 'house-concurrent-resolution',
  SCONRES: 'senate-concurrent-resolution',
};

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** Public congress.gov page for a bill (the API's own `url` needs a key and returns JSON). */
export function congressGovBillUrl(congress: number, billType: string, billNumber: string): string | null {
  const path = BILL_TYPE_PATHS[billType.toUpperCase()];
  return path ? `https://www.congress.gov/bill/${ordinal(congress)}-congress/${path}/${billNumber}` : null;
}

type RawTerm = { chamber?: string; startYear?: number; endYear?: number; district?: number; stateCode?: string };

function latestTerm(terms: RawTerm[]): RawTerm | undefined {
  return terms.reduce<RawTerm | undefined>(
    (latest, t) => (!latest || (t.startYear ?? 0) >= (latest.startYear ?? 0) ? t : latest),
    undefined,
  );
}

function toChamber(raw: string | undefined): Chamber | null {
  if (raw === 'House of Representatives') return 'house';
  if (raw === 'Senate') return 'senate';
  return null;
}

function seat(chamber: Chamber, state: string, rawDistrict: unknown) {
  if (chamber === 'senate') return { district: null, distKey: null };
  const n = Number(rawDistrict);
  const district = Number.isInteger(n) && n > 0 ? n : 1; // 0 or missing = at-large
  const distKey = state in DELEGATE_JURISDICTIONS ? null : toMapDistKey(`${state}-${district}`);
  return { district, distKey };
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export class NormalizeError extends Error {
  constructor(message: string, readonly bioguideId?: string) {
    super(message);
    this.name = 'NormalizeError';
  }
}

/** One entry of `/member?currentMember=true` → row fields. Throws NormalizeError on unusable data. */
export function normalizeListMember(raw: any): NormalizedMember {
  const bioguideId = str(raw?.bioguideId);
  if (!bioguideId) throw new NormalizeError('member without bioguideId');
  const term = latestTerm(raw.terms?.item ?? []);
  const chamber = toChamber(term?.chamber);
  if (!chamber) throw new NormalizeError(`unknown chamber "${term?.chamber}"`, bioguideId);
  const state = toUsps(raw.state);
  if (!state) throw new NormalizeError(`unknown state "${raw.state}"`, bioguideId);
  const fullName = parseName(raw.name) || bioguideId;
  return {
    bioguideId,
    fullName,
    party: str(raw.partyName),
    state,
    ...seat(chamber, state, raw.district),
    chamber,
    imageUrl: str(raw.depiction?.imageUrl),
    termStartYear: term?.startYear ?? null,
    congressGovUrl: congressGovMemberUrl(bioguideId, fullName),
  };
}

function formatOfficeAddress(info: any): string | null {
  const street = str(info?.officeAddress);
  if (!street) return null;
  // Senate entries already include the city and ZIP; House entries carry them separately.
  if (/washington/i.test(street)) return street.replace(/\s{2,}/g, ', ');
  const zip = info?.zipCode != null ? ` ${info.zipCode}` : '';
  return `${street}, ${str(info?.city) ?? 'Washington'}, ${str(info?.district) ?? 'DC'}${zip}`;
}

/** `/member/{bioguideId}` → row fields, including contact details. */
export function normalizeMemberDetail(payload: any): NormalizedMemberDetail {
  const raw = payload?.member ?? payload;
  const bioguideId = str(raw?.bioguideId);
  if (!bioguideId) throw new NormalizeError('member without bioguideId');
  const terms: RawTerm[] = Array.isArray(raw.terms) ? raw.terms : (raw.terms?.item ?? []);
  const term = latestTerm(terms);
  const chamber = toChamber(term?.chamber);
  if (!chamber) throw new NormalizeError(`unknown chamber "${term?.chamber}"`, bioguideId);
  const state = toUsps(term?.stateCode) ?? toUsps(raw.state);
  if (!state) throw new NormalizeError(`unknown state "${raw.state}"`, bioguideId);
  const fullName =
    str(raw.directOrderName) ?? (parseName(raw.invertedOrderName ?? raw.name) || bioguideId);
  const party = str(raw.partyHistory?.at?.(-1)?.partyName) ?? str(raw.partyName);
  return {
    bioguideId,
    fullName,
    firstName: str(raw.firstName),
    lastName: str(raw.lastName),
    party,
    state,
    ...seat(chamber, state, term?.district ?? raw.district),
    chamber,
    imageUrl: str(raw.depiction?.imageUrl),
    termStartYear: term?.startYear ?? null,
    congressGovUrl: congressGovMemberUrl(bioguideId, fullName),
    officialUrl: str(raw.officialWebsiteUrl),
    phone: str(raw.addressInformation?.phoneNumber),
    officeAddress: formatOfficeAddress(raw.addressInformation),
    isCurrent: raw.currentMember === true,
  };
}

/** One entry of `/member/{id}/sponsored-legislation`; null for amendments (they have no bill number). */
export function normalizeBill(raw: any): NormalizedBill | null {
  const billType = str(raw?.type)?.toUpperCase();
  const billNumber = raw?.number != null ? String(raw.number) : null;
  const congress = Number(raw?.congress);
  if (!billType || !billNumber || !Number.isInteger(congress)) return null;
  return {
    congress,
    billType,
    billNumber,
    title: str(raw.title) ?? '(No title)',
    introducedDate: str(raw.introducedDate),
    latestActionText: str(raw.latestAction?.text),
    latestActionDate: str(raw.latestAction?.actionDate),
    url: congressGovBillUrl(congress, billType, billNumber),
  };
}

/** Columns of a `bills` row for a federal bill. */
export type FederalBillRow = {
  id: string;
  jurisdiction: 'us';
  session: string;
  identifier: string;
  title: string;
  subjects: string[] | null;
  introducedDate: string | null;
  latestActionText: string | null;
  latestActionDate: string | null;
  url: string | null;
  source: 'congress';
  sourceId: null;
};

export function toBillRow(b: NormalizedBill, subjects: string[] | null = null): FederalBillRow {
  return {
    id: federalBillId(b.congress, b.billType, b.billNumber),
    jurisdiction: 'us',
    session: String(b.congress),
    identifier: federalBillIdentifier(b.billType, b.billNumber),
    title: b.title,
    subjects,
    introducedDate: b.introducedDate,
    latestActionText: b.latestActionText,
    latestActionDate: b.latestActionDate,
    url: b.url,
    source: 'congress',
    sourceId: null,
  };
}

/** `/bill/{congress}/{type}/{number}` → a `bills` row plus its sponsors' bioguide IDs; null if unusable. */
export function normalizeBillDetail(raw: any): { row: FederalBillRow; sponsors: string[] } | null {
  const bill = normalizeBill(raw);
  if (!bill) return null;
  const policyArea = str(raw?.policyArea?.name);
  const sponsors = (Array.isArray(raw?.sponsors) ? raw.sponsors : [])
    .map((s: any) => str(s?.bioguideId))
    .filter((id: string | null): id is string => !!id);
  return { row: toBillRow(bill, policyArea ? [policyArea] : null), sponsors };
}
