//  IMPORTANT:
//  This file is generated. Your changes will be lost.
//  Source Table: [dbo].[FieldVisitStyle]

import { LookupTableEntry } from "src/app/shared/models/lookup-table-entry";
import { SelectDropdownOption } from "src/app/shared/components/forms/form-field/form-field.component"

export enum FieldVisitStyleEnum {
  Simple = 1,
  BMPTypeSpecific = 2
}

export const FieldVisitStyles: LookupTableEntry[]  = [
  { Name: "Simple", DisplayName: "Simple", Value: 1 },
  { Name: "BMPTypeSpecific", DisplayName: "BMP type-specific", Value: 2 }
];
export const FieldVisitStylesAsSelectDropdownOptions = FieldVisitStyles.map((x) => ({ Value: x.Value, Label: x.DisplayName } as SelectDropdownOption));
