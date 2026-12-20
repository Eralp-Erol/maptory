import { test, expect } from "@playwright/test";
import { mapMenu, sourceMenu } from "./helpers.js";
import { readFile } from "node:fs/promises";

const source = (id, title, offset) => ({
  id,
  dataset: {
    format: "maptory", version: 1, id: "survey-" + id, title,
    data: {
      type: "FeatureCollection",
      features: ["Cedar", "Pine", "Bench"].map((name, index) => ({
        type: "Feature", id: id + index,
        geometry: { type: "Point", coordinates: [offset + index / 4, 0] },
        properties: { name: title + " " + name },
      })),
    },
    layers: [{ id: "points", label: title + " points", geometry: "Point", style: { color: "#287a71", size: 8 } }],
    filters: [],
    details: { titleField: "name", fields: [{ field: "name", label: "Name" }] },
  },
});
const surveys = {
  format: "maptory-workspace", version: 1, revision: 0, groups: [],
  sources: [source("alpha", "Alpha", 0), source("beta", "Beta", 2), source("gamma", "Gamma", 4)],
};
const openWorkspace = (page, workspace = surveys) => page.locator("#file").setInputFiles({
  name: "surveys.maptory.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(workspace)),
});
// Top-level rows of the list: a source's name, or a folder's name with its sources' names.
const shape = page => page.locator("#layers > .source-list > li").evaluateAll(items => items.map(item => {
  const name = item.querySelector(":scope > .source-row .source-name")?.textContent;
  return item.classList.contains("folder-item")
    ? [name, [...item.querySelectorAll(".folder-sources .source-name")].map(node => node.textContent)]
    : name;
}));
const folderMenu = async (page, title, item) => {
  await page.getByRole("button", { name: `${title}: folder options` }).click();
  await page.locator("#source-menu").getByRole("menuitem", { name: item }).click();
};

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await openWorkspace(page);
  await expect(page.locator(".source-name")).toHaveText(["Gamma", "Beta", "Alpha"]);
});

test("sources go into named folders that collapse, hide and survive a reload and the exported file", async ({ page }) => {
  await sourceMenu(page, "Beta", "New folder…");
  const rename = page.getByRole("textbox", { name: "Folder name" });
  await expect(rename).toBeFocused();
  await rename.fill("  Field   surveys ");
  await rename.press("Enter");
  await expect(page.getByRole("button", { name: /Field surveys\s*, folder, 1 source/ })).toBeFocused();
  await expect(page.locator("#notice")).toContainText("Renamed to Field surveys.");
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta"]], "Alpha"]);

  await sourceMenu(page, "Alpha", "Move to Field surveys");
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta", "Alpha"]]]);
  await expect(page.locator("#notice")).toContainText("Moved Alpha to Field surveys.");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta"]], "Alpha"]);
  await sourceMenu(page, "Alpha", "Move to Field surveys");

  // One switch hides every source in the folder.
  await expect(page.locator("#count")).toHaveText("9 / 9");
  await page.getByRole("checkbox", { name: "Field surveys: show the folder" }).uncheck();
  await expect(page.locator("#count")).toHaveText("3 / 9");
  await expect(page.getByRole("checkbox", { name: "Alpha: show the source" })).not.toBeChecked();
  await page.getByRole("checkbox", { name: "Field surveys: show the folder" }).check();
  await expect(page.locator("#count")).toHaveText("9 / 9");

  // The folder's row collapses it, and it stays collapsed after a reload.
  await page.getByRole("button", { name: /Field surveys\s*, folder/ }).click();
  await expect(page.getByRole("button", { name: /Field surveys\s*, folder/ })).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".source-name")).toHaveText(["Gamma", "Field surveys"]);
  await page.reload();
  await expect(page.locator(".source-name")).toHaveText(["Gamma", "Field surveys"]);
  await page.getByRole("button", { name: /Field surveys\s*, folder/ }).click();
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta", "Alpha"]]]);

  const pending = page.waitForEvent("download");
  await mapMenu(page, "Export map file");
  const saved = JSON.parse(await readFile(await (await pending).path(), "utf8"));
  expect(saved.folders.map(folder => folder.title)).toEqual(["Field surveys"]);
  await openWorkspace(page, surveys);
  await expect.poll(() => shape(page)).toEqual(["Gamma", "Beta", "Alpha"]);
  await openWorkspace(page, saved);
  await expect.poll(() => shape(page)).toEqual(["Gamma", ["Field surveys", ["Beta", "Alpha"]]]);
});

test("a folder moves as one; its sources move inside it; Take out and Ungroup keep the sources", async ({ page }) => {
  await sourceMenu(page, "Alpha", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await sourceMenu(page, "Gamma", "Move to New folder");
  await expect.poll(() => shape(page)).toEqual(["Beta", ["New folder", ["Alpha", "Gamma"]]]);

  await folderMenu(page, "New folder", "Move up");
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha", "Gamma"]], "Beta"]);
  await expect(page.locator("#notice")).toContainText("New folder is now drawn above Beta.");
  await page.getByRole("button", { name: "Move New folder" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => shape(page)).toEqual(["Beta", ["New folder", ["Alpha", "Gamma"]]]);
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha", "Gamma"]], "Beta"]);

  // Inside a folder, Move up and down stay among its sources.
  await sourceMenu(page, "Gamma", "Move up");
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Gamma", "Alpha"]], "Beta"]);
  await page.getByRole("button", { name: "Gamma: source options" }).click();
  await expect(page.locator("#source-menu").getByRole("menuitem", { name: "Move up" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await sourceMenu(page, "Gamma", "Take out of New folder");
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha"]], "Gamma", "Beta"]);
  await folderMenu(page, "New folder", "Rename");
  await page.getByRole("textbox", { name: "Folder name" }).fill("Parks");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await folderMenu(page, "Parks", "Ungroup");
  await expect.poll(() => shape(page)).toEqual(["Alpha", "Gamma", "Beta"]);
  await expect(page.locator("#notice")).toContainText("Ungrouped Parks; its sources stay on the map.");
  await page.locator("#notice").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => shape(page)).toEqual([["Parks", ["Alpha"]], "Gamma", "Beta"]);
});

test("a folder dragged by its grip moves to where it is dropped", async ({ page }) => {
  await sourceMenu(page, "Alpha", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  await expect.poll(() => shape(page)).toEqual(["Gamma", "Beta", ["New folder", ["Alpha"]]]);
  const grip = await page.getByRole("button", { name: "Move New folder" }).boundingBox();
  const target = await page.locator(".source-item", { hasText: "Gamma" }).first().boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, target.y + 6, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => shape(page)).toEqual([["New folder", ["Alpha"]], "Gamma", "Beta"]);
});

test("on a phone folder rows and their menus keep 44 px targets", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator("#toggle-layers").click();
  await sourceMenu(page, "Beta", "New folder…");
  await page.getByRole("textbox", { name: "Folder name" }).press("Enter");
  const small = () => page.evaluate(() => [...document.querySelectorAll("#layers button, #layers input, #source-menu button")]
    .filter(node => {
      const box = node.getBoundingClientRect();
      return box.width && box.height && !node.closest("[hidden]") && (box.width < 44 || box.height < 44);
    })
    .map(node => node.ariaLabel || node.textContent.trim().slice(0, 24)));
  expect(await small()).toEqual([]);
  await page.getByRole("button", { name: "New folder: folder options" }).click();
  await expect(page.locator("#source-menu")).toBeVisible();
  expect(await small()).toEqual([]);
});
