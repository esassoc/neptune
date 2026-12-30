//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.SimpleVisitForm


namespace Neptune.EFModels.Entities
{
    public class SimpleVisitFormPrimaryKey : EntityPrimaryKey<SimpleVisitForm>
    {
        public SimpleVisitFormPrimaryKey() : base(){}
        public SimpleVisitFormPrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public SimpleVisitFormPrimaryKey(SimpleVisitForm simpleVisitForm) : base(simpleVisitForm){}

        public static implicit operator SimpleVisitFormPrimaryKey(int primaryKeyValue)
        {
            return new SimpleVisitFormPrimaryKey(primaryKeyValue);
        }

        public static implicit operator SimpleVisitFormPrimaryKey(SimpleVisitForm simpleVisitForm)
        {
            return new SimpleVisitFormPrimaryKey(simpleVisitForm);
        }
    }
}