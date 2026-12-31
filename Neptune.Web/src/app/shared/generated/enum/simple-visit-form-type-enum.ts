//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Source Table: [dbo].[SimpleVisitFormType]

import { LookupTableEntry } from "src/app/shared/models/lookup-table-entry";
import { SelectDropdownOption } from "src/app/shared/components/forms/form-field/form-field.component"

export enum SimpleVisitFormTypeEnum {
  SimpleAssessment = 1,
  SimpleMaintenance = 2
}

export const SimpleVisitFormTypes: LookupTableEntry[]  = [
  { Name: "SimpleAssessment", DisplayName: "Simple Assessment", Value: 1 },
  { Name: "SimpleMaintenance", DisplayName: "Simple Maintenance", Value: 2 }
];
export const SimpleVisitFormTypesAsSelectDropdownOptions = SimpleVisitFormTypes.map((x) => ({ Value: x.Value, Label: x.DisplayName } as SelectDropdownOption));
