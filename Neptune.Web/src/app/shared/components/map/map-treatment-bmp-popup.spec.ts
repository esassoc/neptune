import { describe, expect, it } from "vitest";

import { treatmentBMPPinLabel, treatmentBMPPopupContent } from "src/app/shared/components/map/map-treatment-bmp-popup";

describe("treatment BMP popup", () => {
    const bmp = { TreatmentBMPID: 42, TreatmentBMPName: "Basin 7", TreatmentBMPTypeName: "Bioretention" };

    it("names the BMP as a link to its page, and gives its type", () => {
        const content = treatmentBMPPopupContent(bmp);
        const link = content.querySelector("a")!;

        expect(link.getAttribute("href")).toBe("/treatment-bmps/42");
        expect(link.textContent).toBe("Basin 7");
        expect(content.textContent).toBe("Name: Basin 7Type: Bioretention");
    });

    it("opens the BMP in a new tab unless told to stay in this one", () => {
        expect(treatmentBMPPopupContent(bmp).querySelector("a")!.target).toBe("_blank");
        expect(treatmentBMPPopupContent(bmp).querySelector("a")!.rel).toBe("noopener noreferrer");
        expect(treatmentBMPPopupContent(bmp, false).querySelector("a")!.target).toBe("");
    });

    it("shows a name or type holding markup as text", () => {
        const content = treatmentBMPPopupContent({ TreatmentBMPID: 1, TreatmentBMPName: "<img src=x onerror=alert(1)>", TreatmentBMPTypeName: "<b>bold</b>" });

        expect(content.querySelector("img")).toBe(null);
        expect(content.querySelectorAll("b").length, "only the two labels are bold").toBe(2);
        expect(content.querySelector("a")!.textContent).toBe("<img src=x onerror=alert(1)>");
    });

    it("draws nothing odd for a point with no properties", () => {
        const content = treatmentBMPPopupContent({});

        expect(content.querySelector("a")!.getAttribute("href")).toBe("/treatment-bmps/");
        expect(content.textContent).toBe("Name: Type: ");
    });

    it("labels a pin with the BMP's name", () => {
        expect(treatmentBMPPinLabel(bmp)).toBe("BMP Basin 7");
        expect(treatmentBMPPinLabel({})).toBe("BMP");
    });
});
