//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: [dbo].[FieldVisitStyle]
using System.Collections.ObjectModel;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;


namespace Neptune.EFModels.Entities
{
    public abstract partial class FieldVisitStyle : IHavePrimaryKey
    {
        public static readonly FieldVisitStyleSimple Simple = FieldVisitStyleSimple.Instance;
        public static readonly FieldVisitStyleBMPTypeSpecific BMPTypeSpecific = FieldVisitStyleBMPTypeSpecific.Instance;

        public static readonly List<FieldVisitStyle> All;
        public static readonly ReadOnlyDictionary<int, FieldVisitStyle> AllLookupDictionary;

        /// <summary>
        /// Static type constructor to coordinate static initialization order
        /// </summary>
        static FieldVisitStyle()
        {
            All = new List<FieldVisitStyle> { Simple, BMPTypeSpecific };
            AllLookupDictionary = new ReadOnlyDictionary<int, FieldVisitStyle>(All.ToDictionary(x => x.FieldVisitStyleID));
        }

        /// <summary>
        /// Protected constructor only for use in instantiating the set of static lookup values that match database
        /// </summary>
        protected FieldVisitStyle(int fieldVisitStyleID, string fieldVisitStyleName, string fieldVisitStyleDisplayName)
        {
            FieldVisitStyleID = fieldVisitStyleID;
            FieldVisitStyleName = fieldVisitStyleName;
            FieldVisitStyleDisplayName = fieldVisitStyleDisplayName;
        }

        [Key]
        public int FieldVisitStyleID { get; private set; }
        public string FieldVisitStyleName { get; private set; }
        public string FieldVisitStyleDisplayName { get; private set; }
        [NotMapped]
        public int PrimaryKey { get { return FieldVisitStyleID; } }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public bool Equals(FieldVisitStyle other)
        {
            if (other == null)
            {
                return false;
            }
            return other.FieldVisitStyleID == FieldVisitStyleID;
        }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public override bool Equals(object obj)
        {
            return Equals(obj as FieldVisitStyle);
        }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public override int GetHashCode()
        {
            return FieldVisitStyleID;
        }

        public static bool operator ==(FieldVisitStyle left, FieldVisitStyle right)
        {
            return Equals(left, right);
        }

        public static bool operator !=(FieldVisitStyle left, FieldVisitStyle right)
        {
            return !Equals(left, right);
        }

        public FieldVisitStyleEnum ToEnum => (FieldVisitStyleEnum)GetHashCode();

        public static FieldVisitStyle ToType(int enumValue)
        {
            return ToType((FieldVisitStyleEnum)enumValue);
        }

        public static FieldVisitStyle ToType(FieldVisitStyleEnum enumValue)
        {
            switch (enumValue)
            {
                case FieldVisitStyleEnum.BMPTypeSpecific:
                    return BMPTypeSpecific;
                case FieldVisitStyleEnum.Simple:
                    return Simple;
                default:
                    throw new ArgumentException("Unable to map Enum: {enumValue}");
            }
        }
    }

    public enum FieldVisitStyleEnum
    {
        Simple = 1,
        BMPTypeSpecific = 2
    }

    public partial class FieldVisitStyleSimple : FieldVisitStyle
    {
        private FieldVisitStyleSimple(int fieldVisitStyleID, string fieldVisitStyleName, string fieldVisitStyleDisplayName) : base(fieldVisitStyleID, fieldVisitStyleName, fieldVisitStyleDisplayName) {}
        public static readonly FieldVisitStyleSimple Instance = new FieldVisitStyleSimple(1, @"Simple", @"Simple");
    }

    public partial class FieldVisitStyleBMPTypeSpecific : FieldVisitStyle
    {
        private FieldVisitStyleBMPTypeSpecific(int fieldVisitStyleID, string fieldVisitStyleName, string fieldVisitStyleDisplayName) : base(fieldVisitStyleID, fieldVisitStyleName, fieldVisitStyleDisplayName) {}
        public static readonly FieldVisitStyleBMPTypeSpecific Instance = new FieldVisitStyleBMPTypeSpecific(2, @"BMPTypeSpecific", @"BMP type-specific");
    }
}