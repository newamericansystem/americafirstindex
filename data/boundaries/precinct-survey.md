# Statewide precinct boundary survey

Surveyed 2026-12-16. The baseline everywhere is the 2020 Census VTDs from dra2020/vtd_data (pinned commit in `sources.json`). A state is marked `load` only if a state body publishes a statewide, post-2020 file covering every county, with a direct download, under terms that allow public display and derived tiles. Download URLs were checked on 2026-12-16. ArcGIS Hub `api/download/v1` URLs redirect to a freshly generated zip, so load the Hub URL itself; its checksum changes whenever Hub regenerates the export (see the runbook).

32 states load a current file (AK, AR, CA, DC, DE, GA, HI, IA, ID, IN, KS, KY, LA, MA, MD, MI, MN, MT, NC, ND, NM, NY, OK, RI, SC, TX, UT, VA, VT, WA, WI, WV); the rest keep the 2020 baseline.

**Confirmed for prod (2026-12-16):** CA (no explicit license; "All Rights Reserved" footer), WV and OK (published by university centers working for the state), and every row marked "terms unstated" load as listed. NH was not confirmed and stays on the 2020 baseline: its only source is a live ArcGIS query, so a pinned checksum breaks whenever the state edits the layer.

| State | Source and URL | Vintage | Format | License / terms | Coverage | Decision | Notes |
|---|---|---|---|---|---|---|---|
| AK | Alaska Division of Elections, "2023 Final Proclamation Plan Precinct Shapefiles": https://www.elections.alaska.gov/doc/maps/AK_Election_Precincts_2023Final.zip (page: https://www.elections.alaska.gov/research/district-maps/) | Precincts adopted April 2024 under the May 2023 Final Proclamation; zip last modified 2026-08-06 | Shapefile (zip, ~10 MB) | Terms unstated (state government data, no restriction found) | Statewide (Alaska has no counties; covers all 40 House districts) | `load` | HEAD 200. Also mirrored as a DCCED REST layer (maps.commerce.alaska.gov … /Govt_House_and_Senate_Districts/MapServer/4). |
| AL | None found. Precinct maps are filed by counties with the Permanent Legislative Committee on Reapportionment (Ala. Code § 17-6-2), but no statewide GIS file is published. Statewide 2022/2024 shapes on the Redistricting Data Hub are compiled by RDH, not the state. | n/a | n/a | n/a | n/a | `2020 baseline` | The only GIS precinct layers found were county-hosted (e.g. a kcsgis.com county portal). |
| AR | Arkansas GIS Office (GeoStor), "Election Precincts (Polygon)", Secretary of State data: https://geostor-vectors.s3.amazonaws.com/Boundaries/SHP/ELECTION_PRECINCTS.zip (FGDB: https://geostor-vectors.s3.amazonaws.com/Boundaries/FGDB/ELECTION_PRECINCTS.gdb.zip; page: https://geodata.gis.arkansas.gov/datasets/AGIO::election-precincts-polygon) | Continuously maintained; S3 file last modified 2026-11-25 | Shapefile / FGDB | Metadata: "There are no access and use limitations for this item." | All 75 counties (2,928 polygons) | `load` | HEAD 200. REST: gis.arkansas.gov/arcgis/rest/services/FEATURESERVICES/Boundaries/FeatureServer/11 |
| AZ | None found at state level. The only statewide file from the Secretary of State is a 2018 TopoJSON on Kaggle (CC BY-NC-SA 4.0). The AZGeo "Vote Precincts" item is Navajo County only. | 2018 (SOS Kaggle) | TopoJSON | CC BY-NC-SA 4.0 (non-commercial) | Statewide but pre-2020 | `2020 baseline` | Current precincts are county-only (Maricopa, Pima, etc.). |
| CA | Statewide Database (UC Berkeley; the Legislature's official redistricting database), 2024 General Election statewide map precincts (MPREC): https://statewidedatabase.org/pub/data/G24/state/mprec_state_g24_v01_shp.zip (consolidated SRPREC: https://statewidedatabase.org/pub/data/G24/state/srprec_state_g24_v01_shp.zip; page: https://statewidedatabase.org/d20/g24_geo_conv.html) | Nov 2024 general (file dated 2025-11-19) | Shapefile (zip, ~465 MB MPREC / ~317 MB SRPREC) | SWDB says its data are "a public resource and available free of charge to anyone". There is no explicit data license, and the site footer reads "© UC Regents. All Rights Reserved". Flag: terms not explicit. | All 58 counties | `load` | HEAD 200. A June 2026 primary statewide file also exists (…/P26/state/mprec_state_p26_v01_shp.zip, modified 2026-12-01), but its page still shows "no data yet" for some files, so use G24 until P26 is complete. SWDB warns that G24 files contain processing "artifacts" pending an update. These are election-reporting precincts compiled from county data. Confirm terms with SWDB if they matter. |
| CO | None found. data.colorado.gov "Voting Districts" (j7he-57dr) is Esri's mirror of Census VTDs. Statewide 2024 shapes on RDH are compiled by RDH. | n/a | n/a | n/a | n/a | `2020 baseline` | The Secretary of State publishes results only, not boundaries. |
| CT | None found. The state publishes block-level redistricting data and district plans, but no precinct (voting district) GIS file. | n/a | n/a | n/a | n/a | `2020 baseline` | Precincts are set by towns. RDH 2024 shapes are RDH-compiled. |
| DC | DC GIS / Open Data DC, "Voting Precinct" (DC Board of Elections): https://opendata.dc.gov/api/download/v1/items/8d512fde2ba34212ad07e9579d55496f/shapefile?layers=0 (page: https://opendata.dc.gov/datasets/DCGIS::voting-precinct) | Delineated 2024; dataset modified 2026-06-24 | Shapefile / GeoJSON / KML / REST | CC BY 4.0 | Entire District | `load` | Download returns Voting_Precinct.zip (200). Since the Elections Modernization Amendment Act of 2022, DC voters can use any Vote Center, so the precinct no longer determines where you vote. Label it accordingly. |
| DE | Delaware FirstMap, "Delaware Political Boundaries" / Election Districts layer (BND_Election_Dist_2023, Department of Elections): https://de-firstmap-delaware.hub.arcgis.com/api/download/v1/items/f0e34ab7292c4454bdb5efa2598a0689/shapefile?layers=0 (REST: https://enterprise.firstmap.delaware.gov/arcgis/rest/services/Boundaries/DE_Political_Boundaries/FeatureServer/0) | 2023 (created Nov 2023, post-2022 redistricting) | Shapefile via Hub; GeoJSON / REST | FirstMap "as is" disclaimer, no use restriction stated (terms unstated beyond disclaimer) | Statewide, all 3 counties (531 election districts) | `load` | Download returns Election_Districts.zip (200). Delaware's "election districts" (RD-ED) are its precincts. |
| FL | None found. The Division of Elections publishes precinct results only. Statewide shapes exist only from VEST/UF (paid subscription, not a state source) and RDH. | n/a | n/a | n/a | n/a | `2020 baseline` | Precinct GIS is held by 67 county Supervisors of Elections. |
| GA | Georgia General Assembly, Legislative and Congressional Reapportionment Office, "gaprec_2024-website-shapefile": https://www.legis.ga.gov/api/document/docs/default-source/reapportionment-document-library/precincts/gaprec_2024-website-shapefile.zip?sfvrsn=7b38ca99_2 (page: https://www.legis.ga.gov/joint-office/reapportionment) | 2024 precincts (files dated March 2025) | Shapefile (zip, ~16.5 MB) | Terms unstated. The office says the shapefiles are "provided mainly for the use of local governments", with no restriction stated. | All 159 counties (2,724 precincts) | `load` | Server rejects HEAD (405); a range GET returned 200 application/x-zip-compressed. Caveat: a third party (districtry.com) found that 48 counties' 2026 ballots show precinct changes since this 2024 map, so refresh when the office posts a 2026 file. |
| HI | Hawaii Statewide GIS Program (Office of Planning and Sustainable Development), "Election Precincts", from the State Office of Elections: https://files.hawaii.gov/dbedt/op/gis/data/precincts.shp.zip (Hub: https://prod-histategis.opendata.arcgis.com/api/download/v1/items/37f83ac7f930421b97976956cccbd840/shapefile?layers=13) | May 2024 (2024 elections) | Shapefile (zip, ~2.3 MB); GeoJSON/KML via Hub | Terms unstated ("No License Provided" on opendata.hawaii.gov) | Statewide, all counties (250 precincts) | `load` | HEAD 200 on files.hawaii.gov. That file is in UTM NAD83 HARN, while Hub exports are WGS84. |
| IA | Iowa Geospatial Data Clearinghouse, "State of Iowa Precinct Boundaries" (Iowa Secretary of State + Iowa Legislative Services Agency): https://geodata-iowa.hub.arcgis.com/api/download/v1/items/d394edea208c4003ac1d6bd1ec78532f/shapefile?layers=0 (REST: https://services.arcgis.com/vPD5PVLI6sfkZ5E4/arcgis/rest/services/Iowa_Precincts/FeatureServer/0) | As of the 2022 reprecincting; data last edited 2024-02-02 | Shapefile via Hub / REST | Terms unstated (no license text on item) | All 99 counties (1,660 precincts) | `load` | Download returns Iowa_Precincts zip (200). Iowa reprecincts once per decade, so 2022 lines are largely current, but annexations since 2024 may not be reflected. Do not use LSA's AR/Precincts service (2016). The SOS also posts city and county precinct shapefiles at sos.iowa.gov/precinct-and-district-shapefiles. |
| ID | Idaho Secretary of State + Idaho ITS, "Idaho Voting Precincts Boundaries" (The Idaho Map open data): https://the-idaho-map-open-data-idaho.hub.arcgis.com/api/download/v1/items/0b4fbe4f3104487da8bc5087f9321705/shapefile?layers=0 | 2026 election cycle (updated 2026-05-29) | Shapefile via Hub / REST | "Maintained as a public service … in conformance with the Idaho Public Records Act". No-warranty disclaimer only, no use restriction. | All 44 counties | `load` | Download returns Idaho_Voting_Precincts.zip (200). Filter ACTIVE='Y' (all current rows are 'Y'). Use the public Hub item; the backing service name says "Master Data - DO NOT SHARE_view", but the item is public. |
| IL | None found. The State Board of Elections offers county PDF precinct maps (elections.il.gov/precinctmaps) and district shapefiles, but no statewide precinct GIS. | n/a | n/a | n/a | n/a | `2020 baseline` | RDH's 2024 file falls back to 2020 VTDs in 57 counties. |
| IN | IndianaMap / Indiana Geographic Information Office, "Voting District Boundaries 2026", from the Indiana General Assembly and Indiana Election Division: https://indianamap-inmap.hub.arcgis.com/api/download/v1/items/14c2a1ab175449678b2c3f7c9574b77a/shapefile?layers=0 (REST: https://gisdata.in.gov/server/rest/services/Hosted/Voting_District_Boundaries_2026/FeatureServer/0) | June 2026 (published 2026-09-11) | Shapefile via Hub / REST (GeoJSON, FGDB) | IGIO "AS IS" limitation of warranties and liability. No use restriction stated (terms unstated beyond disclaimer). | All 92 counties | `load` | Download returns Voting_District_Boundaries_2026.zip (200). Updated annually by the General Assembly. |
| KS | Kansas Legislative Research Department (KLRD) via Kansas DASC Geoportal, "Voting Districts": https://hub.kansasgis.org/api/download/v1/items/bbef57286a754359ace36374d34d6bce/shapefile?layers=0 (REST: https://services1.arcgis.com/q2CglofYX6ACNEeu/arcgis/rest/services/Voting_Districts/FeatureServer/0) | 2022 (post-redistricting precincts; data last edited Jan 2024) | Shapefile via Hub / REST | CC0 1.0 public domain | All 105 counties (4,749 polygons) | `load` | Download returns Voting_Districts.zip (200). Caveat: "KLRD does not maintain precincts during non-redistricting years", so county changes since 2022 are not reflected. It is still newer than the 2020 VTDs. |
| KY | Kentucky State Board of Elections + Division of Geographic Information, "Voting Precinct Boundaries in Kentucky": https://opengisdata.ky.gov/api/download/v1/items/1a5249ae49ef4d5b9b47a33bac769484/shapefile?layers=0 (REST: https://services3.arcgis.com/ghsX9CKghMvyYjBU/arcgis/rest/services/Ky_SBE_VTD_Boundaries_WM/FeatureServer) | Current through the Nov 3, 2026 general election (item modified 2026-11-03) | Shapefile via Hub / REST | CC0 1.0 (with a reference-only disclaimer: county records control) | All 120 counties (about 3,194 precincts) | `load` | Download returns a 302 redirect to the zip (OK). LRC's own GIS page only has district plans. |
| LA | Louisiana Legislature (House and Senate redistricting), "2026 Precinct Shapefiles (01-27-2026)": https://redist.legis.la.gov/2026_Files/Shapefiles/2026%20Precinct%20Shapefiles%20(01-27-2026).zip (page: https://redist.legis.la.gov/default_ShapeFiles2020) | Precinct changes through 2026-01-27 (file modified 2026-02-02) | Shapefile (zip, ~16 MB) | Terms unstated | All 64 parishes | `load` | HEAD 200. Based on the 2020 VTDs and updated with parish-submitted changes. Newer updates may appear on the same page. |
| MA | MassGIS (Executive Office of Technology Services and Security), "Wards and Precincts (2022)", from the Secretary of the Commonwealth: https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles/state/wardsprecincts2022_poly.zip (page: https://www.mass.gov/info-details/massgis-data-2022-wards-and-precincts) | Sept 2022 (LEDRC-approved post-2020 precincts); revised Nov 2023 | Shapefile (zip, ~6.4 MB) | Terms unstated (free MassGIS download, no restriction stated) | All 351 cities and towns | `load` | HEAD 200. Precincts are fixed for the decade, with minor fixes since. |
| MD | Maryland Department of Planning / MD iMAP, "Maryland Election Boundaries - Precincts 2026", collected by the State Board of Elections: https://data-maryland.opendata.arcgis.com/api/download/v1/items/445a5a28eb40488caa4b0d5ad9430705/shapefile?layers=0 (REST: https://mdgeodata.md.gov/imap/rest/services/Boundaries/MD_ElectionBoundaries/FeatureServer/2) | 2026 (last updated 2026-07-13) | Shapefile via Hub / REST | "The Data can be freely distributed as long as the metadata entry is not modified or deleted. Any data derived from the Data must acknowledge the State of Maryland in the metadata." | All 23 counties + Baltimore City | `load` | Download returns Maryland_Precincts_2026.zip (200). Attribution required. |
| ME | None found. Maine votes by municipality (towns and city wards). The Maine GeoLibrary publishes 2021 legislative and county-commissioner districts but no precinct or ward layer. | n/a | n/a | n/a | n/a | `2020 baseline` | Municipal boundaries from the GeoLibrary approximate most voting units, but they are not a precinct file. |
| MI | State of Michigan GIS Open Data, "2026 Voting Precincts" (Bureau of Elections): https://gis-michigan.opendata.arcgis.com/api/download/v1/items/c349bc2bb6c2468594d341a09f520ea8/shapefile?layers=0 (page: https://gis-michigan.opendata.arcgis.com/datasets/Michigan::2026-voting-precincts-1) | 2026 cycle (data updated 2026-09-29) | Shapefile via Hub / REST | "This dataset is a public record and … there are no restrictions on the use, reproduction, or distribution of this dataset." | All 83 counties (3,895 precincts) | `load` | Download returns Precincts_2026_FINAL.zip (200). BOE notes that most, but not all, jurisdictions validated their precincts. |
| MN | Office of the Minnesota Secretary of State (via MnGeo), "Voting Districts, Minnesota" (bdry_votingdistricts): https://operations.gis.data.mn.gov/api/publicdownload/download/936/bdry_votingdistricts.zip (GeoPackage: …/936/bdry_votingdistricts.gpkg) | Current through 2026-09-18 (metadata updated 2026-10-08) | Shapefile (zip); GeoPackage | Access constraints: None. Use constraint is an accuracy disclaimer only. | Statewide, all 87 counties ("Complete statewide as of September 18, 2026") | `load` | HEAD 200. LCC-GIS (gis.lcc.mn.gov) has older vintages, through 2024. |
| MO | None found. The Secretary of State sells precinct-level *results* only (no boundaries). MSDIS / Office of Administration publish only congressional and legislative districts (https://data-msdis.opendata.arcgis.com/, https://gis.dnr.mo.gov/host/rest/services/boundary/election_boundaries/MapServer). | n/a | n/a | n/a | n/a | `2020 baseline` | Statewide 2024 boundaries exist only as RDH/VEST compilations built from county files, not from a state publisher. |
| MS | MARIS (Mississippi Automated Resource Information System). Statewide file is "2020 Voting Precincts", which is the 2020 Census VTDs. "Updated Voting Precincts" (_Precincts_2023.zip) covers only 13 counties. Page: https://maris.mississippi.edu/HTML/DATA/data_Political/UpdatedVotingPrecincts.html | 2020 (statewide); 2023 (partial) | Shapefile | Unknown | Statewide only for the 2020 file; the 2023 update is partial | `2020 baseline` | No statewide post-2020 file. |
| MT | Montana State Library (MSDI Administrative Boundaries), "Montana Voting Precincts". https://ftpgeoinfo.msl.mt.gov/Data/Spatial/MSDI/AdministrativeBoundaries/MontanaVotingPrecincts_shp.zip (FGDB: `.../MontanaVotingPrecincts.zip`, metadata: `.../MontanaVotingPrecincts.xml`) | Published 2026-05-06 (file dated 2026-05-21). Reflects 2023 post-redistricting precinct updates (34 of 56 counties revised). | Shapefile (also FGDB, ArcGIS REST service) | Metadata: access constraints "None". Use constraint is a disclaimer only ("for informational purposes only... not suitable for legal, engineering, or surveying purposes"). No restriction on redistribution or display. | All 56 counties (checked via the REST layer) | `load` | Includes House/Senate district, polling place and SoS precinct ID fields. MSL also publishes "Precinct Splits" (June 2026) if you need sub-precinct ballot styles. |
| NC | NC State Board of Elections, statewide precinct shapefile `SBE_PRECINCTS_20260824.zip`. https://s3.amazonaws.com/dl.ncsbe.gov/ShapeFiles/Precinct/SBE_PRECINCTS_20260824.zip (index: https://www.ncsbe.gov/results-data) | 2026-08-24 (uploaded 2026-08-28) | Shapefile | **Terms unstated.** Public record published by a state agency; no restriction stated. | Statewide, all 100 counties | `load` | The NCSBE releases new versions several times a year, so check the bucket for newer files. VEST found 3 precincts missing and 1 obsolete precinct in the July 2024 release, so spot-check the current one. |
| ND | ND Secretary of State, "2026 North Dakota precinct GIS maps and Excel file". https://www.sos.nd.gov/sites/default/files/documents/elections/map-shape-files/voting-shape-files-2026.zip (also the NDGIS Hub "NDGISHUB Voter Precincts": https://services1.arcgis.com/GOcSXpzwBHyk2nog/arcgis/rest/services/NDGISHUB_Voter_Precincts/FeatureServer/0) | 2026 (FGDB dated Feb 2026; zip modified 2026-03-31; NDGIS layer edited 2026-05-05) | File geodatabase (zip, 1.8 MB) | State of ND disclaimer only (no warranty). No use restriction. | All 53 counties (912 precinct parts in the NDGIS layer) | `load` | Features are precinct parts or splits. Dissolve on county + precinct to get precincts. |
| NE | None found. The Secretary of State publishes only district shapefiles (Congress, Legislature, etc.) at https://sos.nebraska.gov/elections/district-subdivision-maps. NebraskaMap has no statewide precinct layer. | n/a | n/a | n/a | n/a | `2020 baseline` | Only county sources exist (for example, Douglas County Precincts_2024), and county-only sources don't qualify. |
| NH | NH GRANIT (UNH, state GIS clearinghouse), "New Hampshire Political Districts (Voting Wards) - 2022" (ward boundaries digitized by NH Office of Planning and Development). Shapefile: https://hub.arcgis.com/api/v3/datasets/3d1a8bdf3eaa49e09cf5d9da5b56bf9c_11/downloads/data?format=shp&spatialRefId=4326&where=1%3D1. GeoJSON: https://nhgeodata.unh.edu/hosting/rest/services/Hosted/APB_ElectoralDistricts/FeatureServer/11/query?where=1%3D1&outFields=*&f=geojson. Page: https://new-hampshire-geodata-portal-1-nhgranit.hub.arcgis.com/datasets/NHGRANIT::new-hampshire-political-districts-voting-wards-2022/about | 2022 wards (data updated 2025-05-13) | Shapefile / GeoJSON (ArcGIS export) | **Terms unstated.** The ArcGIS item says "No License Provided". It is public state clearinghouse data with no restriction stated. | All 10 counties; 327 units (whole towns, or wards in cities) | `2020 baseline` | In NH the voting unit is the town, or the ward in cities, so this layer is the precinct layer. Flag: terms unstated. Not confirmed for prod (2026-12-16): the GeoJSON is a live query whose checksum changes with every edit. Loader notes below are kept in case NH is revisited. |
| NJ | NJ Office of GIS / Division of Elections, "Election Districts for New Jersey" (https://njogis-newjersey.opendata.arcgis.com/datasets/mature-support-election-districts-for-new-jersey/about). | 2019–2020; marked "mature support, no longer updated" | Feature service | Unknown | Statewide but stale | `2020 baseline` | **Partly unresolved.** The Voting Precinct Transparency Act (N.J.S.A. 19:4-18) requires the Division of Elections to post statewide election-district shapefiles, and VEST 2024 cites the Division as its source. However, no public download link was found on nj.gov/state/elections. Ask the Division directly. |
| NM | NM Secretary of State election boundary project (built by UNM EDAC; distributed via the RGIS clearinghouse under "SOS Voting Districts"), "New Mexico Voting Precinct July 2026". https://gstore.edacnm.org/apps/rgis/datasets/297dcb42-ac88-4026-abda-f1e614e79e8a/New_Mexico_Voting_Precinct_20260717_FGDC.original.zip (GeoJSON: `.../New_Mexico_Voting_Precinct_20260717_FGDC.derived.geojson`) | Published 2026-07-20 (2021 post-redistricting precincts, with a Sandoval County update in July 2026) | Shapefile (zip); GeoJSON/KML/GML also offered | Access constraints "None". Use constraint is a no-warranty disclaimer. The SoS states the clearinghouse data "may be downloaded for free". | Statewide (bbox covers the whole state; per-county count not independently verified) | `load` | The lineage lists a Sandoval "SD_Precincts_2026_DRAFT_02" source, so spot-check Sandoval County. The older 2020-era file (NM_VTD_20211002) is superseded. |
| NV | Nevada Legislative Counsel Bureau (LCB). VEST 2024 cites an LCB precinct shapefile (https://nvlcb.maps.arcgis.com/), but no precinct item is publicly listed in the LCB ArcGIS org (120 items checked) or its hosted services. | Unknown (VEST mentions 2022 and 2024 versions) | n/a | Unknown | n/a | `2020 baseline` | **Unresolved.** A file probably exists at LCB but isn't publicly downloadable. Worth emailing LCB Research Division GIS. |
| NY | NYS ITS Geospatial Services (NYS GIS Clearinghouse), "NYS Elections Districts and Polling Locations", layer 4 "Election Districts" (compiled from county boards and the NYC Board of Elections). Shapefile: https://data.gis.ny.gov/api/download/v1/items/23a056702cfd40848deef9597945a998/shapefile?layers=4. Service: https://services6.arcgis.com/EbVsqZ18sv1kVJ3k/arcgis/rest/services/NYS_Elections_Districts_and_Polling_Locations/FeatureServer/4 | Data last edited 2026-10-20 (polling places as of Oct 2026); election district vintages vary by county | Shapefile / GeoJSON via Hub or REST | State disclaimer only ("as is", no warranty). No use restriction. | All 62 counties; 13,335 election districts | `load` | Caveats: the state says "information and formatting varied with the source" and districts "may not align with... neighboring counties". In 2024, VEST substituted Census VTDs for 8 counties (Chenango, Franklin, Genesee, Montgomery, Orleans, Oswego, Otsego, Schuyler), so QA those counties. The Hub download returns HTTP 202 (export generated on request). |
| OH | None found. The Ohio Secretary of State publishes results only. | n/a | n/a | n/a | n/a | `2020 baseline` | VEST 2024 started from 2020 Census VTDs and hand-revised 29 counties, which is consistent with there being no state boundary file. |
| OK | OU Center for Spatial Analysis, under contract with the Oklahoma State Election Board, "Voter Precincts 2020" (statewide). The Election Board's site points users here for GIS (https://oklahoma.gov/elections/candidates/district-and-precinct-maps.html). Shapefile: https://csagis-uok.opendata.arcgis.com/api/download/v1/items/8c2c841e2eb54007bd1872c4274d6e07/shapefile?layers=0 | Post-2021 redistricting precincts (1,984 polygons, vs. 2,140 in the 2020-era file). Data last edited 2025-11-05, despite "2020" in the name. | Shapefile / feature service | "This Data is for Public use to be used as a spatial location tool." | All 77 counties | `load` | Flags: (1) the publisher is a state university center acting as the Election Board's contracted GIS distributor, not the Board itself; (2) the "2020" name is misleading. Confirm vintage with the Election Board if precision matters. |
| OR | None found. Oregon GEOHub has only 2016 and 2018 precinct services. The Secretary of State publishes no statewide precinct file. | n/a | n/a | n/a | n/a | `2020 baseline` | RDH's 2024 Oregon boundaries are an RDH compilation of county data, not a state file. |
| PA | None found from the Department of State. The only state-hosted layer is DEP eMapPA "Voting Districts" (https://gis.dep.pa.gov/depgisprd/rest/services/emappa/eMapPA_External_Extraction/FeatureServer/251). | Unknown (no metadata; queries returned errors) | Feature service only | Unknown | Unknown | `2020 baseline` | VEST 2024 used 2020 Census VTDs plus edits. PASDA statewide VTDs date from 2010. |
| RI | RIGIS (state GIS consortium; data from the RI Department of State Elections Division, municipal boards of canvassers, and Election Data Services), "Voting Precincts (2022)". https://www.rigis.org/api/download/v1/items/9104ca2e5e9b4cdb9985e8935ef2514d/shapefile?layers=0 (service: https://services2.arcgis.com/S8zZg9pg23JUEexQ/arcgis/rest/services/BND_Voting_Precincts_2022/FeatureServer) | 2022 post-redistricting (service modified 2025-01). Stated valid for elections from 2022 through 2032. | Shapefile / feature service | "Provided 'as is'... Please acknowledge both RIGIS and the primary producer(s) of this dataset in any derived products." | Statewide, all 39 municipalities; 416 precincts | `load` | **Attribution required** in derived maps and tiles. The Department of State also hosts the same 416-precinct geometry (PRECINCTS_RI_VITDS_2022_Final). |
| SC | SC Revenue and Fiscal Affairs Office, "SC Voting Precincts Shapefile, Effective 1/1/2025". https://rfa.sc.gov/sites/rfa/files/2025-12/2025Precincts.zip (page: https://rfa.sc.gov/programs-services/precinct-demographics/jurisdictional-mapping/political-gis-data) | Effective 2025-01-01 (file posted Dec 2025) | Shapefile (KMZ also available) | **Terms unstated.** Page footer reads "Copyright © State of South Carolina"; no license or use restriction is stated. | Statewide, all 46 counties | `load` | Flag: terms unstated. Confirm with RFA if you need explicit permission for tiles. |
| SD | None found. BIT's state GIS service has only 2000 and 2010 Census VTDs (https://arcgis.sd.gov/arcgis/rest/services/SD_All/Census_VotingDistricts/MapServer). The Secretary of State publishes results only. | n/a | n/a | n/a | n/a | `2020 baseline` | RDH's 2024 South Dakota boundaries are an RDH compilation. |
| TN | TN Comptroller, Office of Local Government, "TN Voting Districts" map service. https://tnmap.tn.gov/arcgis/rest/services/ADMINISTRATIVE_BOUNDARIES/VOTING_DISTRICTS/MapServer/0 (per-county PDF/KMZ maps: https://comptroller.tn.gov/office-functions/pa/gisredistricting/redistricting-and-land-use-maps/redistricting-maps.html) | Undocumented ("frequency of updates: irregular"; no date fields; 2020 Census population attributes) | Map service only (query/GeoJSON; no file download) | No license stated on the service | All 95 counties; 3,231 features | `2020 baseline` | It's a good candidate, but it has no stated vintage or terms and no downloadable file. The 3,231 features likely include precinct and commission-district splits. Ask the Comptroller (Redistricting@cot.tn.gov) for vintage and terms, then reconsider. |
| TX | Texas Legislative Council, Capitol Data Portal "Precincts", Precincts26P: https://data.capitol.texas.gov/dataset/d04c72b9-16c4-4ab2-8c6d-c666d41e04b7/resource/33ec5b30-ee4d-424f-9769-57b87cb5e311/download/precincts26p.zip (page: https://data.capitol.texas.gov/dataset/precincts) | 2026 primary election precincts (posted 2026-07-15) | Shapefile (zip, 45.5 MB), EPSG:3081 without an EPSG code in the .prj | CC BY (portal metadata). The file disclaims the lines as a legal determination of jurisdiction. | All 254 counties (9,614 precincts) | `load` | No 2026 general election file yet (TLC posted Precincts24G on 2025-01-28), so county changes after the March primary are missing. The separate VTDs dataset (VTDs_24PG) is older. |
| UT | Utah Geospatial Resource Center (UGRC) with the Lieutenant Governor's Office, "Utah Vista Ballot Areas" (SGID). https://sgid-utah.opendata.arcgis.com/api/download/v1/items/d33f596419d74948a45070275632b8e0/shapefile?layers=0 (page: https://gis.utah.gov/products/sgid/political/voter-precincts/) | Last update 2026-09-04 (data updated 2026-11-18) | Shapefile / FGDB / GeoJSON / feature service | CC BY 4.0 (SGID Hub item), plus an "as is" disclaimer | All 29 counties; 3,341 ballot areas | `load` | Features are subprecincts where they exist. Dissolve on PRECINCTID for precincts. Attribution required under CC BY. |
| VA | Virginia Department of Elections (ELECT), "GIS Files (ZIP Packages)", one per locality, published under Va. Code §24.2-103.1(B). Page: https://www.elections.virginia.gov/casting-a-ballot/redistricting/gis/. Example: https://www.elections.virginia.gov/media/redistricting/gis/-zip-files/ACCOMACK_COUNTY.zip | Current; files updated continuously (sample modified 2026-09-04; several dated 20260911) | Shapefile zips (133 files) | **Terms unstated.** Statutorily required public posting; no restriction stated. | All 133 localities (95 counties + 38 cities), one zip each | `load` | No single statewide zip exists. Scrape the 133 links from the page and merge them. ELECT notes that locality changes can take weeks to appear. Flag: terms unstated. |
| VT | Vermont Center for Geographic Information (VCGI), "VT Data – Vermont House Voter Tabulation Areas 2022" (town × 2022 House district, as confirmed by the SoS Elections Division). https://geodata.vermont.gov/api/download/v1/items/1dfdb67c218b49fea5445c3eaf4c700e/shapefile?layers=0 | 2022 districts (current as of Feb 2023) | Shapefile / feature service | VCGI disclaimer only ("make no representations of any kind... warranties"). No use restriction. | Statewide, all towns (unincorporated gores excluded by design) | `load` | VCGI also has a newer feature service, "VT Vote Areas 2026" (https://services1.arcgis.com/BkFxaEFNwHqX3tAw/ArcGIS/rest/services/FS_VCGI_VT_VOTE_AREAS_2026_SP_v1/FeatureServer). It splits by House, Senate and ward and includes SoS polling places, but it's a service only with no Hub file. Consider it if per-visitor polling places matter. |
| WA | Washington Secretary of State, Elections Division, "Statewide_Precincts_2026General". https://www.sos.wa.gov/sites/default/files/2026-10/Statewide_Precincts_2026General_0.zip (page: https://www.sos.wa.gov/elections/data-research/election-data-and-maps/reports-data-and-statistics/precinct-shapefiles) | 2026 General Election (posted 2026-10-19) | Shapefile | **Terms unstated.** Public state data; no restriction stated. | Statewide, all 39 counties | `load` | A precinct-splits file is also available. VEST added King County precinct 8888 (the elections office) by hand in 2024; it's irrelevant for address lookup. |
| WI | Wisconsin Legislative Technology Services Bureau (LTSB), "WI Municipal Wards (July 2026)". https://gis-ltsb.hub.arcgis.com/api/download/v1/items/328b712cb66a420694ccbfe57aaffdda/shapefile?layers=0 (hub: https://gis-ltsb.hub.arcgis.com/) | July 2026 semiannual collection | Shapefile / feature service | "This is open and publicly available data. Use this data at your own risk." | All 72 counties | `load` | Wards are Wisconsin's smallest voting unit. Polling places are assigned per ward, but results often roll up to multi-ward reporting units. |
| WV | WV GIS Technical Center (state GIS clearinghouse at WVU; maintains precincts for county clerks and the Secretary of State), "WV_Precinct_2024_20240213". http://data.wvgis.wvu.edu/pub/Clearinghouse/Boundaries/WV_Voting_Districts_Precincts/WV_Precinct_2024_20240213_UTM83.zip (live "Precinct 2026" layer: https://services.wvgis.wvu.edu/arcgis/rest/services/Boundaries/WV_Election_Layers/MapServer/3) | 2024-02-13 (post-2021 redistricting) | Shapefile (UTM 17N NAD83) | **Terms unstated.** No license found on the clearinghouse. | All 55 counties (checked on the 2026 layer) | `load` | Flags: the publisher is a university-hosted state GIS center, and the terms are unstated. The URL is plain http. A newer "Precinct 2026" service layer exists but has no file download. |
| WY | None found. The Secretary of State publishes only precinct *lists* by district (PDF), e.g. https://sos.wyo.gov/Elections/Docs/2026/2026_Districts_and_Precincts_by_County.pdf. The WyGISC GeoHub has no precinct layer. | n/a | n/a | n/a | n/a | `2020 baseline` | Only county sources exist (for example, Campbell County precincts, Aug 2026). RDH's 2026 Wyoming boundaries are an RDH compilation. |

## Loader notes

How each `load` state maps to the manifest, and what the test load found.

### AK

- Loaded 402 precincts in 30/30 boroughs and census areas.
- Fields: code and name both `Precinct_N`, no county field, so boroughs are assigned by overlap. `Precinct_N` is
  the only identifier in the file ("08-035 Bear Creek": district-precinct number plus name), so the key is
  `AK-V-02122-06-230 HOMER NO. 1` and the display name is the source text ("06-230 Homer No. 1").
- srid 3857 (the `.prj` is Web Mercator Auxiliary Sphere with no EPSG tag).
- Caveat: precinct 37-704 (Aleutians No. 1) crosses the antimeridian (x from -179.2 to 179.9). The TIGER county
  02016 does the same, so it is consistent with the existing data, but tiles and bounding boxes may need wrap
  handling.

### AR

- Loaded 2,920 precincts in 75/75 counties (2,928 polygons).
- Fields: code `precinct_c`, county `county_fip`, name `precinct`. `precinct_c` equals the name except in Searcy
  County, where seven precincts have numeric codes (e.g. "Wiley's Cove" = 8). `vdst10`/`vdst20` are older Census VTD codes with about 500 blanks.
  Seven county/code pairs appear on two or three polygons each (e.g. Washington "Greenland Twp-1") and are
  dissolved into multipart precincts.
- srid 26915 (NAD83 UTM 15N, no EPSG tag).
- The cached file name is `ELECTION_PRECINCTS.zip` (taken from the URL, which is distinctive).

### CA

- Loaded 86,316 precincts in 58/58 counties from the MPREC file (86,318 features). It worked, so I did not fall
  back to SRPREC. The 465 MB zip loads in about 100 s, and all geometries are valid.
- Fields: code `PRECINCT`, county `FIPS_CODE`, name `null` (the file has no names). Codes are county precinct
  numbers (e.g. LA "7680010C"). `PREC_KEY` = FIPS + PRECINCT is unique.
- srid: none (geographic NAD83).
- 22 placeholder polygons coded `water` (17), `WATER` (3), `cHOLE` (1) or `NULL` (1), mostly large offshore or
  lake areas (LA "WATER" is 1,671 km²), are dropped with `exclude`.
- Caveat: MPREC are county map (base) precincts: 33,633 in LA County alone, far more than the consolidated
  precincts used on election day. SWDB warns that G24 files contain processing "artifacts" pending an update.
  Terms are not explicit ("free of charge to anyone" vs a "© UC Regents. All Rights Reserved" footer).
- Fallback, inspected but not loaded: `srprec_state_g24_v01_shp.zip` (317 MB, 24,224 features, geographic NAD83)
  works with code `SRPREC`, county `FIPS_CODE`, name `null`. Its only placeholders are 22 blank codes (one per
  county), which the loader skips. SRPREC units are SWDB's statewide reporting precincts (consolidated precincts),
  so its codes are SWDB-assigned rather than county precinct numbers.

### DC

- Loaded 144 precincts in 1/1 county.
- Fields: code and name both `NAME`, county by overlap (the only county is 11001). `NAME` ("Precinct 16") is the
  only identifier and is shown as written. `OBJECTID` (321–464) changes when the layer is republished.
- srid 3857.
- Since 2022, DC voters may vote at any Vote Center, so the precinct does not set the polling place.
- License CC BY 4.0, so I set `attribution`.

### DE

- Loaded 531 election districts in 3/3 counties.
- Fields: code `RDED` ("01-01" = representative district 01, election district 01), name `null` ("Precinct 01-01").
  The file has no county field, so counties are assigned by overlap.
- srid 3857.

### GA

- Loaded 2,697 precincts in 159/159 counties (2,724 polygons).
- Fields: code `PRECINCT_I`, county `FIPS2`, name `PRECINCT_N`. Names that equal the code (e.g. Fulton "SC05A")
  display as "Precinct SC05A".
- srid: none (geographic NAD83).
- `where`: `FIPS2` is restricted to the 159 Georgia county codes (checked against the data). This drops 27
  polygons with no county, precinct ID or name. Left in, they would make the loader fail on an empty county. They
  are small Fulton County slivers (e.g. `121SC21A`, 0.01 sq mi) plus the Fort Moore/Benning (053/215 FTBEN*), Fort
  Stewart (029FTSTEW) and Pulaski (051FTPUL) military areas, so those areas are gaps on the map.
- Caveat (from the survey): 48 counties have changed precincts since this 2024 file.

### HI

- Loaded 247 precincts in 5/5 counties (250 features; precincts 13-04, 42-01 and 18-05 each have two parts).
  Kalawao gets its own precinct, 13-09.
- Fields: code `dp` (district-precinct, e.g. "30-01"), name `null`. The file has county names only, so counties are
  assigned by overlap.
- srid: none. I used the Hub GeoJSON export
  (`.../items/37f83ac7f930421b97976956cccbd840/geojson?layers=13`, CRS84). The survey's Hub `shapefile?layers=13`
  export is actually UTM 4N NAD83 HARN, the same as the files.hawaii.gov file (that would need srid 3750). So
  the GeoJSON export is the WGS84 option. Both work; same publisher and item.
- Ten precincts have `dptype` ZEROPOP (no population). They are kept.

### IA

- Loaded 1,660 precincts in 99/99 counties.
- Fields: code `PCTID_TXT` (e.g. "077-144": alphabetical county number + precinct number), name `PctNameOff`, no
  county field. `CoFIPS` can't be used: Wayne County rows carry 153 (Polk's FIPS), so only 98 distinct values
  exist for 99 counties. Counties are assigned by overlap instead. Each of the 99 county-number prefixes maps to
  exactly one county. Two Warren County precincts have a blank `PctNameOff` and display as "Precinct 091-001" and
  "Precinct 091-031".
- srid: none (WGS84).
- Caveat: precincts are from the 2022 reprecincting, last edited 2024-02-02.
- The Hub returned 202 (export being generated) on the first request. The loader waits for that.

### ID

- Loaded 976 precincts in 44/44 counties.
- Fields: code `CNTY_PR_ID` (unique within each county, checked), name `PCNCT_NME`, `where` `ACTIVE: ["Y"]` (all
  rows are currently Y). The file has county names but no FIPS field (`STATE_PR_I` embeds the FIPS but can't be
  sliced), so counties are assigned by overlap. The per-county counts look right (Ada 197, Canyon 51, ...).
- srid 8826 (NAD83 Idaho Transverse Mercator).

### IN

- Loaded 5,121 precincts in 92/92 counties.
- Fields: code `p26county` (county precinct code, unique within each county), county `county`, name `p26`
  (e.g. "JACKSON 04").
- srid 26916 (NAD83 UTM 16N).

### KS

- Loaded 4,749 precincts in 105/105 counties.
- Fields: code `VTD_2022_S`, county `CO_CODE` (5-digit), name `VTD_2022_N`. `VTD_2022_L` = `CO_CODE` +
  `VTD_2022_S` for every row, so codes are unique within each county.
- srid 3857.
- Caveat: KLRD doesn't maintain precincts outside redistricting years (2022 lines). Seven Cloud County rows have a
  blank `CO_NAME`, which doesn't matter because the county comes from `CO_CODE`.

### KY

3,194 precincts in 120/120 counties (survey: about 3,194). Code `PrecinctCo` (e.g. `A102`, unique within county),
county `StCoFIPS_s`, name `PrecinctNa`. Web Mercator .prj without EPSG tag, so `srid` 3857. CC0; no caveats.

### LA

3,569 precincts in 64/64 parishes. The file has 3,574 features; the 5 missing ones are Census `ZZZZZZ` water
placeholders, which the loader skips. Code `VTD` (parish precinct number, sometimes with a ward prefix like `7-3`;
unique within parish), county `COUNTYFP20`. The file has no real name field (`UNIT_NAME` and `NAME20` repeat the
number), so `name` is null and the UI shows "Precinct 7-3". Geographic NAD83, no srid. Terms unstated. I set
`fileName` to `la-precincts-2026.zip` because the published name contains spaces and parentheses.

### MA

2,256 precincts in 14/14 counties (351 towns). The file has no county field, so counties come from overlap.
Precinct numbers repeat across towns, so the code is `TOWN_ID` + `WP_DISTRIC` (e.g. `35-14-10` for Boston Ward 14
Precinct 10). Name `WP_NAME`. The .prj is NAD83 Massachusetts Mainland state plane in meters without an EPSG tag,
so `srid` 26986. Nantucket County has 1 precinct, which matches the source. Terms unstated.

### MD

2,040 precincts in 24/24 jurisdictions (23 counties plus Baltimore City). Code `LABEL` (district-precinct, e.g.
`01-005`), county `COUNTY` (5-digit), name `NAME` ("Anne Arundel Precinct 06-019"). I used `LABEL` rather than `VTD`
because `VTD` is empty for 17 Garrett and Kent precincts. `srid` 3857. Attribution to the State of Maryland is
required and is set.

### MI

3,895 precincts in 83/83 counties (matches the survey). Code `PRECINCTID` (e.g. `WP-125-70040-00009`, unique
statewide), county `COUNTYFIPS`, name `Precinct_L` ("City of Royal Oak, Precinct 9"). `srid` 3857. Public record
with no restrictions. Caveat from the Bureau of Elections: not every jurisdiction validated its precincts. In my
copy, MI was removed from `dra-vtd-v06.states` rather than added to `dra-vtd-v07.exceptStates`.

### MN

4,105 precincts in 87/87 counties. The zip also holds a KMZ and `resource_info.json`, so `entry` is `\.shp$`.
Code `PCTCODE` (4 digits, unique within county), county `COUNTYFIPS`, name `PCTNAME`. NAD83 UTM 15N without an
EPSG tag, so `srid` 26915. No use restrictions.

### MT

728 precincts in 56/56 counties. Code `NUMBER` (unique within county, e.g. `005-71`, `00065A`), county
`COUNTYFP20` (filled for every row, unlike the other `*20` fields), name `PrecinctNa`. The .prj is NAD83(2011)
Montana state plane in meters without an EPSG tag, so `srid` 6514. Names are whatever each county uses ("PRECINCT
4", "ISMAY CHURCH", "65A"). Several small counties have only one or two precincts, which matches the source.

### NC

2,625 precincts in 100/100 counties. I checked the dl.ncsbe.gov bucket listing: `SBE_PRECINCTS_20260824.zip` is
still the newest `SBE_PRECINCTS_*` file (the `*_CENSUSBLOCKS_*` files are a different product). Code `prec_id`, name
`enr_desc`, no `county` field: `county_id` is the State Board of Elections' alphabetical county number (1–100), not
FIPS, so counties come from overlap. The .prj is NAD83 North Carolina state plane in US feet without an EPSG tag, so
`srid` 2264. One row has a value in `of_prec_id` (`68.1`); I left it alone. Terms unstated.

### ND

- Loaded 359 precincts in 53/53 counties (912 precinct parts and part splits in the file).
- Source: the SoS file is a file geodatabase, so this uses the same data's shapefile export from the NDGIS Hub item
  "NDGISHUB Voter Precincts" (item 5274182ee81142f99784f90287d64a21, owner "North Dakota Secretary of State - Elections"),
  via `gishubdata-ndgov.hub.arcgis.com/api/download/v1/items/.../shapefile?layers=0`. The first request may return
  HTTP 202 while the Hub generates the export; retry after a few seconds.
- code `Precinct` (six digits, unique statewide; parts are dissolved on it). name `null` (no precinct-name field;
  `PPartName` is just the part number, e.g. "472920.07"). srid 3857 (Web Mercator, .prj has no authority).
- County assigned by overlap: `CountyID` miscodes Morton County as `30859` (should be 38059) on 32 parts, which makes
  the loader stop. Checked afterwards: every precinct's overlap county equals its `CountyID` (with Morton corrected).

### NH

*Not loaded; NH stays on the 2020 baseline (see the table).* Tested load: 320 units in 10/10 counties. **I switched from the survey's Hub shapefile to its GeoJSON FeatureServer query, with
a server-side filter.** The layer mixes levels: for six cities (Concord, Keene, Lebanon, Manchester, Nashua,
Portsmouth) it has a whole-city "X- entire" polygon as well as each ward, and those overlap. The loader's `where`
can only keep listed values, so the URL query drops those six rows instead
(`district NOT IN ('Concord- entire', ...)`). That leaves 321 features, well under the 2,000-record limit, so no
paging is needed. The two "Somersworth Ward 3" pieces are dissolved into one unit, giving 320. After loading, no
two NH units overlap by more than 1 hectare. The other six cities with wards in the file (Claremont, Dover,
Franklin, Laconia, Rochester, Somersworth) only have ward rows; Berlin appears as one whole unit.

Code is `fips` (the town's FIPS code) + `district`, and name is `district` ("Manchester Ward 1", "Temple- entire").
I couldn't use `district` for both: when name equals code, the loader shows "Precinct <CODE>" in upper case. There
is only a county name, no county FIPS, so counties come from overlap. The data is WGS84, so no srid.
Terms unstated ("No License Provided").

Caveat: a live query is not a fixed file, so the recorded checksum will break if GRANIT edits the layer. If that
happens, re-check the "- entire" rows and re-record the checksum.

### NM

2,169 precincts in 33/33 counties. Code `VTD`, county `COUNTY_FIP`. There is no name field, so `name` is null.
The file has 2,177 features: as the survey warned, seven Sandoval County precincts (63, 70, 75, 80, 82, 138, 156)
come in 2–3 pieces with the same GEOCODE, and those pieces are dissolved. Sandoval now has 157 precincts. The data
is WGS84, so no srid.

### NY

13,289 election districts in 62/62 counties (the survey lists 13,335 features). The Hub download returned 200
directly; no 202 polling was needed. The file has only county names, so counties come from overlap. Code is
`Municipali` + `Election_D` and name is `Election_D` (code and name have to differ, as with NH). Of the 13,335
features, 2 have null geometry and are skipped. The rest dissolve to 13,289 because 41 districts appear in 2–3
pieces; I checked that each split shares one municipality. `srid` 3857. The state's terms are a disclaimer only.

Caveats: naming varies by county ("Conklin 4", "GED-06", "OYSTER BAY AD 10 ED 701", "Town of Lincklaen"). NYC
districts are five-digit assembly district + ED numbers and show as "Precinct 81004". As the survey says, compiled
county sources may not line up at county borders. The 8 counties that VEST replaced with Census VTDs in 2024
(Chenango, Franklin, Genesee, Montgomery, Orleans, Oswego, Otsego, Schuyler) are present, but I didn't QA their
geometry in detail. Chenango, for example, uses whole towns as its districts.

### OK

- Loaded 1,984 precincts in 77/77 counties (matches the survey's 1,984 polygons).
- code `PCT_CEB` (Election Board six-digit county + precinct number, unique per feature), county `CO_FIPS`,
  name `null` (`DIST_NAME` is half empty and holds values like "P1"). Geographic NAD83, no srid.
- Caveats from the survey: publisher is OU's Center for Spatial Analysis acting for the Election Board, and "2020" in
  the title is not the vintage (data edited 2025-11-05).

### RI

- Loaded 416 precincts in 5/5 counties (matches the survey's 416).
- code `DISTRICT` (statewide four-digit precinct number, e.g. "0101" → 101), name `null` (only `TOWN`, which would
  repeat across a town's precincts). County assigned by overlap (the file has only town names).
- srid 3438 (NAD83 Rhode Island State Plane, US feet). Attribution required (RIGIS and the primary producer).

### SC

- Loaded 2,313 precincts in 46/46 counties (2,315 features).
- code `PCode`, county `FIPS`, name `PName`. srid 6570 (NAD83(2011) South Carolina State Plane, international feet).
- One feature (Aiken County "SRS", the Savannah River Site) has no `PCode` and is skipped; two Beaufort features share
  code 310 and are dissolved. Terms unstated.

### TX

Codes come from `PREC` and counties from `CNTY` (county FIPS without the state prefix). The spatial county assignment matched `CNTY` for all 9,614 precincts.

### UT

- Loaded 2,784 precincts in 29/29 counties (3,341 ballot areas).
- code `PrecinctID` (ballot areas dissolved into precincts), name `AliasName` (filled for about a fifth of areas;
  others show "Precinct <code>"). srid 3857.
- County assigned by overlap: `CountyID` is a 1–29 alphabetical sequence, not FIPS. Summit County precinct 22DVS
  (Deer Valley South) has a subprecinct inside Wasatch County, so it appears once in each county (2,783 county +
  precinct pairs in the file, plus this one). CC BY 4.0, attribution set.

### VA

- Loaded 2,530 precincts in 133/133 localities (2,532 features across 133 zips).
- `urls`: the 133 locality zips scraped from the ELECT GIS page. Each zip holds exactly one shapefile, so no `entry`
  is needed. 128 are `<LOCALITY>.zip`; five (Amherst, Buchanan, Highland, Rockbridge, Russell) are
  `<LOCALITY>_20260911.zip` with a different schema.
- code `PrecinctFI` (six-digit district + precinct, present in both schemas), name `PrecinctNa`. srid 3857 (all
  133 files are Web Mercator without an authority tag).
- County assigned by overlap: the FIPS field is `LocalityFI` in 128 files but `LocFIPS` in the other five, and one
  layer can name only one field. Grayson (000401) and Norfolk (000311) each have a precinct split into two features;
  they're dissolved. The url list must be refreshed when ELECT renames a file (the dated names suggest it does).
  Terms unstated.

### VT

- Loaded 283 voting areas in 14/14 counties.
- code `HOUSE_VOTE` (VCGI's unique area ID, e.g. "VT_2022_HOUSE_095"), county `CNTY`, name `VOTE_TOWN`.
  srid 32145 (NAD83 Vermont State Plane, meters).
- Areas are town × 2022 House district (and Senate district where it splits a town), so towns in several districts
  show the same town name on several areas (e.g. Colchester ×3). Vintage is 2022 districts; the newer "VT Vote Areas
  2026" exists only as a feature service.

### WA

- Loaded 8,118 precincts in 39/39 counties (8,119 features).
- code `PrecinctNu`, county `County` (5-digit FIPS), name `PrecinctNa` (some are just the number, shown as
  "Precinct <n>"). Geographic WGS84, no srid. Whatcom precinct 239 is two features, dissolved. Terms unstated.

### WI

- Loaded 7,161 wards in 72/72 counties (matches the feature count).
- code [`COUSUBFP`, `WARDID`] (municipality + ward, e.g. "22300-0049"), county `CNTY_FIPS`, name `LABEL`
  ("Eau Claire - C - 0049"). srid 3071 (NAD83(HARN) Wisconsin Transverse Mercator).
- Wards are Wisconsin's smallest voting unit; results are often reported for multi-ward reporting units.

### WV

- Loaded 1,667 precincts in 55/55 counties (1,668 features).
- code `SHORTNAME`, name `LONGNAME` ("Precinct 11A"; 42 empty, shown as "Precinct <code>"). srid 26917 (UTM 17N NAD83,
  .prj has no authority). Plain-http URL.
- County assigned by overlap: `StCoFIPS` is empty for all of Ohio and Lewis counties (65 features).
- Wetzel precinct 16 is two features; one is a near-zero-area sliver whose largest overlap is Tyler County, so a
  spurious "Precinct 16" (area < 0.0001 km²) appears in Tyler. Wood 46B's two features dissolve normally.
  Vintage is Feb 2024; a newer "Precinct 2026" layer exists only as a map service. Terms unstated.
