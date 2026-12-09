import { expect, test, type Page } from '@playwright/test';

const OFZ = 'RU000A1038V6';
const SECOND_BOND = 'RU000A105A95';

async function addPosition(page: Page, isin: string, quantity: string) {
  await page.locator('#isin-input').fill(isin);
  await page.locator('#quantity-input').fill(quantity);
  await page.locator('#add-trade-btn').click();
  await expect(page.locator('#trade-list')).toContainText(isin);
}

async function calculatePortfolio(page: Page) {
  const completed = page.waitForResponse(response =>
    response.request().method() === 'POST'
    && /\/api\/v1\/workspaces\/[^/]+\/calculations$/.test(response.url()),
  );
  await page.locator('#calculate-btn').click();
  const response = await completed;
  expect(response.status()).toBe(201);
  const run = await response.json();
  expect(run.status).toBe('success');
  await expect(page.locator('#total-dv01')).toBeVisible();
  return run;
}

test('Очистка убирает сделки и текущий итог, а история сохраняет старый расчёт', async ({ page }) => {
  await page.goto('/');
  const empty = page.locator('#empty-trades');
  const total = page.locator('#total-dv01');
  const result = page.getByRole('region', { name: 'Результаты расчёта', exact: true });
  await expect(empty).toBeVisible();

  await addPosition(page, OFZ, '100');
  await addPosition(page, SECOND_BOND, '-10');
  const oldRun = await calculatePortfolio(page);
  expect(oldRun.results).toHaveLength(2);

  const clearing = page.waitForResponse(response =>
    response.request().method() === 'DELETE'
    && new URL(response.url()).pathname === `/api/v1/workspaces/${oldRun.workspace_id}/trades`,
  );
  await page.getByRole('button', { name: 'Очистить портфель' }).click();
  const cleared = await clearing;
  expect(cleared.status()).toBe(200);
  expect(new URL(cleared.url()).searchParams.get('expected_revision'))
    .toBe(String(oldRun.workspace_revision));
  const workspace = await cleared.json();
  expect(workspace.revision).toBe(oldRun.workspace_revision + 1);
  expect(workspace.trades).toEqual([]);
  await expect(empty).toBeVisible();
  await expect(total).toBeHidden();
  await expect(page.locator('#calculate-btn')).toBeDisabled();

  await page.reload();
  await expect(empty).toBeVisible();
  await expect(total).toBeHidden();
  await expect(result.getByRole('table')).toHaveCount(0);

  const historyToggle = page.getByRole('banner').getByRole('button', { name: 'История расчётов' });
  await historyToggle.click();
  const oldCalculation = page.waitForResponse(response =>
    response.request().method() === 'GET'
    && new URL(response.url()).pathname === `/api/v1/calculations/${oldRun.id}`,
  );
  const history = page.getByRole('list', { name: 'Сохранённые расчёты' });
  await history.getByRole('button', { name: /^Открыть расчёт/ }).click();
  expect((await oldCalculation).status()).toBe(200);
  await expect(total).toBeVisible();
  await expect(result.getByRole('table')).toContainText(OFZ);
  await expect(result.getByRole('table')).toContainText(SECOND_BOND);
  await expect(empty).toBeVisible();
  await expect(page.locator('#calculate-btn')).toBeDisabled();

  await page.reload();
  await expect(empty).toBeVisible();
  await expect(total).toBeHidden();
  await addPosition(page, SECOND_BOND, '25');
  await expect(total).toBeHidden();
  await expect(result.getByRole('table')).toHaveCount(0);

  await page.reload();
  await expect(page.locator('#trade-list')).toContainText(SECOND_BOND);
  await expect(total).toBeHidden();
  await expect(result.getByRole('table')).toHaveCount(0);

  const newRun = await calculatePortfolio(page);
  expect(newRun.id).not.toBe(oldRun.id);
  expect(newRun.results.map(({ isin, quantity }: { isin: string; quantity: number }) => [isin, quantity]))
    .toEqual([[SECOND_BOND, 25]]);
  await page.reload();
  await expect(total).toBeVisible();
  await expect(result.getByRole('table')).toContainText(SECOND_BOND);
  await expect(result.getByRole('table')).not.toContainText(OFZ);
});
