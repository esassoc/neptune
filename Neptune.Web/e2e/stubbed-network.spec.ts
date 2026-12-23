import { expect, test } from "./support/stubbed-network";

/**
 * The stubs themselves: only the server the app is served from is let through. The other tests lean on this to
 * mean "the page ran on stubs alone".
 */

test("holds another server on this machine to the stubs", async ({ page, network }) => {
    // Any file of the app's own will do: the page only has to be on the app's origin to make a request from it.
    await page.goto("/assets/main/home_image.png");

    const localGeoServer = "http://localhost:8780/geoserver/ows?service=WMS&request=GetCapabilities";
    const status = await page.evaluate(async (url) => (await fetch(url)).status, localGeoServer);

    // Answered by the stub (nothing was sent to that port), and counted against the test.
    expect(status).toBe(404);
    expect(network.unstubbed).toEqual([`GET ${localGeoServer}`]);
    expect(network.geoServerRequests().map((url) => url.href)).toEqual([localGeoServer]);

    // The request was this test's own doing; without this the fixture's end-of-test check would fail it.
    network.forget();
});
