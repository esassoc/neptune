//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.FieldVisitStyle


namespace Neptune.EFModels.Entities
{
    public class FieldVisitStylePrimaryKey : EntityPrimaryKey<FieldVisitStyle>
    {
        public FieldVisitStylePrimaryKey() : base(){}
        public FieldVisitStylePrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public FieldVisitStylePrimaryKey(FieldVisitStyle fieldVisitStyle) : base(fieldVisitStyle){}

        public static implicit operator FieldVisitStylePrimaryKey(int primaryKeyValue)
        {
            return new FieldVisitStylePrimaryKey(primaryKeyValue);
        }

        public static implicit operator FieldVisitStylePrimaryKey(FieldVisitStyle fieldVisitStyle)
        {
            return new FieldVisitStylePrimaryKey(fieldVisitStyle);
        }
    }
}