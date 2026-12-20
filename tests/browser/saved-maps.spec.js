import { test, expect } from "@playwright/test";
import { mapMenu } from "./helpers.js";

const source = (id, title) => ({
  id,
  dataset: {
    format: "maptory", version: 1, id: "set-" + id, title,
    data: { type: "FeatureCollection", features: [{ type: "Feature", id: id + "1", geometry: { type: "Point", coordinates: [10, 50] }, properties: { name: title + " place" } }] },
    layers: [{ id: "points", label: title + " points", geometry: "Point", style: { color: "#287a71", size: 8 } }],
    filters: [], details: { titleField: "name", fields: [{ field: "name", label: "Name" }] },
  },
});
const mapFile = (title, ...sources) => ({
  name: "map.maptory.json", mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ format: "maptory-workspace", version: 1, revision: 0, groups: [], title, sources })),
});
const names = page => page.locator(".source-name");
const choices = page => page.locator("#map-list [role=menuitemradio]");
const openMenu = async page => {
  await page.locator("#workspace-name").click();
  await expect(page.locator("#map-menu")).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  await page.locator("#file").setInputFiles(mapFile("Trips", source("a", "Lisbon"), source("b", "Porto")));
  await expect(page.locator("#workspace-name")).toHaveText("Trips");
});

test("maps are saved side by side: New map keeps the old one, the menu switches, and Undo stays with its map", async ({ page }) => {
  await mapMenu(page, "New map");
  await expect(page.locator("#workspace-name")).toHaveText("Empty map");
  await expect(page.locator("#notice")).toContainText("Trips is saved in the map menu.");
  await page.locator("#file").setInputFiles(mapFile("Food", source("c", "Ramen")));
  await expect(page.locator("#workspace-name")).toHaveText("Food");

  await openMenu(page);
  // Opening a file kept the starting map too.
  await expect(choices(page)).toHaveCount(3);
  await expect(choices(page).nth(2)).toContainText("Sample rail systems");
  await expect(choices(page).nth(0)).toHaveAttribute("aria-checked", "true");
  await expect(choices(page).nth(0)).toContainText("Food1 source · open");
  await expect(choices(page).nth(1)).toContainText("Trips2 sources · just now");
  await choices(page).nth(1).click();
  await expect(page.locator("#workspace-name")).toHaveText("Trips");
  await expect(names(page)).toHaveText(["Porto", "Lisbon"]);
  await expect(page.locator("#notice")).toContainText("Opened Trips. Food is saved in the map menu.");
  // Undo belongs to the map it was made in.
  await expect(page.locator("#undo-studio")).toBeDisabled();

  // Both maps survive a reload, the open one stays open.
  await page.reload();
  await expect(page.locator("#workspace-name")).toHaveText("Trips");
  await openMenu(page);
  await expect(choices(page)).toHaveCount(3);
  await expect(choices(page).nth(1)).toContainText("Food");
  await choices(page).nth(1).click();
  await expect(names(page)).toHaveText(["Ramen"]);
});

test("Delete map asks first, removes only the open map and opens the next saved one", async ({ page }) => {
  await mapMenu(page, "New map");
  await page.locator("#file").setInputFiles(mapFile("Food", source("c", "Ramen")));
  await expect(page.locator("#workspace-name")).toHaveText("Food");

  page.once("dialog", dialog => dialog.dismiss());
  await mapMenu(page, "Delete map…");
  await expect(page.locator("#workspace-name")).toHaveText("Food");

  let asked = "";
  page.once("dialog", dialog => { asked = dialog.message(); dialog.accept(); });
  await mapMenu(page, "Delete map…");
  await expect(page.locator("#workspace-name")).toHaveText("Trips");
  expect(asked).toContain('Delete "Food" from this browser? This cannot be undone.');
  await expect(page.locator("#notice")).toContainText("Deleted Food. Opened Trips.");
  await openMenu(page);
  await expect(choices(page)).toHaveCount(2);

  // Deleting the last map leaves an empty one.
  await page.keyboard.press("Escape");
  page.once("dialog", dialog => dialog.accept());
  await mapMenu(page, "Delete map…");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  page.once("dialog", dialog => dialog.accept());
  await mapMenu(page, "Delete map…");
  await expect(page.locator("#empty-workspace")).toBeVisible();
});

test("a copy saved before there were several maps opens unchanged and becomes the first saved map", async ({ page }) => {
  // Put back a version 1 database holding one map, as older versions of maptory left it.
  await page.evaluate(async snapshot => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase("maptory");
      request.onsuccess = resolve; request.onerror = reject; request.onblocked = resolve;
    });
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("maptory", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("workspace");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("workspace", "readwrite");
      transaction.objectStore("workspace").put(snapshot, "current");
      transaction.oncomplete = resolve; transaction.onabort = reject;
    });
    db.close();
  }, { version: 1, activeSourceId: "a", project: { format: "maptory-workspace", version: 1, revision: 0, groups: [], title: "Old map", sources: [source("a", "Lisbon")] } });
  await page.reload();
  await expect(page.locator("#workspace-name")).toHaveText("Old map");
  await expect(names(page)).toHaveText(["Lisbon"]);
  await mapMenu(page, "New map");
  await openMenu(page);
  await expect(choices(page).nth(1)).toContainText("Old map");
});
