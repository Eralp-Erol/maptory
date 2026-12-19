import { test, expect } from "@playwright/test";

// A tablet on the local network opens the app over plain http, where crypto.randomUUID does not exist.
test("examples and files can be added where crypto.randomUUID is missing", async ({ page }) => {
  await page.addInitScript(() => { delete Crypto.prototype.randomUUID; });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("#workspace-name")).toHaveText("Sample rail systems");
  expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe("undefined");
  await page.getByRole("button", { name: "Add data" }).click();
  await page.locator("#example-maps").getByRole("button", { name: "New York City Subway" }).click();
  await expect(page.locator("#notice")).toContainText("Added New York City Subway");
  await expect(page.locator("#layers")).toContainText("New York City Subway");
  await expect(page.locator("#error")).toBeHidden();
  expect(errors).toEqual([]);
});
