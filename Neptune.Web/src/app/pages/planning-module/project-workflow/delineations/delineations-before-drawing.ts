import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";

type DelineationAsItWas = Pick<DelineationUpsertDto, "Geometry" | "DelineationArea" | "DelineationTypeID">;

/**
 * What a delineation held before the drawing tool changed it, kept by the shape it had then.
 *
 * A delineation reshaped on the map becomes a distributed one. "Undo Changes" hands back the very shape the
 * tool was given, and with that shape the delineation is to be what it was: a traced, centralized one stays
 * centralized, and its saved text is the text that was loaded, so the page sees nothing to save.
 *
 * Shapes are told apart as objects, not by their coordinates: only a shape that was handed back is "the one
 * it had", and an entry goes when its shape does.
 */
export class DelineationsBeforeDrawing {
    private readonly byShape = new WeakMap<object, DelineationAsItWas>();

    /** Before a change from the drawing tool is applied: keep what the delineation holds under the shape it has now. */
    public remember(shape: object | null, delineation: DelineationUpsertDto): void {
        if (!shape || this.byShape.has(shape)) {
            return;
        }
        this.byShape.set(shape, { Geometry: delineation.Geometry, DelineationArea: delineation.DelineationArea, DelineationTypeID: delineation.DelineationTypeID });
    }

    /** Put the delineation back as it was when it had this shape. False, and nothing done, when it never had it. */
    public restore(shape: object, delineation: DelineationUpsertDto): boolean {
        const asItWas = this.byShape.get(shape);
        if (!asItWas) {
            return false;
        }
        delineation.Geometry = asItWas.Geometry;
        delineation.DelineationArea = asItWas.DelineationArea;
        delineation.DelineationTypeID = asItWas.DelineationTypeID;
        return true;
    }
}
