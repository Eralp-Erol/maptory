import { test, expect } from "@playwright/test";
import { addFiles, mapMenu, openSource, sourceMenu } from "./helpers.js";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const provinces = fileURLToPath(new URL("../fixtures/turkey-provinces.maptory.json", import.meta.url));

test("discard an added source, add it, remove the first, undo, empty the map and add a new source", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("https://tiles.openfreemap.org/**", r => r.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  const editor = page.locator("#studio");
  const apply = () => page.locator("#apply-studio").click();
  const names = page.locator(".source-name");

  await addFiles(page, provinces);
  await expect(page.locator("#apply-studio")).toHaveText("Add to map");
  page.once("dialog", dialog => dialog.accept());
  await editor.getByRole("button", { name: "Close Review" }).click();
  await expect(editor).toBeHidden();
  await expect(names).toHaveText(["Sample rail systems"]);

  await addFiles(page, provinces);
  await apply();
  await expect(names).toHaveText(["Sample rail systems", "Turkey · Provinces"]);
  await sourceMenu(page, "Sample rail systems", "Remove");
  await expect(page.locator("#workspace-name")).toHaveText("Turkey · Provinces");
  await expect(page.locator("#count")).toHaveText("81 / 81");
  await page.locator("#undo-studio").click();
  await expect(page.locator("#workspace-name")).toHaveText("Untitled map");
  await expect(names).toHaveText(["Sample rail systems", "Turkey · Provinces"]);
  await sourceMenu(page, "Sample rail systems", "Remove");
  await sourceMenu(page, "Turkey · Provinces", "Remove");
  await expect(page.locator("#workspace-name")).toHaveText("Empty map");
  await expect(page.locator("#empty-workspace")).toBeVisible();
  // An empty map has nothing to back up, but an empty map file still opens.
  await page.locator("#workspace-name").click();
  await expect(page.locator("#export")).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.locator("#file").setInputFiles({ name: "empty.maptory.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ format: "maptory-workspace", version: 1, revision: 0, groups: [], sources: [] })) });
  await expect(page.locator("#workspace-name")).toHaveText("Empty map");
  await addFiles(page, { name: "Visits.csv", mimeType: "text/csv", buffer: Buffer.from("name,lat,lon\nPark,40,28") });
  await apply();
  await expect(page.locator("#workspace-name")).toHaveText("Visits");
  await expect(page.locator("#count")).toHaveText("1 / 1");
  expect(errors).toEqual([]);
});

test("source visibility preserves individual toggles, including in single-source export", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await openSource(page, "Sample rail systems");
  const panel = page.locator("#explorer");
  const source = panel.getByRole("checkbox", { name: "Sample rail systems: show the source", exact: true });
  const layer = panel.locator(".layer-list").getByRole("checkbox").first();
  await layer.uncheck();
  await source.uncheck();
  await expect(layer).not.toBeChecked();
  await expect(page.locator("#count")).toHaveText("0 / 1,791");
  await source.check();
  await expect(layer).not.toBeChecked();
  await expect(page.locator("#count")).not.toHaveText("0 / 1,791");
  await source.uncheck();
  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  expect(saved.format).toBe("maptory-workspace");
  expect(saved.sources[0].visible).toBe(false);
  await page.reload();
  await expect(page.locator("#count")).toHaveText("0 / 1,791");
  await openSource(page, "Sample rail systems");
  await expect(source).not.toBeChecked();
  await expect(layer).not.toBeChecked();
});
