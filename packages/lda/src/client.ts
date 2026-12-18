import { getJson, TokenBucket } from '@afi/shared';

/** Lobbying Disclosure Act API (lda.senate.gov was retired on 2026-07-31). */
export const LDA_BASE_URL = 'https://lda.gov/api/v1/';
/** The API's maximum page size. */
export const LDA_PAGE_SIZE = 25;

export type LdaPage<T> = { count: number; next: string | null; results: T[] };

export type LdaFiling = {
  filing_uuid: string;
  filing_type: string | null;
  filing_year: number;
  filing_period: string | null;
  filing_document_url: string | null;
  dt_posted: string | null;
  registrant: { id: number; name: string } | null;
  client: { id: number; name: string } | null;
  lobbying_activities: { general_issue_code: string | null; description: string | null }[] | null;
};

export type LdaContributionReport = {
  filing_uuid: string;
  filing_type: string | null;
  filing_year: number | null;
  filing_period: string | null;
  filing_document_url: string | null;
  dt_posted: string | null;
  registrant: { id: number; name: string } | null;
  lobbyist: { id: number } | null;
  contribution_items:
    | {
        contribution_type: string | null;
        contributor_name: string | null;
        payee_name: string | null;
        honoree_name: string | null;
        amount: string | number | null;
        date: string | null;
      }[]
    | null;
};

export type LdaKind = 'filings' | 'contributions';

export type LdaSource = {
  /** One page of reports posted on or after `postedAfter` (yyyy-mm-dd), oldest first. */
  page(kind: 'filings', postedAfter: string, page: number): Promise<LdaPage<LdaFiling>>;
  page(kind: 'contributions', postedAfter: string, page: number): Promise<LdaPage<LdaContributionReport>>;
};

export type LdaClientOptions = {
  /** Without a key the API allows 15 requests a minute; with one, 120. */
  apiKey?: string | null;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Defaults to 100 a minute with a key (limit 120) and 12 without (limit 15). */
  perMinute?: number;
};

export class LdaClient implements LdaSource {
  readonly #base: URL;
  readonly #headers: Record<string, string>;
  readonly #fetch: typeof fetch;
  readonly bucket: TokenBucket;

  constructor({ apiKey, baseUrl = LDA_BASE_URL, fetch: fetchImpl = globalThis.fetch, perMinute }: LdaClientOptions = {}) {
    this.#base = new URL(baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
    this.#headers = apiKey ? { authorization: `Token ${apiKey}` } : {};
    this.#fetch = fetchImpl;
    this.bucket = new TokenBucket({ perMinute: perMinute ?? (apiKey ? 100 : 12) });
  }

  get authenticated() {
    return 'authorization' in this.#headers;
  }

  page(kind: 'filings', postedAfter: string, page: number): Promise<LdaPage<LdaFiling>>;
  page(kind: 'contributions', postedAfter: string, page: number): Promise<LdaPage<LdaContributionReport>>;
  async page(kind: LdaKind, postedAfter: string, page: number): Promise<LdaPage<any>> {
    const url = new URL(`${kind}/`, this.#base);
    url.searchParams.set('filing_dt_posted_after', postedAfter);
    url.searchParams.set('ordering', 'dt_posted');
    url.searchParams.set('page_size', String(LDA_PAGE_SIZE));
    url.searchParams.set('page', String(page));
    const label = `${url.pathname}?${url.searchParams}`;
    return getJson(url, { fetch: this.#fetch, headers: this.#headers, bucket: this.bucket, label });
  }
}

/** unitedstates/congress-legislators, CC0 (https://github.com/unitedstates/congress-legislators). */
export const LEGISLATORS_CURRENT_URL = 'https://unitedstates.github.io/congress-legislators/legislators-current.json';

export type CurrentLegislator = {
  id: { bioguide: string; fec?: string[] };
  name: { first?: string; last?: string; nickname?: string; official_full?: string };
};

export async function fetchCurrentLegislators(fetchImpl: typeof fetch = globalThis.fetch): Promise<CurrentLegislator[]> {
  return getJson(LEGISLATORS_CURRENT_URL, { fetch: fetchImpl, label: 'legislators-current.json', timeoutMs: 60_000 });
}

export type FecCommittee = {
  committee_id: string;
  name: string;
  designation: string | null;
  candidate_ids?: string[] | null;
  sponsor_candidate_ids?: string[] | null;
};

export type FecSource = {
  /** Principal/authorized committees (`candidate_id`) or leadership PACs (`sponsor_candidate_id`) of the candidates. */
  committees(filter: 'candidate_id' | 'sponsor_candidate_id', candidateIds: string[]): Promise<FecCommittee[]>;
};

/** OpenFEC (`api.open.fec.gov`), authenticated with an api.data.gov key (the Congress.gov key works). */
export class FecClient implements FecSource {
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;
  readonly #bucket: TokenBucket;

  constructor({ apiKey, fetch: fetchImpl = globalThis.fetch, perMinute = 15 }: { apiKey: string; fetch?: typeof fetch; perMinute?: number }) {
    if (!apiKey) throw new Error('FecClient requires an apiKey');
    this.#apiKey = apiKey;
    this.#fetch = fetchImpl;
    this.#bucket = new TokenBucket({ perMinute });
  }

  async committees(filter: 'candidate_id' | 'sponsor_candidate_id', candidateIds: string[]): Promise<FecCommittee[]> {
    const out: FecCommittee[] = [];
    for (let page = 1; page <= 20; page++) {
      const url = new URL('https://api.open.fec.gov/v1/committees/');
      for (const id of candidateIds) url.searchParams.append(filter, id);
      if (filter === 'candidate_id') for (const d of ['P', 'A']) url.searchParams.append('designation', d);
      url.searchParams.set('per_page', '100');
      url.searchParams.set('page', String(page));
      url.searchParams.set('api_key', this.#apiKey);
      const body = await getJson(url, { fetch: this.#fetch, bucket: this.#bucket, label: `/v1/committees/ ${filter} page ${page}` });
      out.push(...(body?.results ?? []));
      if (page >= (body?.pagination?.pages ?? 1)) break;
    }
    return out;
  }
}
