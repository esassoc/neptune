/*-----------------------------------------------------------------------
<copyright file="Jurisdiction.DatabaseContextExtensions.cs" company="Tahoe Regional Planning Agency">
Copyright (c) Tahoe Regional Planning Agency. All rights reserved.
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

using Microsoft.EntityFrameworkCore;
using Neptune.Common.DesignByContract;
using Neptune.Models.DataTransferObjects;

namespace Neptune.EFModels.Entities
{
    public static class Parcels
    {
        private static IQueryable<Parcel> GetImpl(NeptuneDbContext dbContext)
        {
            return dbContext.Parcels;
        }

        public static async Task<List<ParcelGridDto>> ListAsGridDtoAsync(NeptuneDbContext dbContext)
        {
            return await GetImpl(dbContext)
                .AsNoTracking()
                .OrderBy(x => x.ParcelNumber)
                .Select(ParcelProjections.AsGridDto)
                .ToListAsync();
        }

        // Cheap fingerprint of the Parcel table for HTTP ETag-based caching of the grid list
        // endpoint. Changes whenever any parcel is added, removed, or has its LastUpdate column
        // bumped — which the OC Survey refresh and bulk-upload flows already do. Computed in a
        // single query so COUNT and MAX are atomic and we only pay one DB round-trip.
        public static async Task<string> GetGridVersionETagAsync(NeptuneDbContext dbContext)
        {
            var stats = await dbContext.Parcels
                .GroupBy(_ => 1)
                .Select(g => new
                {
                    Count = g.Count(),
                    MaxLastUpdate = g.Max(p => p.LastUpdate),
                })
                .FirstOrDefaultAsync();

            var count = stats?.Count ?? 0;
            var maxTicks = stats?.MaxLastUpdate.Ticks ?? 0L;
            return $"\"{count}-{maxTicks}\"";
        }

        // Bulk lookup used by the WQMP AI-extraction review flow to resolve the accepted
        // list of APN strings into Parcel IDs before writing them to the WQMP. Returns every
        // requested parcel number, with ParcelID = null when not found so the caller can
        // surface missing ones to the user.
        public static List<ParcelLookupResultDto> LookupByParcelNumbers(NeptuneDbContext dbContext, List<string> parcelNumbers)
        {
            var normalized = parcelNumbers
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Select(x => x.Trim())
                .Distinct()
                .ToList();

            var matches = dbContext.Parcels
                .AsNoTracking()
                .Where(x => normalized.Contains(x.ParcelNumber))
                .Select(x => new { x.ParcelNumber, x.ParcelID })
                .ToList()
                .ToDictionary(x => x.ParcelNumber, x => (int?)x.ParcelID);

            return normalized
                .Select(pn => new ParcelLookupResultDto
                {
                    ParcelNumber = pn,
                    ParcelID = matches.TryGetValue(pn, out var id) ? id : null,
                })
                .ToList();
        }

        /// <summary>
        /// NPT-1132: the stored forms an APN as written in a document could take. Orange County APNs
        /// are 8 digits, stored as <c>XXX-XXX-XX</c> or (condominium parcels) <c>XXX-XX-XXX</c>; plans
        /// also print them without dashes or with a zero-padded last group (<c>691-101-001</c>).
        /// <see cref="LookupByParcelNumbers"/> matches the stored string exactly, so an APN copied
        /// in another format never resolves. The original (trimmed) value comes first.
        /// </summary>
        public static List<string> CandidateParcelNumbers(string rawParcelNumber)
        {
            var candidates = new List<string>();
            if (string.IsNullOrWhiteSpace(rawParcelNumber)) return candidates;
            var trimmed = rawParcelNumber.Trim();
            candidates.Add(trimmed);

            var digits = new string(trimmed.Where(char.IsDigit).ToArray());
            // 9 digits with a zero at the start of a 3-digit last group: the zero is padding.
            if (digits.Length == 9 && digits[6] == '0')
            {
                digits = digits[..6] + digits[7..];
            }
            if (digits.Length == 8)
            {
                candidates.Add($"{digits[..3]}-{digits[3..6]}-{digits[6..]}");
                candidates.Add($"{digits[..3]}-{digits[3..5]}-{digits[5..]}");
            }
            return candidates.Distinct().ToList();
        }

        /// <summary>
        /// Maps each APN to the Parcel table's stored ParcelNumber when one of its
        /// <see cref="CandidateParcelNumbers"/> exists (an indexed IN lookup, no column functions).
        /// APNs with no match map to their trimmed original, so the review wizard still shows them
        /// and warns that they weren't found.
        /// </summary>
        public static async Task<Dictionary<string, string>> CanonicalizeParcelNumbersAsync(NeptuneDbContext dbContext, IEnumerable<string> rawParcelNumbers)
        {
            var candidatesByRaw = rawParcelNumbers
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Distinct()
                .ToDictionary(x => x, CandidateParcelNumbers);
            var allCandidates = candidatesByRaw.Values.SelectMany(x => x).Distinct().ToList();
            var existing = (await dbContext.Parcels.AsNoTracking()
                    .Where(x => allCandidates.Contains(x.ParcelNumber))
                    .Select(x => x.ParcelNumber)
                    .ToListAsync())
                .ToHashSet();

            return candidatesByRaw.ToDictionary(
                kvp => kvp.Key,
                kvp => kvp.Value.FirstOrDefault(existing.Contains) ?? kvp.Value[0]);
        }

        public static async Task<DateTime?> GetLatestUpdateAsync(NeptuneDbContext dbContext)
        {
            return await dbContext.Parcels.AsNoTracking().MaxAsync(x => (DateTime?)x.LastUpdate);
        }

        /// <summary>
        /// NPT-1140: replaces Parcel, ParcelGeometry and WaterQualityManagementPlanParcel with the
        /// contents of ParcelStaging in one transaction. The swap is verified before commit (every
        /// staged parcel loaded, no missing Geometry4326); any failure rolls back and the parcels
        /// that were there before stay in place. Reuses a caller's transaction through a savepoint
        /// (the integration tests wrap each test in one and roll it back).
        /// </summary>
        public static async Task SwapFromStagingAsync(NeptuneDbContext dbContext, int expectedParcelCount)
        {
            const string savepointName = "ParcelSwapFromStaging";
            var outerTransaction = dbContext.Database.CurrentTransaction;
            await using var ownTransaction = outerTransaction == null ? await dbContext.Database.BeginTransactionAsync() : null;
            if (outerTransaction != null)
            {
                await outerTransaction.CreateSavepointAsync(savepointName);
            }

            try
            {
                await dbContext.Database.ExecuteSqlRawAsync("EXECUTE dbo.pParcelUpdateFromStaging");

                var parcelCount = await dbContext.Parcels.CountAsync();
                if (parcelCount != expectedParcelCount)
                {
                    throw new InvalidOperationException($"Parcel swap loaded {parcelCount:N0} parcels but {expectedParcelCount:N0} were staged.");
                }

                var missing4326Count = await ParcelGeometries.CountMissing4326Async(dbContext);
                if (missing4326Count > 0)
                {
                    throw new InvalidOperationException($"Parcel swap left {missing4326Count:N0} parcels without a Geometry4326.");
                }

                if (ownTransaction != null)
                {
                    await ownTransaction.CommitAsync();
                }
                else
                {
                    await outerTransaction!.ReleaseSavepointAsync(savepointName);
                }
            }
            catch
            {
                // A SQL error inside the procedure (xact_abort on) has already rolled the whole
                // transaction back server-side, so this rollback can itself fail; don't let that
                // hide the original exception.
                try
                {
                    if (ownTransaction != null)
                    {
                        await ownTransaction.RollbackAsync();
                    }
                    else
                    {
                        await outerTransaction!.RollbackToSavepointAsync(savepointName);
                    }
                }
                catch (Exception)
                {
                    // already rolled back
                }
                throw;
            }
        }

        /// <summary>One parcel's number and address, or null when there is no such parcel.</summary>
        public static Task<ParcelDisplayDto?> GetByIDAsDisplayDtoAsync(NeptuneDbContext dbContext, int parcelID)
        {
            return dbContext.Parcels
                .AsNoTracking()
                .Where(x => x.ParcelID == parcelID)
                .Select(ParcelProjections.AsDisplayDto)
                .SingleOrDefaultAsync();
        }

        public static List<ParcelDisplayDto> Search(NeptuneDbContext dbContext, string term)
        {
            var searchString = term.Trim();
            return dbContext.Parcels
                .AsNoTracking()
                .Where(x => x.ParcelNumber.Contains(searchString) ||
                             x.ParcelAddress.Contains(searchString))
                .OrderBy(x => x.ParcelAddress)
                .ThenBy(x => x.ParcelNumber)
                .Take(20)
                .Select(ParcelProjections.AsDisplayDto)
                .ToList();
        }
    }
}
