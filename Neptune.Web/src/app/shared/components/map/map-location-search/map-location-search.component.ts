import { ChangeDetectionStrategy, Component, inject, input, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import type { LngLatBoundsLike, Map as MapLibreMap } from "maplibre-gl";
import { of, Subject } from "rxjs";
import { catchError, debounceTime, map, switchMap } from "rxjs/operators";
import { LocationSearchResult } from "src/app/shared/components/map/map-location-results";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { NominatimService } from "src/app/shared/services/nominatim.service";

/** A search goes out this long after the last keystroke, so typing a street name is one request and not ten. */
const SEARCH_DELAY_MS = 800;
/** Fewer letters than this match half the county. */
const SHORTEST_SEARCH = 2;

let nextInstanceNumber = 1;

/**
 * A search box for a MapLibre map: type a place or an address in Orange County, pick a result, and the map
 * goes there. The map host shows one above every map unless a page turns it off.
 */
@Component({
    selector: "map-location-search",
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: "./map-location-search.component.html",
    styleUrl: "./map-location-search.component.scss",
})
export class MapLocationSearchComponent {
    private readonly nominatimService = inject(NominatimService);

    /** The loaded map (the host's `map()` signal). The box can be typed in before it arrives. */
    public readonly map = input<MapLibreMap | null>(null);

    public readonly query = signal("");
    /** What the last search found. Null when nothing has been searched for, or the box was cleared. */
    public readonly results = signal<LocationSearchResult[] | null>(null);
    public readonly isSearching = signal(false);
    public readonly error = signal<string | null>(null);
    /** Ties the results list to the box for screen readers; unique when a page has two maps. */
    public readonly resultsID = `map-location-results-${nextInstanceNumber++}`;

    private readonly searches = new Subject<string>();

    constructor() {
        this.searches
            .pipe(
                debounceTime(SEARCH_DELAY_MS),
                switchMap((text) => {
                    if (text.length < SHORTEST_SEARCH) {
                        return of({ text, results: null as LocationSearchResult[] | null, failed: false });
                    }
                    return this.nominatimService.search(text).pipe(
                        map((results) => ({ text, results: results as LocationSearchResult[] | null, failed: false })),
                        catchError(() => of({ text, results: null as LocationSearchResult[] | null, failed: true }))
                    );
                }),
                takeUntilDestroyed()
            )
            .subscribe(({ text, results, failed }) => {
                // An answer to something the user has since typed over or cleared is not shown.
                if (text !== this.query().trim()) {
                    return;
                }
                this.isSearching.set(false);
                this.results.set(results);
                this.error.set(failed ? "The location search is not answering. Try again in a moment." : null);
            });
    }

    public onInput(value: string): void {
        this.query.set(value);
        const text = value.trim();
        this.error.set(null);
        // What is listed answers the text as it was; Enter must not go to a result of the previous search.
        this.results.set(null);
        if (text.length < SHORTEST_SEARCH) {
            this.isSearching.set(false);
        } else {
            this.isSearching.set(true);
        }
        this.searches.next(text);
    }

    /** Enter in the box goes to the first result. */
    public selectFirst(): void {
        const first = this.results()?.[0];
        if (first) {
            this.select(first);
        }
    }

    public select(result: LocationSearchResult): void {
        const map = this.map();
        if (map && isMapUsable(map)) {
            map.fitBounds(result.bounds as LngLatBoundsLike, { padding: 20, animate: false });
        }
        this.clear();
    }

    public clear(): void {
        this.query.set("");
        this.results.set(null);
        this.isSearching.set(false);
        this.error.set(null);
        this.searches.next("");
    }
}
