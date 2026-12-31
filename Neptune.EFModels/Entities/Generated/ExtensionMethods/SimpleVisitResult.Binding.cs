//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: [dbo].[SimpleVisitResult]
using System.Collections.ObjectModel;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;


namespace Neptune.EFModels.Entities
{
    public abstract partial class SimpleVisitResult : IHavePrimaryKey
    {
        public static readonly SimpleVisitResultPass Pass = SimpleVisitResultPass.Instance;
        public static readonly SimpleVisitResultFail Fail = SimpleVisitResultFail.Instance;
        public static readonly SimpleVisitResultNotAssessable NotAssessable = SimpleVisitResultNotAssessable.Instance;

        public static readonly List<SimpleVisitResult> All;
        public static readonly ReadOnlyDictionary<int, SimpleVisitResult> AllLookupDictionary;

        /// <summary>
        /// Static type constructor to coordinate static initialization order
        /// </summary>
        static SimpleVisitResult()
        {
            All = new List<SimpleVisitResult> { Pass, Fail, NotAssessable };
            AllLookupDictionary = new ReadOnlyDictionary<int, SimpleVisitResult>(All.ToDictionary(x => x.SimpleVisitResultID));
        }

        /// <summary>
        /// Protected constructor only for use in instantiating the set of static lookup values that match database
        /// </summary>
        protected SimpleVisitResult(int simpleVisitResultID, string simpleVisitResultName, string simpleVisitResultDisplayName)
        {
            SimpleVisitResultID = simpleVisitResultID;
            SimpleVisitResultName = simpleVisitResultName;
            SimpleVisitResultDisplayName = simpleVisitResultDisplayName;
        }

        [Key]
        public int SimpleVisitResultID { get; private set; }
        public string SimpleVisitResultName { get; private set; }
        public string SimpleVisitResultDisplayName { get; private set; }
        [NotMapped]
        public int PrimaryKey { get { return SimpleVisitResultID; } }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public bool Equals(SimpleVisitResult other)
        {
            if (other == null)
            {
                return false;
            }
            return other.SimpleVisitResultID == SimpleVisitResultID;
        }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public override bool Equals(object obj)
        {
            return Equals(obj as SimpleVisitResult);
        }

        /// <summary>
        /// Enum types are equal by primary key
        /// </summary>
        public override int GetHashCode()
        {
            return SimpleVisitResultID;
        }

        public static bool operator ==(SimpleVisitResult left, SimpleVisitResult right)
        {
            return Equals(left, right);
        }

        public static bool operator !=(SimpleVisitResult left, SimpleVisitResult right)
        {
            return !Equals(left, right);
        }

        public SimpleVisitResultEnum ToEnum => (SimpleVisitResultEnum)GetHashCode();

        public static SimpleVisitResult ToType(int enumValue)
        {
            return ToType((SimpleVisitResultEnum)enumValue);
        }

        public static SimpleVisitResult ToType(SimpleVisitResultEnum enumValue)
        {
            switch (enumValue)
            {
                case SimpleVisitResultEnum.Fail:
                    return Fail;
                case SimpleVisitResultEnum.NotAssessable:
                    return NotAssessable;
                case SimpleVisitResultEnum.Pass:
                    return Pass;
                default:
                    throw new ArgumentException("Unable to map Enum: {enumValue}");
            }
        }
    }

    public enum SimpleVisitResultEnum
    {
        Pass = 1,
        Fail = 2,
        NotAssessable = 3
    }

    public partial class SimpleVisitResultPass : SimpleVisitResult
    {
        private SimpleVisitResultPass(int simpleVisitResultID, string simpleVisitResultName, string simpleVisitResultDisplayName) : base(simpleVisitResultID, simpleVisitResultName, simpleVisitResultDisplayName) {}
        public static readonly SimpleVisitResultPass Instance = new SimpleVisitResultPass(1, @"Pass", @"Pass");
    }

    public partial class SimpleVisitResultFail : SimpleVisitResult
    {
        private SimpleVisitResultFail(int simpleVisitResultID, string simpleVisitResultName, string simpleVisitResultDisplayName) : base(simpleVisitResultID, simpleVisitResultName, simpleVisitResultDisplayName) {}
        public static readonly SimpleVisitResultFail Instance = new SimpleVisitResultFail(2, @"Fail", @"Fail");
    }

    public partial class SimpleVisitResultNotAssessable : SimpleVisitResult
    {
        private SimpleVisitResultNotAssessable(int simpleVisitResultID, string simpleVisitResultName, string simpleVisitResultDisplayName) : base(simpleVisitResultID, simpleVisitResultName, simpleVisitResultDisplayName) {}
        public static readonly SimpleVisitResultNotAssessable Instance = new SimpleVisitResultNotAssessable(3, @"NotAssessable", @"Not Assessable");
    }
}