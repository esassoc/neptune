---
name: migrate-map
description: Put a map on a page, or change one, using the MapLibre map components and the layers the API serves.
allowed-tools: [Read, Glob, Grep, Edit, Write, Bash(dotnet build:*), Bash(npm run gen-model:*)]
argument-hint: <EntityName>
---

# Map Skill

When the user invokes `/migrate-map <EntityName>`:

## Overview

Every map in Neptune.Web is drawn with MapLibre GL by the components in `src/app/shared/components/map/`. The layers come from Neptune.API's `map-layers/*` endpoints (the `Neptune.MapLayers` project), not from a separate map server. There is no Leaflet in the web app; do not add it back.

Read the closest existing page before writing a new one. Good references:

| Kind of page | Reference |
|---|---|
| Detail page with a record's own shape and reference layers | `pages/wqmps/wqmp-detail`, `pages/treatment-bmps/treatment-bmp-detail` |
| Grid with a map beside it | `pages/jurisdictions`, `pages/parcels`, `pages/treatment-bmps` (list) |
| Styles switched by a control | `pages/trash-module/trash-home` |
| Draw or reshape a polygon | `pages/wqmps/wqmp-detail/edit-boundary`, `pages/delineation/delineation-map` |
| Pick parcels or other shapes on the map | `pages/wqmps/wqmp-detail/edit-parcels` |
| Pick a point | `shared/components/lat-lon-picker` |

---

## 1. How a map is put together

The host is `neptune-maplibre-map`. Layers are **siblings of the host, not children**: each takes the host's `map()` signal and draws on it. Only controls that sit on the map (the layer panel, the polygon editor's buttons) go inside the host.

```html
<neptune-maplibre-map #entityMap height="500px" [bounds]="bounds" [boundsPadding]="50">
    <map-layer-panel mapTopRight [map]="entityMap.map()" [items]="mapLayerItems()" (visibleChange)="setMapLayerOn($event)"></map-layer-panel>
</neptune-maplibre-map>

<!-- The layers draw on the map above; none renders anything here. A higher sortOrder is drawn on top. -->
<map-layer-features [map]="entityMap.map()" [layerKey]="MapLayerKey.WaterQualityManagementPlans" [ids]="[entity.EntityID]" [styleLayers]="boundaryStyleLayers" [sortOrder]="10"></map-layer-features>
<map-layer [map]="entityMap.map()" [layerKey]="MapLayerKey.Delineations" styleVariant="delineationVerified" [visible]="layersOn().delineations" [sortOrder]="20"></map-layer>
<map-point-cluster-layer [map]="entityMap.map()" [data]="treatmentBMPs" pinColor="orange" pluralNoun="BMPs" [sortOrder]="30"></map-point-cluster-layer>
```

Host inputs: `height`, `bounds` (`MapBounds`: west, south, east, north; defaults to Orange County), `boundsPadding`, `initialBasemap`, `showBasemapPicker`, `showLocationSearch`, `showDrainageAreaTrace`. The host refits when `bounds` changes to different numbers. Helpers for bounds are in `map-bounds.ts`: `boundsOfBoundingBox` (for the API's `BoundingBoxDto`), `boundsOfGeoJSON`, `boundsOfPoints`.

Draw order is the `sortOrder` input on each layer component, not the order of the tags.

---

## 2. Which component draws what

| What you have | Component | Notes |
|---|---|---|
| A layer the API serves, drawn across the map | `map-layer` | `layerKey` + `styleVariant`. `filter` is a MapLibre filter applied in the browser. `[interactive]="true"` gives `(featureClick)`. |
| A few records of a served layer, by id | `map-layer-features` | Fetches the whole shapes; `[fitBounds]="true"` zooms to them. Use for "this record's own shape" and for a highlighted selection. |
| A set of shapes the user toggles on the map | `map-layer-selection` | Two-way `ids`; `(toggled)` and `(refused)`. Used by the parcel pickers. |
| The page's own GeoJSON | `map-geojson-layer` | `data` + `styleLayers`. `interactive`, `(featureClick)`, `hoverKey`. |
| Points | `map-point-cluster-layer` | Pins are HTML markers a keyboard can reach. `[cluster]="false"` for a handful; `idProperty` + `selectedID` for a selected pin. |
| One point | `map-marker` | |
| The standard reference layers and their panel rows | `map-reference-layers` | Regional subbasins, stormwater network, jurisdictions, WQMPs, delineations, inventoried BMPs. `startOn` lists the ones switched on at first. |
| An OVTA area and its transect | `map-ovta-area-layer` | By `areaID` or `assessmentID`. |
| Tiles another server draws | `map-raster-layer` | The OCGIS stormwater network uses it. |
| A polygon the user draws or reshapes | `map-polygon-editor` | Inside the host. Two-way `geometry`; handles multi-part shapes and holes. |
| A grid with a map | `map-grid` | Wraps the host and `neptune-grid`. See section 4. |
| "Zoom in to see this layer" | `map-zoom-hint` | For layers with a minimum zoom (parcels, regional subbasins). |

Styles for served layers live in `map-layer-styles.ts`, keyed by `MapLayerKey` then by style variant, and the legend is built from the same definition. Use `outlineStyleLayers(color, width, fillOpacity)` and `highlightStyleLayers()` for the page's own shapes rather than writing paint objects by hand.

The layer panel (`map-layer-panel`) takes `MapLayerPanelItem[]` (`key`, `title`, `visible`, `legend`) and reports `(visibleChange)`. Keep the on/off state in a signal on the page and bind each layer's `[visible]` to it.

---

## 3. Detail page

1. Get bounds for the record: a `BoundingBoxDto` from the API through `boundsOfBoundingBox`, or let `map-layer-features` fit to the record's shape with `[fitBounds]="true"`.
2. Draw the record's own shape with `map-layer-features` (served layer, by id) or `map-geojson-layer` (data the page already has).
3. Add `map-reference-layers` when the old page offered the reference layers. They start off unless `startOn` names them.
4. Show a "no location" message instead of an empty map when the record has no shape and no point.

A page does not need a `HasBoundary` flag or its own GeoJSON endpoint when the shape is in a served layer: ask for it by id.

---

## 4. Grid page with a map

```html
<map-grid #grid [rowData]="rows$ | async" [columnDefs]="columnDefs" downloadFileName="entities" entityIDField="EntityID" [bounds]="mapBounds">
    <map-layer-panel mapTopRight [map]="grid.map()" [items]="mapLayerItems()" (visibleChange)="setMapLayerOn($event)"></map-layer-panel>
</map-grid>

<map-layer [map]="grid.map()" [layerKey]="MapLayerKey.Jurisdictions" styleVariant="jurisdictionOrange" [interactive]="true" [sortOrder]="10" (featureClick)="grid.selectFromMap($event.id)"></map-layer>
<map-layer-features [map]="grid.map()" [layerKey]="MapLayerKey.Jurisdictions" [ids]="grid.selectedIDs()" [styleLayers]="selectedStyleLayers" [fitBounds]="grid.selectedInGrid()" [sortOrder]="20"></map-layer-features>
```

A row picked in the grid zooms the map to it; a shape picked on the map selects its row without moving the map.

---

## 5. Serving a new layer

Do this only when no existing layer has the data. Each step is needed; the web build fails until the last one is done.

1. **View.** A database view with an integer id column and a geometry column in EPSG:4326. Leave out shapes SQL Server calls invalid (`STIsValid() = 1`), or one bad row stops the layer drawing.
2. **Registry entry** in `Neptune.MapLayers/Layers/NeptuneMapLayers.cs`, and the key in `MapLayerKey.cs`. Read the neighbouring entries: `Refresh`, `Serving`, `MinZoom`/`MaxZoom`, `Filters`, `Access`, and `Overview` for layers that are slow zoomed out.
3. **Attributes are public.** `TileAttributes` and `FeatureAttributes` can be read without signing in. Keep them to ids and what a style or popup needs, never names, addresses or contact details, and list them in the PR for approval.
4. **Grant** `SELECT` on the view to `MapLayerReader` in `Neptune.Database/Security/MapLayerReader.sql`. The map endpoints read as that role and nothing else.
5. **Version bump.** Tiles are cached per layer version. Whatever changes the data must raise the version: a rule in `MapLayerChangeInterceptor` for edits saved through EF, an explicit `MapLayerVersionBumps` call for `ExecuteDelete`, stored procedures and jobs. Both are in `Neptune.EFModels/Entities/MapLayerVersionBumps.cs`.
6. **Tests** in `Neptune.Tests` beside the other `MapLayer*Tests`.
7. **Client key.** `dotnet build Neptune.API` regenerates `swagger.json`; then run `/codegen` and keep `model/map-layer-key.ts`.
8. **Style** in `map-layer-styles.ts`. `MAP_LAYER_STYLES` must have an entry for every `MapLayerKey`.

Measure a new layer's tiles at county zoom before calling it done. Spatial expressions in a view's select list are slow; a `WHERE` on a derived column can be slower still.

---

## 6. Rules

- The app is zoneless. Keep map state in signals; assign anything a template reads with `| async` in `ngOnInit`.
- Do not import `maplibre-gl` in a spec. Put logic worth testing in a plain `.ts` file beside the component (see `map-draw-rings.ts`, `planning-map-shapes.ts`) and test that.
- A marker that has a popup must be reachable by keyboard: use `map-point-cluster-layer` or `map-marker`, not a bare `maplibregl.Marker`.
- A layer drawn with only an outline takes clicks along the line. `map-layer` with `[interactive]="true"` adds an unseen fill so a click anywhere inside counts.
- Tiles are cached by the browser for a day per version. After changing what a tile holds without raising the version, check with a request, not the map.
- A file download belongs to the API (see the File Geodatabase exports), never to a link at another server.

---

## 7. Checklist

- [ ] Read the closest existing page and matched its layout
- [ ] Layers are siblings of the host and take `map()`
- [ ] Each layer has a `sortOrder`; the selected or edited shape is on top
- [ ] Layer on/off state is a signal, bound to the panel and to each layer
- [ ] Opening view is right for a record with a shape, with only a point, and with neither
- [ ] New served layer: view, registry entry, grant, version bump, tests, client key, style
- [ ] Public attribute list is in the PR for approval
- [ ] Testable logic is in a plain file with a spec
- [ ] Checked in the browser signed in, including a keyboard pass over any pins
