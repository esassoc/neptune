# Moving maps to MapLibre and API-served layers: plan

**Card:** NPT-1165 · **Written:** 2026-12-02 · **Updated:** 2026-12-03 · **Status:** design reviewed (decisions in section 6); vertical slice and first migrated page built and measured (section 5); the kit is being brought to develop
The overall approach is already decided: full MapLibre with Leaflet removed, static layers as PMTiles, job-recomputed layers as versioned vector tiles, and live-edited layers as short-cache vector tiles plus GeoJSON. Section 4.1 lists the places where neptune's code needs a decision of its own.

Neptune's maps are drawn with Leaflet, and every reference layer comes from a separate GeoServer. This plan moves the maps to MapLibre GL with layers served by Neptune's own API, and then removes GeoServer and Leaflet. Sections 1 to 4 are the plan as reviewed. Section 5 records what has been built and measured since, starting with a summary of what the slice answered.

## Summary

- GeoServer publishes **14 layers**, all plain SQL views in EPSG:4326 from one datastore. **12 are used by the SPA**, 2 of those only as shapefile download links. 2 are unused.
- **Nothing outside the maps reads the `vGeoServer*` views at runtime.** There are two unused generated EF entities and one test to tidy up.
- **Neptune.OverlayAPI does not touch GeoServer.** Neither do Neptune.API, Neptune.Jobs or Neptune.ExternalAPI. The SPA is the only client.
- Every map in the SPA is created by one component, `neptune-map`, and almost every GeoServer request goes through two files (`generic-wms-wfs-layer.component.ts`, `wfs.service.ts`). That makes a page-by-page migration behind one new host component practical.
- Every filter the SPA sends is `column = id`, `column IN (ids)`, a status string, or a point/bbox intersect. None needs an expression language.
- Map reads move to a reader-only database principal that can `SELECT` the map views and nothing else; Neptune.ExternalAPI gets its own identity; Neptune.GDALAPI stays without database access (4.10).
- The ten review questions are decided (section 6). The ones that shape the build: all four static layers are PMTiles with an API-tile fallback, Trash Generating Unit tiles are refreshed by the edits that affect them, parcels that have a WQMP are a small live layer, and the shapefile downloads become File Geodatabase exports.

---

## 1. Inventory

### 1.1 GeoServer configuration

Source: `Neptune.GeoServer/data_dir`.

| Item | Finding |
|---|---|
| Workspace | One, `OCStormwater`. No layer groups, no workspace-level styles. |
| Datastore | One, `GeoServerSqlDataSource` (SQL Server, schema `dbo`). Connection settings come from `${datastore-*}` placeholders. |
| Feature types | 14, each a plain view. No SQL views (`JDBC_VIRTUAL_TABLE`), no view parameters. Declared SRS `EPSG:4326` on all. |
| Tile caching | None in effect. `gwc/geowebcache.xml` has an empty `<layers/>` and `cacheLayersByDefault=false`. Every WMS request renders live. |
| Access | Layers are served without sign-in, as the maps require. |
| Services | WMS and WFS are used. WCS, WPS and WMTS are enabled but unused. |
| Database support objects | `dbo.gt_pk_metadata`, `dbo.geometry_columns`, `dbo.spatial_ref_sys`, and release script 028 (seeds `gt_pk_metadata` for `vGeoServerLandUseBlock`). These exist only for GeoServer. |

### 1.2 Layers

Row counts are from a local copy of production (2026-12-02) and are for sizing only. Every geometry column below has a spatial index on its base table unless noted. Layers are classed by how their data changes: **Static** changes on upload or rarely, **Batch** is recomputed by a job, **Live** is edited in the app.

| Layer (`OCStormwater:`) | View | Rows | Geometry column | Class | What changes it |
|---|---|---|---|---|---|
| Parcels | `vGeoServerParcel` | 979,555 | `ParcelGeometry.Geometry4326` | **Static** (see 4.1 #2) | `POST parcels/enqueue-refresh` → `OCGISService.RefreshParcels` → `pParcelUpdateFromStaging`. Manual, rare. |
| RegionalSubbasins | `vGeoServerRegionalSubbasin` | 8,235 | `CatchmentGeometry4326` | **Static** | `POST regional-subbasins/enqueue-refresh` → `RegionalSubbasinRefreshJob`. The schedule has been disabled since 2024-12; manual only. |
| Jurisdictions | `vGeoServerJurisdiction` | 35 | `StormwaterJurisdictionGeometry.Geometry4326` | **Static** | Nothing in the repo writes the geometry. Names change through `PUT jurisdictions/{id}`. |
| OCTAPrioritization | `vGeoServerOCTAPrioritization` | 7,987 | `OCTAPrioritizationGeometry4326` | **Static** | `POST octa-prioritizations/enqueue-refresh` → `pOCTAPrioritizationUpdateFromStaging`. Manual, rare. |
| TrashGeneratingUnits | `vGeoServerTrashGeneratingUnit` (over `vTrashGeneratingUnitLoadStatistic`, about 15 joined tables) | 151,554 | `TrashGeneratingUnit4326.TrashGeneratingUnit4326Geometry` | **Batch** (see 4.1 #1) | Nightly `TrashGeneratingUnitRefreshJob` (22:30 Pacific) rebuilds the geometry through OverlayAPI. `LandUseBlockUploadBackgroundJob` nulls `LandUseBlockID`, which drops rows from the view until the next nightly run. Styled attributes also change with OVTA, BMP, WQMP and land use block edits. |
| LoadGeneratingUnits | `vGeoServerLoadGeneratingUnit` | 18,051 | `LoadGeneratingUnitGeometry4326` | **Batch** | `LoadGeneratingUnitRefreshJob`: by refresh area after delineation, BMP and WQMP edits (`ModelingEngineUtilities.QueueLGURefreshForArea`), or in full after a regional subbasin refresh. `HRURefreshJob` updates HRU columns that the map doesn't style. |
| LandUseBlocks | `vGeoServerLandUseBlock` | 127,469 | `LandUseBlockGeometry4326` | **Batch** | `LandUseBlockUploadBackgroundJob` (GDB upload then approve) replaces a jurisdiction's blocks. `PUT land-use-blocks/{id}` edits the styled attributes (priority land use type, permit type). |
| Delineations | `vGeoServerDelineation` | 10,340 | `Delineation.DelineationGeometry4326` | **Live** | `DelineationController` (save, verify, delete), delineation GDB upload/approve, bulk verify, BMP delete, and the nightly `pDelineationMakeValid` in `TotalNetworkSolveJob`. The view excludes project delineations (`ProjectID is null`) and invalid geometry. |
| WaterQualityManagementPlans | `vGeoServerWaterQualityManagementPlan` | 1,666 | `WaterQualityManagementPlanBoundary.Geometry4326` | **Live** | WQMP create/update/delete, `PUT boundary`, `PUT parcels`, bulk uploads, boundary-from-APNs. |
| OnlandVisualTrashAssessmentAreas | `vGeoServerOnlandVisualTrashAssessmentArea` | 2,225 | `OnlandVisualTrashAssessmentAreaGeometry4326` | **Live** | OVTA area edit, parcel-geometry and refine-area saves, GDB upload/approve, and anything that changes an assessment's score or status (finalize, return to edit, delete, bulk upload). One row per area since NPT-1126. |
| TreatmentBMPDelineation | `vGeoServerTreatmentBMPDelineation` | — | `DelineationGeometry4326` (wrapped in `MakeValid`) | **Not a map layer** | Only used as a WFS `shape-zip` download link on the project list. See section 2. |
| TreatmentBMPPointLocation | `vGeoServerTreatmentBMPPointLocation` | — | `LocationPoint4326` | **Not a map layer** | Same. |
| MaskLayers | `vGeoServerMaskLayer` | 1 | computed on every request | **Unused** | Not requested anywhere. Drop. |
| Watersheds | `vGeoServerWatershed` | 11 | `WatershedGeometry4326` | **Unused** | Not requested anywhere. Drop. |

So the registry needs **10 layers**: 4 Static, 3 Batch, 3 Live.

### 1.3 Styles

`data_dir/styles` holds about 50 styles. **20 are requested by the SPA.** The rest are GeoServer demo styles or leftovers and need no translation.

| Style | Layer | Rule | Notes for the MapLibre translation |
|---|---|---|---|
| `delineation` | Delineations | 6 rules on `DelineationType` × `DelineationStatus`; fill opacity 0.4, stroke 2 | One `match` expression on two attributes. |
| `jurisdiction_orange` | Jurisdictions | stroke `#FF6C2D` | Line layer only. |
| `land_use_block` | LandUseBlocks | 7 fills on `PriorityLandUseTypeID`, opacity 0.7 | The layer has a server-side filter `PriorityLandUseTypeID is not null`; that moves into the registry entry. The `env()` colour overrides are never set by the SPA. |
| `permit_type` | LandUseBlocks | 6 fills on `PermitTypeID`, opacity 0.7 | Second style on the same source. |
| `load_generating_unit` | LoadGeneratingUnits | grey slash hatch + stroke | Hatch needs a `fill-pattern` image. |
| `parcel` | Parcels | faint fill, grey stroke, `ParcelNumber` label below 1:10,000 | Label needs glyphs; the scale is roughly zoom 16. |
| `parcel_alt` | Parcels | pink fill where `WQMPCount > 0` | See 4.1 #2. |
| `regional_subbasin` | RegionalSubbasins | dark stroke, only below 1:75,000 | `minzoom` of about 13. |
| `ovta_score`, `ovta_baseline_score`, `ovta_progress_score` | OVTA areas | hatch coloured by `Score`, `BaselineScore` or `ProgressScore` (A–D, null) | Three paint variants on one source. The SPA already has these colours in `OVTA_AREA_STYLE_BY_SCORE`. |
| `tgu_style` | TrashGeneratingUnits | 14 rules on `IsPriorityLandUse` × `TrashCaptureStatus` × `AssessmentScore` | The largest translation. |
| `current_load` | TrashGeneratingUnits | 5-class ramp on `CurrentLoadingRate` | `step` expression. |
| `delta_load` | TrashGeneratingUnits | 9-class ramp on `LoadingRateDelta` | One rule (`> 0.1 AND <= -2.5`) can never match; fix it in the translation. |
| `water_quality_management_plan` | WQMPs | pink fill 0.4, stroke 2 | |
| `wqmp_trash_capture_status` | WQMPs | fill from the `TrashCaptureStatusTypeColorCode` attribute | `["get", …]` data-driven colour. |
| `prioritization_metric_*_score` (4) | OCTAPrioritization | 8-class viridis ramp on one of four score columns | Four paint variants on one source. |

Linked in GeoServer but never requested by the SPA: `jurisdiction_mask`, `polygon`, `point`, `parcel_yellow`, `neighborhood`, `regional_subbasin_wide`, `watershed`.

### 1.4 Neptune.Web call sites

**Shared infrastructure**

| Piece | File | Role |
|---|---|---|
| Base URL | `src/environments/environment*.ts` → `geoserverMapServiceUrl` | `https://mapserver.ocstormwatertools.org/geoserver/OCStormwater` in prod, `qa-mapserver…` in QA. Not in `assets/config.json`. |
| Map host | `shared/components/leaflet/neptune-map/neptune-map.component.ts` | The only `L.map` call. Adds basemaps (Esri raster tiles), fullscreen, touch-only gesture handling, the grouped layer control (`src/scripts/leaflet.groupedlayercontrol.js`), Nominatim search, the drainage-area trace and the legend. Emits `onMapLoad({map, layerControl})`. |
| Layer base | `shared/components/leaflet/layers/map-layer-base.component.ts` | Registers a layer with the layer control and renders its label and legend templates. |
| Generic WMS/WFS layer | `…/layers/generic-wms-wfs-layer/generic-wms-wfs-layer.component.ts` | WMS tiles (L70), GetFeatureInfo on click (L187-220), WFS fetch of the selected feature for highlight and zoom (L157). Three modes in `overlay-mode.enum.ts`: `Single`, `ReferenceOnly`, `ReferenceWithInteractivity`. |
| WFS client | `shared/services/wfs.service.ts` | The only WFS client: by-CQL, by-bbox and five point-intersect lookups. |
| Grid + map | `shared/components/hybrid-map-grid` | Wraps `neptune-map` and an ag-Grid with two-way selection. |
| Point picker | `shared/components/lat-lon-picker` | Wraps `neptune-map`; click places a marker. No GeoServer layers. |

**Layer components** (`shared/components/leaflet/layers/`)

| Component | Layer / style | Filter sent |
|---|---|---|
| `delineations-layer` | Delineations / `delineation`, always interactive | `DelineationStatus = '…'`, plus `AND IsAnalyzedInModelingModule = 1` on modeling maps |
| `jurisdictions-layer` | Jurisdictions / `jurisdiction_orange` | `StormwaterJurisdictionID in (…)` |
| `load-generating-units-layer` | LoadGeneratingUnits / `load_generating_unit` | `LoadGeneratingUnitID in (…)` |
| `regional-subbasins-layer` | RegionalSubbasins / `regional_subbasin` | `RegionalSubbasinID in (…)` |
| `parcels-layer` (generic) and `parcel-layer` (WMS only, min zoom 11) | Parcels / `parcel` or `parcel_alt` | none |
| `wqmps-layer` | WQMPs / default | `StormwaterJurisdictionID IN (…)` |
| `wqmps-trash-capture-layer` | WQMPs / `wqmp_trash_capture_status` | none |
| `land-use-block-layer` | LandUseBlocks / default | `StormwaterJurisdictionID IN (…)` |
| `permit-type-layer` | LandUseBlocks / `permit_type` | none |
| `ovta-areas-layer` | OVTA areas / one of three score styles | `StormwaterJurisdictionID = …` |
| `trash-generating-unit-layer` | TrashGeneratingUnits / `tgu_style` | `StormwaterJurisdictionID = …` |
| `trash-generating-unit-loads-layer` | TrashGeneratingUnits / `current_load` or `delta_load` | `StormwaterJurisdictionID = …` |
| `selected-land-use-block-layer` | LandUseBlocks over WFS, as clickable vectors | jurisdiction, or `LandUseBlockID IN (…)`; plus a point lookup on click |
| `selected-ovta-area-layer` | OVTA areas over WFS | none: fetches every area |
| `stormwater-network-layer` | not GeoServer: `esri.dynamicMapLayer` on `ocgis.com/arcpub/…/Stormwater_Network/MapServer` | — |
| `inventoried-bmps-layer`, `ovta-area-layer`, `transect-line-layer`, `ovta-observation-layer`, `treatment-bmp-reference-layer` | not GeoServer: GeoJSON from the API | — |

**Direct WMS outside the layer components**

| File | Layer | Filter |
|---|---|---|
| `pages/planning-module/planning-map/planning-map.component.ts:322-330` | `Neptune:OCTAPrioritization` with one of four `prioritization_metric_*` styles | none |
| `pages/planning-module/grant-programs/octa-m2-tier2-dashboard/…component.ts:320-328` | same | none |
| `pages/wqmps/wqmp-detail/wqmp-detail.component.ts:308-317` | Delineations | `TreatmentBMPID IN (…)` |

**WFS uses** (all through `wfs.service.ts`)

| Use | Layers | Callers |
|---|---|---|
| Feature by ID for highlight and zoom | whichever layer the generic component wraps | `generic-wms-wfs-layer` |
| Features by ID list | Parcels, WQMPs, OVTA areas, LandUseBlocks | `trash-ovta-add-remove-parcels`, `trash-ovta-area-edit-location`, `edit-parcels`, `field-actions-panel`, `selected-land-use-block-layer` |
| Features by jurisdiction | OVTA areas, Jurisdictions, LandUseBlocks | `trash-initiate-ovta`, `trash-ovta-record-observations`, `trash-home`, `selected-land-use-block-layer` |
| Feature at a point | TrashGeneratingUnits, OVTA areas, LandUseBlocks, Parcels, OCTAPrioritization | `trash-home`, `selected-land-use-block-layer`, `trash-ovta-add-remove-parcels`, `edit-parcels`, `planning-map`, `octa-m2-tier2-dashboard` |
| Features in a bbox | Parcels | `trash-ovta-area-edit-location` |
| Shapefile download (`outputFormat=shape-zip`) | TreatmentBMPDelineation, TreatmentBMPPointLocation | `pages/planning-module/projects/project-list/project-list.component.ts:184-195` |

**GetFeatureInfo:** one place, `generic-wms-wfs-layer.component.ts:187-220`. **GetLegendGraphic:** one place, `neptune-map.component.html:75`, for any WMS overlay without its own legend template.

**Leaflet plugins**

| Plugin | Where |
|---|---|
| `@geoman-io/leaflet-geoman-free` 2.19.2 | Shared setup in `leaflet-helper.service.ts:122-152` (polygon only, `allowSelfIntersection: false`). Used by `delineation-map`, `revision-request-new`, `project-workflow/delineations`, `trash-ovta-refine-assessment-area`, `trash-ovta-area-edit-location`, `wqmp-detail/edit-boundary`. |
| `esri-leaflet` | One dynamic map layer (`stormwater-network-layer`). Basemaps are plain raster tile URLs. |
| `leaflet.markercluster` | `delineation-map`, `trash-home`, `treatment-bmps`, `inventoried-bmps-layer` (and an eager import in `main.ts`). |
| `leaflet-arrowheads`, `leaflet-geometryutil` | `regional-subbasin-trace-from-point`. |
| `leaflet.fullscreen`, `leaflet-gesture-handling`, grouped layer control | `neptune-map`. |

**Pages that host a map** (Edit = draws or drags; Select = click or grid selection)

| Area | Pages | GeoServer layers | Mode |
|---|---|---|---|
| Delineation | `/delineation/delineation-map` | RegionalSubbasins, Jurisdictions, WQMPs, Delineations (identify), Parcels | Edit + Select |
| | `/delineation/revision-requests/new/:id` | RegionalSubbasins, Jurisdictions | Edit |
| | `/delineation/revision-requests/:id` | RegionalSubbasins, Jurisdictions | View |
| Home | `/` field-actions panel | WQMPs and OVTA areas by ID (WFS) | View |
| Grids | `/jurisdictions`, `/regional-subbasins`, `/load-generating-units`, `/parcels`, `/water-quality-management-plans`, `/treatment-bmps`, `/trash/land-use-blocks`, `/trash/onland-visual-trash-assessment-areas` | one interactive layer each, plus reference layers | Select |
| Detail | `/load-generating-units/:id`, `/regional-subbasins/:id`, `/treatment-bmps/:id`, `/water-quality-management-plans/:id`, `/trash/onland-visual-trash-assessment-areas/:id`, `/planning/projects/:id` | single feature by ID plus reference layers | View |
| Planning | `/planning/planning-map`, `/planning/grant-programs/octa-m2-tier-2` | reference layers + OCTAPrioritization (WMS + point lookup) | Select |
| | project workflow: treatment BMPs, delineations, modeled performance, review | reference layers | Edit (BMP placement, delineation drawing) |
| Trash | `/trash` | LandUseBlocks, Delineations, WQMPs, Jurisdictions, RegionalSubbasins, TrashGeneratingUnits (three styles), OVTA areas; point lookups | Select |
| OVTA workflow | initiate, record observations, add/remove parcels, refine area, review | LandUseBlocks, Parcels (`parcel_alt`), OVTA areas, Jurisdictions | Edit + Select |
| | `/trash/onland-visual-trash-assessment-areas/:id/edit-location` | LandUseBlocks, OVTA areas, Parcels (bbox and IDs) | Edit + Select |
| WQMP | `…/:id/edit-boundary`, `…/:id/edit-parcels`, create-inventoried-BMP modal | Parcels, WQMPs | Edit / Select |
| Point pickers | `/treatment-bmps/new`, `…/edit-location`, `/field-visits/:id/inventory/location` | none | Edit (point) |

### 1.5 Defects found on the way

These are in today's code. The migration fixes or removes each one; none should be copied.

1. **Workspace prefix.** The OCTA layer is requested as `Neptune:OCTAPrioritization`, but the workspace is `OCStormwater`. It evidently works today; not verified why.
2. **Coordinate order.** Every point lookup in `wfs.service.ts` sends `POINT(latitude longitude)`. The new endpoints take named `longitude` and `latitude`.
3. **`delta_load`** has a rule that can never match (1.3).
4. **Default bounding box.** `LeafletHelperService.defaultBoundingBox` has left and right swapped, and `trash-ovta-area-edit-location.ts:331` builds its bbox in the wrong order.
5. **Dead code.** `wfs.service.ts` `getWQMPPreviewImage` and `getRegionalSubbasins` have no callers. `pages/wqmp-map` is a stub with no route. Layer-name and legend templates inside the generic-layer wrappers are never rendered.
6. **Stale test.** `Neptune.Tests/DelineationMakeValidTests.cs:110-120` expects `vGeoServerDelineation` to return a repaired row, but the view now excludes invalid rows. It probably fails; it was not run for this plan.
7. **Stale comments.** `field-actions-panel.component.ts:50` and `vGeoServerOnlandVisualTrashAssessmentArea.sql:33-34` describe older view behaviour.

---

## 2. Uses of the `vGeoServer*` views outside the maps

| Use | Where | Proposal |
|---|---|---|
| Generated EF entity, no callers | `Neptune.EFModels/Entities/Generated/vGeoServerLoadGeneratingUnit.cs`, `vGeoServerWaterQualityManagementPlan.cs`, and their `DbSet`s | Add both to the scaffold exclude lists (`Build/build.ini`, `Build/scaffold.sh`) and re-scaffold. The registry reads views with raw SQL and needs no entities. |
| Integration test | `Neptune.Tests/DelineationMakeValidTests.cs:110-120` | Rewrite it against `dbo.Delineation` and `pDelineationMakeValid`. The view's behaviour gets covered by the new tile-endpoint tests. |
| Scaffold exclude lists | `Build/build.ini:16`, `Build/scaffold.sh:31`, `Build/efcorepocogenerator/…/launchSettings.json` | Remove names that no longer exist as views (`vGeoServerTrashGeneratingUnitLoad`, `…LoadBased`, the `…Export` names). |
| Shapefile downloads through GeoServer WFS | `project-list.component.ts:184-195` | Replace with an API endpoint that exports a File Geodatabase through Neptune.GDALAPI, the way the existing GDB exports work (decided; this changes the download from a shapefile to a `.gdb.zip`). Then drop both `vGeoServerTreatmentBMP*` views. |

No stored procedure, function, other view, job, report or ExternalAPI endpoint reads these views. After the changes above, the views belong only to the layer registry and can be renamed `vMapLayer*` at decommission.

---

## 3. Neptune.OverlayAPI

Reviewed: it does not touch GeoServer.

- It is an in-process NetTopologySuite overlay engine with three endpoints (`overlay/generate-plgus`, `generate-lgus`, `generate-tgus`). It writes `LoadGeneratingUnit`, `ProjectLoadGeneratingUnit` and `TrashGeneratingUnit` / `TrashGeneratingUnit4326` through staging tables and swap procedures.
- It has no GeoServer, WMS, WFS or `vGeoServer` references, and no GDAL.
- It matters to this work in one way: the Hangfire jobs that call it (`TrashGeneratingUnitRefreshJob`, `LoadGeneratingUnitRefreshJob`) are where the Batch layers' data version gets bumped (4.3). The bump goes in the job, after OverlayAPI returns success, not in OverlayAPI.

---

## 4. Design

### 4.1 Findings that shape the design

1. **Trash Generating Units are not purely Batch.** The geometry is rebuilt nightly, but the attributes the styles use come from a view over tables that users edit all day: OVTA scores, BMP and WQMP trash-capture status, land use block attributes. GeoServer shows those changes immediately because it never caches. Under versioned tiles with a long cache, they would wait for the next nightly bump.
   *Decided:* keep TGUs as versioned tiles, and bump the layer's version from the edit paths that feed the view as well as from the nightly job. A bump is one row update. The edit paths are listed in 4.3.
   *Also a performance risk:* a tile query against `vTrashGeneratingUnitLoadStatistic` runs a 15-table join per tile. If the measured tile time is poor, the fallback is a table of tile attributes written at the end of the nightly job, with the same bump rule.
2. **Parcels carry one live attribute.** `WQMPCount` (style `parcel_alt`, used on the OVTA pages) changes when a WQMP's parcels are edited, so it can't be baked into a PMTiles file that's rebuilt only when parcels are reloaded.
   *Decided:* the PMTiles file carries `ParcelID` and `ParcelNumber` only. A second, small Live layer (`ParcelsWithWqmp`, from a view of parcels that have a WQMP) draws the pink fill on top.
3. **Static layers need a fallback.** Parcels, Regional Subbasins and OCTA Prioritization each have a Data Hub resync job that can end by building the layer's PMTiles file. Jurisdictions has no resync, and a freshly restored QA or local database has no built files at all.
   *Decided:* **all four Static layers are PMTiles**, built at the end of each resync job, with a manual build for Jurisdictions. Every layer can also be served as API tiles from its view, and the manifest hands out the PMTiles URL only when a built file exists for the layer's current version. Until then the layer is served as API tiles, so a restored or local database never shows a blank map.
4. **Neptune.GDALAPI has no database access, and keeps it that way.** It parses user-uploaded files in native code, which is exactly the process that shouldn't hold a database login. So the PMTiles build can't read the view itself. The build is: a Hangfire job (in-process in Neptune.API) reads the view and streams the features to a file in blob storage, then calls a new GDALAPI endpoint that converts it. Hangfire runs one worker, so nothing else runs while a parcel build is in progress. Parcel reloads are manual and rare, so that's acceptable, but it should be measured.
5. **The PMTiles driver is unverified at runtime.** The MaxRev 3.13.3 native libraries contain the PMTiles and MVT driver symbols, and the same package at 3.13.1 is known to build PMTiles elsewhere. Nobody has called `Ogr.GetDriverByName("PMTiles")` in neptune yet. That is the first test in the slice.
6. **The public hostname isn't in this repo.** The SPA uses `mapserver.ocstormwatertools.org`; Terraform and Helm use `var.domainGeoserver`. The `mapserver` DNS records are managed by ESA outside this repo, so removing them at decommission is an internal step with no third party to coordinate.
7. **Layer access.** Neptune authorizes with role and jurisdiction attributes, and the API's fallback policy requires authentication. All ten layers start anonymous, as they are today, so the controller is `[AllowAnonymous]`. `Access` is a required argument with no default, so every entry spells out `LayerAccess.Anonymous` and the choice is visible in the PR that adds the layer. Because the API is called from the browser, anonymous tiles are a public surface: **each anonymous layer's `TileAttributes` list is reviewed and approved in the PR that adds the layer.** The lists in 4.2 hold IDs, jurisdiction IDs and styling values only.
8. **Map reads get their own database principal.** The map endpoints are anonymous, so they read under a reader-only principal that can see the map views and nothing else, not under the API's main identity. Section 4.10 covers it.

### 4.2 `Neptune.MapLayers` class library

A new project, referenced by Neptune.API (loaded with `AddApplicationPart`), Neptune.ExternalAPI (later, for public consumers) and Neptune.Jobs (for version bumps). It does not reference `Neptune.EFModels`: it reads views with parameterized SQL over a connection the host supplies, so it can be lifted into its own pod or ported to another app without dragging the entity model along. That connection is its own, opened as a reader-only database principal (4.10), not the API's `NeptuneDbContext` connection.

```
Neptune.MapLayers/
  Kit/                      ported app to app, unchanged
    MapLayer.cs             record + RefreshPattern, ServingMode, LayerAccess
    MapLayerFilter.cs       Filter.Int, Filter.IntList, Filter.String (allow-list)
    MapLayerFilterBinder.cs query string -> typed, parameterized predicates
    VectorTileEncoder.cs    geometry -> Mapbox vector tile
    MapLayerQueries.cs      tile / features / at / bbox SQL builders
    MapLayerVersions.cs     read (30 s in-process cache) and bump
    MapLayersController.cs  generic endpoints
    MapLayerOptions.cs      connection factory, caps, cache settings
  Layers/                   neptune's own
    MapLayerKey.cs          enum, generated to TypeScript through swagger
    NeptuneMapLayerRegistry.cs
```

**Registry entry shape**

```csharp
new MapLayer(
    Key: MapLayerKey.Delineations,
    View: "dbo.vGeoServerDelineation",
    IDColumn: "DelineationID",
    GeometryColumn: "DelineationGeometry4326",
    Refresh: RefreshPattern.Live,
    Serving: ServingMode.Tiles,              // Tiles | Pmtiles
    TileAttributes: ["DelineationID", "DelineationType", "DelineationStatus",
                     "IsAnalyzedInModelingModule", "TreatmentBMPID", "StormwaterJurisdictionID"],
    FeatureAttributes: [ /* what the GeoJSON endpoints return; a curated list */ ],
    PublicAttributes: null,                  // not published through ExternalAPI
    Where: null,                             // fixed predicate, e.g. "PriorityLandUseTypeID is not null"
    MinZoom: 10, MaxZoom: 16,
    Filters: [Filter.IntList("ids", "DelineationID"), Filter.Int("jurisdictionID", "StormwaterJurisdictionID")],
    TenantColumn: null,                      // optional; for multi-tenant apps. Not used in neptune.
    Access: LayerAccess.Anonymous);          // required, no default
```

`TenantColumn` is part of the kit type because other apps need it: when set, the API resolves the tenant server-side, always applies it, and puts it in the path and the version key. Neptune leaves it null on every layer. Its jurisdictions are public, and jurisdiction filtering is a display choice, not a security boundary.

**Neptune's entries** (the ten existing layers plus `ParcelsWithWqmp` from 4.1 #2)

| Key | Refresh | Serving | Tile attributes (what the styles and client filters need) |
|---|---|---|---|
| Parcels | Static | PMTiles | `ParcelID`, `ParcelNumber` |
| ParcelsWithWqmp (new view) | Live | Tiles | `ParcelID` |
| RegionalSubbasins | Static | PMTiles | `RegionalSubbasinID` |
| Jurisdictions | Static | PMTiles | `StormwaterJurisdictionID` |
| OCTAPrioritization | Static | PMTiles | ID and the four score columns |
| TrashGeneratingUnits | Batch | Tiles | `TrashGeneratingUnitID`, `StormwaterJurisdictionID`, `IsPriorityLandUse`, `TrashCaptureStatus`, `AssessmentScore`, `CurrentLoadingRate`, `LoadingRateDelta` |
| LoadGeneratingUnits | Batch | Tiles | `LoadGeneratingUnitID`, `RegionalSubbasinID` |
| LandUseBlocks | Batch | Tiles | `LandUseBlockID`, `StormwaterJurisdictionID`, `PriorityLandUseTypeID`, `PermitTypeID` |
| Delineations | Live | Tiles | as above |
| WaterQualityManagementPlans | Live | Tiles | `WaterQualityManagementPlanID`, `StormwaterJurisdictionID`, `TrashCaptureStatusTypeColorCode` |
| OnlandVisualTrashAssessmentAreas | Live | Tiles | `OnlandVisualTrashAssessmentAreaID`, `StormwaterJurisdictionID`, `Score`, `BaselineScore`, `ProgressScore` |

**Filters mostly move to the browser.** Every WMS filter neptune sends today is on a jurisdiction ID, a record ID or a status. Those columns are small, so they ride in the tile and the map filters with `setFilter`. Tile URLs then carry no filter parameters, which keeps the cache to one entry per tile per layer. The typed filter binder is still built, for the GeoJSON endpoints and because other apps need it for tiles.

### 4.3 `dbo.MapLayerVersion`

```sql
CREATE TABLE dbo.MapLayerVersion
(
    MapLayerVersionID int IDENTITY(1,1) NOT NULL CONSTRAINT PK_MapLayerVersion_MapLayerVersionID PRIMARY KEY,
    MapLayerKey varchar(100) NOT NULL CONSTRAINT AK_MapLayerVersion_MapLayerKey UNIQUE,
    Version bigint NOT NULL,
    PmtilesVersion bigint NULL,
    UpdatedAt datetime NOT NULL
)
```

- `Version` goes up whenever the layer's data changes. `PmtilesVersion` is the version the layer's built file is for. The file is used only while the two are equal, which is what makes the fallback in 4.1 #3 work: a resync bumps `Version`, the layer drops back to API tiles straight away, and it returns to PMTiles when the build records the new `PmtilesVersion`.
- `MapLayerVersions.BumpAsync(connection, key)` is a single `MERGE` that increments and returns the version. `GetAsync` reads all rows with a 30-second in-process cache.
- **Live layers are versioned too** (changed 2026-12-03, after measuring). Every save that changes a live layer's rows raises its version, so its tiles can be cached like any other layer's, by the browser and in the API's memory.
  - Saves through the database context are caught by `MapLayerChangeInterceptor`, registered on `NeptuneDbContext`, so callers don't have to remember. It knows which entities each layer is drawn from.
  - Writes that go round the change tracker (`ExecuteDelete`, `ExecuteUpdate`, stored procedures) call `MapLayerVersionBumps.BumpAsync` themselves. For delineations that is the three delete helpers and the four `pDelineationMakeValid` call sites.
  - A missed write path is the risk. Its cost is capped: a live layer's tiles are reused for at most five minutes under a version (`LiveTileCacheSeconds`), not a day.
  - An open map asks for the manifest again every 30 seconds while a live layer is showing, and after its own save, and repoints the layer when the version has moved.
  - Deriving the version from the data instead (a checksum over the layer) was tried and dropped: in SQL Server it cost 0.5–4 seconds per check for 10,000 geometries.

| Layer | Bumped by |
|---|---|
| Parcels | end of `OCGISService.RefreshParcels` (and the geometry backfill), which then enqueues the PMTiles build (4.6) |
| RegionalSubbasins | end of `RegionalSubbasinRefreshJob`, which then enqueues the PMTiles build |
| OCTAPrioritization | end of `OCGISService.RefreshOCTAPrioritizations`, which then enqueues the PMTiles build |
| Jurisdictions | nothing; its PMTiles build is run by hand (no resync exists for this layer) |
| LoadGeneratingUnits | end of `LoadGeneratingUnitRefreshJob` (both modes) |
| LandUseBlocks | end of `LandUseBlockUploadBackgroundJob`; `PUT land-use-blocks/{id}` |
| TrashGeneratingUnits | end of `TrashGeneratingUnitRefreshJob`; end of `LandUseBlockUploadBackgroundJob`; and, per 4.1 #1, the saves that change its styled attributes: OVTA finalize / return to edit / delete / bulk upload, land use block edit, BMP and WQMP trash-capture status changes, delineation save and delete |

### 4.4 Endpoints

All under `map-layers`, in `MapLayersController`. An unknown `layerKey` returns 404. An unknown or malformed query parameter returns 400.

| Endpoint | Returns | Notes |
|---|---|---|
| `GET map-layers` | Manifest: for each layer its key, serving mode, current version, zoom range and tile or PMTiles URL template | Cached 30 s. The map host reads it once per page. A PMTiles layer with no built file for its current version is listed with its tile URL instead (4.1 #3). |
| `GET map-layers/{layerKey}/tiles/{z}/{x}/{y}.pbf?v=` | `application/vnd.mapbox-vector-tile` | 204 for an empty tile or one below the layer's minimum zoom. |
| `GET map-layers/{layerKey}/features?ids=` and `POST …/features` (IDs in the body) | GeoJSON `FeatureCollection` with whole geometries | For highlight, zoom-to and edit forms. Capped, with a `Truncated` flag. |
| `GET map-layers/{layerKey}/at?longitude=&latitude=` | GeoJSON features under a point | Replaces the five WFS point lookups. |
| `GET map-layers/{layerKey}/in?bbox=` | GeoJSON features in a box (`west,south,east,north`) | Maximum box size and feature cap. |
| `GET map-layers/{layerKey}/pmtiles?v=` | `application/vnd.pmtiles` with range support | PMTiles layers only. |

**Tile query** (the approach was proven in an internal prototype): the view's 4326 column, filtered with `STIntersects` against the tile's bounds expanded by 1/16, geometry read as `STAsBinary()` and parsed with `WKBReader` one row at a time. A row that fails to parse is skipped and logged, so one bad geometry no longer blanks a layer. The encoder clips to the buffered tile, simplifies to half a tile-grid unit, and writes with `NetTopologySuite.IO.VectorTiles.Mapbox` at extent 4096. The record ID is written as the feature `id`.

**Bounds on work per request:** `z` 0–22 and `x`/`y` in range; a per-layer minimum zoom; a feature cap per tile; a SQL command timeout; an ID-list cap; a maximum bbox.

**Caching**

| Serving | `Cache-Control` |
|---|---|
| Live tiles, `v` equals the current version | `public, max-age=300` |
| Batch and Static tiles, `v` equals the current version | `public, max-age=86400, immutable` |
| Any tile, `v` missing or old | `public, max-age=30` |
| Manifest | `no-cache` |
| PMTiles under a version | `public, max-age=31536000, immutable`, `ETag` = version |
| GeoJSON | `no-cache` |

### 4.5 Changes in Neptune.API (host)

- Reference the library; `AddApplicationPart(typeof(MapLayersController).Assembly)`; register `MapLayerOptions` with the reader connection from 4.10.
- Add `application/vnd.mapbox-vector-tile` to response compression (`Startup.cs:89-96`).
- CORS (`Startup.cs:293-302`): expose `Content-Range`, `Accept-Ranges` and `ETag`, and allow the `Range` request header. The SPA and API are on different origins, and the PMTiles client reads byte ranges.
- Datadog: tag the map endpoints so they get their own latency and error monitors, and alert on the skipped-geometry warning count.
- Check each served geometry column's execution plan. SQL Server sometimes ignores a spatial index through a view and needs a hint.

### 4.6 PMTiles build

1. **Trigger.** Each Static layer's resync job enqueues `MapLayerPmtilesBuildJob(layerKey)` when it finishes: `OCGISService.RefreshParcels`, `RegionalSubbasinRefreshJob` and `OCGISService.RefreshOCTAPrioritizations`. A SitkaAdmin endpoint enqueues the same job by hand for any layer; that is the only trigger for Jurisdictions, and the way to build files after a database restore.
2. **Stage** (Neptune.Jobs, running in the API). Read the registry's view and tile attributes through the kit's reader connection (4.10), stream them to newline-delimited GeoJSON and upload it to blob storage, following `BlobStorageWritingJob<T>`. The GDAL API is handed a blob pointer and never a database login. It is streamed, not built in memory: 980k parcels is on the order of a gigabyte of GeoJSON.
3. **Convert** (Neptune.GDALAPI). New endpoint `POST ogr2ogr/geojson-to-pmtiles` with the same blob-pointer DTO style as the existing endpoints: source container and name, layer name, attribute list, min and max zoom, destination container and name. It downloads to local disk, runs the in-process `VectorTranslate` with `-f PMTiles -dialect OGRSQL -sql "SELECT …" -t_srs EPSG:4326 -dsco MINZOOM= -dsco MAXZOOM=`, and uploads the result with `IAzureStorage.UploadAsync`. The output dataset must be closed with `Close()` followed by `GC.SuppressFinalize`; without that, a double free crashes the process.
4. **Flip.** The file is written to `map-tiles/Parcels/{version}.pmtiles`, where `version` is the layer's data version when the build started. The job checks the blob is there, then records it as `PmtilesVersion`. A half-written file is never the current one, and a file built from data that changed mid-build is never used.
5. **Serve.** `GET map-layers/Parcels/pmtiles?v=` opens the blob as a seekable stream and returns `File(stream, "application/vnd.pmtiles", entityTag, enableRangeProcessing: true)`.
6. **Clean up.** Each build deletes versions more than a day old, keeping the previous one for rollback.

The `map-tiles` container is private and is created by hand in each environment's storage account, as the app's other containers were; neither service creates it. It has to exist before the first build in an environment (until then the build job fails and the layer stays on API tiles). The files are served through the API (decided). That avoids a public container and its CORS setup, and leaves room to restrict a layer later. If range requests turn out to load the single API replica, the fallback is a public container read directly by the browser.

The three small layers build in seconds. Only the Parcels build is long enough to hold up the Hangfire worker.

For scale: a comparable build of 509k parcels at zoom 12–16 took about 11 minutes and produced 94 MB. Neptune's parcels are about twice that.

### 4.7 MapLibre host

New folder `Neptune.Web/src/app/shared/components/map/`, separate from `leaflet/` so the two never mix.

| Piece | What it does |
|---|---|
| `neptune-maplibre-map` component | Creates the map; Esri raster basemaps switched by layer visibility (so overlays never need re-adding); navigation, scale and fullscreen controls; `ResizeObserver`; `map.remove()` on destroy; emits `mapReady`. Detects missing WebGL and shows a message instead of a blank box. |
| Worker, CSS, glyphs | `setWorkerUrl` plus an `angular.json` asset glob for `maplibre-gl-{worker,shared}.mjs`; MapLibre CSS in `styles`; self-hosted glyph PBFs under `assets/glyphs`, generated once with a script and committed (the glyph tool needs Linux, so it runs in the devcontainer). |
| `map-layer` component | One generic component, driven by a `MapLayerKey` and a style variant, replaces the ~15 WMS layer components. Inputs: `layerKey`, `styleVariant`, `filter`, `visible`, `interactive`. It reads the manifest, adds a vector or `pmtiles://` source, and adds the style layers. |
| `map-layer-styles.ts` | For each `MapLayerKey` and variant: the MapLibre style layers and the legend rows. The legend is HTML built from the same definition, so it can't drift from what's drawn. Validated in CI with `@maplibre/maplibre-gl-style-spec`. |
| Layer panel and legend | An Angular panel that replaces the grouped layer control and GetLegendGraphic. |
| Selection and identify | One API on the host: `identify` (click → `queryRenderedFeatures` on interactive layers → layer key, ID, properties), `select(layerKey, ids)`, `zoomTo(layerKey, id)`. Highlight and zoom fetch the whole feature from `features?ids=`, because a feature read from a tile is clipped to the tile. The hybrid grid calls the same API. |
| `MapDrawService` | Wraps terra-draw: polygon draw, vertex edit with midpoints, delete, self-intersection validation. Returns GeoJSON in 4326. Replaces `LeafletHelperService.setupGeomanControls`. |
| PMTiles protocol | Registered once for the app with `addProtocol("pmtiles", …)`. |

These pieces follow MapLibre hosts already running in other ESA applications. Package versions in use there: `maplibre-gl` 6.19, `pmtiles` 4.5, `terra-draw` 1.40, `terra-draw-maplibre-gl-adapter` 1.5.

Neptune's other Leaflet pieces map as follows.

| Today | Replacement |
|---|---|
| Marker clusters (BMPs) | GeoJSON source with `cluster: true` and circle/symbol layers |
| Draggable BMP marker, lat-lon picker | `Marker({ draggable: true })` |
| OCGIS stormwater network (`esri.dynamicMapLayer`) | Raster source on `…/Stormwater_Network/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&f=image` |
| Drainage trace arrows (`leaflet-arrowheads`) | Line layer plus a symbol layer with `symbol-placement: line` |
| Touch-only gesture handling | `cooperativeGestures`, enabled only on coarse-pointer devices to keep today's desktop behaviour |
| Popups hosting Angular components (OCTA detail) | `Popup.setDOMContent` with a component created by `createComponent` and destroyed on close |
| Nominatim search | Unchanged; it is plain HTTP |

**Change detection.** Neptune registers no zone change-detection provider, so on Angular 21 it runs zoneless (`zone.js` is still listed in `angular.json` polyfills). The host and layer components keep state in signals and set them directly from MapLibre callbacks, with no `NgZone` wrapping. Observables for `| async` are assigned in `ngOnInit`, per the existing project rule.

**Requests bypass the interceptor.** MapLibre fetches tiles in a worker, so the Auth0 interceptor never sees them. That is fine while every layer is anonymous. A layer that later needs auth uses `transformRequest` with a token refreshed in the background.

### 4.8 Page migration order

Each page moves whole. Leaflet and MapLibre never share a map.

| Wave | Pages | What it proves |
|---|---|---|
| 0 | Vertical slice (section 5), on its own branch. Once it is measured and reviewed, the kit merges through ordinary PRs without the preview page. | Tiles, PMTiles, identify, edit, timings |
| 1 | Point pickers (`lat-lon-picker`), then view-only detail pages: treatment BMP, load generating unit, regional subbasin, revision request, OVTA area, observations map, project detail, WQMP detail | Host, basemaps, markers, reference layers, single-feature highlight |
| 2 | Hybrid grid pages: jurisdictions, regional subbasins, load generating units, parcels, WQMPs, treatment BMPs, land use blocks, OVTA areas | The shared selection API in both directions; clustering |
| 3 | Trash home and the home field-actions panel | The TGU styles, style switching, point identify across layers |
| 4 | Planning map, OCTA dashboard, project workflow steps, project-list export links | OCTA choropleth, Angular popups, BMP placement, the export replacement from section 2 |
| 5 | OVTA workflow and OVTA area edit-location | Parcel multi-select and drawing on the field tablets (first tablet test is in the slice) |
| 6 | Delineation map (finish beyond the slice), new revision request, WQMP edit-boundary and edit-parcels, create-inventoried-BMP modal | The remaining editors |
| 7 | Remove `leaflet` and its plugins from `package.json`, the `leaflet/` folder, `wfs.service.ts`, `leaflet-helper.service.ts`, `geoserverMapServiceUrl`, and the grouped-layer-control script; update `.claude/skills/migrate-map` and `plan-story` | "Nothing imports Leaflet" |

Before the release that ships wave 7: side-by-side screenshots of each page against GeoServer, and a load test on the busiest map (trash home) against a production-sized database, watching the API's CPU, memory and SQL connection pool (the API runs one replica).

### 4.9 After the maps move

Not designed in detail here; listed so nothing is forgotten.

- **Outside consumers.** No access-log check is planned (decided). If an outside GIS consumer of the map host turns up before decommission, it moves to OGC API – Features on Neptune.ExternalAPI, which today serves only authenticated tabular endpoints and no geometry.
- **Decommission, one release after the maps ship.** Everything that exists only for GeoServer: its Helm subchart, pipeline stage and Terraform resources, its database user, the Datadog synthetic (replaced with one that fetches a known tile), the `geoserver` services in `docker-compose` and `.devcontainer`, the `Neptune.GeoServer/` folder, the GeoServer-only database objects in 1.1, and the `mapserver` DNS records.
- **Done check.** Each database principal is checked with `fn_my_permissions` (4.10): the map reader and the ExternalAPI identity must have no access to tables outside what they serve.

### 4.10 Database identity

The map endpoints are anonymous, so the map code reads under a principal that can see the map views and nothing else.

| Step | Change | Why |
|---|---|---|
| 1 | A `MapLayerReader` database role, defined in the DacPac beside `Security/db_executor.sql`, with `GRANT SELECT` on the registered map-layer views and on `dbo.MapLayerVersion` only. Membership is granted in the pipeline, as it is for `db_executor`. | The registry names what a layer may read; the database then enforces it. A registry or kit bug that points at another table fails with a permission error. |
| 2 | The map kit inside Neptune.API opens its connections as a second, reader-only identity (`neptune-<env>-maplayer-identity`) that is a member of `MapLayerReader` and nothing else. It is federated to the API's service account. The kit takes its own connection string (`MapLayerConnectionString`), which names that identity's client ID. | Anonymous map requests never run under the identity that can write. This catches kit bugs. It does not contain code execution inside the API pod, which could request either identity; only moving the map endpoints to their own pod would. |
| 3 | Neptune.ExternalAPI gets its own identity, federated only to the `neptune-externalapi` service account, in `MapLayerReader` plus `SELECT` on the views its existing endpoints read (and `EXECUTE` on any procedure they call; to be listed). No write roles. | A pod can only get tokens for identities that trust its service account, so this is real containment for the public-facing API. |
| 4 | Neptune.GDALAPI stays without a database identity. Later, give it its own identity for blob access, scoped to the tile and staging containers. | It runs native parsers on uploaded files. |

Version bumps are writes, so they stay on the main identity: the jobs and endpoints in 4.3 call `MapLayerVersions.BumpAsync` on the `NeptuneDbContext` connection, and the kit only reads the table.

**Timing (decided).** Step 1 and the separate `MapLayerConnectionString` setting are built in the slice. Step 2, the second identity with its Terraform and pipeline grant, arrives in the first PR that deploys map endpoints, so they never run under the main identity in QA or production. Steps 3 and 4 follow separately.

Locally and in tests, `MapLayerConnectionString` defaults to `DatabaseConnectionString`. An integration test covers the role itself: `EXECUTE AS USER` a test principal in `MapLayerReader`, run a tile query (succeeds) and a `SELECT` from a table outside the map views (denied).

**Provisioning and verification.** The new identities and their federated credentials go in `neptune.tf`; their database users go through the pipeline's `db-aad-user.yml` step. After each environment's deploy, someone holding `IMPERSONATE` runs:

```sql
EXECUTE AS USER = N'<principal>';
SELECT permission_name FROM fn_my_permissions(NULL, 'DATABASE');
SELECT permission_name FROM fn_my_permissions('<a table outside the map views>', 'OBJECT');
REVERT;
```

The second query must return no rows for the map reader and for the ExternalAPI principal.

---

## 5. First vertical slice

**Goal:** one Static layer and one Live layer, end to end on one page, so tile timings and the editing flow are measured before the rest is built.

**Page:** a new route beside the existing delineation map (for example `/delineation/delineation-map-preview`). The existing Leaflet page stays untouched until wave 6. The preview page has basemaps, **Parcels (PMTiles)** and **Delineations (live tiles)**, and nothing else.

**Where it lives (decided):** on its own branch, not merged or deployed. Measurements come from local runs against a production-sized database. The preview page itself is never merged; the kit behind it merges once the slice is reviewed.

**Backend**

1. `Neptune.MapLayers` with the kit and two registry entries (Parcels, Delineations).
2. `dbo.MapLayerVersion`, and the `MapLayerReader` role with `SELECT` on it and on the two views. The kit reads through `MapLayerConnectionString`. The second identity (4.10 step 2) is not part of the slice, because nothing in it deploys.
3. `MapLayersController`: manifest (including the fallback to API tiles when no PMTiles file exists), tiles, `features`, `at`, `pmtiles`.
4. API host changes from 4.5 (compression, CORS, application part).
5. GDALAPI `ogr2ogr/geojson-to-pmtiles`, `MapLayerPmtilesBuildJob`, the `map-tiles` container, and a SitkaAdmin endpoint to enqueue the build.

**Frontend**

6. `neptune-maplibre-map`, worker and CSS wiring, glyphs, the PMTiles protocol.
7. `map-layer` and `map-layer-styles.ts` with the `parcel` and `delineation` styles and their legends.
8. Identify a delineation, fetch it whole from `features?ids=`, highlight it and zoom to it.
9. Edit it with `MapDrawService` (move vertices, add midpoints), save through the existing `PUT delineations/for-treatment-bmp/{id}`, then reload the delineation source with a fresh `?v=`. Draw a new polygon for a BMP that has none.

**Tests**

| Test | Where |
|---|---|
| `Ogr.GetDriverByName("PMTiles")` exists and can create a data source | `Neptune.Tests/GdalVectorOperationsTests.cs` |
| GeoJSON → PMTiles round trip on a small fixture: the file opens and has the expected layer and feature count | Neptune.Tests |
| Encoder: tile bounds maths, buffer, clip, simplify, empty tile, feature ID written | Neptune.Tests (no database) |
| Filter binder: known parameter binds; unknown parameter → 400; non-integer → 400; ID list over the cap → 400 | Neptune.Tests (no database) |
| Tile endpoint against the database: valid MVT; a known delineation's ID is in a known tile; a row with unreadable geometry is skipped and logged; unknown layer key → 404; below minimum zoom → 204; reachable anonymously | Neptune.Tests (rolled-back transaction, as `DelineationMakeValidTests` does) |
| Version: bump increments; tile cache headers differ for current, stale and missing `v` | Neptune.Tests |
| `MapLayerReader`: a principal in the role can run a tile query and cannot read a table outside the map views | Neptune.Tests (rolled-back transaction) |
| Every registry entry states its `Access`, and every view it names is granted to `MapLayerReader` | Neptune.Tests (no database for the first half) |
| Style lint with `@maplibre/maplibre-gl-style-spec` | `npm run lint` / CI |

**Measurements to record in this document**

| Measure | How |
|---|---|
| Delineation tile time and size (raw and compressed) at zoom 10–18, in the densest area | Local production copy, warm; with the execution plan checked for the spatial index |
| Parcel staging: time and file size for 980k parcels | Job log |
| PMTiles build: time, output size, peak memory of the GDALAPI container | Job log, container stats |
| PMTiles range requests per map view, and API time for each | Browser network panel |
| Time to first complete draw, old page against the preview page, same view | Browser performance panel |
| Edit round trip: save to the corrected shape visible | Stopwatch on the preview page |
| Parcels served as API tiles (the fallback path) at zoom 12–16: tile time and size | Local production copy, before the PMTiles file is built |
| The same edit on a field tablet | A representative tablet. The slice isn't deployed, so the tablet has to reach the developer machine's dev server. |

**Done when:** the tests pass and the table above is filled in.

### What the slice answered (2026-12-03)

The slice was built to answer the questions that could have stopped this approach. The figures behind each answer are in the results below.

| Question | Answer |
|---|---|
| Are the new tiles faster than the existing map's at every zoom, including the county view? | Yes, after rework. A county-zoom delineation tile went from 870 ms and 222 KB to about 100 ms and 14 KB; the existing map takes 239 ms for the two tiles covering the same area. Zoomed in, a tile takes 17–25 ms, and 3–13 ms once cached. |
| Does the PMTiles driver in the GDAL build work? | Yes, on Windows and in the Linux container. The real job built a file for 984,748 parcels in 318 s. |
| Can the GDAL API build tiles without a database login? | Yes. The job stages the layer to blob storage and hands the GDAL API a blob pointer. |
| Is serving a PMTiles file through the API fast enough? | Yes from a developer machine: 66–100 ms per range request, once the storage client's read-ahead was reduced. |
| Does edit, save and redraw work on a live layer? | Yes. Save to redrawn tiles took 914 ms, and a second open tab showed the edit within 30 seconds. |
| Can the map learn that data changed without reading the data again? | Yes. A save raises the layer's version through an interceptor; writes that bypass the change tracker raise it explicitly. |
| Can the database enforce what the map code may read? | Yes. A test principal in `MapLayerReader` reads every layer and is denied everything else. |
| Can an existing page move without losing anything? | Yes for a view-only page. The Treatment BMP detail map has every layer it had before. |

Things the slice found that the design did not anticipate:

- Several SQL Server spatial patterns are 10 to 100 times slower than they look: a `CASE` over a geometry, several spatial calls in one select list, `Reduce()`, and a checksum over a whole layer. Splitting the work into two statements with the test in `WHERE` avoided all of them.
- Simplifying before clipping, and sending shapes too small to see as dots, were both needed to beat the existing map when zoomed out.
- Where shapes overlap, a click returned the large one underneath. The layer now reports every feature under a click and the page picks the smallest.
- The storage client's default read-ahead made each small range request fetch 4 MB.

Still open:

- Range requests for a PMTiles file from inside the cluster. They have only been timed from a developer machine.
- A field tablet.
- First-draw time against the existing Leaflet page on the same view.
- Labels. The font files are not built, so parcel numbers are not shown and cluster counts are drawn as HTML.
- Drawing a new delineation for a BMP that has none. Only reshaping an existing one was tried.
- Selecting features on a reference layer. No migrated page needs it yet.
- The pages with their own layers and filters: the trash maps, the planning maps and the OVTA workflow.

### Results so far (2026-12-02)

Measured on a developer machine against a local copy of production. Tile times are the median of five warm runs of the endpoint, in process, without network or response compression time.

**Delineation tiles** (about 9,600 delineations; the tile at each zoom over the densest area)

The existing GeoServer times are for the same tile areas, requested the way the Leaflet page does (a 256-pixel picture each for the Verified and the Provisional layer), from production over the internet.

| Zoom | First version: time, compressed size | Now: features | Now: time | Now: compressed size | Existing GeoServer: two pictures |
|---|---|---|---|---|---|
| 7 | — | 846 | 98 ms | 6 KB | — |
| 8 | — | 1,630 | 111 ms | 12 KB | — |
| 9 | 869 ms, 222 KB | 2,125 | 96 ms | 14 KB | 239 ms, 20 KB |
| 10 | 910 ms, 250 KB | 3,465 | 179 ms | 38 KB | 234 ms, 34 KB |
| 11 | 724 ms, 206 KB | 2,694 | 191 ms | 68 KB | 213 ms, 41 KB |
| 12 | 363 ms, 143 KB | 1,848 | 137 ms | 71 KB | 152 ms, 52 KB |
| 13 | 29 ms, 39 KB | 877 | 25 ms | 37 KB | 105 ms, 14 KB |
| 14 | 18 ms, 6 KB | 118 | 17 ms | 6 KB | 104 ms, 27 KB |
| 15–18 | 17 ms, under 2 KB | 2–23 | 17 ms | under 2 KB | not measured |

The first version was slower than GeoServer below zoom 13, because a vector tile carried every outline in its area while GeoServer sends a fixed-size picture. Two changes fixed that:

1. **The encoder.** Four fifths of the time was in clipping and simplifying, not in the database. Simplifying before clipping, with a plain Douglas-Peucker pass and the faster overlay, cut encoding from 600–700 ms to 45–130 ms.
2. **An overview for zoomed-out tiles.** Up to zoom 12, a delineation that would cover less than 4 screen pixels is sent as a dot instead of its outline, carrying only its type and status, and dots on the same spot are sent once. The map shows the same picture, and a county-level tile drops from 145 KB to 14 KB. This is a per-layer registry setting (`MapLayerOverview`).

3. **Versioned tiles kept in memory.** The API keeps each encoded tile in a size-bounded memory cache, keyed by layer, data version, tile address and filter, so a tile is built once per version however many people ask for it. Over HTTP on a developer machine, a tile already built came back in 3–13 ms at every zoom (the first request for it pays the times in the table). Raising the version, as a save does, was visible in the manifest about 2 seconds later, and the next request built a fresh tile.

For the same view on screen the gap is wider than the table shows: the Leaflet page loads about four times as many tiles as MapLibre does (256-pixel against 512-pixel tiles), and loads each one twice. MapLibre's zoom numbers also run one lower than Leaflet's for the same view.

The layer's minimum zoom is now 7. Its query scans the delineation table instead of using the spatial index; at this row count that costs about 17 ms. One SQL Server finding worth keeping: choosing per row between an outline and a point inside a single statement (a `CASE` over the geometry) took 8 seconds, while two statements with the size test in the `WHERE` clause take under 100 ms together.

**Parcel tiles from the database** (the fallback path; about 980,000 parcels, densest area)

| Zoom | Features | Raw | Brotli | Time |
|---|---|---|---|---|
| 12 | 19,996 (cut short at the 20,000 cap) | 1,401 KB | 533 KB | 912 ms |
| 13 | 1,398 | 104 KB | 56 KB | 73 ms |
| 14 | 1,206 | 98 KB | 56 KB | 64 ms |
| 15 | 432 | 37 KB | 18 KB | 21 ms |
| 16 | 14 | 2 KB | 1 KB | 4 ms |

The layer's minimum zoom is set to 13 as a result. This query does use the parcel spatial index.

**Parcels PMTiles build** (zoom 13–16, conversion run in process on Windows)

| Step | Result |
|---|---|
| Features staged | 979,555 |
| Staging the view to newline-delimited GeoJSON | 8 s, 827 MB |
| PMTiles build | 505 s (8.4 minutes) |
| PMTiles file | 118 MB |
| Peak memory of the building process | 223 MB |

**The same build as the real job** (devcontainer, 2026-12-03): queued from the preview page, staged to blob storage, converted by the GDAL API on Linux, and written back.

| Step | Result |
|---|---|
| Parcels in that database | 984,748 |
| Whole job, queue to file recorded | 318 s (5.3 minutes) |
| PMTiles file in blob storage | 118 MB |
| Afterwards | The staged file was removed, the manifest listed Parcels as served from the PMTiles file, and the API answered byte-range requests for it with 206 |

The whole job on Linux, including two transfers to blob storage, took less time than the conversion alone did in process on Windows.

**Preview page in a desktop browser** (signed out, so view and identify only; map endpoints served from a local folder, not blob storage)

| Measure | Result |
|---|---|
| Browser navigation start to the map's first idle | 1.8 s (0.8 s of it after the page component was created) |
| PMTiles byte-range requests for one view of parcels at zoom 13–14 | 8 requests, median 10 ms, slowest 31 ms |
| Fetching one whole delineation by id for the highlight | 28 ms |
| Both layers at zoom 13.6 | Parcel outlines from the PMTiles file and delineations in all six styles drew correctly, with no console errors |
| Click a delineation | The whole feature was fetched, outlined and zoomed to, and its details were shown |
| Edit a boundary and save (signed in, in the devcontainer, 2026-12-03) | Saved. The API answered in 627 ms and the map had redrawn the new shape from fresh tiles 914 ms after the Save click. The layer's version went up, and the manifest carried the new version at once. |
| Navigation start to first idle, in the devcontainer | 566 ms |
| A second open tab, after an edit saved in the first | Picked up the new shape within 30 seconds, with no reload |

Two things the first browser run showed, both since dealt with:

- Zooming to a large delineation could land below the layer's minimum zoom, hiding the layer. The overview removed that floor: a delineation large enough to fill the view is always drawn as an outline.
- Where delineations overlap, a click picked the large one underneath. A click now reports every feature under it, and the page fetches them and selects the smallest.

**Tests:** 72 pass: 33 on the kit without a database, 24 on the endpoints, versions, tile cache and the reader role against a database, 4 on how saves raise a layer's version, 6 on the PMTiles staging and conversion, and 5 through a real HTTP pipeline. The HTTP tests were added after a manual check found that an undeclared tile parameter returned 406 instead of 400; the cause was the tile action's content type being applied to its error responses.

**Not done or not measured yet:**

- PMTiles range requests from inside the cluster. From a developer machine, through the API from blob storage, each range takes 66–100 ms (10 ms from a local folder; a bare request to the storage endpoint is 18 ms). It was 0.4–0.5 s at first, because the storage client's 4 MB default read-ahead was fetched for every small range; setting it to 256 KB fixed that. Each request still makes two calls to storage, one for the blob's properties and one for the bytes; caching the properties per file version would remove the first.
- First-draw time against the existing Leaflet page on the same view.
- A field tablet.
- Labels: the glyph files have not been built, so parcel numbers are not shown.
- Drawing a new delineation for a BMP that has none.

### First migrated page: Treatment BMP detail (2026-12-02)

The Location & Map card on `/treatment-bmps/{id}` is the first existing page moved off Leaflet and GeoServer. It was chosen because it uses most of the reference layers and no editing, so it forced the shared pieces the later pages need.

**Layers added to the registry**

| Layer | Class | Zoom | Version raised by |
|---|---|---|---|
| RegionalSubbasins | Static (PMTiles, API tiles until a file is built) | 11–16 | the regional subbasin refresh |
| Jurisdictions | Static (same) | 6–14 | nothing in this repository writes it |
| WaterQualityManagementPlans | Live | 7–16 | saves to a plan's boundary, jurisdiction or trash capture status; deleting a plan |

**Tile times** (densest area, median of five warm runs, read from the database)

| Layer | Zoom | Features | Brotli | Time |
|---|---|---|---|---|
| RegionalSubbasins | 11 | 2,109 | 76.7 KB | 98 ms |
| RegionalSubbasins | 12 | 621 | 26.7 KB | 28 ms |
| RegionalSubbasins | 13–15 | 228–26 | 11.6–1.4 KB | 13–4 ms |
| Jurisdictions | 6–8 | 35 | 2.6–6.0 KB | 10–11 ms |
| Jurisdictions | 9–13 | 24–4 | 5.8–1.4 KB | 53–12 ms |
| WaterQualityManagementPlans | 7–12 | 825–216 | 3.5–8.4 KB | 53–70 ms |
| WaterQualityManagementPlans | 13–14 | 14–6 | 0.8–0.5 KB | 10 ms |

The regional subbasin outline is only drawn from zoom 12, as in the GeoServer style, so the zoom 11 tile is fetched by nothing today; the layer's minimum zoom can be raised to 12 if no page needs it lower.

**Shared pieces built** (`shared/components/map/`)

- `map-layer-order.ts`: one draw order for every kind of layer component, by `sortOrder`.
- `map-geojson-layer`: GeoJSON a page already holds (here, the BMP's delineation).
- `map-raster-layer` and `map-raster-sources.ts`: pictures drawn by another server (here, the County's stormwater network, through the ArcGIS `export` operation, one image per tile).
- `map-point-cluster-layer` and `map-inventoried-bmps-layer`: pins with numbered clusters and a popup. The cluster numbers are HTML over the map, because the map has no font files yet.
- `map-marker`: one pin for the record a page is about.
- `map-layer-panel`: the list of layers with a switch and legend each, under the basemap picker.

**Behaviour that differs from the Leaflet page**

- The inventoried BMP list is fetched when the layer is first switched on, not on every page view.
- A live layer that is switched off does not check for new versions; it catches up when switched on. Layers checking at the same moment share one read of the layer list.
- The stormwater network is asked for per tile, so a symbol can be cut at a tile edge. The Leaflet page asked for one image per view.

**Checked:** in a desktop browser, signed out: the map opens on the BMP and its delineation, every layer switches on and draws, a pin's popup links to its BMP, a cluster opens when clicked, and the map still pans beside the open layer panel. 73 backend map-layer tests and 36 web specs pass.

**Not done:** a selection and identify API on the map host. This page selects nothing, so it is left for the first page that does.

---

## 6. Review decisions (2026-12-02)

| # | Question | Decision |
|---|---|---|
| 1 | How fresh are Trash Generating Unit colours? (4.1 #1) | Versioned tiles, with the version bumped by the edits that feed the view as well as by the nightly job. |
| 2 | How are parcels that have a WQMP shown? (4.1 #2) | A small live layer, `ParcelsWithWqmp`, drawn over the parcel file. |
| 3 | Which static layers are PMTiles? (4.1 #3) | All four. Each falls back to API tiles until a file has been built for it. Jurisdictions is built by hand. |
| 4 | What replaces the shapefile downloads? (section 2) | File Geodatabase exports through the GDAL API. |
| 5 | How is a PMTiles file delivered? (4.6) | Through the API, from a private container. |
| 6 | Where does the slice live? (section 5) | On its own branch, not deployed. The kit merges after the slice is reviewed; the preview page does not. |
| 7 | When are field devices tested? | In the slice, on a representative tablet. |
| 8 | Is there an access-log check for outside users? (4.9) | No. |
| 9 | Who approves the public tile attribute lists? (4.1 #7) | Reviewed and approved in the PR that adds each layer. |
| 10 | When is the reader-only identity added? (4.10) | The role and the separate connection setting in the slice; the identity with the first PR that deploys map endpoints. |