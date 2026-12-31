//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.SimpleVisitPicklistItem


namespace Neptune.EFModels.Entities
{
    public class SimpleVisitPicklistItemPrimaryKey : EntityPrimaryKey<SimpleVisitPicklistItem>
    {
        public SimpleVisitPicklistItemPrimaryKey() : base(){}
        public SimpleVisitPicklistItemPrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public SimpleVisitPicklistItemPrimaryKey(SimpleVisitPicklistItem simpleVisitPicklistItem) : base(simpleVisitPicklistItem){}

        public static implicit operator SimpleVisitPicklistItemPrimaryKey(int primaryKeyValue)
        {
            return new SimpleVisitPicklistItemPrimaryKey(primaryKeyValue);
        }

        public static implicit operator SimpleVisitPicklistItemPrimaryKey(SimpleVisitPicklistItem simpleVisitPicklistItem)
        {
            return new SimpleVisitPicklistItemPrimaryKey(simpleVisitPicklistItem);
        }
    }
}