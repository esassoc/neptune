//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: [dbo].[SimpleVisitFormType]
using System.Collections.ObjectModel;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;


namespace Neptune.EFModels.Entities
{
    public abstract partial class SimpleVisitFormType : IHavePrimaryKey
    {
        public static readonly SimpleVisitFormTypeSimpleAssessment SimpleAssessment = SimpleVisitFormTypeSimpleAssessment.Instance;
        public static readonly SimpleVisitFormTypeSimpleMaintenance SimpleMaintenance = SimpleVisitFormTypeSimpleMaintenance.Instance;

        public static readonly List<SimpleVisitFormType> All;
        public static readonly ReadOnlyDictionary<int, SimpleVisitFormType> AllLookupDictionary;

        /// <summary>
        /// Static type constructor to coordinate static initialization order
        /// </summary>
        static SimpleVisitFormType()
        {
            All = new List<SimpleVisitFormType> { SimpleAssessment, SimpleMaintenance };
            AllLookupDictionary = new ReadOnlyDictionary<int, SimpleVisitFormType>(All.ToDictionary(x => x.SimpleVisitFormTypeID));
        }

        /// <summary>
        /// Protected constructor only for use in instantiating the set of static lookup values that match database
        /// </summary>
        protected SimpleVisitFormType(int simpleVisitFormTypeID, string simpleVisitFormTypeName, string simpleVisitFormTypeDisplayName)
        {
            SimpleVisitFormTypeID = simpleVisitFormTypeID;
            SimpleVisitFormTypeName = simpleVisitFormTypeName;
            SimpleVisitFormTypeDisplayName = simpleVisitFormTypeDisplayName;
        }

        [Key]
        public int SimpleVisitFormTypeID { get; private set; }
        public string SimpleVisitFormTypeName { get; private set; }
        public string SimpleVisitFormTypeDisplayName { get; private set; }
        [NotMapped]
        public int PrimaryKey { get { return SimpleVisitFormTypeID; } }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public bool Equals(SimpleVisitFormType other)
        {
            if (other == null)
            {
                return false;
            }
            return other.SimpleVisitFormTypeID == SimpleVisitFormTypeID;
        }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public override bool Equals(object obj)
        {
            return Equals(obj as SimpleVisitFormType);
        }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public override int GetHashCode()
        {
            return SimpleVisitFormTypeID;
        }

        public static bool operator ==(SimpleVisitFormType left, SimpleVisitFormType right)
        {
            return Equals(left, right);
        }

        public static bool operator !=(SimpleVisitFormType left, SimpleVisitFormType right)
        {
            return !Equals(left, right);
        }

        public SimpleVisitFormTypeEnum ToEnum => (SimpleVisitFormTypeEnum)GetHashCode();

        public static SimpleVisitFormType ToType(int enumValue)
        {
            return ToType((SimpleVisitFormTypeEnum)enumValue);
        }

        public static SimpleVisitFormType ToType(SimpleVisitFormTypeEnum enumValue)
        {
            switch (enumValue)
            {
                case SimpleVisitFormTypeEnum.SimpleAssessment:
                    return SimpleAssessment;
                case SimpleVisitFormTypeEnum.SimpleMaintenance:
                    return SimpleMaintenance;
                default:
                    throw new ArgumentException("Unable to map Enum: {enumValue}");
            }
        }
    }

    public enum SimpleVisitFormTypeEnum
    {
        SimpleAssessment = 1,
        SimpleMaintenance = 2
    }

    public partial class SimpleVisitFormTypeSimpleAssessment : SimpleVisitFormType
    {
        private SimpleVisitFormTypeSimpleAssessment(int simpleVisitFormTypeID, string simpleVisitFormTypeName, string simpleVisitFormTypeDisplayName) : base(simpleVisitFormTypeID, simpleVisitFormTypeName, simpleVisitFormTypeDisplayName) {}
        public static readonly SimpleVisitFormTypeSimpleAssessment Instance = new SimpleVisitFormTypeSimpleAssessment(1, @"SimpleAssessment", @"Simple Assessment");
    }

    public partial class SimpleVisitFormTypeSimpleMaintenance : SimpleVisitFormType
    {
        private SimpleVisitFormTypeSimpleMaintenance(int simpleVisitFormTypeID, string simpleVisitFormTypeName, string simpleVisitFormTypeDisplayName) : base(simpleVisitFormTypeID, simpleVisitFormTypeName, simpleVisitFormTypeDisplayName) {}
        public static readonly SimpleVisitFormTypeSimpleMaintenance Instance = new SimpleVisitFormTypeSimpleMaintenance(2, @"SimpleMaintenance", @"Simple Maintenance");
    }
}