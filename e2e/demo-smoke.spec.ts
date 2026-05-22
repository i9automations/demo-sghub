import { test, expect, type Page } from "@playwright/test";

const pageErrors: string[] = [];
const consoleErrors: string[] = [];

function attachListeners(page: Page) {
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
}

async function login(page: Page) {
  await page.goto("/");
  // Redirects to /login (idle state shows the "Entrar" open button)
  await page.getByRole("button", { name: "Entrar" }).first().click();
  await page.locator('input[type="email"]').waitFor({ state: "visible" });
  await page.locator('input[type="email"]').fill("demo@sghub.com");
  await page.locator('input[type="password"]').fill("demo");
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 15000 });
}

test("demo: login + navigate Dashboard / Supply / Canais without crashes", async ({ page }) => {
  attachListeners(page);

  await login(page);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2500); // let SGLoader splash + charts settle
  expect(page.url()).not.toContain("/login");
  await page.screenshot({ path: "e2e/__screens__/01-dashboard.png", fullPage: true });

  // Supply (stock view)
  await page.goto("/supply");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2000);
  await page.screenshot({ path: "e2e/__screens__/02-supply.png", fullPage: true });

  // Supply — Quote Flow (the interactive heart)
  await page.goto("/supply?view=quoteflow");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2000);
  await page.screenshot({ path: "e2e/__screens__/03-supply-quoteflow.png", fullPage: true });

  // Supply — Invoices / Purchase Orders
  await page.goto("/supply?view=invoice");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "e2e/__screens__/04-supply-invoice.png", fullPage: true });

  // Supply — Demand Planning (category distribution must fill, not be 0%)
  await page.goto("/supply?view=demanda");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(3000);
  await page.screenshot({ path: "e2e/__screens__/06-supply-demanda.png", fullPage: true });

  // Supply — Order Recommendation
  await page.goto("/supply?view=recomendacao");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "e2e/__screens__/07-supply-recomendacao.png", fullPage: true });

  // Canais
  await page.goto("/canais");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2000);
  await page.screenshot({ path: "e2e/__screens__/05-canais.png", fullPage: true });

  // Report
  console.log("PAGE ERRORS:", JSON.stringify(pageErrors, null, 2));
  console.log("CONSOLE ERRORS:", JSON.stringify(consoleErrors.slice(0, 30), null, 2));

  // Hard fail only on uncaught exceptions (React crashes)
  expect(pageErrors, `Uncaught page errors:\n${pageErrors.join("\n")}`).toEqual([]);
});
