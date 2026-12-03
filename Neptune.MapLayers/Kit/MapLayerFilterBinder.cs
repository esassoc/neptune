using System.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.SqlClient;

namespace Neptune.MapLayers.Kit;

/// <summary>A filter parsed from a request: a SQL predicate over a declared column and its bound parameters.</summary>
public sealed record BoundFilter(string Sql, IReadOnlyList<SqlParameter> Parameters);

/// <summary>
/// Turns query-string parameters into typed, parameterized predicates. Only the parameters a layer
/// declares are accepted and each is parsed to its type; request text never becomes SQL text.
/// </summary>
public static class MapLayerFilterBinder
{
    public const int MaxListLength = 2000;

    /// <param name="query">The request's query string.</param>
    /// <param name="layer">The layer being read.</param>
    /// <param name="endpointParameters">Parameter names the endpoint itself owns (for example <c>v</c> or <c>bbox</c>).</param>
    /// <param name="filters">The bound filters when the method returns true.</param>
    /// <param name="error">Why binding failed when the method returns false.</param>
    public static bool TryBind(IQueryCollection query, MapLayer layer, IReadOnlyCollection<string> endpointParameters,
        out List<BoundFilter> filters, out string? error)
    {
        filters = [];
        error = null;

        foreach (var (name, values) in query)
        {
            if (endpointParameters.Contains(name, StringComparer.OrdinalIgnoreCase))
            {
                continue;
            }

            var filter = layer.Filters.FirstOrDefault(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase));
            if (filter == null)
            {
                error = $"\"{name}\" is not a parameter of this layer.";
                return false;
            }

            if (values.Count != 1 || string.IsNullOrWhiteSpace(values[0]))
            {
                error = $"\"{name}\" must be given once, with a value.";
                return false;
            }

            if (!TryBindOne(filter, values[0]!, filters.Count, out var bound, out error))
            {
                return false;
            }

            filters.Add(bound!);
        }

        return true;
    }

    /// <summary>Parses a comma-separated list of integers, rejecting anything else and lists over the cap.</summary>
    public static bool TryParseIntList(string? value, string name, out List<int> ids, out string? error)
    {
        ids = [];
        error = null;
        if (string.IsNullOrWhiteSpace(value))
        {
            error = $"\"{name}\" is required.";
            return false;
        }

        foreach (var part in value.Split(','))
        {
            if (!int.TryParse(part.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var id))
            {
                error = $"\"{name}\" must be a comma-separated list of whole numbers.";
                return false;
            }

            ids.Add(id);
        }

        ids = ids.Distinct().ToList();
        if (ids.Count > MaxListLength)
        {
            error = $"\"{name}\" may hold at most {MaxListLength} values.";
            return false;
        }

        return true;
    }

    internal static BoundFilter InList(string column, IReadOnlyCollection<int> ids, string parameterName)
    {
        // Integers only, so joining them is safe; they still travel as one parameter, not as SQL text.
        var parameter = new SqlParameter(parameterName, string.Join(",", ids.Select(x => x.ToString(CultureInfo.InvariantCulture))));
        return new BoundFilter(
            $"{MapLayer.Quote(column)} in (select cast([value] as int) from string_split({parameterName}, ','))",
            [parameter]);
    }

    private static bool TryBindOne(MapLayerFilter filter, string value, int index, out BoundFilter? bound, out string? error)
    {
        bound = null;
        error = null;
        var parameterName = $"@f{index}";
        var column = MapLayer.Quote(filter.Column);

        switch (filter.Kind)
        {
            case MapLayerFilterKind.Int:
                if (!int.TryParse(value, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture, out var number))
                {
                    error = $"\"{filter.Name}\" must be a whole number.";
                    return false;
                }

                bound = new BoundFilter($"{column} = {parameterName}", [new SqlParameter(parameterName, number)]);
                return true;

            case MapLayerFilterKind.IntList:
                if (!TryParseIntList(value, filter.Name, out var ids, out error))
                {
                    return false;
                }

                bound = InList(filter.Column, ids, parameterName);
                return true;

            case MapLayerFilterKind.String:
                var allowed = filter.AllowedValues?.FirstOrDefault(x => string.Equals(x, value, StringComparison.OrdinalIgnoreCase));
                if (allowed == null)
                {
                    error = $"\"{filter.Name}\" must be one of: {string.Join(", ", filter.AllowedValues ?? [])}.";
                    return false;
                }

                bound = new BoundFilter($"{column} = {parameterName}", [new SqlParameter(parameterName, allowed)]);
                return true;

            default:
                error = $"\"{filter.Name}\" has an unsupported filter type.";
                return false;
        }
    }
}
