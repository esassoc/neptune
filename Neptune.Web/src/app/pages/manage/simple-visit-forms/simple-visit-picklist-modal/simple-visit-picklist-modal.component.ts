import { afterNextRender, Component, DestroyRef, ElementRef, inject, Injector, signal, viewChild } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { HttpContext } from "@angular/common/http";
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from "@angular/cdk/drag-drop";
import { DialogRef } from "@ngneat/dialog";
import { HANDLES_ERRORS_INLINE } from "src/app/shared/interceptors/httpErrorInterceptor";
import { apiErrorMessages } from "src/app/shared/components/simple-visit-custom-fields/simple-visit-form-builders";
import { SimpleVisitPicklistService } from "src/app/shared/generated/api/simple-visit-picklist.service";
import { SimpleVisitPicklistDto } from "src/app/shared/generated/model/simple-visit-picklist-dto";
import { SimpleVisitPicklistItemUpsertDto } from "src/app/shared/generated/model/simple-visit-picklist-item-upsert-dto";
import { SimpleVisitPicklistUpsertDto } from "src/app/shared/generated/model/simple-visit-picklist-upsert-dto";

export interface SimpleVisitPicklistModalData {
    jurisdictionID: number;
    /** The list to edit, or null to add one. */
    picklist: SimpleVisitPicklistDto | null;
}

interface PicklistItemRow {
    /** Stable for the life of the modal, so a row keeps its input (and focus) when it is reordered or renamed. */
    rowID: number;
    SimpleVisitPicklistItemID: number | null;
    ItemName: string;
    IsActive: boolean;
}

/**
 * NPT-1147: add or edit one of a jurisdiction's picklists. Closes with the saved list, or null
 * when cancelled. Messages from the API are shown here, not on the page behind.
 */
@Component({
    selector: "simple-visit-picklist-modal",
    standalone: true,
    imports: [CdkDropList, CdkDrag, CdkDragHandle],
    templateUrl: "./simple-visit-picklist-modal.component.html",
    styleUrl: "./simple-visit-picklist-modal.component.scss",
})
export class SimpleVisitPicklistModalComponent {
    public ref: DialogRef<SimpleVisitPicklistModalData, SimpleVisitPicklistDto | null> = inject(DialogRef);
    private simpleVisitPicklistService = inject(SimpleVisitPicklistService);
    private destroyRef = inject(DestroyRef);
    private injector = inject(Injector);
    private host: ElementRef<HTMLElement> = inject(ElementRef);

    private nextRowID = 1;
    public picklist = this.ref.data.picklist;
    public isEdit = this.picklist != null;
    /** Once a published form uses the list, a choice can be made inactive but not removed. */
    public isUsedByPublishedForm = this.picklist?.IsUsedByPublishedForm === true;

    public picklistName = signal(this.picklist?.PicklistName ?? "");
    public items = signal<PicklistItemRow[]>(
        [...(this.picklist?.Items ?? [])]
            .sort((a, b) => (a.SortOrder ?? 0) - (b.SortOrder ?? 0))
            .map((x) => ({ rowID: this.nextRowID++, SimpleVisitPicklistItemID: x.SimpleVisitPicklistItemID ?? null, ItemName: x.ItemName ?? "", IsActive: x.IsActive !== false }))
    );
    public newItemName = signal("");
    private newItemInput = viewChild<ElementRef<HTMLInputElement>>("newItemInput");
    public errors = signal<string[]>([]);
    public isSaving = signal(false);

    addItem(): void {
        const name = this.newItemName().trim();
        if (!name) {
            return;
        }
        this.items.update((items) => [...items, { rowID: this.nextRowID++, SimpleVisitPicklistItemID: null, ItemName: name, IsActive: true }]);
        this.newItemName.set("");
        // Clear the box itself as well: when Enter follows the last keystroke before the view has
        // caught up, the bound value is still the empty string it was and Angular leaves the text in place.
        const input = this.newItemInput()?.nativeElement;
        if (input) {
            input.value = "";
        }
    }

    renameItem(rowID: number, name: string): void {
        this.items.update((items) => items.map((x) => (x.rowID === rowID ? { ...x, ItemName: name } : x)));
    }

    setItemActive(rowID: number, isActive: boolean): void {
        this.items.update((items) => items.map((x) => (x.rowID === rowID ? { ...x, IsActive: isActive } : x)));
    }

    canRemove(item: PicklistItemRow): boolean {
        return item.SimpleVisitPicklistItemID == null || !this.isUsedByPublishedForm;
    }

    removeItem(rowID: number): void {
        this.items.update((items) => items.filter((x) => x.rowID !== rowID));
    }

    drop(event: CdkDragDrop<PicklistItemRow[]>): void {
        this.items.update((items) => {
            const reordered = [...items];
            moveItemInArray(reordered, event.previousIndex, event.currentIndex);
            return reordered;
        });
    }

    /** Reordering from the keyboard: the up and down arrow keys on a choice's handle move that choice. */
    moveWithKey(event: KeyboardEvent, rowID: number): void {
        const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (step === 0 || this.isSaving()) {
            return;
        }
        event.preventDefault();
        const items = this.items();
        const from = items.findIndex((x) => x.rowID === rowID);
        const to = from + step;
        if (from < 0 || to < 0 || to >= items.length) {
            return;
        }
        const reordered = [...items];
        moveItemInArray(reordered, from, to);
        this.items.set(reordered);
        // Moving the row drops focus from its handle; put it back so the next key press moves it again.
        afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-handle="${rowID}"]`)?.focus(), { injector: this.injector });
    }

    save(): void {
        // A choice typed but not yet added is meant to be part of the list.
        this.addItem();

        const name = this.picklistName().trim();
        const items = this.items();
        const problems: string[] = [];
        if (!name) {
            problems.push("Give the picklist a name.");
        }
        if (items.some((x) => !x.ItemName.trim())) {
            problems.push("Every choice needs a name.");
        }
        if (!items.some((x) => x.IsActive && x.ItemName.trim())) {
            problems.push("A picklist needs at least one active choice.");
        }
        this.errors.set(problems);
        if (problems.length > 0) {
            return;
        }

        const dto = new SimpleVisitPicklistUpsertDto({
            PicklistName: name,
            Items: items.map(
                (x) => new SimpleVisitPicklistItemUpsertDto({ SimpleVisitPicklistItemID: x.SimpleVisitPicklistItemID, ItemName: x.ItemName.trim(), IsActive: x.IsActive })
            ),
        });
        const options = { context: new HttpContext().set(HANDLES_ERRORS_INLINE, true) };
        const jurisdictionID = this.ref.data.jurisdictionID;
        const save$ = this.isEdit
            ? this.simpleVisitPicklistService.updateSimpleVisitPicklist(jurisdictionID, this.picklist!.SimpleVisitPicklistID!, dto, "body", false, options)
            : this.simpleVisitPicklistService.createSimpleVisitPicklist(jurisdictionID, dto, "body", false, options);

        this.isSaving.set(true);
        save$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (saved) => {
                this.isSaving.set(false);
                this.ref.close(saved);
            },
            error: (error) => {
                this.isSaving.set(false);
                this.errors.set(
                    error?.status === 404
                        ? ["This picklist no longer exists; someone may have deleted it. Cancel and add it again if it is still needed."]
                        : apiErrorMessages(error, "The picklist could not be saved.")
                );
            },
        });
    }

    cancel(): void {
        this.ref.close(null);
    }
}
