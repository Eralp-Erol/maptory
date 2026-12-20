import { test, expect } from "@playwright/test";
import { addFiles, sourceNames } from "./helpers.js";

const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Best döner &amp; kebab</name>
  <Placemark><name>N° 1 Kebabi</name><description><![CDATA[Karlsruhe, Germany<br>Homemade bread]]></description>
    <Point><coordinates>8.3975441,49.0101218,0</coordinates></Point></Placemark>
  <Placemark><name>N° 2 Bizim Cağ Kebap</name><description>Istanbul, Turkey</description>
    <Point><coordinates>29.1157287,41.0242729,0</coordinates></Point></Placemark>
  <Placemark><name>No location</name></Placemark>
</Document></kml>`;

test("a KML file is added like any other file, with its places, names and descriptions", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await addFiles(page, { name: "kebab-doner.kml", mimeType: "application/vnd.google-earth.kml+xml", buffer: Buffer.from(kml) });
  await page.locator("#apply-studio").click();
  await expect(sourceNames(page).first()).toHaveText("Best döner & kebab");
  await expect(page.locator("#notice")).toContainText("Added Best döner & kebab · 2 records on the map.");
  await page.locator("#search").fill("homemade");
  await expect(page.locator(".result-title")).toHaveText(["N° 1 Kebabi"]);
});
