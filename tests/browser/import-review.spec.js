import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const file = (name, text) => ({
  name,
  mimeType: name.endsWith(".csv") ? "text/csv" : "application/json",
  buffer: Buffer.from(text),
});
const input = page => page.locator("#studio-file");
const section = (page, name) => page.locator("#studio-records > section").filter({
  has: page.getByRole("heading", { name, exact: true }),
});
const counts = (page, name) => section(page, name).locator(".import-review-counts");

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
  await page.locator("#studio-open").click();
});

test("reviews arbitrary JSON columns and retains raw rows and numeric zero on export", async ({ page }) => {
  const rows = [
    { "Item name": "Zero", northing: 0, easting: 0 },
    { "Item name": "Blank", northing: "", easting: null },
    { "Item name": "Partial", northing: 30, easting: "" },
    { "Item name": "Comma", northing: "42,5", easting: "20" },
    { "Item name": "Out of range", northing: 95, easting: 20 },
  ];
  await input(page).setInputFiles(file("Survey.json", JSON.stringify({ version: 4, items: rows })));
  const form = section(page, "Survey");
  await expect(counts(page, "Survey")).toHaveText("0 on the map · 5 missing locations · 0 invalid coordinates");
  await form.getByRole("combobox", { name: "Title", exact: true }).selectOption("Item name");
  await form.getByRole("combobox", { name: "Latitude", exact: true }).selectOption("northing");
  const longitude = form.getByRole("combobox", { name: "Longitude", exact: true });
  await longitude.selectOption("northing");
  await form.getByRole("button", { name: "Preview the mapping" }).click();
  await expect(page.locator("#studio-status")).toContainText("different columns");
  await longitude.selectOption("easting");
  await form.getByRole("button", { name: "Preview the mapping" }).click();
  await expect(counts(page, "Survey")).toHaveText("1 on the map · 2 missing locations · 2 invalid coordinates");

  await form.getByText("Review the records", { exact: true }).click();
  await form.getByRole("combobox", { name: "Location status" }).selectOption("invalid");
  await expect(form.locator("li")).toHaveCount(2);
  await expect(form.locator("li").first()).toContainText("Comma");
  await expect(form.locator("li").last()).toContainText("Out of range");
  await page.locator("#apply-studio").click();
  await page.locator("#active-source").selectOption({ label: "Survey" });
  await expect(page.locator("#count")).toHaveText("1 / 1");
  const pending = page.waitForEvent("download");
  await page.locator("#export").click();
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  const survey = saved.sources.find(item => item.dataset.title === "Survey").dataset;
  expect(Object.values(survey.records.rows)).toEqual(rows);
  expect(survey.data.features[0].geometry.coordinates).toEqual([0, 0]);
});

test("avoids guessing competing CSV headers and rejects an invalid batch without mutating the draft", async ({ page }) => {
  await input(page).setInputFiles(file("Columns.csv", 'Label,lat,latitude,lon\r\n"Zero, point",0,91,0\r\n,,,\r\n'));
  const form = section(page, "Columns");
  const latitude = form.getByRole("combobox", { name: "Latitude", exact: true });
  await expect(latitude).toHaveValue("");
  await expect(counts(page, "Columns")).toHaveText("0 on the map · 2 missing locations · 0 invalid coordinates");
  await latitude.selectOption("lat");
  await form.getByRole("button", { name: "Preview the mapping" }).click();
  await expect(counts(page, "Columns")).toHaveText("1 on the map · 1 missing location · 0 invalid coordinates");
  await input(page).setInputFiles([
    file("Another.csv", "name,lat,lon\nHome,2,3"),
    file("Broken.csv", 'name,lat,lon\nUn"quoted,2,3'),
  ]);
  await expect(page.locator("#studio-status")).toContainText("Broken.csv");
  await expect(page.locator("#source-count")).toHaveText("2 sources");
  await expect(counts(page, "Columns")).toHaveText("1 on the map · 1 missing location · 0 invalid coordinates");
  await page.locator("#studio").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("#active-source")).toBeHidden();
  await page.locator("#studio-open").click();
  await expect(page.locator("#source-count")).toHaveText("1 source");
});

test("previews saved-list merge, reports conflicts, and supports explicit replacement and a separate copy", async ({ page }) => {
  const title = "Saved places";
  const first = file("First.csv", "Title,Note,URL,lat,lon\nShared,old note,https://www.google.com/maps?ftid=0x1:0x2,40,28");
  const later = file("Later.csv", "Title,Note,URL,lat,lon\nShared,new note,https://www.google.com/maps/place/X/data=!1s0x01:0x02,41,28\nUnknown,keep,https://www.google.com/maps?cid=5,,");
  const mode = page.locator("#saved-lists-mode");
  const studio = page.locator("#studio");
  const open = () => page.locator("#studio-open").click();
  const apply = () => page.locator("#apply-studio").click();
  await input(page).setInputFiles(first);
  await expect(counts(page, title)).toHaveText("1 on the map · 0 locations unknown · 0 location conflicts");
  await apply();
  await open();
  await mode.selectOption({ label: "Merge · 2. First" });
  await input(page).setInputFiles(later);
  await expect(counts(page, title)).toHaveText("0 on the map · 1 location unknown · 1 location conflict");
  await expect(page.locator("#source-count")).toHaveText("2 sources");
  await apply();
  await open();
  await mode.selectOption({ label: "Merge · 2. First, Later" });
  await input(page).setInputFiles(later);
  await expect(counts(page, title)).toHaveText("0 on the map · 1 location unknown · 1 location conflict");
  await apply();
  const pending = page.waitForEvent("download");
  await page.locator("#export").click();
  const exported = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  const places = exported.sources[1].dataset.records.rows;
  expect(places["feature:1:2"].entries.map(entry => entry.row.Note)).toEqual(["old note", "new note"]);
  await open();
  await mode.selectOption({ label: "Replace · 2. First, Later" });
  await input(page).setInputFiles(later);
  await expect(counts(page, title)).toHaveText("1 on the map · 1 location unknown · 0 location conflicts");
  await expect(page.locator("#studio-layers > section").filter({
    has: page.getByRole("heading", { name: title, exact: true }),
  }).locator(".studio-layer-name").filter({ hasText: /^First$/ })).toHaveCount(0);
  await apply();
  await page.locator("#undo-studio").click();
  await open();
  await expect(counts(page, title)).toHaveText("0 on the map · 1 location unknown · 1 location conflict");
  await expect(mode).toHaveValue('["new"]');
  await input(page).setInputFiles(later);
  await expect(page.locator("#source-count")).toHaveText("3 sources");
  await studio.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("#active-source option")).toHaveCount(2);
});
