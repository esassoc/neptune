/** What a screen reader calls a Treatment BMP's pin: the BMP's name. */
export function treatmentBMPPinLabel(properties: Record<string, unknown>): string {
    return `BMP ${String(properties["TreatmentBMPName"] ?? "")}`.trim();
}

/**
 * What a Treatment BMP's pin shows when opened: the BMP's name as a link to its page, and its type.
 * It reads `TreatmentBMPID`, `TreatmentBMPName` and `TreatmentBMPTypeName` from the point's properties.
 *
 * Built as DOM nodes: a BMP's name and type are typed by users, so they are never parsed as HTML.
 *
 * @param openInNewTab whether the link leaves the map's page open. A map of every BMP does; a map on a
 * record's own page, where the BMP is one step away, does not.
 */
export function treatmentBMPPopupContent(properties: Record<string, unknown>, openInNewTab = true): HTMLElement {
    const content = document.createElement("div");

    const nameLine = document.createElement("div");
    const nameLabel = document.createElement("b");
    nameLabel.textContent = "Name: ";
    const link = document.createElement("a");
    link.href = `/treatment-bmps/${encodeURIComponent(String(properties["TreatmentBMPID"] ?? ""))}`;
    if (openInNewTab) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
    }
    link.textContent = String(properties["TreatmentBMPName"] ?? "");
    nameLine.append(nameLabel, link);

    const typeLine = document.createElement("div");
    const typeLabel = document.createElement("b");
    typeLabel.textContent = "Type: ";
    typeLine.append(typeLabel, String(properties["TreatmentBMPTypeName"] ?? ""));

    content.append(nameLine, typeLine);
    return content;
}
