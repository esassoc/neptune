//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: [dbo].[SimpleVisitFormResultAnswer]
namespace Neptune.EFModels.Entities
{
    public partial class SimpleVisitFormResultAnswer : IHavePrimaryKey
    {
        public int PrimaryKey => SimpleVisitFormResultAnswerID;
        public SimpleVisitResult? SimpleVisitResult => SimpleVisitResultID.HasValue ? SimpleVisitResult.AllLookupDictionary[SimpleVisitResultID.Value] : null;

        public static class FieldLengths
        {
            public const int AnswerKey = 100;
            public const int AnswerLabel = 200;
        }
    }
}