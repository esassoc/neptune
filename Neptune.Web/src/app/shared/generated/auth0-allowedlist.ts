/* AUTO-GENERATED from swagger.json. DO NOT EDIT BY HAND. */

import { HttpInterceptorRouteConfig } from '@auth0/auth0-angular';

export type AllowedHttpMethod = 'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'OPTIONS'|'HEAD';

type ExactMap = Partial<Record<AllowedHttpMethod, ReadonlyArray<string>>>;
type RegexMap = Partial<Record<AllowedHttpMethod, ReadonlyArray<RegExp>>>;

function stripBase(apiBaseUrl: string, uri: string): string | null {
  const base = apiBaseUrl.endsWith('/') ? apiBaseUrl.slice(0, -1) : apiBaseUrl;

  // Only match our API base
  if (!uri.startsWith(base)) return null;

  // Remove the base. Ensure leading "/" for comparison with OpenAPI paths.
  const rest = uri.substring(base.length);
  if (rest === '') return '/';
  return rest.startsWith('/') ? rest : '/' + rest;
}

const ANON_EXACT: ExactMap = {
  'DELETE': [],
  'GET': ["/","/custom-attribute-types","/field-definitions","/jurisdictions/bounding-box","/jurisdictions/user-viewable","/land-use-blocks","/map-layers","/observation-types","/support-requests/site-key","/training-videos","/trash-generating-units/last-update-date","/treatment-bmp-type-custom-attribute-types","/treatment-bmp-types","/treatment-bmp-types/cards","/treatment-bmps","/treatment-bmps/verified/feature-collection","/water-quality-management-plans/grid","/water-quality-management-plans/quick-bmps/grid"],
  'POST': ["/support-requests"],
  'PUT': [],
};

const SECURED_EXACT: ExactMap = {
  'DELETE': ["/delineations/gdb/staging","/land-use-blocks/staging","/onland-visual-trash-assessment-areas/gdb-staging"],
  'GET': ["/data-hub/last-updated","/data-hub/upload-templates/trash-screen","/delineations","/delineations/gdb/staging-report","/delineations/reconciliation-report/context","/delineations/reconciliation-report/discrepancies","/delineations/reconciliation-report/overlaps","/field-visits","/funding-sources","/hru-characteristics","/jurisdictions","/land-use-blocks/staging-report","/load-generating-units","/maintenance-records","/manager-dashboard/bmps/provisional","/manager-dashboard/delineations/provisional","/manager-dashboard/field-visits/provisional","/nearby-assets","/nereid/config","/nereid/delta-solve","/nereid/delta-solve-test","/nereid/health","/nereid/land-surface-loading","/nereid/land-surface-loading-baseline","/nereid/land-surface-table","/nereid/no-treatment-facility-validate","/nereid/solution-sequence","/nereid/solution-test-case","/nereid/subgraph","/nereid/total-network-graph","/nereid/treatment-facilities","/nereid/treatment-facility-validate","/nereid/treatment-sites","/nereid/validate","/onland-visual-trash-assessment-areas","/onland-visual-trash-assessment-areas/gdb-staging-report","/onland-visual-trash-assessments","/organization-types","/organizations","/parcels","/parcels/search","/projects","/projects/OCTAM2Tier2GrantProgram","/projects/OCTAM2Tier2GrantProgram/download","/projects/OCTAM2Tier2GrantProgram/treatmentBMPs/download","/projects/delineations","/projects/download","/projects/treatmentBMPs/delineations/download-gdb","/projects/treatmentBMPs/download","/projects/treatmentBMPs/locations/download-gdb","/regional-subbasin-revision-requests","/regional-subbasins","/search/index","/trash-generating-units","/treatment-bmp-assessments","/treatment-bmp-assessments/latest-by-bmp","/treatment-bmp-types/grid","/treatment-bmps/download-gdb","/treatment-bmps/for-delineation-map","/treatment-bmps/modeling-attributes","/treatment-bmps/octa-m2-tier2-grant-program","/treatment-bmps/picker","/treatment-bmps/planned-projects","/users","/water-quality-management-plan-documents","/water-quality-management-plan-verifies","/water-quality-management-plans","/water-quality-management-plans/annual-report/approval-summary","/water-quality-management-plans/annual-report/options","/water-quality-management-plans/annual-report/post-construction-verifications","/water-quality-management-plans/boundary-overlap-report","/water-quality-management-plans/display-dtos","/water-quality-management-plans/hydrologic-subareas","/water-quality-management-plans/lgu-audit-grid","/water-quality-management-plans/picker","/water-quality-management-plans/source-control-bmp-attributes","/water-quality-management-plans/with-final-document"],
  'POST': ["/custom-attribute-types","/delineations/gdb/approve","/delineations/gdb/download","/delineations/gdb/upload","/delineations/reconciliation-report/enqueue-check","/field-visits/bulk-upload-trash-screen","/funding-sources","/graph-trace-as-feature-collection-from-point","/hru-characteristics/enqueue-refresh","/impersonation/stop","/land-use-blocks/download-gdb","/land-use-blocks/staging/approve","/land-use-blocks/upload-gdb","/manager-dashboard/bmps/bulk-verify","/manager-dashboard/delineations/bulk-verify","/manager-dashboard/field-visits/bulk-verify","/map-layers/enqueue-pmtiles-builds","/model-basins/enqueue-refresh","/observation-types","/octa-prioritizations/enqueue-refresh","/onland-visual-trash-assessment-areas/download-gdb","/onland-visual-trash-assessment-areas/gdb-approve","/onland-visual-trash-assessment-areas/gdb-upload","/onland-visual-trash-assessments","/onland-visual-trash-assessments/bulk-upload","/organizations","/parcels/enqueue-geometry-4326-backfill","/parcels/enqueue-refresh","/parcels/lookup-by-numbers","/precipitation-zones/enqueue-refresh","/projects","/regional-subbasins/enqueue-refresh","/trash-generating-units/download-gdb","/treatment-bmp-types","/treatment-bmps","/treatment-bmps/bulk-upload","/user-claims","/users","/users/invite","/water-quality-management-plan-documents","/water-quality-management-plans","/water-quality-management-plans/bulk-upload-xlsx","/water-quality-management-plans/download-gdb","/water-quality-management-plans/upload","/water-quality-management-plans/upload-boundary-from-apns","/water-quality-management-plans/upload-simplified-bmps"],
  'PUT': [],
};

const ANON_REGEX: RegexMap = {
  'DELETE': [

  ],
  'GET': [
    new RegExp("^/custom-attribute-types/[^/]+$"),
    new RegExp("^/custom-rich-texts/[^/]+$"),
    new RegExp("^/field-definitions/[^/]+$"),
    new RegExp("^/file-resources/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/bounding-box$"),
    new RegExp("^/map-layers/[^/]+/at$"),
    new RegExp("^/map-layers/[^/]+/features$"),
    new RegExp("^/map-layers/[^/]+/in$"),
    new RegExp("^/map-layers/[^/]+/pmtiles$"),
    new RegExp("^/map-layers/[^/]+/tiles/[^/]+/[^/]+/[^/]+\\.pbf$"),
    new RegExp("^/observation-types/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessment-areas/jurisdictions/[^/]+$"),
    new RegExp("^/purpose/[^/]+$"),
    new RegExp("^/trash-generating-units/[^/]+$"),
    new RegExp("^/trash-results-by-jurisdiction/[^/]+/area-based-results-calculations$"),
    new RegExp("^/trash-results-by-jurisdiction/[^/]+/load-based-results-calculations$"),
    new RegExp("^/trash-results-by-jurisdiction/[^/]+/ovta-based-results-calculations$"),
    new RegExp("^/treatment-bmp-type-custom-attribute-types/[^/]+$"),
    new RegExp("^/treatment-bmp-type-custom-attribute-types/purpose/[^/]+$"),
    new RegExp("^/treatment-bmp-types/[^/]+/custom-attribute-types$"),
    new RegExp("^/treatment-bmp-types/[^/]+/detail$"),
    new RegExp("^/treatment-bmps/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/benchmarks-and-thresholds$"),
    new RegExp("^/treatment-bmps/[^/]+/benchmarks-and-thresholds/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/benchmarks-and-thresholds/with-observation-types$"),
    new RegExp("^/treatment-bmps/[^/]+/custom-attributes$"),
    new RegExp("^/treatment-bmps/[^/]+/field-visits$"),
    new RegExp("^/treatment-bmps/[^/]+/funding-events$"),
    new RegExp("^/treatment-bmps/[^/]+/funding-events/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/load-reducing-result$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-documents$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-documents/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-images$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-images/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-images/carousel$"),
    new RegExp("^/treatment-bmps/jurisdictions/[^/]+/verified/feature-collection$"),
    new RegExp("^/water-quality-management-plans/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/documents$"),
    new RegExp("^/water-quality-management-plans/[^/]+/hru-characteristics$"),
    new RegExp("^/water-quality-management-plans/[^/]+/modeled-performance$"),
    new RegExp("^/water-quality-management-plans/[^/]+/quick-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/source-control-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications$"),
  ],
  'POST': [
    new RegExp("^/map-layers/[^/]+/features$"),
  ],
  'PUT': [

  ],
};

const SECURED_REGEX: RegexMap = {
  'DELETE': [
    new RegExp("^/custom-attribute-types/[^/]+$"),
    new RegExp("^/delineations/for-treatment-bmp/[^/]+$"),
    new RegExp("^/field-visits/[^/]+$"),
    new RegExp("^/funding-sources/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/draft$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-picklists/[^/]+$"),
    new RegExp("^/maintenance-records/[^/]+$"),
    new RegExp("^/observation-types/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/observations/observation-photos/[^/]+$"),
    new RegExp("^/organizations/[^/]+$"),
    new RegExp("^/project-documents/[^/]+$"),
    new RegExp("^/projects/[^/]+$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/photos/[^/]+$"),
    new RegExp("^/treatment-bmp-types/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/benchmarks-and-thresholds/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/funding-events/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-documents/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-images/[^/]+$"),
    new RegExp("^/users/[^/]+$"),
    new RegExp("^/water-quality-management-plan-documents/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/documents/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications/[^/]+/supporting-documentation$"),
  ],
  'GET': [
    new RegExp("^/data-hub/upload-templates/[^/]+$"),
    new RegExp("^/delineations/for-treatment-bmp/[^/]+$"),
    new RegExp("^/field-visits/[^/]+$"),
    new RegExp("^/field-visits/[^/]+/assessments/[^/]+$"),
    new RegExp("^/field-visits/[^/]+/maintenance-record$"),
    new RegExp("^/funding-sources/[^/]+$"),
    new RegExp("^/funding-sources/[^/]+/treatment-bmps$"),
    new RegExp("^/jurisdictions/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/draft$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/published$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/versions$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/versions/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-picklists$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-picklists/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/treatment-bmps$"),
    new RegExp("^/jurisdictions/[^/]+/users$"),
    new RegExp("^/load-generating-units/[^/]+$"),
    new RegExp("^/load-generating-units/[^/]+/hru-characteristics$"),
    new RegExp("^/maintenance-records/[^/]+$"),
    new RegExp("^/nereid/treatment-facility-validate/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+/area-as-feature-collection$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+/onland-visual-trash-assessments$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+/parcel-geometries$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+/transect-line-as-feature-collection$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/area-as-feature-collection$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/observations$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/observations/feature-collection$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/parcels$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/progress$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/review-and-finalize$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/select-area-context$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/transect-line-as-feature-collection$"),
    new RegExp("^/organizations/[^/]+$"),
    new RegExp("^/organizations/[^/]+/funding-sources$"),
    new RegExp("^/organizations/[^/]+/users$"),
    new RegExp("^/parcels/[^/]+$"),
    new RegExp("^/project-documents/[^/]+$"),
    new RegExp("^/projects/[^/]+$"),
    new RegExp("^/projects/[^/]+/attachments$"),
    new RegExp("^/projects/[^/]+/bounding-box$"),
    new RegExp("^/projects/[^/]+/delineations$"),
    new RegExp("^/projects/[^/]+/load-reducing-results$"),
    new RegExp("^/projects/[^/]+/progress$"),
    new RegExp("^/projects/[^/]+/project-network-solve-histories$"),
    new RegExp("^/projects/[^/]+/treatment-bmp-hru-characteristics$"),
    new RegExp("^/projects/[^/]+/treatment-bmps$"),
    new RegExp("^/projects/[^/]+/treatment-bmps/as-upsert-dtos$"),
    new RegExp("^/regional-subbasin-revision-requests/[^/]+$"),
    new RegExp("^/regional-subbasin-revision-requests/[^/]+/gdb$"),
    new RegExp("^/regional-subbasins/[^/]+$"),
    new RegExp("^/regional-subbasins/[^/]+/hru-characteristics$"),
    new RegExp("^/regional-subbasins/[^/]+/load-generating-units$"),
    new RegExp("^/regional-subbasins/upstream-delineation-for-bmp/[^/]+$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/photos$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/score-detail$"),
    new RegExp("^/treatment-bmp-types/[^/]+/treatment-bmps$"),
    new RegExp("^/treatment-bmps/[^/]+/delineation-errors$"),
    new RegExp("^/treatment-bmps/[^/]+/field-visits/in-progress$"),
    new RegExp("^/treatment-bmps/[^/]+/hru-characteristics$"),
    new RegExp("^/treatment-bmps/[^/]+/latest-nereid-log$"),
    new RegExp("^/treatment-bmps/[^/]+/other-treatment-bmps-in-regional-subbasin$"),
    new RegExp("^/treatment-bmps/[^/]+/parameterization-errors$"),
    new RegExp("^/treatment-bmps/[^/]+/upstreamRSBCatchmentGeoJSON$"),
    new RegExp("^/treatment-bmps/[^/]+/upstreamest-errors$"),
    new RegExp("^/user-claims/[^/]+$"),
    new RegExp("^/users/[^/]+$"),
    new RegExp("^/users/[^/]+/detail$"),
    new RegExp("^/users/[^/]+/notifications$"),
    new RegExp("^/water-quality-management-plan-documents/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/available-treatment-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/boundary$"),
    new RegExp("^/water-quality-management-plans/[^/]+/extraction-result$"),
    new RegExp("^/water-quality-management-plans/[^/]+/parcel-ids$"),
    new RegExp("^/water-quality-management-plans/[^/]+/treatment-bmps/feature-collection$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications/[^/]+$"),
  ],
  'POST': [
    new RegExp("^/delineations/[^/]+/set-verified$"),
    new RegExp("^/field-visits/[^/]+/assessments/[^/]+$"),
    new RegExp("^/field-visits/[^/]+/finalize$"),
    new RegExp("^/field-visits/[^/]+/maintenance-record$"),
    new RegExp("^/field-visits/[^/]+/mark-provisional$"),
    new RegExp("^/field-visits/[^/]+/return-to-edit$"),
    new RegExp("^/field-visits/[^/]+/verify$"),
    new RegExp("^/impersonation/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/draft/publish$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-picklists$"),
    new RegExp("^/map-layers/[^/]+/enqueue-pmtiles-build$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+/move-assessments$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+/parcel-geometries$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/observations$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/observations/observation-photo$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/parcels$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/refine-area$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/refresh-parcels$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/return-to-edit$"),
    new RegExp("^/onland-visual-trash-assessments/[^/]+/review-and-finalize$"),
    new RegExp("^/projects/[^/]+/attachments$"),
    new RegExp("^/projects/[^/]+/copy$"),
    new RegExp("^/projects/[^/]+/modeled-performance$"),
    new RegExp("^/regional-subbasin-revision-requests/[^/]+/close$"),
    new RegExp("^/regional-subbasin-revision-requests/for-treatment-bmp/[^/]+$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/copy-from-initial$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/photos$"),
    new RegExp("^/treatment-bmps/[^/]+/benchmarks-and-thresholds$"),
    new RegExp("^/treatment-bmps/[^/]+/field-visits$"),
    new RegExp("^/treatment-bmps/[^/]+/funding-events$"),
    new RegExp("^/treatment-bmps/[^/]+/mark-provisional$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-documents$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-images$"),
    new RegExp("^/treatment-bmps/[^/]+/verify-inventory$"),
    new RegExp("^/users/[^/]+/generate-web-service-token$"),
    new RegExp("^/water-quality-management-plans/[^/]+/documents$"),
    new RegExp("^/water-quality-management-plans/[^/]+/extract$"),
    new RegExp("^/water-quality-management-plans/[^/]+/promote$"),
    new RegExp("^/water-quality-management-plans/[^/]+/save-basics$"),
    new RegExp("^/water-quality-management-plans/[^/]+/save-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/save-location$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications/[^/]+/supporting-documentation$"),
  ],
  'PUT': [
    new RegExp("^/custom-attribute-types/[^/]+$"),
    new RegExp("^/custom-rich-texts/[^/]+$"),
    new RegExp("^/delineations/for-treatment-bmp/[^/]+$"),
    new RegExp("^/field-definitions/[^/]+$"),
    new RegExp("^/field-visits/[^/]+/date-and-type$"),
    new RegExp("^/field-visits/[^/]+/inventory-updated$"),
    new RegExp("^/funding-sources/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-forms/[^/]+/draft$"),
    new RegExp("^/jurisdictions/[^/]+/simple-visit-picklists/[^/]+$"),
    new RegExp("^/jurisdictions/[^/]+/users$"),
    new RegExp("^/land-use-blocks/[^/]+$"),
    new RegExp("^/maintenance-records/[^/]+$"),
    new RegExp("^/observation-types/[^/]+$"),
    new RegExp("^/onland-visual-trash-assessment-areas/[^/]+$"),
    new RegExp("^/organizations/[^/]+$"),
    new RegExp("^/project-documents/[^/]+$"),
    new RegExp("^/projects/[^/]+/delineations$"),
    new RegExp("^/projects/[^/]+/treatment-bmps$"),
    new RegExp("^/projects/[^/]+/treatment-bmps/update-locations$"),
    new RegExp("^/projects/[^/]+/update$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/observations$"),
    new RegExp("^/treatment-bmp-assessments/[^/]+/photos/[^/]+$"),
    new RegExp("^/treatment-bmp-types/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/basic-info$"),
    new RegExp("^/treatment-bmps/[^/]+/benchmarks-and-thresholds/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/custom-attribute-type-purposes/[^/]+/custom-attributes$"),
    new RegExp("^/treatment-bmps/[^/]+/funding-events/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/location$"),
    new RegExp("^/treatment-bmps/[^/]+/queue-refresh-land-use$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-documents/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-images$"),
    new RegExp("^/treatment-bmps/[^/]+/treatment-bmp-types/[^/]+$"),
    new RegExp("^/treatment-bmps/[^/]+/type$"),
    new RegExp("^/treatment-bmps/[^/]+/upstream-bmp$"),
    new RegExp("^/users/[^/]+$"),
    new RegExp("^/users/[^/]+/active-status$"),
    new RegExp("^/users/[^/]+/jurisdictions$"),
    new RegExp("^/users/[^/]+/role$"),
    new RegExp("^/water-quality-management-plan-documents/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/boundary$"),
    new RegExp("^/water-quality-management-plans/[^/]+/documents/[^/]+$"),
    new RegExp("^/water-quality-management-plans/[^/]+/modeling-approach$"),
    new RegExp("^/water-quality-management-plans/[^/]+/parcels$"),
    new RegExp("^/water-quality-management-plans/[^/]+/quick-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/source-control-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/treatment-bmps$"),
    new RegExp("^/water-quality-management-plans/[^/]+/verifications/[^/]+$"),
  ],
};

/**
 * Auth0 httpInterceptor.allowedList generator.
 *
 * This generates route configs that:
 * - For anonymous routes: attach token if user is logged in, allow request if not (allowAnonymous: true)
 * - For secured routes: require token (no allowAnonymous flag)
 *
 * This allows endpoints like /projects to work for both anonymous users (showing public data)
 * and authenticated users (showing additional data based on their identity).
 */
export function buildAuth0AllowedList(apiBaseUrl: string): HttpInterceptorRouteConfig[] {
  const methods: AllowedHttpMethod[] = ['GET','POST','PUT','PATCH','DELETE','OPTIONS','HEAD'];
  const entries: HttpInterceptorRouteConfig[] = [];
  const base = apiBaseUrl.endsWith('/') ? apiBaseUrl.slice(0, -1) : apiBaseUrl;

  // Anonymous routes: attach token if available, allow anonymous access
  for (const method of methods) {
    const exactPaths = ANON_EXACT[method];
    if (exactPaths) {
      for (const path of exactPaths) {
        entries.push({
          uri: base + path,
          httpMethod: method,
          allowAnonymous: true
        });
      }
    }
    const regexPatterns = ANON_REGEX[method];
    if (regexPatterns) {
      for (const rx of regexPatterns) {
        entries.push({
          uriMatcher: (uri: string) => {
            const p = stripBase(apiBaseUrl, uri);
            return p !== null && rx.test(p);
          },
          httpMethod: method,
          allowAnonymous: true
        });
      }
    }
  }

  // Secured routes: require token
  for (const method of methods) {
    const exactPaths = SECURED_EXACT[method];
    if (exactPaths) {
      for (const path of exactPaths) {
        entries.push({
          uri: base + path,
          httpMethod: method
        });
      }
    }
    const regexPatterns = SECURED_REGEX[method];
    if (regexPatterns) {
      for (const rx of regexPatterns) {
        entries.push({
          uriMatcher: (uri: string) => {
            const p = stripBase(apiBaseUrl, uri);
            return p !== null && rx.test(p);
          },
          httpMethod: method
        });
      }
    }
  }

  return entries;
}
