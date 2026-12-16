import { char, index, numeric, pgEnum, pgTable, primaryKey, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const BOUNDARY_TYPES = ['state', 'cd', 'sldu', 'sldl', 'county', 'vtd'] as const;
export const boundaryType = pgEnum('boundary_type', BOUNDARY_TYPES);
export type BoundaryType = (typeof BOUNDARY_TYPES)[number];

/** Every boundary at every level. Geometry columns are added in custom SQL (Drizzle has no PostGIS types). */
export const boundaries = pgTable(
  'boundaries',
  {
    id: serial('id').primaryKey(),
    type: boundaryType('type').notNull(),
    state: char('state', { length: 2 }).notNull(),
    key: text('key').notNull(), // state "TX"; cd "TX-23"; sldu "TX-U-14"; sldl "TX-L-121"; county "48453"; vtd "TX-V-48453-101"
    code: text('code').notNull(), // raw district/county/precinct code ("23", "14", "48453", "101")
    name: text('name').notNull(),
    county: char('county', { length: 5 }), // county GEOID; vtd rows only
    source: text('source').notNull(), // manifest layer id, e.g. "tiger-sldu-2026"
    vintage: text('vintage').notNull(), // e.g. "2026 TIGER/Line"
    // geom geometry(MultiPolygon, 4326) NOT NULL
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('boundaries_type_key_uq').on(t.type, t.key),
    index('boundaries_type_state_idx').on(t.type, t.state),
  ],
);

/** ZCTA → boundary crosswalk by land-area share. Never holds precincts: a zip cannot resolve one. */
export const zipBoundaries = pgTable(
  'zip_boundaries',
  {
    zip: char('zip', { length: 5 }).notNull(),
    type: boundaryType('type').notNull(),
    boundaryKey: text('boundary_key').notNull(),
    share: numeric('share', { precision: 5, scale: 4 }).notNull(), // fraction of the ZCTA's area in this boundary
  },
  (t) => [primaryKey({ columns: [t.zip, t.type, t.boundaryKey] })],
);

export const zipCodes = pgTable('zip_codes', {
  zip: char('zip', { length: 5 }).primaryKey(),
  state: char('state', { length: 2 }).notNull(), // state containing most of the ZCTA
  // centroid geometry(Point, 4326) NOT NULL; geom geometry(MultiPolygon, 4326) NOT NULL (simplified)
});
