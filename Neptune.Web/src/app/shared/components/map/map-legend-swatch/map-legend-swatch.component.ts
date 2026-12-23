import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { hatchPatternCss } from "src/app/shared/components/map/map-hatch-pattern";
import { MapLayerLegendRow } from "src/app/shared/components/map/map-layer-styles";
import { mapPinUrl } from "src/app/shared/components/map/map-marker/map-marker.component";

/**
 * The mark for one legend row: a pin, a line, or a filled (or hatched) box. The row's label is the caller's to
 * show beside it.
 */
@Component({
    selector: "map-legend-swatch",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-legend-swatch.component.html",
    styleUrl: "./map-legend-swatch.component.scss",
})
export class MapLegendSwatchComponent {
    public readonly row = input.required<MapLayerLegendRow>();

    public readonly pinUrl = computed(() => {
        const pin = this.row().pin;
        return pin ? mapPinUrl(pin) : null;
    });

    /** A layer drawn as an outline only shows a line, not an empty box. */
    public readonly isLine = computed(() => !this.row().fill && !this.row().hatch);

    public readonly hatch = computed(() => {
        const hatch = this.row().hatch;
        return hatch ? hatchPatternCss(hatch) : null;
    });
}
