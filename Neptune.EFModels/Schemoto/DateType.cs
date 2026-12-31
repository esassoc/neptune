#nullable disable
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Schemoto.InstanceNamespace;
using Schemoto.SchemaNamespace;
using Schemoto.SchemaNamespace.DataTypes;

namespace Neptune.EFModels.Schemoto;

/// <summary>
/// A calendar date with no time and no time zone: "the date the filter was replaced", not an instant.
/// Ported from Qanat (NPT-1147).
///
/// It exists because Schemoto's own <c>DateTimeType</c> reads a value that carries no offset (which
/// is what an HTML date input sends) as the parsing machine's local time and shifts it to UTC, so the
/// same stored "2026-03-14" would compare and display differently depending on the server. A date is
/// deliberately given no offset either: 2026-03-14 is the same day everywhere.
/// </summary>
public class DateType : BaseDataType
{
    public override string Type => "Date";

    public DateOnly? MinValue { get; set; }
    public DateOnly? MaxValue { get; set; }

    public override List<string> DefinitionValidationErrors(IRecordSchema parentRecordSchema, FieldSchema parentFieldSchema, JsonObject additionalProperties)
    {
        var definitionErrors = new List<string>();
        if (MinValue.HasValue && MaxValue.HasValue && MinValue.Value > MaxValue.Value)
        {
            definitionErrors.Add($"The earliest allowed date for '{parentFieldSchema.CanonicalName}' must not come after the latest allowed date.");
        }
        return definitionErrors;
    }

    public override List<DataTypeValidationMessage> InstanceValidationErrors(FieldSchema parentFieldSchema, Record parentRecord, JsonNode fieldValue, JsonObject additionalProperties, MessageSeverity? dependenciesSeverity)
    {
        var validationMessages = InstanceNullableValidationErrors(fieldValue);
        if (validationMessages.Any() || IsAbsent(fieldValue))
        {
            return validationMessages;
        }

        if (!TryParseDate(fieldValue.ToString(), out var dateValue))
        {
            validationMessages.Add(new DataTypeValidationMessage
            {
                Severity = MessageSeverity.Warning,
                MessageCanonicalName = "date-could-not-parse",
                Message = $"'{fieldValue}' is not a date. Expected a calendar date such as 2026-03-14."
            });
            return validationMessages;
        }

        if (MinValue.HasValue && dateValue < MinValue.Value)
        {
            validationMessages.Add(new DataTypeValidationMessage
            {
                Severity = MessageSeverity.Warning,
                MessageCanonicalName = "date-is-too-early",
                Message = $"'{Format(dateValue)}' is too early. Expected '{Format(MinValue.Value)}' or later."
            });
        }

        if (MaxValue.HasValue && dateValue > MaxValue.Value)
        {
            validationMessages.Add(new DataTypeValidationMessage
            {
                Severity = MessageSeverity.Warning,
                MessageCanonicalName = "date-is-too-late",
                Message = $"'{Format(dateValue)}' is too late. Expected '{Format(MaxValue.Value)}' or earlier."
            });
        }

        return validationMessages;
    }

    public override string AsString(FieldInstance fieldInstance)
    {
        var raw = fieldInstance.RawValue;
        if (IsAbsent(raw) || string.IsNullOrEmpty(raw.ToString()))
        {
            return "";
        }
        // ISO, not a culture-specific short date: 03/04 is ambiguous across regions.
        return TryParseDate(raw.ToString(), out var dateValue) ? Format(dateValue) : raw.ToString();
    }

    private static bool IsAbsent(JsonNode value)
    {
        return value == null || value.GetValueKind() == JsonValueKind.Null || value.GetValueKind() == JsonValueKind.Undefined;
    }

    /// <summary>
    /// Accepts a bare calendar date, and also a full timestamp whose date part is taken as written.
    /// Parsed through <see cref="DateTimeOffset"/>, not <see cref="DateTime"/>: <c>DateTime.TryParse</c>
    /// converts a value carrying <c>Z</c> or an offset into the parsing machine's local time, so
    /// "2026-03-14T00:30:00Z" would become 2026-03-13 on a Pacific-time machine.
    /// </summary>
    private static bool TryParseDate(string rawValue, out DateOnly dateValue)
    {
        if (DateOnly.TryParseExact(rawValue, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out dateValue))
        {
            return true;
        }

        if (DateTimeOffset.TryParse(rawValue, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var offsetValue))
        {
            dateValue = DateOnly.FromDateTime(offsetValue.Date);
            return true;
        }

        dateValue = default;
        return false;
    }

    private static string Format(DateOnly dateValue) => dateValue.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
}
