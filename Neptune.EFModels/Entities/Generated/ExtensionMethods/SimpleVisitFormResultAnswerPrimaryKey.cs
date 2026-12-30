//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Use the corresponding partial class for customizations.
//  Source Table: dbo.SimpleVisitFormResultAnswer


namespace Neptune.EFModels.Entities
{
    public class SimpleVisitFormResultAnswerPrimaryKey : EntityPrimaryKey<SimpleVisitFormResultAnswer>
    {
        public SimpleVisitFormResultAnswerPrimaryKey() : base(){}
        public SimpleVisitFormResultAnswerPrimaryKey(int primaryKeyValue) : base(primaryKeyValue){}
        public SimpleVisitFormResultAnswerPrimaryKey(SimpleVisitFormResultAnswer simpleVisitFormResultAnswer) : base(simpleVisitFormResultAnswer){}

        public static implicit operator SimpleVisitFormResultAnswerPrimaryKey(int primaryKeyValue)
        {
            return new SimpleVisitFormResultAnswerPrimaryKey(primaryKeyValue);
        }

        public static implicit operator SimpleVisitFormResultAnswerPrimaryKey(SimpleVisitFormResultAnswer simpleVisitFormResultAnswer)
        {
            return new SimpleVisitFormResultAnswerPrimaryKey(simpleVisitFormResultAnswer);
        }
    }
}