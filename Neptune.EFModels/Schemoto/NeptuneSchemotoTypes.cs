using Schemoto.SchemaNamespace.DataTypes;

namespace Neptune.EFModels.Schemoto;

/// <summary>
/// Registers Neptune's own Schemoto data types (NPT-1147; ported from Qanat). Schemoto finds a
/// field's data type by looking its <c>"Type"</c> name up in a process-wide registry, and a name
/// that isn't registered fails deserialization. So registration must have happened before any
/// schema is read, including in tests, which have no web host: the (de)serialization helpers call
/// <see cref="EnsureRegistered"/> themselves, and the work happens once, in the static constructor.
/// </summary>
public static class NeptuneSchemotoTypes
{
    static NeptuneSchemotoTypes()
    {
        TryRegister(new DateType().Type, typeof(DateType));
    }

    /// <summary>Calling this runs the static constructor; the body is deliberately empty.</summary>
    public static void EnsureRegistered()
    {
    }

    /// <summary>
    /// Registers a type unless the name is already taken, and says whether it did. Guarded because
    /// the registry throws on a duplicate name.
    /// </summary>
    public static bool TryRegister(string typeName, Type type)
    {
        if (SchemotoTypeRegistration.Registration.KnownTypes.ContainsKey(typeName))
        {
            return false;
        }
        SchemotoTypeRegistration.Registration.RegisterType(typeName, type);
        return true;
    }
}
