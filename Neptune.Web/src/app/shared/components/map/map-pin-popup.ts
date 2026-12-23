/**
 * What a click on pins shows: one entry for every point under the click. Points at the same spot draw as one
 * pin however far the map is zoomed in, so the popup is the only way to reach the ones underneath. A point
 * the map hands back twice (once for each map tile it falls in) is listed once.
 */
export function popupForPins(
    features: readonly { properties?: Record<string, unknown> | null }[],
    buildContent: (properties: Record<string, unknown>) => HTMLElement
): HTMLElement {
    const seen = new Set<string>();
    const entries: HTMLElement[] = [];
    for (const feature of features) {
        const properties = feature.properties ?? {};
        const key = JSON.stringify(properties);
        if (!seen.has(key)) {
            seen.add(key);
            entries.push(buildContent(properties));
        }
    }
    if (entries.length === 1) {
        return entries[0];
    }
    const list = document.createElement("div");
    list.className = "map-popup-list";
    for (const entry of entries) {
        entry.classList.add("map-popup-list__entry");
        list.appendChild(entry);
    }
    return list;
}
