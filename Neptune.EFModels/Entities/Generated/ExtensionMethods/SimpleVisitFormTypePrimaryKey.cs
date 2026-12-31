//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.SimpleVisitFormType


namespace Neptune.EFModels.Entities
{
    public class SimpleVisitFormTypePrimaryKey : EntityPrimaryKey<SimpleVisitFormType>
    {
        public SimpleVisitFormTypePrimaryKey() : base(){}
        public SimpleVisitFormTypePrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public SimpleVisitFormTypePrimaryKey(SimpleVisitFormType simpleVisitFormType) : base(simpleVisitFormType){}

        public static implicit operator SimpleVisitFormTypePrimaryKey(int primaryKeyValue)
        {
            return new SimpleVisitFormTypePrimaryKey(primaryKeyValue);
        }

        public static implicit operator SimpleVisitFormTypePrimaryKey(SimpleVisitFormType simpleVisitFormType)
        {
            return new SimpleVisitFormTypePrimaryKey(simpleVisitFormType);
        }
    }
}