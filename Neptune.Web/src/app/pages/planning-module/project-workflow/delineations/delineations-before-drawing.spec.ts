import { describe, expect, it } from "vitest";
import { DelineationsBeforeDrawing } from "src/app/pages/planning-module/project-workflow/delineations/delineations-before-drawing";
import { DelineationTypeEnum } from "src/app/shared/generated/enum/delineation-type-enum";
import { DelineationUpsertDto } from "src/app/shared/generated/model/delineation-upsert-dto";

function tracedDelineation(): DelineationUpsertDto {
    return new DelineationUpsertDto({ DelineationID: 7, TreatmentBMPID: 3, Geometry: "traced", DelineationArea: 21.26, DelineationTypeID: DelineationTypeEnum.Centralized });
}

function reshape(delineation: DelineationUpsertDto, geometry: string): void {
    delineation.Geometry = geometry;
    delineation.DelineationArea = 5;
    delineation.DelineationTypeID = DelineationTypeEnum.Distributed;
}

describe("DelineationsBeforeDrawing", () => {
    it("puts a centralized delineation back when its reshaping is undone", () => {
        const before = new DelineationsBeforeDrawing();
        const delineation = tracedDelineation();
        const shapeAtStart = { type: "Polygon" };

        before.remember(shapeAtStart, delineation);
        reshape(delineation, "first drag");

        expect(before.restore(shapeAtStart, delineation)).toBe(true);
        expect(delineation.Geometry).toBe("traced");
        expect(delineation.DelineationArea).toBe(21.26);
        expect(delineation.DelineationTypeID).toBe(DelineationTypeEnum.Centralized);
    });

    it("goes back to the start of the edit, not to the drag before the last", () => {
        const before = new DelineationsBeforeDrawing();
        const delineation = tracedDelineation();
        const shapeAtStart = { type: "Polygon" };
        const shapeAfterFirstDrag = { type: "Polygon" };

        before.remember(shapeAtStart, delineation);
        reshape(delineation, "first drag");
        before.remember(shapeAfterFirstDrag, delineation);
        reshape(delineation, "second drag");

        expect(before.restore(shapeAtStart, delineation)).toBe(true);
        expect(delineation.Geometry).toBe("traced");
        expect(delineation.DelineationTypeID).toBe(DelineationTypeEnum.Centralized);
    });

    it("keeps the first thing it was told about a shape", () => {
        const before = new DelineationsBeforeDrawing();
        const delineation = tracedDelineation();
        const shape = { type: "Polygon" };

        before.remember(shape, delineation);
        reshape(delineation, "first drag");
        before.remember(shape, delineation);

        before.restore(shape, delineation);
        expect(delineation.Geometry).toBe("traced");
    });

    it("leaves a delineation alone for a shape it never had, however alike", () => {
        const before = new DelineationsBeforeDrawing();
        const delineation = tracedDelineation();

        before.remember({ type: "Polygon" }, delineation);
        reshape(delineation, "first drag");

        expect(before.restore({ type: "Polygon" }, delineation)).toBe(false);
        expect(delineation.Geometry).toBe("first drag");
        expect(delineation.DelineationTypeID).toBe(DelineationTypeEnum.Distributed);
    });

    it("has nothing to keep for a delineation with no shape yet", () => {
        const before = new DelineationsBeforeDrawing();
        const delineation = new DelineationUpsertDto({ DelineationID: -1, TreatmentBMPID: 3 });

        before.remember(null, delineation);

        expect(before.restore({ type: "Polygon" }, delineation)).toBe(false);
    });
});
