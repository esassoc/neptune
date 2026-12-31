//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: [dbo].[SimpleVisitForm]
namespace Neptune.EFModels.Entities
{
    public partial class SimpleVisitForm : IHavePrimaryKey
    {
        public int PrimaryKey => SimpleVisitFormID;
        public SimpleVisitFormType SimpleVisitFormType => SimpleVisitFormType.AllLookupDictionary[SimpleVisitFormTypeID];

        public static class FieldLengths
        {
            public const int ResultQuestionLabel = 100;
        }
    }
}