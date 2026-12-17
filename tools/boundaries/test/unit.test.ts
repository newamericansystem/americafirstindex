import { describe, expect, it } from 'vitest';
import { HOUSE_SEATS } from '@afi/shared';
import type { Layer, SourceFile } from '../src/manifest.ts';
import { sourceFiles, validateManifest, type Manifest } from '../src/manifest.ts';
import { normalizeFeature } from '../src/normalize.ts';
import { sridFromGeojsonHead, sridFromPrj } from '../src/read.ts';
import { sameDistrict } from '../src/verify.ts';

const NAD83 =
  'GEOGCS["GCS_North_American_1983",DATUM["D_North_American_1983",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const TEXAS_LCC =
  'PROJCS["NAD_1983_Lambert_Conformal_Conic",' + NAD83 + ',PROJECTION["Lambert_Conformal_Conic"],PARAMETER["False_Easting",1000000.0],UNIT["Meter",1.0]]';
const WITH_AUTHORITY = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84"],PROJECTION["Mercator_1SP"],AUTHORITY["EPSG","3857"]]';

describe('coordinate systems', () => {
  it('reads shapefile .prj files', () => {
    expect(sridFromPrj(NAD83)).toBe(4326);
    expect(sridFromPrj('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]')).toBe(4326);
    expect(sridFromPrj(WITH_AUTHORITY)).toBe(3857);
    expect(sridFromPrj(TEXAS_LCC)).toBeNull();
  });

  it('reads GeoJSON crs members', () => {
    expect(sridFromGeojsonHead('{"type":"FeatureCollection","features":[')).toBe(4326);
    expect(sridFromGeojsonHead('{"crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:OGC:1.3:CRS84"}}')).toBe(4326);
    expect(sridFromGeojsonHead('{"crs":{"type":"name","properties":{"name":"urn:ogc:def:crs:EPSG::3857"}}')).toBe(3857);
    expect(() => sridFromGeojsonHead('{"crs":{"type":"name","properties":{"name":"local"}}')).toThrow(/Unsupported/);
  });
});

const layer = (over: Partial<Layer>): Layer => ({ id: 'l', type: 'cd', vintage: 'v', license: 'pd', fields: {}, ...over });
const file = (l: Layer, state: string | null = null): SourceFile => ({ layer: l, url: 'http://x/f.zip', fileName: 'f.zip', state });

describe('normalizeFeature', () => {
  it('names congressional districts and maps at-large codes to 1', () => {
    const cd = layer({ type: 'cd', fields: { code: 'CD120FP', name: null } });
    expect(normalizeFeature(file(cd, 'TX'), { CD120FP: '23' }, HOUSE_SEATS)).toEqual({
      type: 'cd',
      state: 'TX',
      key: 'TX-23',
      code: '23',
      name: "Texas's 23rd Congressional District",
      county: null,
    });
    expect(normalizeFeature(file(cd, 'WY'), { CD120FP: '00' }, HOUSE_SEATS)).toMatchObject({
      key: 'WY-1',
      name: "Wyoming's At-Large Congressional District",
    });
    expect(normalizeFeature(file(cd, 'TX'), { CD120FP: 'ZZ' }, HOUSE_SEATS)).toBeNull();
  });

  it("stores Nebraska's legislature as sldu", () => {
    const sldl = layer({ type: 'sldl', fields: { code: 'SLDLST' } });
    expect(normalizeFeature(file(sldl, 'NE'), { SLDLST: '012' }, HOUSE_SEATS)).toMatchObject({ type: 'sldu', key: 'NE-U-12' });
  });

  it('reads national files by state field and skips territories', () => {
    const county = layer({ type: 'county', fields: { state: 'STATEFP', code: 'GEOID', name: 'NAMELSAD' } });
    expect(normalizeFeature(file(county), { STATEFP: '48', GEOID: '48453', NAMELSAD: 'Travis County' }, HOUSE_SEATS)).toMatchObject({
      key: '48453',
      state: 'TX',
      name: 'Travis County',
    });
    expect(normalizeFeature(file(county), { STATEFP: '72', GEOID: '72001' }, HOUSE_SEATS)).toBeNull();
  });

  it('splits VTD GEOIDs, joins composite codes, and defers unknown counties', () => {
    const dra = layer({ type: 'vtd', fields: { geoid: 'id', name: 'name' } });
    expect(normalizeFeature(file(dra, 'TX'), { id: '48453000101', name: '101' }, HOUSE_SEATS)).toMatchObject({
      key: 'TX-V-48453-101',
      county: '48453',
      name: 'Precinct 101',
    });
    const wards = layer({ type: 'vtd', fields: { code: ['WARD', 'PCT'], name: null } });
    expect(normalizeFeature(file(wards, 'MA'), { WARD: '3', PCT: 'b' }, HOUSE_SEATS)).toMatchObject({ key: null, code: '3-B', county: null });
    const named = layer({ type: 'vtd', fields: { code: 'NAME', name: 'NAME' } });
    expect(normalizeFeature(file(named, 'DC'), { NAME: 'Precinct 16' }, HOUSE_SEATS)).toMatchObject({ name: 'Precinct 16' });
  });
});

describe('manifest', () => {
  const manifest = (layers: Layer[]): Manifest => ({ layers, checksums: {}, zcta: { id: 'z', url: 'http://x/z.zip', vintage: '', fields: { zip: 'Z' } } });

  it('expands per-state patterns, honoring exceptStates and the states filter', () => {
    const m = manifest([layer({ type: 'cd', urlPattern: 'http://x/tl_{FIPS}_{st}.zip', states: ['TX', 'WY', 'DC'], exceptStates: ['DC'] })]);
    expect(sourceFiles(m, 'cd').map((f) => f.fileName)).toEqual(['tl_48_tx.zip', 'tl_56_wy.zip']);
    expect(sourceFiles(m, 'cd', ['WY']).map((f) => f.state)).toEqual(['WY']);
  });

  it('rejects a state covered twice and duplicate file names', () => {
    const v07 = layer({ id: 'a', type: 'vtd', urlPattern: 'http://x/{ST}.zip', states: ['TX', 'WY'] });
    const tx = layer({ id: 'b', type: 'vtd', url: 'http://y/tx.zip', state: 'TX' });
    expect(() => validateManifest(manifest([v07, tx]))).toThrow(/TX vtd is in both a and b/);
    const hubA = layer({ id: 'c', type: 'vtd', url: 'http://hub/items/1/shapefile', state: 'TX' });
    const hubB = layer({ id: 'd', type: 'vtd', url: 'http://hub/items/2/shapefile', state: 'WY' });
    expect(() => validateManifest(manifest([hubA, hubB]))).toThrow(/File name shapefile/);
  });
});

describe('Open States district matching', () => {
  it('matches numeric and named districts', () => {
    expect(sameDistrict('9', { code: '009', name: 'State House District 9' })).toBe(true);
    expect(sameDistrict('Strafford 9', { code: '809', name: 'State House District Strafford 09' })).toBe(true);
    expect(sameDistrict('10', { code: '9', name: 'State House District 9' })).toBe(false);
  });

  it('ignores the chamber words TIGER appends to named districts', () => {
    expect(sameDistrict('8th Suffolk', { code: '130', name: '8th Suffolk District' })).toBe(true);
    expect(sameDistrict('Hampden', { code: 'D03', name: 'Hampden District' })).toBe(true);
    expect(sameDistrict('Washington', { code: 'WAS', name: 'Washington Senatorial District' })).toBe(true);
    expect(sameDistrict('Washington-4', { code: 'WA4', name: 'Washington-4 State House District' })).toBe(true);
    expect(sameDistrict('Washington-5', { code: 'WA4', name: 'Washington-4 State House District' })).toBe(false);
    expect(sameDistrict('9th Suffolk', { code: '130', name: '8th Suffolk District' })).toBe(false);
  });

  it("treats Idaho's A/B seats as one district, but not lettered districts", () => {
    expect(sameDistrict('19A', { code: '19', name: 'State House District 19' })).toBe(true);
    expect(sameDistrict('19B', { code: '19', name: 'State House District 19' })).toBe(true);
    expect(sameDistrict('18A', { code: '19', name: 'State House District 19' })).toBe(false);
    expect(sameDistrict('1B', { code: '01A', name: 'State House District 1A' })).toBe(false);
  });
});
