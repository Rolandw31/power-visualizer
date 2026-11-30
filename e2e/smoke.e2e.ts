import { expect, test, type Page } from '@playwright/test';

/** Every test starts from a fresh browser profile, so the app loads the seeded LHRE car. */

const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
const nodes = (page: Page) => page.locator('.react-flow__node');

/** Fail the test on any uncaught error or console error. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return errors;
}

/** Click a part in the "In this system" list, which selects it and pans the canvas to it. */
async function focusPart(page: Page, name: string) {
  await page.getByRole('complementary', { name: 'Library' }).getByRole('button', { name, exact: true }).click();
  await page.waitForTimeout(700); // pan animation
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(nodes(page).first()).toBeVisible();
});

test('every view renders without errors', async ({ page }) => {
  const errors = watchErrors(page);
  expect(await nodes(page).count()).toBeGreaterThan(30);
  const views = [
    ['2', '.react-flow__node'],
    ['3', '.react-flow__node'],
    ['4', 'svg'],
    ['5', 'text=Energy over duty profile'],
    ['6', 'text=Power budget'],
    ['7', 'text=Import harness signal lists'],
    ['1', '.react-flow__node'],
  ];
  for (const [key, ready] of views) {
    await page.keyboard.press(key);
    await expect(page.locator('main').locator(ready).first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('right-click a wire to insert a fuse; undo removes it', async ({ page }) => {
  const errors = watchErrors(page);
  const before = await nodes(page).count();
  await focusPart(page, 'Coolant pump');
  const pump = (await page.locator('.react-flow__node[data-id="pump"]').boundingBox())!;
  // the feed wire runs straight into the card's left edge
  await page.mouse.click(pump.x - 8, pump.y + pump.height / 2, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Fuse' }).click();
  await expect(nodes(page)).toHaveCount(before + 1);
  await expect(inspector(page).locator('input').first()).toHaveValue('Fuse – Coolant pump');
  await page.keyboard.press('Control+z');
  await expect(nodes(page)).toHaveCount(before);
  expect(errors).toEqual([]);
});

test('Shift-drag box-selects parts and their wires; a multi-edit is one undo step', async ({ page }) => {
  await focusPart(page, 'Sensor 5 V supply');
  const apps = (await page.locator('.react-flow__node[data-id="apps"]').boundingBox())!;
  const bps = (await page.locator('.react-flow__node[data-id="bps"]').boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(apps.x - 12, apps.y - 12);
  await page.mouse.down();
  await page.mouse.move(bps.x + bps.width + 12, bps.y + bps.height + 12, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.up('Shift');

  const panel = inspector(page);
  await expect(panel).toContainText('Parts · 2');
  await expect(panel).toContainText('Wires · 2');
  const gauge = panel.locator('select').first();
  const original = await gauge.inputValue();
  await gauge.selectOption('AWG 20');
  await expect(gauge).toHaveValue('AWG 20');

  await gauge.blur(); // shortcuts are ignored while a form field has focus
  await page.keyboard.press('Control+z');
  await expect(gauge).toHaveValue(original);
});

test('car view: markers stay readable and overlapping labels are hidden', async ({ page }) => {
  await page.keyboard.press('2');
  await page.getByRole('button', { name: 'Always show labels' }).click();
  await expect(page.getByText(/labels hidden where they would overlap/)).toBeVisible();
  const marker = (await page.locator('.react-flow__node[data-id="acc"] > div').boundingBox())!;
  expect(marker.width).toBeGreaterThanOrEqual(18); // a 22 px pack marker, never scaled below 0.9×
});
