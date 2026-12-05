import { ChangeDetectionStrategy, Component, inject, input, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import type { LngLatBoundsLike, Map as MapLibreMap } from "maplibre-gl";
import { of, Subject } from "rxjs";
import { catchError, map, switchMap } from "rxjs/operators";
import { LocationSearchResult } from "src/app/shared/components/map/map-location-results";
import { isMapUsable } from "src/app/shared/components/map/map-layer-order";
import { NominatimService } from "src/app/shared/services/nominatim.service";

/** Fewer letters than this match half the county. */
const SHORTEST_SEARCH = 2;

let nextInstanceNumber = 1;

/** One search to run, or null to drop the one on its way. */
type SearchRequest = string | null;

/**
 * A search box for a MapLibre map: type a place or an address in Orange County, press Enter or Search,
 * pick a result, and the map goes there. The map host shows one above every map unless a page turns it off.
 *
 * A search goes out only when the user asks for one, never as they type: the search service
 * (OpenStreetMap's Nominatim) is a shared public one whose usage policy rules out searching on each
 * keystroke.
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
    /**
     * What the search for the text now in the box found. Null when that text has not been searched for:
     * nothing typed yet, the text changed since the last search, or the box was cleared.
     */
    public readonly results = signal<LocationSearchResult[] | null>(null);
    public readonly isSearching = signal(false);
    /** Shown in place of results: the search failed, or there is too little to search for. */
    public readonly message = signal<string | null>(null);
    /** Ties the results list to the box for screen readers; unique when a page has two maps. */
    public readonly resultsID = `map-location-results-${nextInstanceNumber++}`;

    private readonly searches = new Subject<SearchRequest>();

    constructor() {
        this.searches
            .pipe(
                // A newer request, or null, drops the answer still on its way.
                switchMap((text) => {
                    if (text === null) {
                        return of(null);
                    }
                    return this.nominatimService.search(text).pipe(
                        map((results) => ({ text, results: results as LocationSearchResult[] | null, failed: false })),
                        catchError(() => of({ text, results: null as LocationSearchResult[] | null, failed: true }))
                    );
                }),
                takeUntilDestroyed()
            )
            .subscribe((answer) => {
                // An answer to something the user has since typed over or cleared is not shown.
                if (!answer || answer.text !== this.query().trim()) {
                    return;
                }
                this.isSearching.set(false);
                this.results.set(answer.results);
                this.message.set(answer.failed ? "The location search is not answering. Try again in a moment." : null);
            });
    }

    public onInput(value: string): void {
        this.query.set(value);
        // What is listed answers the text as it was, and so does a search still on its way.
        this.forgetSearch();
    }

    /**
     * Enter in the box, or the Search button. It searches for the text in the box; once that text's results
     * are listed, Enter goes to the first of them.
     */
    public submit(): void {
        const first = this.results()?.[0];
        if (first) {
            this.select(first);
            return;
        }
        const text = this.query().trim();
        if (text.length < SHORTEST_SEARCH) {
            this.forgetSearch();
            this.message.set(text.length === 0 ? null : "Type at least two letters to search.");
            return;
        }
        this.results.set(null);
        this.message.set(null);
        this.isSearching.set(true);
        this.searches.next(text);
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
        this.forgetSearch();
    }

    private forgetSearch(): void {
        this.results.set(null);
        this.isSearching.set(false);
        this.message.set(null);
        this.searches.next(null);
    }
}
