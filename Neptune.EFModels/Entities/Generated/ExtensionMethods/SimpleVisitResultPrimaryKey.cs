//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.SimpleVisitResult


namespace Neptune.EFModels.Entities
{
    public class SimpleVisitResultPrimaryKey : EntityPrimaryKey<SimpleVisitResult>
    {
        public SimpleVisitResultPrimaryKey() : base(){}
        public SimpleVisitResultPrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public SimpleVisitResultPrimaryKey(SimpleVisitResult simpleVisitResult) : base(simpleVisitResult){}

        public static implicit operator SimpleVisitResultPrimaryKey(int primaryKeyValue)
        {
            return new SimpleVisitResultPrimaryKey(primaryKeyValue);
        }

        public static implicit operator SimpleVisitResultPrimaryKey(SimpleVisitResult simpleVisitResult)
        {
            return new SimpleVisitResultPrimaryKey(simpleVisitResult);
        }
    }
}