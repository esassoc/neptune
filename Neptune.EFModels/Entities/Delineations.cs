/*-----------------------------------------------------------------------
<copyright file="FieldVisit.DatabaseContextExtensions.cs" company="Tahoe Regional Planning Agency and Sitka Technology Group">
Copyright (c) Tahoe Regional Planning Agency and Sitka Technology Group. All rights reserved.
<author>Sitka Technology Group</author>
</copyright>

<license>
This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License <http://www.gnu.org/licenses/> for more details.

Source code is available upon request via <support@sitkatech.com>.
</license>
-----------------------------------------------------------------------*/
using Neptune.Models.DataTransferObjects;
using Neptune.Models.DataTransferObjects.ManagerDashboard;
using Microsoft.EntityFrameworkCore;
using Neptune.Common;
using Neptune.Common.DesignByContract;
using Neptune.Common.GeoSpatial;
using NetTopologySuite.Features;
using NetTopologySuite.Geometries;

namespace Neptune.EFModels.Entities
{
    public static class Delineations
    {
        public static IQueryable<Delineation> GetImpl(NeptuneDbContext dbContext)
        {
            return dbContext.Delineations
                    .Include(x => x.TreatmentBMP)
                    .Include(x => x.VerifiedByPerson)
                ;
        }

        public static Delineation GetByIDWithChangeTracking(NeptuneDbContext dbContext,
            int delineationID)
        {
            var delineation = GetImpl(dbContext)
                .SingleOrDefault(x => x.DelineationID == delineationID);
            Check.RequireNotNull(delineation,
                $"Delineation with ID {delineationID} not found!");
            return delineation;
        }

        public static List<DelineationUpsertDto> ListByProjectIDAsUpsertDto(NeptuneDbContext dbContext, int projectID)
        {
            return GetImpl(dbContext)
                .Where(x => x.TreatmentBMP.ProjectID == projectID)
                .Select(x => x.AsUpsertDto())
                .ToList();
        }

        public static List<DelineationDto> ListProjectDelineationsAsDto(NeptuneDbContext dbContext)
        {
            var dtos = GetImpl(dbContext).Where(x => x.TreatmentBMP.ProjectID != null)
                .Select(x => x.AsDto())
                .ToList();

            return dtos;
        }

        public static Delineation? GetByTreatmentBMPID(NeptuneDbContext dbContext, int treatmentBMPID)
        {
            var delineation = GetImpl(dbContext).AsNoTracking()
                .SingleOrDefault(x => x.TreatmentBMPID == treatmentBMPID);
            return delineation;
        }

        public static Delineation? GetByTreatmentBMPIDWithChangeTracking(NeptuneDbContext dbContext, int treatmentBMPID)
        {
            var delineation = GetImpl(dbContext)
                .SingleOrDefault(x => x.TreatmentBMPID == treatmentBMPID);
            return delineation;
        }

        // Manager Dashboard: provisional delineations projected straight to the grid DTO via the
        // DelineationProjections.AsProvisionalGridDto SQL projection. Mirrors the sibling
        // ListDiscrepancyGridDtosAsync helper — DelineationTypeName is resolved from the static
        // lookup in C# (EF can't translate it). Area rounding happens here too because Math.Round
        // on a nullable doesn't compose cleanly inside the Expression.
        public static async Task<List<DelineationProvisionalGridDto>> GetProvisionalBMPDelineationsAsGridDtoAsync(NeptuneDbContext dbContext, Person currentPerson)
        {
            var jurisdictionIDs = (await StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonIDForBMPsAsync(dbContext, currentPerson.PersonID)).ToList();

            var dtos = await dbContext.Delineations.AsNoTracking()
                .Where(x => x.IsVerified == false && x.TreatmentBMP.ProjectID == null && jurisdictionIDs.Contains(x.TreatmentBMP.StormwaterJurisdictionID))
                .OrderBy(x => x.TreatmentBMP.TreatmentBMPName)
                .Select(DelineationProjections.AsProvisionalGridDto)
                .ToListAsync();

            foreach (var dto in dtos)
            {
                dto.DelineationTypeName = DelineationType.AllLookupDictionary.TryGetValue(dto.DelineationTypeID, out var t) ? t.DelineationTypeDisplayName : null;
                if (dto.DelineationAreaInAcres.HasValue)
                {
                    dto.DelineationAreaInAcres = Math.Round(dto.DelineationAreaInAcres.Value, 2);
                }
            }
            return dtos;
        }

        /// <summary>
        /// The geometries of the given delineations that are (isVerified: true) or would become
        /// (isVerified: false) Load Generating Unit inputs: distributed, on a modeled BMP type, not on a
        /// project BMP. Only verified ones are inputs (<see cref="ListLoadGeneratingUnitInputs"/>), so
        /// verifying or un-verifying one of these adds or removes an input and the LGUs under it have to
        /// be rebuilt.
        /// </summary>
        public static async Task<Dictionary<int, Geometry>> ListLoadGeneratingUnitInputGeometriesAsync(NeptuneDbContext dbContext, ICollection<int> delineationIDs, bool isVerified)
        {
            if (delineationIDs.Count == 0)
            {
                return new Dictionary<int, Geometry>();
            }

            return await ListLoadGeneratingUnitInputs(dbContext, isVerified)
                .Where(x => delineationIDs.Contains(x.DelineationID))
                .ToDictionaryAsync(x => x.DelineationID, x => x.DelineationGeometry);
        }

        /// <summary>
        /// The delineations that take ground in the Load Generating Unit overlay: distributed, on a
        /// modeled BMP type, not on a project BMP, and verified. A provisional delineation is not
        /// modeled, so it does not take ground from the layers below it (NPT-1155). Pass
        /// isVerified: false for the ones that would become inputs if they were verified.
        /// </summary>
        public static IQueryable<Delineation> ListLoadGeneratingUnitInputs(NeptuneDbContext dbContext, bool isVerified = true)
        {
            return dbContext.Delineations.AsNoTracking()
                .Where(x => x.IsVerified == isVerified
                            && x.DelineationTypeID == (int)DelineationTypeEnum.Distributed
                            && x.TreatmentBMP.TreatmentBMPType.TreatmentBMPModelingTypeID != null
                            && x.TreatmentBMP.ProjectID == null);
        }

        /// <summary>
        /// The delineations that take ground in a project's Load Generating Unit overlay: the existing
        /// inputs (<see cref="ListLoadGeneratingUnitInputs"/>) plus the project's own distributed
        /// delineations on modeled BMP types. A project's own delineations are provisional by nature
        /// and are modeled in that project's solve, so they count whatever their verified status.
        /// </summary>
        public static IQueryable<Delineation> ListProjectLoadGeneratingUnitInputs(NeptuneDbContext dbContext, int projectID)
        {
            return dbContext.Delineations.AsNoTracking()
                .Where(x => x.DelineationTypeID == (int)DelineationTypeEnum.Distributed
                            && x.TreatmentBMP.TreatmentBMPType.TreatmentBMPModelingTypeID != null
                            && ((x.IsVerified && x.TreatmentBMP.ProjectID == null) || x.TreatmentBMP.ProjectID == projectID));
        }

        /// <summary>
        /// The delineations that take ground in the Trash Generating Unit overlay: verified, of either
        /// type, and not on a project BMP. Project BMPs are planned, and belong to the planning module.
        /// </summary>
        public static IQueryable<Delineation> ListTrashGeneratingUnitInputs(NeptuneDbContext dbContext)
        {
            return dbContext.Delineations.AsNoTracking()
                .Where(x => x.IsVerified && x.TreatmentBMP.ProjectID == null);
        }

        // Manager Dashboard: bulk-verify a set of delineations. Jurisdiction-scoped via
        // TreatmentBMP.CanView. Calls NereidUtilities.MarkDelineationDirty so the model
        // queue knows these need re-running. Returns verified count.
        public static async Task<int> BulkMarkAsVerifiedAsync(NeptuneDbContext dbContext, IList<int> delineationIDs, Person currentPerson)
        {
            if (delineationIDs == null || delineationIDs.Count == 0) return 0;

            var viewableJurisdictionIDs = StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonForBMPs(dbContext, currentPerson).ToList();
            var delineations = await dbContext.Delineations
                .Include(x => x.TreatmentBMP)
                .Where(x => delineationIDs.Contains(x.DelineationID)
                    && viewableJurisdictionIDs.Contains(x.TreatmentBMP.StormwaterJurisdictionID))
                .ToListAsync();
            foreach (var delineation in delineations)
            {
                delineation.MarkAsVerified(currentPerson);
            }
            await Nereid.NereidUtilities.MarkDelineationDirty(delineations, dbContext);
            // NPT-1155: a centralized delineation has no node of its own; verifying it puts its BMP
            // into the model, so that is the node to re-solve.
            var centralizedTreatmentBMPs = delineations
                .Where(x => x.DelineationTypeID == (int)DelineationTypeEnum.Centralized && x.TreatmentBMP.ProjectID == null)
                .Select(x => x.TreatmentBMP)
                .ToList();
            if (centralizedTreatmentBMPs.Any())
            {
                await Nereid.NereidUtilities.MarkTreatmentBMPDirty(centralizedTreatmentBMPs, dbContext);
            }
            // MarkDelineationDirty does its own SaveChangesAsync internally; defensive call
            // ensures the IsVerified/DateLastVerified flags persist if the helper changes shape.
            await dbContext.SaveChangesAsync();
            return delineations.Count;
        }

        public static async Task<List<DelineationDto>> ListByPersonIDAsDto(NeptuneDbContext dbContext, int personID)
        {
            var person = People.GetByID(dbContext, personID);
            if (person.RoleID is (int)RoleEnum.Admin or (int)RoleEnum.SitkaAdmin)
            {
                return ListProjectDelineationsAsDto(dbContext);
            }

            var jurisdictionIDs = await StormwaterJurisdictionPeople.ListViewableStormwaterJurisdictionIDsByPersonIDForBMPsAsync(dbContext, personID);

            var dtos = GetImpl(dbContext)
                .Where(x => jurisdictionIDs.Contains(x.TreatmentBMP.StormwaterJurisdictionID))
                .Select(x => x.AsDto())
                .ToList();

            return dtos;
        }

        public static async Task MergeDelineations(NeptuneDbContext dbContext, List<DelineationUpsertDto> delineationUpsertDtos, int projectID)
        {
            var existingProjectDelineations = dbContext.Delineations.Include(x => x.TreatmentBMP).Where(x => x.TreatmentBMP.ProjectID == projectID).ToList();

            var allDelineationsInDatabase = dbContext.Delineations;

            // merge new Delineations
            var newDelineations = delineationUpsertDtos
                .Select(DelineationFromUpsertDto).ToList();

            existingProjectDelineations.MergeNew(newDelineations, allDelineationsInDatabase,
                (x, y) => x.TreatmentBMPID == y.TreatmentBMPID);

            await dbContext.SaveChangesAsync();

            // update upsert dtos with new DelineationIDs
            foreach (var delineationUpsertDto in delineationUpsertDtos)
            {
                delineationUpsertDto.DelineationID = existingProjectDelineations
                    .Single(x => x.TreatmentBMPID == delineationUpsertDto.TreatmentBMPID).DelineationID;
            }

            existingProjectDelineations.MergeUpdate(newDelineations,
                (x, y) => x.DelineationID == y.DelineationID,
                (x, y) =>
                {
                    x.DelineationTypeID = y.DelineationTypeID;
                    x.DelineationGeometry = y.DelineationGeometry;
                    x.DelineationGeometry4326 = y.DelineationGeometry4326;
                    x.DateLastModified = y.DateLastModified;
                });
            await dbContext.SaveChangesAsync();

            var delineationsToBeDeletedIDs = existingProjectDelineations.Where(x => newDelineations.Any(y => y.DelineationID == x.DelineationID)).Select(x => x.DelineationID).ToList();
            // delete all the Delineation related entities
            await dbContext.ProjectHRUCharacteristics.Include(x => x.ProjectLoadGeneratingUnit).Where(x =>
                    x.ProjectLoadGeneratingUnit.DelineationID.HasValue &&
                    delineationsToBeDeletedIDs.Contains(x.ProjectLoadGeneratingUnit.DelineationID.Value))
                .ExecuteDeleteAsync();
            await dbContext.ProjectLoadGeneratingUnits
                .Where(x => x.DelineationID.HasValue && delineationsToBeDeletedIDs.Contains(x.DelineationID.Value))
                .ExecuteDeleteAsync();
            await dbContext.DelineationOverlaps.Where(x =>
                delineationsToBeDeletedIDs.Contains(x.DelineationID) ||
                delineationsToBeDeletedIDs.Contains(x.DelineationOverlapID)).ExecuteDeleteAsync();

            existingProjectDelineations.MergeDelete(newDelineations,
                (x, y) => x.DelineationID == y.DelineationID,
                allDelineationsInDatabase);

            await dbContext.SaveChangesAsync();

            // NPT-1115: repair any SQL-invalid geometry persisted by this bulk upsert so GeoServer
            // (WMS) and the NTS overlay never see invalid polygons. STIsValid-based, so it no-ops
            // when everything is already valid.
            await dbContext.Database.ExecuteSqlRawAsync("EXEC dbo.pDelineationMakeValid");
            // The procedure can change shapes after the save above already told the map.
            await MapLayerVersionBumps.BumpAsync(dbContext, MapLayerVersionBumps.Delineations);
        }

        public static Delineation DelineationFromUpsertDto(DelineationUpsertDto delineationUpsertDto)
        {
            IFeature? delineationGeometry;
            if (!string.IsNullOrWhiteSpace(delineationUpsertDto.Geometry))
            {
                delineationGeometry = GeoJsonSerializer.Deserialize<IFeature>(delineationUpsertDto.Geometry);
                delineationGeometry.Geometry.SRID = Proj4NetHelper.WEB_MERCATOR;
            }
            else
            {
                delineationGeometry = null;
            }

            var delineation = new Delineation()
            {
                DelineationTypeID = delineationUpsertDto.DelineationTypeID,
                DelineationGeometry4326 = delineationGeometry?.Geometry,
                DelineationGeometry = delineationGeometry != null ? delineationGeometry.Geometry.ProjectTo2771() : null,
                DateLastModified = DateTime.UtcNow,
                TreatmentBMPID = delineationUpsertDto.TreatmentBMPID
            };

            if (delineationUpsertDto.DelineationID > 0)
            {
                delineation.DelineationID = delineationUpsertDto.DelineationID;
            }

            return delineation;
        }

        public static DelineationDto? GetByTreatmentBMPIDAsDto(NeptuneDbContext dbContext, int treatmentBMPID)
        {
            return GetImpl(dbContext).AsNoTracking()
                .Where(x => x.TreatmentBMPID == treatmentBMPID)
                .Select(x => x.AsDto())
                .SingleOrDefault();
        }

        // NPT-1064 — SPA reconciliation report endpoints. These push the viewable-jurisdiction
        // filter into SQL (replacing the legacy in-memory `.Where(CanView)` in
        // ListHavingDiscrepancies / ListHavingOverlaps) and use the DtoProjections so EF
        // emits a single SELECT with JOINs instead of an Include chain.

        public static async Task<List<DelineationReconciliationDiscrepancyGridDto>> ListDiscrepancyGridDtosAsync(NeptuneDbContext dbContext, Person currentPerson)
        {
            var viewableJurisdictionIDs = StormwaterJurisdictionPeople
                .ListViewableStormwaterJurisdictionIDsByPersonForBMPs(dbContext, currentPerson).ToList();

            var dtos = await dbContext.Delineations.AsNoTracking()
                .Where(x => x.HasDiscrepancies
                            && x.TreatmentBMP.ProjectID == null
                            && viewableJurisdictionIDs.Contains(x.TreatmentBMP.StormwaterJurisdictionID))
                .OrderBy(x => x.TreatmentBMP.TreatmentBMPName)
                .Select(DelineationProjections.AsDiscrepancyGridDto)
                .ToListAsync();

            ResolveDelineationTypeNames(dtos);
            return dtos;
        }

        public static async Task<List<DelineationReconciliationOverlapGridDto>> ListOverlapGridDtosAsync(NeptuneDbContext dbContext, Person currentPerson)
        {
            var viewableJurisdictionIDs = StormwaterJurisdictionPeople
                .ListViewableStormwaterJurisdictionIDsByPersonForBMPs(dbContext, currentPerson).ToList();

            return await dbContext.Delineations.AsNoTracking()
                .Where(x => x.DelineationOverlapDelineations.Any()
                            && x.TreatmentBMP.ProjectID == null
                            && viewableJurisdictionIDs.Contains(x.TreatmentBMP.StormwaterJurisdictionID))
                .OrderBy(x => x.TreatmentBMP.TreatmentBMPName)
                .Select(DelineationProjections.AsOverlapGridDto)
                .ToListAsync();
        }

        public static void ResolveDelineationTypeNames(IEnumerable<DelineationReconciliationDiscrepancyGridDto> dtos)
        {
            foreach (var dto in dtos)
            {
                dto.DelineationTypeName = DelineationType.AllLookupDictionary[dto.DelineationTypeID].DelineationTypeDisplayName;
            }
        }
    }
}