//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Source Table: [dbo].[SimpleVisitResult]

import { LookupTableEntry } from "src/app/shared/models/lookup-table-entry";
import { SelectDropdownOption } from "src/app/shared/components/forms/form-field/form-field.component"

export enum SimpleVisitResultEnum {
  Pass = 1,
  Fail = 2,
  NotAssessable = 3
}

export const SimpleVisitResults: LookupTableEntry[]  = [
  { Name: "Pass", DisplayName: "Pass", Value: 1 },
  { Name: "Fail", DisplayName: "Fail", Value: 2 },
  { Name: "NotAssessable", DisplayName: "Not Assessable", Value: 3 }
];
export const SimpleVisitResultsAsSelectDropdownOptions = SimpleVisitResults.map((x) => ({ Value: x.Value, Label: x.DisplayName } as SelectDropdownOption));
