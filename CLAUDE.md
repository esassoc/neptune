# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Neptune is the Orange County Stormwater Tools — a full-stack stormwater management platform for tracking BMPs (Best Management Practices), trash generation/capture, hydrologic modeling, and project lifecycle management. Built by Sitka Technology Group for Orange County Public Works.

## Build & Development Commands

### .NET Backend

```bash
# Build entire solution
dotnet build Neptune.sln

# Run API server
dotnet run --project Neptune.API/Neptune.API.csproj

# Run tests (MSTest + ApprovalTests + Coverlet coverage)
dotnet test Neptune.Tests/Neptune.Tests.csproj

# Run a single test by name
dotnet test Neptune.Tests/Neptune.Tests.csproj --filter "FullyQualifiedName~SomeTestName"

# Run tests with coverage
dotnet test Neptune.Tests/Neptune.Tests.csproj /p:CollectCoverage=true /p:CoverletOutputFormat=cobertura
```

### Angular Frontend (Neptune.Web/)

```bash
cd Neptune.Web

# First-time setup (installs Node via nvm, creates SSL cert)
npm run prestart

# Dev server with SSL (https://neptune.localhost.sitkatech.com:8213)
npm start

# Build for environments
npm run build-dev
npm run build-qa
npm run build-prod

# Regenerate TypeScript API client from OpenAPI spec
npm run gen-model

# Lint and fix
npm run lint
npm run lint-fix

# Unit tests (Karma)
npm test

# Browser tests (Playwright; serves the app on http://localhost:8219 and stubs every API call,
# so no API, database or sign-in is needed). First time: npx playwright install chromium
npm run e2e
```

### Database & Code Generation (from Build/ directory)

```powershell
# EF Core scaffolding + POCO generation from database
.\Scaffold.ps1 -iniFile .\build.ini

# Build SQL Server DacPac
.\DatabaseBuild.ps1

# Restore database from backup
.\DatabaseRestore.ps1
```

## Architecture

### Solution Structure

| Project | Role |
|---|---|
| **Neptune.API** | REST API (JWT Bearer auth, Swagger/OpenAPI) — consumed by Angular SPA |
| **Neptune.ExternalAPI** | Public-facing external API (Scalar docs, API-key auth) — e.g. PowerBI/Web Services consumers. It also serves `/ogc` (OGC API – Features, for GIS software) with the same key (header, or `?token=`, which its links carry), rate limited per address, serving only map layers whose registry entry lists `PublicAttributes` plus the views in `NeptuneOgcCollections` (the 14 old GeoServer layers that outside GIS users read, with GeoServer's fields; in longitude/latitude or EPSG:2230). Layers that name a `PublicScopeColumn` (and the planning BMP collections) give a key only its person's assigned jurisdictions, every jurisdiction for Admins (`OgcJurisdictionScope`) |
| **Neptune.Web** | Angular 21 SPA — outputs to `wwwroot/`, served as static files |
| **Neptune.EFModels** | Database-first EF Core entities, generated from SQL Server schema |
| **Neptune.Models** | Hand-written DTOs (Dto, UpsertDto, SimpleDto, GridDto variants) |
| **Neptune.Common** | Shared utilities: email (SendGrid), GIS helpers, file handling, exceptions |
| **Neptune.Database** | SQL Server project (tables, views, stored procs, DacPac) |
| **Neptune.Jobs** | Hangfire background jobs (HRU refresh, trash stats, network solves) |
| **Neptune.GDALAPI** | Microservice for File Geodatabase ↔ GeoJSON conversions, running GDAL in-process via MaxRev.Gdal (formerly shelled out to ogr2ogr/ogrinfo on the osgeo image) |
| **Neptune.OverlayAPI** | Microservice computing LGU/TGU/PLGU polygon overlays in-process on NetTopologySuite (formerly Neptune.QGISAPI/QGIS) |
| **Neptune.MapLayers** | Map layers served by Neptune.API under `map-layers/*` (vector tiles, PMTiles, GeoJSON): a reusable kit (`Kit/`) plus Neptune's layer registry (`Layers/`). Reads the database with its own read-only connection (`MapLayerConnectionString`). The layers whose rows belong to a jurisdiction (delineations, WQMPs, OVTA areas, trash generating units, land use blocks) are limited by caller (`Neptune.API/Services/MapLayerCallerScopes.cs`): Admins see everything, jurisdiction users their assigned jurisdictions, and signed-out or Unassigned visitors what each jurisdiction's public BMP/WQMP setting allows (the trash layers follow the BMP setting). The SPA signs those layers' requests; their responses are private, and a limited caller's land use block tiles are cut from the whole PMTiles file. Also holds the `/ogc` endpoints (`Ogc/`), which only Neptune.ExternalAPI serves |
| **Neptune.Tests** | MSTest unit tests with ApprovalTests |

### Data Flow

API controllers inherit `SitkaController<T>` which provides `DbContext` and `CallingUser` (from JWT claims). Data access uses **static repository classes** per entity (e.g., `Projects.cs`, `TreatmentBMPs.cs`) with methods like `GetByID()`, `GetByIDAsDto()`, `GetByIDWithChangeTracking()`, `ListAsDtoAsync()`, `CreateNew()`, `Update()`. Entity-to-DTO conversion uses extension methods (`entity.AsDto()`, `entity.AsGridDto()`).

### Database: Database-First

The database schema is the source of truth. EF entities are **generated** via `Build/Scaffold.ps1` which runs EF Core scaffolding + a custom `EFCorePOCOGenerator` tool. Generated files live in `Neptune.EFModels/Entities/Generated/`. Config is in `Build/build.ini` (database name, connection, exclude list, TypeScript enum output path).

### Generated API Client (Angular)

`Neptune.Web/src/app/shared/generated/` contains auto-generated TypeScript services and models from `Neptune.API/swagger.json`. **Never edit these files by hand** — run `npm run gen-model` after API changes. The generator also produces an Auth0 allowed-list for HTTP interceptor token injection.

### Authentication

- **API**: Auth0 JWT Bearer tokens. Authority: `ocstormwatertools.us.auth0.com`, Audience: `OCSTApi`. All endpoints require auth by default (use `[AllowAnonymous]` for public). `Person` records are created/updated from JWT claims on first authenticated request.
- **SPA**: Auth0 via `@auth0/auth0-angular`. Config loaded at runtime from `assets/config.json` in `app.init.ts`. Route guards in `src/app/shared/guards/`.

### Authorization

Custom `BaseAuthorizationAttribute` (implements `IAuthorizationFilter`). Derived attributes check role membership + optional entity-level checks:

| Attribute | Granted Roles |
|---|---|
| `SitkaAdminFeature` | SitkaAdmin |
| `AdminFeature` | Admin, SitkaAdmin |
| `JurisdictionManageFeature` | Admin, SitkaAdmin, JurisdictionManager (role check only — no jurisdiction match) |
| `JurisdictionEditFeature` | Admin, SitkaAdmin, JurisdictionManager, JurisdictionEditor (role check only — no jurisdiction match) |
| `TreatmentBMPEditFeature` | Same as JurisdictionEditFeature + jurisdiction match against the routed TreatmentBMP |
| `WaterQualityManagementPlanEditFeature` | Same as JurisdictionEditFeature + jurisdiction match against the routed WQMP |
| `WaterQualityManagementPlanManageFeature` | Same as JurisdictionManageFeature + jurisdiction match against the routed WQMP |
| `FieldVisitEditFeature` / `FieldVisitManageFeature` | Edit / Manage roles + jurisdiction match against the routed field visit's BMP |
| `MaintenanceRecordEditFeature` / `MaintenanceRecordManageFeature` | Edit / Manage roles + jurisdiction match against the routed maintenance record's BMP |
| `TreatmentBMPAssessmentEditFeature` | Same as JurisdictionEditFeature + jurisdiction match against the routed assessment's BMP (also covers its photo endpoints) |
| `LandUseBlockEditFeature` | Same as JurisdictionEditFeature + jurisdiction match against the routed land use block |
| `UserViewFeature` | Any authenticated user |
| `LoggedInUnclassifiedFeature` | Unassigned users |

Note: the plain `Jurisdiction*Feature` attributes check **role only** — jurisdiction scoping must come from an entity-scoped attribute (the `*EditFeature` / `*ManageFeature` variants above, which resolve the route id and require `IsAssignedToStormwaterJurisdiction`) or an in-controller check against the caller's assigned jurisdictions. Every write endpoint routed by a record id should use one of these, not `JurisdictionEditFeature` / `JurisdictionManageFeature`.

To scope a new record type, derive from `JurisdictionScopedFeature` (`Neptune.API/Services/Authorization/`): pass `EditRoles` or `ManageRoles`, set `RouteKey` to the route parameter name, and implement `GetStormwaterJurisdictionID` with a projection-only lookup that returns null when the record doesn't exist (see `FieldVisits.GetStormwaterJurisdictionIDForFeatureContextCheck`). The base returns 404 for a missing record before 403 for an out-of-jurisdiction caller, and Admin/SitkaAdmin always pass the jurisdiction match. Its public `Evaluate` lets tests check the decision without an HTTP context (see `JurisdictionScopedFeatureTests`).

When the jurisdiction comes in the request body or form instead of the route (Data Hub uploads/downloads, NPT-1135), an attribute can't see it — authorization filters run before model binding. Keep the role attribute and check in the action with `SitkaController.CallerIsAssignedToJurisdictionAsync(id)` (or `CallerIsAssignedToJurisdictionsAsync` for a set, e.g. a staging batch), returning `Forbid()` on failure. Run it before any side effect, such as staging a file in blob storage. Don't use `ListViewableStormwaterJurisdictionIDsByPersonIDForBMPsAsync` as a permission check: it also returns the public jurisdictions for Unassigned users. On the SPA side, scope the jurisdiction picker with `listViewableStormwaterJurisdiction()`.

Roles: Admin(1), SitkaAdmin(2), JurisdictionManager(3), JurisdictionEditor(4), Unassigned(5), Viewer(6), ExternalViewer(7).

**JurisdictionEditor vs JurisdictionManager:** The two roles are nearly identical — both operate within their assigned jurisdiction. Editors should be able to do almost everything Managers can. The narrow exceptions where Manager-only (`[JurisdictionManageFeature]`, or a scoped `*ManageFeature` on a record-routed endpoint) is correct:
- **Deleting primary records** — WQMPs, BMPs, verifications, field visits, maintenance records
- **Attestation/verification actions** — marking BMPs as verified, promoting a WQMP from Draft to Active, verifying / marking provisional / returning a field visit to edit

Everything else — CRUD on supporting data (documents, attributes, delineations), creating WQMPs from PDF upload, running AI extraction, editing metadata — should use `[JurisdictionEditFeature]` (or a scoped `*EditFeature` on a record-routed endpoint). When an endpoint or UI gate is Manager-only, verify it falls into one of the above exceptions before assuming the restriction is correct.

### Background Jobs (Hangfire)

Configured with SQL Server storage, 1 worker, 0 auto-retries. Dashboard at `/hangfire`. Key jobs:
- **HRURefreshJob** — calls OCGIS to fetch hydrologic response unit characteristics for LoadGeneratingUnits
- **TrashGeneratingUnitRefreshJob** — refreshes trash load statistics
- **ProjectNetworkSolveJob / TotalNetworkSolveJob** — calls Nereid service for stormwater load reduction modeling
- **LandUseBlockUploadBackgroundJob** — bulk GIS file import processing
- **RegionalSubbasinRefreshJob** — updates subbasin network models

### External Service Integrations

| Service | Purpose | Config Key |
|---|---|---|
| Nereid | Stormwater load reduction modeling | `NereidUrl` |
| OCGIS | HRU characteristics lookup (land use, precip zone) | `OCGISBaseUrl` |
| GDAL API | GDB import/export conversions | `GDALAPIBaseUrl` |
| Overlay API | LGU/TGU/PLGU polygon overlays | `OverlayAPIBaseUrl` |
| Azure Blob Storage | File/photo storage | `AzureBlobStorageConnectionString` |
| SendGrid | Email notifications | `SendGridApiKey` |
| Anthropic Claude | WQMP document extraction (local: Claude CLI) | `AnthropicApiKey`, `ClaudeModelId`, `ClaudeCliEnabled` |

### Configuration & Secrets

Secrets loaded from a JSON file path specified by `SECRET_PATH` environment variable, overriding `appsettings.json`. For test config, see `Neptune.Tests/environment.json`.

#### Restoring the private Schemoto package (NPT-1147)

`Neptune.EFModels` references `Schemoto.For.STJ`, the schema model behind Simple Visit Forms. It comes from the private `sitkatech` Azure Artifacts feed listed in the root `NuGet.Config`; every other package comes from nuget.org (`packageSourceMapping`). The feed is only contacted when the package isn't in your local cache yet (first restore, or a version change). Without sign-in that restore fails with a 401. You need Reader access on the feed.

- **Windows, native:** sign in with `az login`, then in Git Bash run `. Build/nuget-feed-auth.sh && neptune_nuget_feed_auth && dotnet restore Neptune.sln`. Visual Studio signs in to the feed itself.
- **Devcontainer:** `make auth` once, then `make packages`. Container creation skips the .NET restore, with a message, if you aren't signed in yet.
- **Local image builds** (`docker compose build`, not Visual Studio's Fast Mode): set `ESA_NUGET_PAT` in `docker-compose/.env` to a token that can read the feed. The compose files hand it to the API, External API and Overlay API Dockerfiles as the build secret `nuget_pat`, which is mounted only while packages restore, so it isn't kept in an image layer or the build cache. To build one image without compose: `docker build --secret id=nuget_pat,env=ESA_NUGET_PAT -f Neptune.API/Dockerfile .`
- **Pipeline:** the image builds pass `$(ESA_NUGET_PAT)`; the test job restores with the pipeline's own identity (`vstsFeed`).

No token is stored in the repo. `nuget-feed-auth.sh` asks `az` for a one-hour token and hands it to NuGet in an environment variable.

#### Renewing the Anthropic API key

QA and Prod share **one** Anthropic API key. Local development doesn't use it at all (see "Local AI extraction" below). It **expires every 12 months** — current key expires **2027-03-01** (there's a team calendar reminder) — and when it lapses, both environments break at once. An expired key fails every AI extraction with a 401; users see the generic "AI extraction is temporarily unavailable" message and the `Neptune Anthropic API account issue` Datadog monitor alerts (NPT-1131).

How the key reaches the app — it's a secret variable on two Azure DevOps pipelines (set on the pipeline, not in the YAML):

| Pipeline | Variable | Terraform | Key Vault secret |
|---|---|---|---|
| QA | `anthropicApiKey` | `Build/azure-pipelines.yml` → `neptune.tf` (`azurerm_key_vault_secret.appAnthropicApiKey`) | `AnthropicApiKey` in the QA app vault |
| Prod | `anthropicApiKey` | same | `AnthropicApiKey` in the prod app vault |

Neptune.API reads the secret at **startup** via the Key Vault configuration provider (no reload interval).

To renew (before expiry):
1. Create a new key in the Anthropic Console (same organization/workspace as the current one — it must have credits and Files API access) and note its expiration date.
2. Update the variable on both pipelines (QA, Prod) — same new value in each.
3. Run QA, then Prod. Terraform writes the new value to each Key Vault secret and the helm deploy rolls the API pods (image tag is `$(Build.BuildNumber)-$(environment)`), so they pick up the new key on startup. If you update a Key Vault secret any other way, restart the API pods yourself (`kubectl rollout restart`) — running pods keep the old key.
4. Verify: run an AI extraction on a WQMP with an uploaded PDF and confirm it completes.
5. Only after both environments are on the new key, revoke the old key in the Anthropic Console (revoking it earlier breaks whichever environment still uses it). Then update the expiration date above and the calendar reminder.

#### Local AI extraction (Claude CLI, NPT-1133)

Locally, WQMP AI extraction goes through **your own Claude Code login**, not an API key, so local testing can't spend the shared credits.

- **On by default in Development.** `ClaudeCliEnabled` defaults to `true` when `ASPNETCORE_ENVIRONMENT=Development` and `false` elsewhere. The API refuses to start if it's `true` in any other environment.
- **Setup:** have Claude Code installed and run `claude` once to sign in. The devcontainer already has it (`make api`). Native `dotnet run` on Windows works if `claude` is on PATH; otherwise set `ClaudeCliPath`. The legacy VS docker-compose stack has no CLI, so use the devcontainer or `dotnet run` for AI testing.
- **How it works:** `ClaudeCliWqmpExtractionClient` writes the PDF to a temp folder and runs `claude -p` per category with only the Read tool. Read sends a whole PDF as one document block (the same input the API path sends), but only up to 20 MB, so larger PDFs are split into page-range parts with PDFsharp. Plans over 80 pages use the 1M-context model variant. The Files API and the cached `AnthropicFileID` aren't touched, and remote file deletes are skipped.
- **It never uses a key.** The CLI is started without `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN` and without your Claude settings. If its init event reports any credential other than your login (`apiKeySource` other than `none`), the run is stopped before the first request.
- **Failures name the cause:** CLI not found, not logged in, your plan's usage limit, a PDF part that didn't come back as a document. There's no fallback to an API key.
- **Caveats:** calls count against your Claude plan's usage limits. Results aren't comparable to production: there's no shared prompt cache, and the CLI thinks more by default. `Neptune.Eval run --api` measures the production path but spends real credits on the key passed in `EvalAnthropicApiKey` (there is no separate eval key), so keep it rare, small and budgeted; Eval never reads `AnthropicApiKey` (see `Neptune.Eval/README.md`).

## Key Domain Entities

- **Project** — stormwater improvement initiative containing TreatmentBMPs; has a multi-step submission workflow (Draft → WIP → Submitted → Approved)
- **TreatmentBMP** — individual stormwater control facility with a Delineation (drainage area polygon), CustomAttributes, and modeling results
- **TrashGeneratingUnit** — area generating trash; links a LandUseBlock (source) to a TreatmentBMP (capture measure) and OnlandVisualTrashAssessmentArea
- **LoadGeneratingUnit** — smallest hydrologic modeling element with HRUCharacteristics
- **OnlandVisualTrashAssessment** — field assessment campaign with observations and photos
- **LandUseBlock** — zoning area with land use type, trash generation rates, permit type (Phase1MS4 filtering is important)
- **Person** — user account linked to Auth0 via `GlobalID`, has Role and StormwaterJurisdiction assignments
- **SimpleVisitForm** — one version of a jurisdiction's Simple Assessment or Simple Maintenance form (NPT-1147): its Result answers (`SimpleVisitFormResultAnswer`, each mapped to Pass / Fail / Not Assessable) and its custom fields, stored as a Schemoto schema. One draft at most (`PublishedDate IS NULL`); a published version is never changed. Picklist fields use the jurisdiction's `SimpleVisitPicklist` lists, which are looked up live. Logic is in `SimpleVisitForms.cs` / `SimpleVisitPicklists.cs`

All major entities include audit fields: `CreatePersonID`, `CreateDate`, `UpdatePersonID`, `UpdateDate`.

## Angular Conventions (Neptune.Web)

- **Node version**: 22.17.0 (see `.nvmrc`)
- Use modern `@if`/`@for` control flow — not legacy `*ngIf`/`*ngFor`
- Prefer standalone components with lazy-loading via `loadComponent`
- Use the generated API client — don't hand-roll DTOs that duplicate generated models
- Import paths: full paths from `src/app/` (e.g., `import { X } from 'src/app/services/my-service'`)
- SCSS: `@use "/src/scss/abstracts" as *;` — reuse existing variables/mixins
- Use reactive forms with the reusable form field component at `src/app/shared/components/forms/form-field/`
- RxJS: use `async` pipe in templates, prefer `switchMap` for dependent calls
- Prettier: 4-space indent, 180 printWidth, double quotes, trailing commas (es5), semicolons

## Docker & Deployment

Services are containerized with multi-stage Dockerfiles (aspnet:10.0 runtime / sdk:10.0 build). `docker-compose/docker-compose.yml` defines services; `docker-compose.override.yml` adds local dev ports:

| Service | Local Port |
|---|---|
| neptune.api | 8211 |
| neptune.gdalapi | 8231 |
| neptune.overlayapi | 8232 |

CI/CD is Azure Pipelines (`Build/azure-pipelines.yml`) deploying to Azure Kubernetes via Helm. Infrastructure managed by Terraform (`neptune.tf/`).

## Local Dev: Trusting the Corp SSL-Inspection Root

> **Status (2026-05-05):** ESA IT added `api.anthropic.com` to the Cato TLS-inspection bypass list, so the AI-extraction path no longer needs this patch. Keep the recipe documented anyway — Cato intercepts traffic by category, and a future policy change or a different intercepted endpoint (Azure Blob, SendGrid, OCGIS, Auth0, etc.) will reproduce the same `UntrustedRoot` symptom. Apply the steps below if and when that happens.

ESA corp-managed laptops route outbound HTTPS through the Cato SASE agent, which terminates TLS and re-issues certs signed by `CN=Cato Networks Root CA`. The Linux .NET base image inside Docker only trusts public CAs, so any in-container outbound HTTPS that Cato intercepts (historically `api.anthropic.com` for AI extraction) fails with `UntrustedRoot`. Symptom: 500 from the offending endpoint with a `System.Security.Authentication.AuthenticationException` in the API logs. Windows host (browser, native `dotnet run`) trusts Cato via `LocalMachine\Root` so this is invisible outside the container. **QA/prod are unaffected** — AKS pods don't route through Cato.

Fix locally (do **not** commit any of this — each dev does it on their own machine):

1. Export the Cato root from your Windows trust store to `docker-compose/corp-root.crt`:
   ```powershell
   $cert = Get-ChildItem Cert:\LocalMachine\Root | Where-Object { $_.Subject -match "Cato Networks" }
   $pem = "-----BEGIN CERTIFICATE-----`n" + [Convert]::ToBase64String($cert.RawData, 'InsertLineBreaks') + "`n-----END CERTIFICATE-----`n"
   Set-Content -Path "docker-compose\corp-root.crt" -Value $pem -Encoding ascii
   ```
2. Add to `.dockerignore` after the `**/docker-compose*` line: `!docker-compose/corp-root.crt`
3. Add to `Neptune.API/Dockerfile` in the **base stage** (right after `FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS base`, before `USER app`):
   ```
   USER root
   COPY docker-compose/corp-root.crt /usr/local/share/ca-certificates/corp-root.crt
   RUN update-ca-certificates
   ```
   It must go in `base` (not `final`) because Visual Studio's Fast Mode only builds the `base` stage and bind-mounts `/src` over it — the `final` stage isn't used for debug runs.
4. Rebuild from Visual Studio (Build → Rebuild forces VS to discard the cached base image). Outbound HTTPS to Cato-intercepted endpoints now resolves cleanly inside the container.

**Claude CLI in the devcontainer (NPT-1133):** Cato also intercepts `platform.claude.com`, so `claude` inside the devcontainer fails with `SELF_SIGNED_CERT_IN_CHAIN` and local AI extraction can't run. With the cert exported as in step 1, `make api` passes it to the CLI automatically (the Makefile sets `NODE_EXTRA_CA_CERTS` when `docker-compose/corp-root.crt` exists). To sign in, run `NODE_EXTRA_CA_CERTS=/workspace/docker-compose/corp-root.crt claude` once, or add that variable to `.devcontainer/.developer.env` so every terminal has it.

The cert is valid until 2034 — re-export only if Cato rotates it. If `api.anthropic.com` starts working without the patch (Cato bypass added by IT), drop the local edits.
