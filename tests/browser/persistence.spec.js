import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const packageFile = title => ({
  name: title + ".maptory.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({
    format: "maptory",
    version: 1,
    id: title.toLowerCase(),
    title,
    data: {
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        id: "park",
        geometry: { type: "Point", coordinates: [28, 40] },
        properties: { name: "Park" },
      }],
    },
    layers: [{ id: "places", label: title, geometry: "Point", style: { color: "#287a71" } }],
    filters: [],
    details: { titleField: "name", fields: [{ field: "name", label: "Name" }] },
  })),
});

function snapshot(page, replacement) {
  return page.evaluate(async replacement => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("maptory", 1);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("workspace", replacement ? "readwrite" : "readonly");
        const store = tx.objectStore("workspace");
        const request = replacement ? store.put(replacement, "current") : store.get("current");
        tx.oncomplete = () => resolve(request.result ?? null);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, replacement);
}

const title = page => page.locator("#title");
const importPackage = (page, name) => page.locator("#file").setInputFiles(packageFile(name));
const studio = page => page.locator("#studio");
const openStudio = page => page.locator("#studio-open").click();
const apply = page => page.locator("#apply-studio").click();
const remove = (page, name) => studio(page).getByRole("button", {
  name: name + ": remove the source", exact: true,
}).click();
const retry = page => page.locator("#storage-retry");

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
});

test("restores active source and rapid viewer visibility changes while discarding drafts and search", async ({ page }) => {
  await page.addInitScript(() => {
    const nativeText = File.prototype.text;
    File.prototype.text = async function () {
      const text = await nativeText.call(this);
      if (this.name === "Visits.csv") await new Promise(resolve => {
        window.completeStudioImport = resolve;
      });
      return text;
    };
  });
  await page.goto("/");
  await expect(title(page)).toHaveText("Sample rail systems");
  expect(await snapshot(page)).toBeNull();

  await openStudio(page);
  await page.locator("#studio-file").setInputFiles({
    name: "Visits.csv", mimeType: "text/csv",
    buffer: Buffer.from("name,lat,lon,note\nPark,40,28,Original\nUnknown,,,Keep this unmapped row"),
  });
  await expect(page.locator("#apply-studio")).toBeDisabled();
  await page.waitForFunction(() => typeof window.completeStudioImport === "function");
  await page.evaluate(() => window.completeStudioImport());
  await expect(page.locator("#source-count")).toHaveText("2 sources");
  await apply(page);
  const sourceId = await page.locator("#active-source").selectOption({ label: "Visits" });
  await page.locator("#toggle-layers").click();
  const layer = page.locator("#layers").getByRole("checkbox", { name: "Visits", exact: true });
  await layer.evaluate(checkbox => {
    checkbox.click();
    checkbox.click();
    checkbox.click();
  });
  await expect(layer).not.toBeChecked();
  await page.locator("#layer-panel").getByRole("button", { name: "Close layers" }).click();

  const saved = await snapshot(page);
  expect(saved.activeSourceId).toBe(sourceId[0]);
  const visits = saved.project.sources.find(source => source.id === sourceId[0]);
  expect(visits.dataset.layers[0].visible).toBe(false);
  expect(visits.dataset.records.rows["1"].note).toBe("Keep this unmapped row");
  expect(visits.dataset.data.features[0]).toMatchObject({
    geometry: { coordinates: [28, 40] },
    properties: { note: "Original" },
  });

  await page.locator("#search").fill("transient search");
  await openStudio(page);
  await remove(page, "Sample rail systems");
  await studio(page).getByRole("button", { name: "Close", exact: true }).click();
  expect(await snapshot(page)).toEqual(saved);

  await page.reload();
  await expect(title(page)).toHaveText("Visits");
  await expect(page.locator("#active-source")).toHaveValue(sourceId[0]);
  await expect(page.locator("#search")).toHaveValue("");
  await expect(page.locator("#count")).toHaveText("0 / 1");
  await page.locator("#toggle-layers").click();
  await expect(layer).not.toBeChecked();
});

test("persists an intentionally empty workspace and a committed undo on the fallback renderer", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type.includes("webgl")) return null;
      return getContext.call(this, type, ...args);
    };
  });
  await page.goto("/");
  await expect(page.locator("#notice")).toContainText("Basic map view");
  await expect(title(page)).toHaveText("Sample rail systems");
  await openStudio(page);
  await remove(page, "Sample rail systems");
  await apply(page);
  await expect(title(page)).toHaveText("Empty workspace");
  expect(await snapshot(page)).toMatchObject({ activeSourceId: null, project: { sources: [] } });
  await page.locator("#undo-studio").click();
  expect((await snapshot(page)).project.sources[0].dataset.title).toBe("Sample rail systems");

  await page.reload();
  await expect(title(page)).toHaveText("Sample rail systems");
  const sampleRequests = [];
  await page.route("**/fixtures/sample-rail.maptory.json", route => {
    sampleRequests.push(route.request().url());
    return route.abort();
  });
  await openStudio(page);
  await remove(page, "Sample rail systems");
  await apply(page);
  await page.reload();
  await expect(title(page)).toHaveText("Empty workspace");
  await expect(page.locator("#empty-workspace")).toBeVisible();
  await expect(page.locator("#export")).toBeDisabled();
  expect(sampleRequests).toEqual([]);
  expect(await snapshot(page)).toMatchObject({ activeSourceId: null, project: { sources: [] } });
});

test("orders startup and overlapping top-level imports", async ({ page }) => {
  let releaseSample;
  const sampleReady = new Promise(resolve => { releaseSample = resolve; });
  await page.route("**/fixtures/sample-rail.maptory.json", async route => {
    await sampleReady;
    await route.continue();
  });
  await page.addInitScript(() => {
    const nativeText = File.prototype.text;
    File.prototype.text = async function () {
      const text = await nativeText.call(this);
      if (this.name === "Older.maptory.json") await new Promise(resolve => {
        window.completeOlderImport = resolve;
      });
      return text;
    };
  });

  await page.goto("/");
  try {
    await expect(title(page)).toHaveText("Loading data…");
    await expect(page.locator("#open")).toBeDisabled();
    await expect(page.locator("#studio-open")).toBeDisabled();
  } finally {
    releaseSample();
  }
  await expect(title(page)).toHaveText("Sample rail systems");
  await importPackage(page, "Older");
  await importPackage(page, "Newer");
  await expect(title(page)).toHaveText("Newer");
  await page.waitForFunction(() => typeof window.completeOlderImport === "function");
  await page.evaluate(() => window.completeOlderImport());
  await expect.poll(async () => (await snapshot(page)).project.sources[0].dataset.title).toBe("Newer");
  await page.reload();
  await expect(title(page)).toHaveText("Newer");
});

test("keeps the previous snapshot on failed writes and retries the in-memory workspace", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const commit = IDBTransaction.prototype.commit;
    IDBTransaction.prototype.commit = function () {
      if (window.failWorkspaceWrite && this.objectStoreNames.contains("workspace")) {
        this.abort();
        return;
      }
      commit.call(this);
    };
  });
  await page.goto("/");
  await expect(title(page)).toHaveText("Sample rail systems");
  await importPackage(page, "Saved");
  await expect(title(page)).toHaveText("Saved");
  const saved = await snapshot(page);
  await page.evaluate(() => { window.failWorkspaceWrite = true; });

  await importPackage(page, "Unsaved");
  await expect(title(page)).toHaveText("Unsaved");
  await expect(page.locator("#storage-message")).toContainText("could not be saved");
  expect(await snapshot(page)).toEqual(saved);
  const download = page.waitForEvent("download");
  await page.locator("#export").click();
  const exported = testInfo.outputPath("export.maptory.json");
  await (await download).saveAs(exported);
  expect(JSON.parse(await readFile(exported, "utf8")).title).toBe("Unsaved");

  await page.evaluate(() => { window.failWorkspaceWrite = false; });
  await retry(page).click();
  await expect(page.locator("#storage-recovery")).toBeHidden();
  await page.reload();
  await expect(title(page)).toHaveText("Unsaved");
});

test("preserves an unreadable snapshot until replacement is confirmed", async ({ page }) => {
  await page.goto("/");
  await expect(title(page)).toHaveText("Sample rail systems");
  const unreadable = { version: 1, project: { format: "maptory-workspace" }, activeSourceId: null };
  await snapshot(page, unreadable);
  await page.reload();
  await expect(page.locator("#storage-message")).toContainText("could not be read");
  await expect(title(page)).toHaveText("Empty workspace");

  await importPackage(page, "Replacement");
  await expect(title(page)).toHaveText("Replacement");
  expect(await snapshot(page)).toEqual(unreadable);
  await expect(retry(page)).toHaveText("Replace the local copy");
  page.once("dialog", dialog => dialog.dismiss());
  await retry(page).click();
  expect(await snapshot(page)).toEqual(unreadable);

  page.once("dialog", dialog => dialog.accept());
  await retry(page).click();
  await expect(page.locator("#storage-recovery")).toBeHidden();
  await page.reload();
  await expect(title(page)).toHaveText("Replacement");
});

test("retries a transient read failure without touching the saved workspace", async ({ page }) => {
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (this.name === "workspace" && sessionStorage.getItem("fail-read")) {
        sessionStorage.removeItem("fail-read");
        queueMicrotask(() => this.transaction.abort());
      }
      return request;
    };
  });
  await page.goto("/");
  await expect(title(page)).toHaveText("Sample rail systems");
  await importPackage(page, "Saved");
  await expect(title(page)).toHaveText("Saved");
  const saved = await snapshot(page);
  await page.evaluate(() => sessionStorage.setItem("fail-read", "1"));
  await page.reload();
  await expect(page.locator("#storage-message")).toContainText("could not be read");
  expect(await snapshot(page)).toEqual(saved);

  await retry(page).click();
  await expect(title(page)).toHaveText("Saved");
  await expect(page.locator("#storage-recovery")).toBeHidden();
});
