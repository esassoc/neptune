import { HttpClient, HttpParams } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { Observable } from "rxjs";
import { map } from "rxjs/operators";
import { LocationSearchResult, toLocationSearchResults } from "src/app/shared/components/map/map-location-results";

/** Orange County, as west,south,east,north: the search looks nowhere else. */
const SEARCH_AREA = "-118.09341430664051,33.46459577300336,-117.5193786621095,33.844679670212059";

@Injectable({
    providedIn: "root",
})
export class NominatimService {
    private baseURL = "https://nominatim.openstreetmap.org/search";

    constructor(private http: HttpClient) {}

    public makeNominatimRequest(q: string): Observable<any> {
        const url: string = `${this.baseURL}?q=${q}&format=geojson&polygon_kml=1&viewbox=-118.09341430664051,33.46459577300336,-117.5193786621095,33.844679670212059&bounded=1`;
        return this.http.get<any>(url);
    }

    /** Places in Orange County matching what the user typed, for the MapLibre maps' search box. */
    public search(query: string): Observable<LocationSearchResult[]> {
        // HttpParams encodes the text, so "5th & Main" is searched as typed and not cut at the "&".
        const params = new HttpParams().set("q", query).set("format", "geojson").set("viewbox", SEARCH_AREA).set("bounded", "1");
        return this.http.get<unknown>(this.baseURL, { params }).pipe(map(toLocationSearchResults));
    }
}
