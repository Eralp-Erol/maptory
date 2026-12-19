import { test, expect } from "@playwright/test";
import { addFiles, mapMenu, openSource } from "./helpers.js";
test("add CSV, review a proposal file, apply, export and undo", async ({
  page,
}) => {
  await page.route("https://tiles.openfreemap.org/**", (r) => r.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await addFiles(page, {
    name: "Visits.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("name,lat,lon\nPark,40,28"),
  });
  await expect(page.locator("#studio-records")).toContainText("Visits");
  await page.locator("#apply-studio").click();
  await expect(page.locator("#count")).toHaveText("1,792 / 1,792");
  await mapMenu(page, "Layer proposal file…");
  await page.locator("#proposal-file").setInputFiles({
    name: "weekend.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      version: 1, id: "test-1", summary: "Group Visits under Weekend",
      commands: [{ selector: { name: "Visits" }, group: "Weekend" }],
    })),
  });
  await expect(page.locator("#studio-status")).toContainText("The proposal is ready");
  await page.locator("#apply-studio").click();
  const weekend = page.locator("#layers").getByRole("checkbox", { name: "Weekend: show the group" });
  await expect(weekend).toBeChecked();
  const download = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const path = await (await download).path();
  await page.locator("#undo-studio").click();
  await expect(weekend).toHaveCount(0);
  await page.locator("#file").setInputFiles(path);
  await expect(weekend).toBeChecked();
  // The group switch spans sources; here it holds only the Visits layer.
  await weekend.uncheck();
  await expect(page.locator("#count")).toHaveText("1,791 / 1,792");
  await weekend.check();
  await expect(page.locator("#count")).toHaveText("1,792 / 1,792");
});

test("reviews a revision-checked local proposal, then applies and undoes its diff", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const dataset = {
    format: "maptory", version: 1, id: "survey", title: "Survey",
    layers: [{ id: "points", label: "Samples", geometry: "Point", style: { color: "#287a71" } }],
    data: { type: "FeatureCollection", features: [{
      type: "Feature", id: "point", geometry: { type: "Point", coordinates: [0, 0] },
      properties: { title: "Sample" },
    }] },
    filters: [], details: { titleField: "title", fields: [] },
  };
  const openFile = (target, name, json) => page.locator(target).setInputFiles({
    name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(json)),
  });
  await openFile("#file", "survey.maptory.json", {
    format: "maptory-workspace", version: 1, revision: 3, groups: [],
    sources: [{ id: "survey-source", dataset }],
  });
  await expect(page.locator("#workspace-name")).toHaveText("Survey");
  await mapMenu(page, "Layer proposal file…");
  const proposal = {
    version: 2, id: "file-1", summary: "Review Survey", baseRevision: 3,
    commands: [{ selector: { sourceId: "survey-source", layerId: "points" }, visible: false, style: { color: "#123456" } }],
  };
  await openFile("#proposal-file", "stale.json", { ...proposal, baseRevision: 2 });
  await expect(page.locator("#studio-status")).toContainText("workspace version does not match");
  await expect(page.locator("#proposal-review")).toBeHidden();
  await openFile("#proposal-file", "current.json", proposal);
  const review = page.locator("#proposal-review");
  await expect(review).toBeFocused();
  await expect(review).toContainText("Show → Hide");
  await expect(review).toContainText("#287a71 → #123456");
  await expect(page.locator("#count")).toHaveText("1 / 1");
  await page.locator("#apply-studio").click();
  await expect(page.locator("#count")).toHaveText("0 / 1");
  await page.locator("#undo-studio").click();
  await expect(page.locator("#count")).toHaveText("1 / 1");
});
