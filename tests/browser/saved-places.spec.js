import { test, expect } from "@playwright/test";
import { openLayer, openSource, sourceMenu } from "./helpers.js";

// A synthetic saved-places package (no personal data) in the shape tools/verify-saved-places.mjs writes.
const place = (id, name, coordinates, extra = {}) => ({ id, type: "Feature", geometry: { type: "Point", coordinates },
  properties: { name, primary_category: "Food", coordinate_quality: "Dropped-pin coordinates", ...extra } });
const saved = {
  format: "maptory", version: 1, id: "saved-test", title: "Saved places",
  metadata: { assistantEstimates: [{ row: "a", lat: 53.5501, lon: 9.9602, source: "OpenStreetMap Nominatim", candidate: "node/1",
    label: "Lale Ocakbaşı, Hamburg", query: "Lale Ocakbaşı", reason: "name matches a single place", previous: { lat: 53.55, lon: 9.96, method: "S2 cell" } }] },
  data: { type: "FeatureCollection", features: [
    place("a", "Lale Ocakbaşı", [9.9602, 53.5501], { coordinate_quality: "Verified estimate (OpenStreetMap)", "maptory:location": "estimated" }),
    place("d", "Pin", [9.99, 53.56]),
  ] },
  records: { unlocated: { b: { name: "Zum Alten Hof", primary_category: "Food", location_reason: "2 OpenStreetMap places with this name nearby" } } },
  layers: [{ id: "food", label: "Food", geometry: "Point", where: { field: "primary_category", values: ["Food"] }, style: { color: "#aa3300" } }],
  filters: [],
  details: { titleField: "name", fields: [{ field: "name", label: "Name" }] },
};

test("verified estimates in category layers are rings with a source, can be hidden, removed and restored", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#file").setInputFiles({ name: "saved.maptory.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(saved)) });
  await expect(page.locator("#workspace-name")).toHaveText("Saved places");
  await expect(page.locator("#count")).toHaveText("2 / 2");
  await openSource(page, "Saved places");
  await openLayer(page, "Food");
  await expect(page.locator(".layer-body .layer-key .option", { hasText: "Estimated location (OpenStreetMap)" }).locator(".swatch.ring")).toHaveCount(1);

  await page.locator("#search").fill("Lale");
  await page.locator(".result", { hasText: "Lale Ocakbaşı" }).click();
  await expect(page.locator("#detail .estimate-note")).toHaveText("Estimated location · source: OpenStreetMap (node/1) · Lale Ocakbaşı, Hamburg. The source data had only a rough location.");
  await page.locator("#close").click();
  await page.locator("#search").fill("");
  await openLayer(page, "Food");

  await page.getByLabel("Show estimated locations (1)").uncheck();
  await expect(page.locator("#count")).toHaveText("1 / 2");
  await expect(page.locator(".layer-body")).not.toContainText("Estimated location");
  await page.getByLabel("Show estimated locations (1)").check();
  await expect(page.locator("#count")).toHaveText("2 / 2");

  await page.getByRole("button", { name: "Saved places: remove estimated locations" }).click();
  await expect(page.locator("#count")).toHaveText("1 / 1");
  await page.locator("#undo-studio").click();
  await expect(page.locator("#count")).toHaveText("2 / 2");

  await sourceMenu(page, "Saved places", "Records and details");
  await expect(page.locator("#apply-studio")).toBeDisabled();
  const unlocated = page.locator("#studio-records .unlocated-review");
  await expect(unlocated.locator("summary")).toHaveText("Places without a pin (1)");
  await unlocated.locator("summary").click();
  await expect(unlocated.locator("li")).toHaveText("Zum Alten Hof2 OpenStreetMap places with this name nearby");
  await expect(page.locator("#studio-records .estimate-review summary")).toHaveText("Estimated locations (1)");
});
