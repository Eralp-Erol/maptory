import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.locator("#title")).toHaveText("Sample rail systems");
});

test("Studio keeps apply in view, tracks changes and surfaces unmapped rows", async ({ page }) => {
  const opener = page.locator("#studio-open");
  await expect(opener).toHaveAttribute("aria-expanded", "false");
  await opener.click();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  const studio = page.locator("#studio");
  const apply = page.locator("#apply-studio");
  await expect(apply).toBeDisabled();
  await expect(page.locator("#studio-dirty")).toHaveText("No changes.");
  const dialog = await studio.boundingBox();
  const button = await apply.boundingBox();
  expect(button.y + button.height).toBeLessThanOrEqual(dialog.y + dialog.height);
  await expect(studio.locator(".file-drop").first()).toContainText("Choose files or drop them here");

  await page.locator("#studio-file").setInputFiles({
    name: "cafes.csv", mimeType: "text/csv",
    buffer: Buffer.from("Name,Latitude,Longitude\nCafe A,41.01,28.97\nCafe B,,\nCafe C,41,abc\n"),
  });
  await expect(apply).toBeEnabled();
  await expect(page.locator("#studio-dirty")).toHaveText("There are unapplied changes.");
  const row = page.locator(".source-row").filter({ hasText: "cafes" });
  await expect(row).toContainText("1 missing location");
  await expect(row).toContainText("1 invalid coordinates");
  await row.getByRole("button", { name: "cafes: review the records" }).click();
  await expect(page.locator("#studio-records .record-review")).toHaveAttribute("open", "");

  const layersTab = page.locator("#studio-tab-layers");
  await page.locator("#studio-tab-sources").focus();
  await page.keyboard.press("ArrowRight");
  await expect(layersTab).toBeFocused();
  await expect(layersTab).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#studio-panel-layers")).toBeVisible();
  await expect(page.locator("#studio-panel-sources")).toBeHidden();
  await expect(studio.getByRole("checkbox", { name: "cafes: show the source" })).toHaveCount(0);

  await page.locator("#studio-cancel").click();
  await expect(studio).toBeHidden();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
});

test("single values in details read as plain text", async ({ page }) => {
  await page.locator("#search").fill("Eastbank Shore");
  await page.locator(".result").first().click();
  const city = page.locator("#fields dt", { hasText: "City" }).first().locator("+ dd");
  await expect(city).toHaveText("İstanbul");
  await expect(city.locator("ul")).toHaveCount(0);
});
