//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.SimpleVisitPicklist


namespace Neptune.EFModels.Entities
{
    public class SimpleVisitPicklistPrimaryKey : EntityPrimaryKey<SimpleVisitPicklist>
    {
        public SimpleVisitPicklistPrimaryKey() : base(){}
        public SimpleVisitPicklistPrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public SimpleVisitPicklistPrimaryKey(SimpleVisitPicklist simpleVisitPicklist) : base(simpleVisitPicklist){}

        public static implicit operator SimpleVisitPicklistPrimaryKey(int primaryKeyValue)
        {
            return new SimpleVisitPicklistPrimaryKey(primaryKeyValue);
        }

        public static implicit operator SimpleVisitPicklistPrimaryKey(SimpleVisitPicklist simpleVisitPicklist)
        {
            return new SimpleVisitPicklistPrimaryKey(simpleVisitPicklist);
        }
    }
}