using System.Collections;
using System.Net.Http.Json;
using System.Net.Mail;
using System.Text.Json;
using System.Text.Json.Serialization;
using Azure.Storage.Blobs;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Neptune.Common.Email;
using Neptune.Common.GeoSpatial;
using Neptune.Common.JsonConverters;
using Neptune.Common.Services;
using Neptune.EFModels.Entities;
using Neptune.Jobs.EsriAsynchronousJob;
using Neptune.Jobs.Hangfire;
using Neptune.MapLayers.Kit;
using Neptune.MapLayers.Layers;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;
using NetTopologySuite.IO.Converters;

namespace Neptune.Jobs.Services;

public class OCGISService(
    HttpClient httpClient,
    ILogger<OCGISService> logger,
    NeptuneDbContext dbContext,
    IOptions<NeptuneJobConfiguration> neptuneJobConfiguration,
    SitkaSmtpClientService sitkaSmtpClientService)
    : BaseAPIService<OCGISService>(httpClient, logger, "OCGIS Service")
{
    private const int MAX_RETRIES = 3;
    private const string HRUServiceEndPoint = "Environmental_Resources/HRUSummary/GPServer/HRUSummary";
    private const string ParcelFileName = "ParcelsFromOC.json";


    protected readonly BlobContainerClient BlobContainerClient = new BlobServiceClient(neptuneJobConfiguration.Value.AzureBlobStorageConnectionString).GetBlobContainerClient("file-resource");

    /*
    AutoDelineateServiceUrl=        https://ocgis.com/arcpub/rest/services/Flood/GlobalStormwaterDelineation/GPServer/Global%20Stormwater%20Delineation/
    HRUServiceBaseUrl=              https://ocgis.com/arcpub/rest/services/Environmental_Resources/HRUSummary/GPServer/HRUSummary
    RegionalSubbasinServiceUrl=     https://ocgis.com/arcpub/rest/services/Environmental_Resources/RegionalSubbasins/MapServer/0/query
    ModelBasinServiceUrl=           https://ocgis.com/arcpub/rest/services/Environmental_Resources/Hydrologic_Response_Unit/MapServer/7/query
    PrecipitationZoneServiceUrl=    https://ocgis.com/arcpub/rest/services/Environmental_Resources/Hydrologic_Response_Unit/MapServer/3/query
    OCTAPrioritizationServiceUrl=   https://ocgis.com/arcpub/rest/services/Environmental_Resources/Hydrologic_Response_Unit/MapServer/8/query
    ParcelServiceUrl = https://ocgis.com/arcpub/rest/services/LegalLotsAttributeOpenData/FeatureServer/0/query?outFields=*&where=1%3D1&f=geojson
     */

    public async Task RefreshSubbasins()
    {
        dbContext.Database.SetCommandTimeout(30000);
        await dbContext.RegionalSubbasinStagings.ExecuteDeleteAsync();
        var regionalSubbasinFromEsris = await RetrieveRegionalSubbasins();
        var regionalSubbasinStagings = regionalSubbasinFromEsris.Select(x =>
            {
                var catchmentGeometry = x.Geometry;
                catchmentGeometry.SRID = Proj4NetHelper.NAD_83_HARN_CA_ZONE_VI_SRID;
                return new RegionalSubbasinStaging()
                {
                    CatchmentGeometry = catchmentGeometry,
                    Watershed = x.Watershed,
                    OCSurveyCatchmentID = x.OCSurveyCatchmentID,
                    OCSurveyDownstreamCatchmentID = x.OCSurveyDownstreamCatchmentID,
                    DrainID = x.DrainID
                };
            })
            .ToList();
        dbContext.RegionalSubbasinStagings.AddRange(regionalSubbasinStagings);
        await dbContext.SaveChangesAsync();
        //We need to delete everything that has a foreign key relationship to RSBs prior to the update for the merge delete to not fail
        //This is NOT everything, but waiting until we run up against an actual instance of needing to delete the remaining entities before enforcing (ie.ProjectNereidResults)
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pDeleteLoadGeneratingUnitsPriorToTotalRefresh");
        // NPT-1165: the load generating unit map layer is now empty until the refresh this starts rebuilds it.
        await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.LoadGeneratingUnits);
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pDeleteNereidResults");
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pUpdateRegionalSubbasinLiveFromStaging");
        
        // reproject to 4326
        foreach (var regionalSubbasin in dbContext.RegionalSubbasins)
        {
            regionalSubbasin.CatchmentGeometry4326 = regionalSubbasin.CatchmentGeometry.ProjectTo4326();
        }

        // Watershed table is made up from the dissolves/ aggregation of the Regional Subbasins feature layer, so we need to update it when Regional Subbasins are updated
        foreach (var watershed in dbContext.Watersheds)
        {
            watershed.WatershedGeometry4326 = watershed.WatershedGeometry.ProjectTo4326();
        }
        await dbContext.SaveChangesAsync();
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pWatershedMakeValid");
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pTreatmentBMPUpdateWatershed");
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pUpdateRegionalSubbasinIntersectionCache");
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pDelineationMarkThoseThatHaveDiscrepancies");
        // NPT-1165: the regional subbasin map layer is built from this data.
        await MarkBuiltMapLayerChanged(MapLayerKey.RegionalSubbasins);
    }

    public async Task RefreshPrecipitationZones()
    {
        dbContext.Database.SetCommandTimeout(30000);
        await dbContext.PrecipitationZoneStagings.ExecuteDeleteAsync();
        var precipitationZoneFromEsris = await RetrievePrecipitationZones();
        var precipitationZoneStagings = precipitationZoneFromEsris.Select(x =>
            {
                var precipitationZoneGeometry = x.Geometry;
                precipitationZoneGeometry.SRID = Proj4NetHelper.NAD_83_HARN_CA_ZONE_VI_SRID;
                return new PrecipitationZoneStaging()
                {
                    PrecipitationZoneGeometry = precipitationZoneGeometry,
                    PrecipitationZoneKey = x.PrecipitationZoneKey,
                    DesignStormwaterDepthInInches = x.DesignStormwaterDepthInInches
                };
            })
            .ToList();
        dbContext.PrecipitationZoneStagings.AddRange(precipitationZoneStagings);
        await dbContext.SaveChangesAsync();
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pPrecipitationZoneUpdateFromStaging");
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pTreatmentBMPUpdatePrecipitationZone");
    }

    public async Task RefreshModelBasins()
    {
        dbContext.Database.SetCommandTimeout(30000);
        await dbContext.ModelBasinStagings.ExecuteDeleteAsync();
        var parcelFromEsris = await RetrieveModelBasins();
        var parcelStagings = parcelFromEsris.Select(x =>
        {
            var parcelGeometry = x.Geometry;
            parcelGeometry.SRID = Proj4NetHelper.NAD_83_HARN_CA_ZONE_VI_SRID;
            return new ModelBasinStaging()
            {
                ModelBasinGeometry = parcelGeometry,
                ModelBasinKey = x.ModelBasinKey,
                ModelBasinState = x.ModelBasinState,
                ModelBasinRegion = x.ModelBasinRegion
            };
        }).ToList();
        dbContext.ModelBasinStagings.AddRange(parcelStagings);
        await dbContext.SaveChangesAsync();
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pModelBasinUpdateFromStaging");
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pTreatmentBMPUpdateModelBasin");
    }

    public async Task RefreshOCTAPrioritizations()
    {
        dbContext.Database.SetCommandTimeout(30000);
        await dbContext.OCTAPrioritizationStagings.ExecuteDeleteAsync();
        var octaPrioritizationFromEsris = await RetrieveOCTAPrioritizations();
        var octaPrioritizationStagings = octaPrioritizationFromEsris.Select(x =>
        {
            var octaPrioritizationGeometry = x.Geometry;
            octaPrioritizationGeometry.SRID = Proj4NetHelper.NAD_83_HARN_CA_ZONE_VI_SRID;
            return new OCTAPrioritizationStaging()
            {
                OCTAPrioritizationGeometry = octaPrioritizationGeometry,
                OCTAPrioritizationKey = x.OCTAPrioritizationKey,
                Watershed = x.Watershed,
                CatchIDN = x.CatchIDN,
                TPI = x.TPI,
                WQNLU = x.WQNLU,
                WQNMON = x.WQNMON,
                IMPAIR = x.IMPAIR,
                MON = x.MON,
                SEA = x.SEA,
                SEA_PCTL = x.SEA_PCTL,
                PC_VOL_PCT = x.PC_VOL_PCT,
                PC_NUT_PCT = x.PC_NUT_PCT,
                PC_BAC_PCT = x.PC_BAC_PCT,
                PC_MET_PCT = x.PC_MET_PCT,
                PC_TSS_PCT = x.PC_TSS_PCT
            };
        }).ToList();
        dbContext.OCTAPrioritizationStagings.AddRange(octaPrioritizationStagings);
        await dbContext.SaveChangesAsync();
        await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pOCTAPrioritizationUpdateFromStaging");
        foreach (var octaPrioritization in dbContext.OCTAPrioritizations)
        {
            octaPrioritization.OCTAPrioritizationGeometry4326 = octaPrioritization.OCTAPrioritizationGeometry.ProjectTo4326();
        }
        await dbContext.SaveChangesAsync();
        // NPT-1165: the OCTA prioritization map layer is built from this data.
        await MarkBuiltMapLayerChanged(MapLayerKey.OCTAPrioritizations);
    }

    // NPT-1140: the parcel sync repairs and projects every parcel in C# *before* staging, in bounded
    // batches, then swaps staging into the live tables in one verified transaction. Any failure
    // leaves the existing parcels in place, logs ParcelSyncFailed (Datadog monitor in neptune.tf)
    // and emails the Admin who queued it plus all SitkaAdmins.
    public async Task RefreshParcels(int personID)
    {
        dbContext.Database.SetCommandTimeout(30000);
        var counts = new ParcelSyncCounts();
        var stage = "fetching parcels from OCGIS";
        try
        {
            await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pParcelStagingDelete");

            var parcelFromEsris = await RetrieveParcels();
            counts.Fetched = parcelFromEsris.Count;
            if (counts.Fetched == 0)
            {
                throw new RemoteServiceException("OCGIS returned no parcels.");
            }

            stage = "repairing, projecting and staging parcels";
            var batch = new List<ParcelStaging>(ParcelGeometries.ProjectionBatchSize);
            for (var i = 0; i < parcelFromEsris.Count; i++)
            {
                var parcelFromEsri = parcelFromEsris[i];
                // drop our reference as we go so staged geometries can be collected
                parcelFromEsris[i] = null!;

                if (string.IsNullOrWhiteSpace(parcelFromEsri.ParcelNumber))
                {
                    counts.BlankParcelNumber++;
                    continue;
                }

                if (parcelFromEsri.Geometry != null)
                {
                    parcelFromEsri.Geometry.SRID = Proj4NetHelper.NAD_83_HARN_CA_ZONE_VI_SRID;
                }

                var repair = PolygonalGeometryRepair.Repair(parcelFromEsri.Geometry);
                if (repair.Outcome == PolygonalRepairOutcome.Skipped)
                {
                    counts.Skipped.Add(new SkippedParcel(parcelFromEsri.ParcelNumber, repair.SkipReason!));
                    continue;
                }

                if (repair.Outcome == PolygonalRepairOutcome.Repaired)
                {
                    counts.Repaired++;
                }

                Geometry geometry4326;
                try
                {
                    // reprojection can introduce tiny self-intersections in a valid native shape
                    geometry4326 = repair.Geometry!.ProjectTo4326().MakeValid();
                }
                catch (Exception ex)
                {
                    throw new InvalidOperationException($"Could not project parcel {parcelFromEsri.ParcelNumber} to EPSG:4326: {ex.Message}", ex);
                }

                batch.Add(new ParcelStaging
                {
                    Geometry = repair.Geometry,
                    Geometry4326 = geometry4326,
                    ParcelNumber = parcelFromEsri.ParcelNumber,
                    ParcelAreaInSquareFeet = parcelFromEsri.ParcelAreaInSquareFeet,
                    ParcelAddress = parcelFromEsri.ParcelAddress,
                    ParcelCityState = parcelFromEsri.ParcelCityState,
                    ParcelZipCode = parcelFromEsri.ParcelZipCode
                });

                if (batch.Count == ParcelGeometries.ProjectionBatchSize)
                {
                    counts.Staged += await SaveParcelStagingBatch(batch);
                }
            }
            counts.Staged += await SaveParcelStagingBatch(batch);

            if (counts.Staged == 0)
            {
                throw new InvalidOperationException("No parcels were left to load after skipping invalid ones.");
            }

            // NPT-1165: the repair above is the geometry library's, and SQL Server doesn't agree with it
            // about every shape. A shape SQL Server calls invalid fails any map read that reaches it, so
            // the staged shapes are checked by SQL Server too, and the few that fail are repaired, before
            // any of them go live.
            stage = "repairing staged shapes SQL Server calls invalid";
            counts.RepairedBySqlServer = await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pParcelStagingMakeValid");

            stage = "swapping staged parcels into the live tables";
            await Parcels.SwapFromStagingAsync(dbContext, counts.Staged);
        }
        catch (Exception ex)
        {
            var reason = $"Failed while {stage}: {ex.Message}";
            Logger.LogError(ex, "ParcelSyncFailed: {Reason} (Fetched={Fetched}, Staged={Staged}, Repaired={Repaired}, Skipped={Skipped}, BlankParcelNumber={BlankParcelNumber})",
                reason, counts.Fetched, counts.Staged, counts.Repaired, counts.Skipped.Count, counts.BlankParcelNumber);
            await SendParcelEmail(personID, "Parcel Sync Failed",
                "The County GIS parcel sync failed. The parcels that were in Orange County Stormwater Tools before the sync have been left in place.\n\n" +
                $"Reason: {reason}\n\n{counts.Describe()}");
            throw;
        }

        Logger.LogInformation("ParcelSyncCompleted: Fetched={Fetched}, Staged={Staged}, Repaired={Repaired}, Skipped={Skipped}, BlankParcelNumber={BlankParcelNumber}, RepairedBySqlServer={RepairedBySqlServer}",
            counts.Fetched, counts.Staged, counts.Repaired, counts.Skipped.Count, counts.BlankParcelNumber, counts.RepairedBySqlServer);
        await MarkParcelMapLayerChanged();
        if (counts.Skipped.Count > 0)
        {
            await SendParcelEmail(personID, "Parcel Sync Completed with Skipped Parcels",
                "The County GIS parcel sync completed, but some parcels had geometries that couldn't be repaired into valid polygons and were not loaded.\n\n" +
                $"{counts.Describe()}\n\n{counts.DescribeSkipped(50)}");
        }
    }

    // NPT-1165: the parcel map layer is a PMTiles file built from the parcels. Bumping the layer's version
    // moves the map back to tiles read from the database until the new file is built.
    // The sync also rewrites which parcels each Water Quality Management Plan covers, which is its own layer.
    private async Task MarkParcelMapLayerChanged()
    {
        await MarkBuiltMapLayerChanged(MapLayerKey.Parcels);
        await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.ParcelsWithWaterQualityManagementPlans);
    }

    // The same for any layer served from a built file: raise its version, then queue the build.
    private async Task MarkBuiltMapLayerChanged(MapLayerKey key)
    {
        await MapLayerVersions.BumpAsync(dbContext.Database.GetDbConnection(), key);
        BackgroundJob.Enqueue<MapLayerPmtilesBuildJob>(x => x.RunJob(key));
    }

    // NPT-1140: restores Geometry4326 for parcels that are already loaded (the 2026-09-23 sync loaded
    // every parcel but ran out of memory before projecting them, so the parcel map layer was empty).
    public async Task BackfillParcelGeometry4326(int personID)
    {
        dbContext.Database.SetCommandTimeout(30000);
        try
        {
            var missingBefore = await ParcelGeometries.CountMissing4326Async(dbContext);
            Logger.LogInformation("ParcelGeometry4326Backfill started: {Missing} parcels without Geometry4326", missingBefore);
            var filled = await ParcelGeometries.Backfill4326Async(dbContext,
                total => Logger.LogInformation("ParcelGeometry4326Backfill progress: {Filled} of {Missing}", total, missingBefore));
            var fixedWaterQualityManagementPlanIDs = await WaterQualityManagementPlanBoundaries.Backfill4326FromNativeAsync(dbContext);
            Logger.LogInformation("ParcelGeometry4326Backfill completed: {Filled} parcels filled in; WQMP boundaries re-projected: {WaterQualityManagementPlanIDs}",
                filled, string.Join(", ", fixedWaterQualityManagementPlanIDs));
            if (filled > 0)
            {
                await MarkParcelMapLayerChanged();
            }
            var wqmpLine = fixedWaterQualityManagementPlanIDs.Count == 0
                ? ""
                : $"\n\nAlso restored the map boundary of {fixedWaterQualityManagementPlanIDs.Count} WQMP(s) whose boundary was saved while parcels were missing it (WQMP IDs: {string.Join(", ", fixedWaterQualityManagementPlanIDs)}).";
            await SendParcelEmail(personID, "Parcel Geometry Backfill Completed",
                $"Filled in the map geometry (EPSG:4326) for {filled:N0} of {missingBefore:N0} parcels that were missing it.{wqmpLine}");
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "ParcelSyncFailed: {Reason}", $"Geometry4326 backfill failed: {ex.Message}");
            await SendParcelEmail(personID, "Parcel Geometry Backfill Failed",
                $"Filling in the parcel map geometry failed: {ex.Message}\n\nRows that were already filled in are kept; it is safe to queue the backfill again.");
            throw;
        }
    }

    private async Task<int> SaveParcelStagingBatch(List<ParcelStaging> batch)
    {
        if (batch.Count == 0)
        {
            return 0;
        }

        var count = batch.Count;
        dbContext.ParcelStagings.AddRange(batch);
        await dbContext.SaveChangesAsync();
        dbContext.ChangeTracker.Clear();
        batch.Clear();
        return count;
    }

    // Email errors are logged, never thrown: they must not hide the sync's own failure.
    private async Task SendParcelEmail(int personID, string subject, string body)
    {
        try
        {
            var recipients = await People.ListEmailAddressesForActiveSitkaAdminsAsync(dbContext);
            var person = await dbContext.People.AsNoTracking().SingleOrDefaultAsync(x => x.PersonID == personID);
            if (!string.IsNullOrWhiteSpace(person?.Email))
            {
                recipients.Add(person.Email);
            }

            var mailMessage = new MailMessage
            {
                Subject = subject,
                Body = body,
                From = new MailAddress(neptuneJobConfiguration.Value.DoNotReplyEmail, "Orange County Stormwater Tools")
            };
            foreach (var email in recipients.Where(x => !string.IsNullOrWhiteSpace(x)).Distinct(StringComparer.OrdinalIgnoreCase))
            {
                mailMessage.To.Add(email);
            }

            if (mailMessage.To.Count > 0)
            {
                await sitkaSmtpClientService.Send(mailMessage);
            }
        }
        catch (Exception ex)
        {
            Logger.LogError(ex, "Failed to send parcel sync email '{Subject}': {ErrorMessage}", subject, ex.Message);
        }
    }

    public record SkippedParcel(string ParcelNumber, string Reason);

    public class ParcelSyncCounts
    {
        public int Fetched { get; set; }
        public int Staged { get; set; }
        public int Repaired { get; set; }

        /// <summary>Staged shapes SQL Server still called invalid, and repaired, after the repair counted in <see cref="Repaired"/>.</summary>
        public int RepairedBySqlServer { get; set; }
        public int BlankParcelNumber { get; set; }
        public List<SkippedParcel> Skipped { get; } = [];

        public string Describe() =>
            $"Fetched from OCGIS: {Fetched:N0}\nStaged: {Staged:N0}\nRepaired: {Repaired:N0}\nRepaired again by SQL Server: {RepairedBySqlServer:N0}\nSkipped (invalid geometry): {Skipped.Count:N0}\nSkipped (no parcel number): {BlankParcelNumber:N0}";

        public string DescribeSkipped(int maxListed)
        {
            var lines = Skipped.Take(maxListed).Select(x => $"{x.ParcelNumber}: {x.Reason}");
            var more = Skipped.Count > maxListed ? $"\n...and {Skipped.Count - maxListed:N0} more ({Skipped.Count:N0} total)" : "";
            return "Skipped parcels:\n" + string.Join("\n", lines) + more;
        }
    }

    public async Task<List<ParcelFromEsri>> RetrieveParcels()
    {
        //https://ocgis.com/arcpub/rest/services/LegalLotsAttributeOpenData/FeatureServer/0/query?where=AssessmentNo+is+not+null&objectIds=&time=&geometry=&geometryType=esriGeometryEnvelope&inSR=&spatialRel=esriSpatialRelIntersects&distance=&units=esriSRUnit_Foot&relationParam=&outFields=LegalLotID%2CAssessmentNo%2CSiteAddress%2CShape__Area&returnGeometry=true&maxAllowableOffset=&geometryPrecision=&outSR=&havingClause=&gdbVersion=&historicMoment=&returnDistinctValues=false&returnIdsOnly=false&returnCountOnly=false&returnExtentOnly=false&orderByFields=&groupByFieldsForStatistics=&outStatistics=&returnZ=false&returnM=false&multipatchOption=xyFootprint&resultOffset=&resultRecordCount=&returnTrueCurves=false&returnExceededLimitFeatures=false&quantizationParameters=&returnCentroid=false&timeReferenceUnknownClient=false&sqlFormat=none&resultType=&featureEncoding=esriDefault&datumTransformation=&f=geojson
        const string serviceName = "Parcel";
        var featureCollection = await RetrieveFeatureCollectionFromArcServer("LegalLotsAttributeOpenData/FeatureServer/0/query", "AssessmentNo is not null", "LegalLotID,AssessmentNo,SiteAddress,SiteCityState,SiteZip5,Shape__Area");
        var result = GeoJsonSerializer.DeserializeFromFeatureCollection<ParcelFromEsri>(featureCollection);
        await SerializeAndUploadToBlobStorage(featureCollection, ParcelFileName);
        //ThrowIfNotUnique(result.GroupBy(x => x.ParcelKey), serviceName);
        return result;
    }

    public async Task<List<OCTAPrioritizationFromEsri>> RetrieveOCTAPrioritizations()
    {
        const string serviceName = "OCTA Prioritization";
        var featureCollection = await RetrieveFeatureCollectionFromArcServer("Environmental_Resources/Hydrologic_Response_Unit/MapServer/8/query");
        var result = GeoJsonSerializer.DeserializeFromFeatureCollection<OCTAPrioritizationFromEsri>(featureCollection, GeoJsonSerializer.CreateGeoJSONSerializerOptions(1));
        ThrowIfNotUnique(result.GroupBy(x => x.OCTAPrioritizationKey), serviceName);
        return result;
    }

    public async Task<List<ModelBasinFromEsri>> RetrieveModelBasins()
    {
        const string serviceName = "Model Basin";
        var featureCollection = await RetrieveFeatureCollectionFromArcServer("Environmental_Resources/Hydrologic_Response_Unit/MapServer/7/query");
        var result = GeoJsonSerializer.DeserializeFromFeatureCollection<ModelBasinFromEsri>(featureCollection);
        ThrowIfNotUnique(result.GroupBy(x => x.ModelBasinKey), serviceName);
        return result;
    }

    public async Task<List<RegionalSubbasinFromEsri>> RetrieveRegionalSubbasins()
    {
        const string serviceName = "Regional Subbasin";
        var featureCollection = await RetrieveFeatureCollectionFromArcServer("Environmental_Resources/RegionalSubbasins/MapServer/0/query");
        var result = GeoJsonSerializer.DeserializeFromFeatureCollection<RegionalSubbasinFromEsri>(featureCollection);
        ThrowIfNotUnique(result.GroupBy(x => x.OCSurveyCatchmentID), serviceName);

        // check if downstream is invalid
        var ocSurveyCatchmentIDs = result.Select(x => x.OCSurveyCatchmentID).ToList();
        var stagedRegionalSubbasinsWithBrokenDownstreamRel = result.Where(x =>
                x.OCSurveyDownstreamCatchmentID.HasValue &&
                x.OCSurveyDownstreamCatchmentID != 0 &&
                !ocSurveyCatchmentIDs.Contains(x.OCSurveyDownstreamCatchmentID.Value))
            .ToList();

        if (stagedRegionalSubbasinsWithBrokenDownstreamRel.Any())
        {
            throw new RemoteServiceException(
                $"The {serviceName} service returned an invalid collection. The catchments with the following IDs have invalid downstream catchment IDs:\n{string.Join(", ", stagedRegionalSubbasinsWithBrokenDownstreamRel.Select(x => x.OCSurveyCatchmentID))}");
        }

        return result;
    }

    public async Task<List<PrecipitationZoneFromEsri>> RetrievePrecipitationZones() 
    {
        const string serviceName = "Precipitation Zone";
        var featureCollection = await RetrieveFeatureCollectionFromArcServer("Environmental_Resources/Hydrologic_Response_Unit/MapServer/3/query");
        var result = GeoJsonSerializer.DeserializeFromFeatureCollection<PrecipitationZoneFromEsri>(featureCollection, GeoJsonSerializer.CreateGeoJSONSerializerOptions(2));
        ThrowIfNotUnique(result.GroupBy(x => x.PrecipitationZoneKey), serviceName);
        return result;
    }


    public async Task<HRUResponseResult> RetrieveHRUResponseFeatures(List<HRURequestFeature> hruRequestFeatures, HRULog hruLog)
    {
        var hruResponseResult = new HRUResponseResult();
        var rawResponse = string.Empty;
        try
        {
            var esriAsyncJobOutputParameter = await SubmitHRURequestJobAndRetrieveResults(hruRequestFeatures, hruLog);
            var esriGPRecordSetLayer = esriAsyncJobOutputParameter.Value;
            hruResponseResult.HRUResponseFeatures = [.. esriGPRecordSetLayer.Features.Where(x => x.Attributes.ImperviousAcres != null)];
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex.Message, ex);
            Logger.LogWarning($"Skipped entities (ProjectLGUs if Project modeling, otherwise LGUs) with these IDs: {string.Join(", ", hruRequestFeatures.Select(x => x.Attributes.QueryFeatureID.ToString()))}");
            Logger.LogWarning(rawResponse);
        }

        return hruResponseResult;
    }

    private async Task<EsriAsynchronousJobOutputParameter<EsriGPRecordSetLayer<HRUResponseFeature>>> SubmitHRURequestJobAndRetrieveResults(List<HRURequestFeature> featuresForHRURequest, HRULog hruLog)
    {
        var requestObject = GetGPRecordSetLayer(featuresForHRURequest);
        var keyValuePairs = new List<KeyValuePair<string, string>>
        {
            new("input_fc", GeoJsonSerializer.Serialize(requestObject)),
            new("returnZ", "false"),
            new("returnM", "false"),
            new("returnTrueCurves", "false"),
            new("f", "json"),
            new("env:outSR", ""),
            new("env:processSR", ""),
            new("context", ""),
        };

        var jobID = "";
        var retry = true;
        var attempts = 0;
        EsriJobStatusResponse? jobStatusResponse = null;
        var requestUri = $"{HRUServiceEndPoint}/submitJob";
        while (retry && attempts < MAX_RETRIES)
        {
            var httpResponseMessage = await HttpClient.PostAsync(requestUri, new FormUrlEncodedContent(keyValuePairs));
            httpResponseMessage.EnsureSuccessStatusCode();

            jobStatusResponse = await GeoJsonSerializer.DeserializeAsync<EsriJobStatusResponse>(await httpResponseMessage.Content.ReadAsStreamAsync());
            jobID = jobStatusResponse.jobId;
            // wait 5 seconds before checking for process on first attempt, 30 on second, and 90 on third
            var timeout = attempts switch
            {
                0 => 5000,
                1 => 30000,
                2 => 90000,
                _ => 5000
            };

            retry = await CheckShouldRetry(jobID, timeout);
            attempts++;
        }

        if (retry && attempts >= MAX_RETRIES)
        {
            throw new TimeoutException("Remote service failed to respond within the timeout.");
        }

        var isExecuting = jobStatusResponse.IsExecuting();

        while (isExecuting)
        {
            jobStatusResponse = await CheckEsriJobStatus(jobID, 5000);
            isExecuting = jobStatusResponse.IsExecuting();
        }

        //Maybe this is overkill, but I don't want to double serialize the requestObject, since input_fc has it stored as a serialized object
        //So make a new list that will allow it to sit as an object, then serialize the whole list
        var logKeyValuePairs = new List<KeyValuePair<string, object>> { new("input_fc", requestObject) };
        keyValuePairs.RemoveAt(0);
        foreach (var keyValuePair in keyValuePairs)
        {
            KeyValuePair<string, object> pair = new(keyValuePair.Key, Convert.ChangeType(keyValuePair.Value, typeof(object)));
            logKeyValuePairs.Add(pair);
        }

        // update the HRU log with the response and request URIs and content
        var responseURI = $"{HttpClient.BaseAddress}{HRUServiceEndPoint}/jobs/{jobID}/?f=json";
        hruLog.HRUResponse = GeoJsonSerializer.Serialize(new
        {
            ResponseURI = responseURI,
            ResponseContent = jobStatusResponse
        });
        hruLog.HRURequest = GeoJsonSerializer.Serialize(new {
            RequestURI = $"{HttpClient.BaseAddress}{requestUri}",
            RequestBody = logKeyValuePairs
        });
        hruLog.Success = jobStatusResponse.jobStatus == EsriJobStatus.esriJobSucceeded;
        await dbContext.SaveChangesAsync();

        switch (jobStatusResponse.jobStatus)
        {
            case EsriJobStatus.esriJobSucceeded:
                // If the job succeeded, we can retrieve the results.  Update the HRULog with the more detailed results.
                var resultURI = $"{HRUServiceEndPoint}/jobs/{jobID}/results/output_table/?f=json";
                var resultContent = await HttpClient.GetFromJsonAsync<EsriAsynchronousJobOutputParameter<EsriGPRecordSetLayer<HRUResponseFeature>>>(resultURI, GeoJsonSerializer.DefaultSerializerOptions);

                //If we're successful, provide the final response in the log as well.
                jobStatusResponse.jobResult = resultContent;
                jobStatusResponse.jobResult.ResultURI = $"{HttpClient.BaseAddress}{resultURI}";
                hruLog.HRUResponse = GeoJsonSerializer.Serialize(new
                {
                    ResponseURI = responseURI,
                    ResponseContent = jobStatusResponse
                });
                await dbContext.SaveChangesAsync();
                
                return resultContent;
            case EsriJobStatus.esriJobCancelling:
            case EsriJobStatus.esriJobCancelled:
                throw new EsriAsynchronousJobCancelledException(jobStatusResponse.jobId);
            case EsriJobStatus.esriJobFailed:
                throw new EsriAsynchronousJobFailedException(jobStatusResponse, requestObject.ToString());
            default:
                throw new EsriAsynchronousJobUnrecognizedStatusException(jobStatusResponse);
        }
    }

    private async Task<bool> CheckShouldRetry(string jobID, int millisecondsTimeout)
    {
        var jobStatusResponse = await CheckEsriJobStatus(jobID, millisecondsTimeout);

        // if we don't have any messages on the status response,
        // this request ended up in a bad state and we should just abandon it and try again.
        // A little rude of us to send two requests for the same data, but the server should
        // respond correctly the first time if it doesn't want us to keep asking.
        return jobStatusResponse.messages.Count == 0;
    }

    private async Task<EsriJobStatusResponse?> CheckEsriJobStatus(string jobID, int millisecondsTimeout)
    {
        Thread.Sleep(millisecondsTimeout);
        var jobStatusResponse = await HttpClient.GetFromJsonAsync<EsriJobStatusResponse>($"{HRUServiceEndPoint}/jobs/{jobID}/?f=json");
        return jobStatusResponse;
    }


    private static EsriGPRecordSetLayer<HRURequestFeature> GetGPRecordSetLayer(
        List<HRURequestFeature> features)
    {
        return new EsriGPRecordSetLayer<HRURequestFeature>
        {
            Features = features,
            DisplayFieldName = "",
            GeometryType = "esriGeometryPolygon",
            ExceededTransferLimit = false,
            SpatialReference = new EsriSpatialReference { wkid = 102646, latestWkid = 2230 },
            Fields = new List<EsriField>
                {
                    new()
                    {
                        Name = "OBJECTID",
                        Type = "esriFieldTypeOID",
                        Alias = "OBJECTID"

                    },

                    new()
                    {
                        Name = "QueryFeatureID",
                        Type = "esriFieldTypeString",
                        Alias = "QueryFeatureID",
                        Length = 255
                    },

                    new()
                    {
                        Name = "Shape_Length",
                        Type = "esriFieldTypeDouble",
                        Alias = "Shape_Length"
                    },

                    new()
                    {
                        Name = "Shape_Area",
                        Type = "esriFieldTypeDouble",
                        Alias = "Shape_Area"
                    }
                }
        };
    }

    private static void ThrowIfNotUnique<T>(IEnumerable<IGrouping<int, T>> groupBy, string serviceName)
    {
        var keysThatAreNotUnique = groupBy.Where(x => x.Count() > 1)
            .Select(x => int.Parse(x.Key.ToString()))
            .ToList();

        if (keysThatAreNotUnique.Any())
        {
            throw new RemoteServiceException(
                $"The {serviceName} service returned an invalid collection. The following IDs are duplicated:\n{string.Join(", ", keysThatAreNotUnique)}");
        }
    }

    private async Task<FeatureCollection> RetrieveFeatureCollectionFromArcServer(string url)
    {
        return await RetrieveFeatureCollectionFromArcServer(url, "1=1", "*");
    }

    private async Task<FeatureCollection> RetrieveFeatureCollectionFromArcServer(string url, string filterCriteria, string outFields)
    {
        var collectedFeatureCollection = new FeatureCollection();
        var resultOffset = 0;
        var done = false;

        while (!done)
        {
            var keyValuePairs = new List<KeyValuePair<string, string>>
            {
                new("where", filterCriteria),
                new("geometryType", "esriGeometryEnvelope"),
                new("spatialRel", "esriSpatialRelIntersects"),
                new("outFields", outFields),
                new("outSR", "2771"),
                new("returnGeometry", "true"),
                new("returnTrueCurves", "false"),
                new("returnIdsOnly", "false"),
                new("returnCountOnly", "false"),
                new("returnZ", "false"),
                new("returnM", "false"),
                new("returnDistinctValues", "false"),
                new("returnExtentOnly", "false"),
                new("f", "geojson"),
                new("resultOffset", resultOffset.ToString()),
                new("resultRecordCount", "1000")
            };

            HttpResponseMessage response;
            try
            {
                response = await PostFormContent(url, keyValuePairs);
            }
            catch (TaskCanceledException tce)
            {
                throw new RemoteServiceException(
                    "The service failed to respond correctly. This happens occasionally for no particular reason, is outside of the Sitka development team's control, and will resolve on its own after a short wait. Do not file a bug report for this error.",
                    tce);
            }

            resultOffset += 1000;

            var featureCollection = await GeoJsonSerializer.DeserializeAsync<FeatureCollection>(await response.Content.ReadAsStreamAsync());
            if (featureCollection.Count == 0)
            {
                done = true;
            }
            else
            {
                foreach (var feature in featureCollection)
                {
                    collectedFeatureCollection.Add(feature);
                }
            }
        }
        return collectedFeatureCollection;
    }

    public async Task SerializeAndUploadToBlobStorage(IEnumerable list, string blobName)
    {
        var blobClient = BlobContainerClient.GetBlobClient(blobName);

        try
        {
            var stream = new MemoryStream();
            var jsonSerializerOptions = new JsonSerializerOptions
            {
                ReadCommentHandling = JsonCommentHandling.Skip,
                DefaultIgnoreCondition = JsonIgnoreCondition.Never,
                WriteIndented = false,
                NumberHandling = JsonNumberHandling.AllowReadingFromString,
                PropertyNameCaseInsensitive = false,
                PropertyNamingPolicy = null,
            };
            jsonSerializerOptions.Converters.Add(new GeoJsonConverterFactory());
            jsonSerializerOptions.Converters.Add(new DateTimeConverter());
            jsonSerializerOptions.Converters.Add(new NullableDateTimeConverter());
            jsonSerializerOptions.Converters.Add(new DoubleConverter(4));
            jsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
            await GeoJsonSerializer.SerializeToStream(list, jsonSerializerOptions, stream);
            stream.Position = 0;
            await blobClient.UploadAsync(stream, overwrite: true);
        }
        catch (Exception ex)
        {
            Logger.LogError("Failed to write to blob storage; Exception details: " + ex.Message);
        }
    }


    public class OCTAPrioritizationFromEsri : IHasGeometry
    {
        public Geometry Geometry { get; set; }
        [JsonPropertyName("ix")]
        public int OCTAPrioritizationKey { get; set; }
        public string? Watershed { get; set; }
        [JsonPropertyName("CID")]
        public string? CatchIDN { get; set; }
        public double TPI { get; set; }
        public double WQNLU { get; set; }
        public double WQNMON { get; set; }
        public double IMPAIR { get; set; }
        public double MON { get; set; }
        public double SEA { get; set; }
        public string? SEA_PCTL { get; set; }
        public double PC_VOL_PCT { get; set; }
        public double PC_NUT_PCT { get; set; }
        public double PC_BAC_PCT { get; set; }
        public double PC_MET_PCT { get; set; }
        public double PC_TSS_PCT { get; set; }
    }

    public class RegionalSubbasinFromEsri : IHasGeometry
    {
        public string DrainID { get; set; }
        public string Watershed { get; set; }
        public Geometry Geometry { get; set; }
        [JsonPropertyName("CatchIDN")]
        public int OCSurveyCatchmentID { get; set; }
        [JsonPropertyName("DwnCatchIDN")]
        public int? OCSurveyDownstreamCatchmentID { get; set; }
    }

    public class ModelBasinFromEsri : IHasGeometry
    {
        public Geometry Geometry { get; set; }
        [JsonPropertyName("MODEL_BASIN")]
        public int ModelBasinKey { get; set; }
        [JsonPropertyName("STATE")]
        public string ModelBasinState { get; set; }
        [JsonPropertyName("REGION")]
        public string ModelBasinRegion { get; set; }
    }

    public class ParcelFromEsri : IHasGeometry
    {
        public Geometry Geometry { get; set; }
        [JsonPropertyName("LegalLotID")]
        public int ParcelKey { get; set; }
        [JsonPropertyName("AssessmentNo")]
        public string ParcelNumber { get; set; }
        [JsonPropertyName("SiteAddress")]
        public string ParcelAddress { get; set; }
        [JsonPropertyName("Shape__Area")]
        public double ParcelAreaInSquareFeet { get; set; }
        [JsonPropertyName("SiteCityState")]
        public string ParcelCityState { get; set; }
        [JsonPropertyName("SiteZip5")]
        public string ParcelZipCode { get; set; }
    }

    public class PrecipitationZoneFromEsri : IHasGeometry
    {
        public Geometry Geometry { get; set; }
        [JsonPropertyName("ID")]
        public int PrecipitationZoneKey { get; set; }
        [JsonPropertyName("RainfallZo")]
        public double DesignStormwaterDepthInInches { get; set; }
    }
}