import { expect, test } from '@playwright/test';

test('История загружается по запросу и открывает сохранённый результат', async ({ page }) => {
  const historyOffsets: string[] = [];
  await page.route(/\/api\/v1\/workspaces\/[^/]+\/calculations(?:\?|$)/, (route) => {
    const request = route.request();
    if (request.method() !== 'GET') return route.continue();
    const url = new URL(request.url());
    historyOffsets.push(url.searchParams.get('offset') ?? '0');
    url.searchParams.set('limit', '1');
    return route.continue({ url: url.toString() });
  });

  await page.goto('/');
  await page.locator('#isin-input').fill('RU000A1038V6');
  await page.locator('#quantity-input').fill('100');
  await page.locator('#add-trade-btn').click();
  await expect(page.locator('#trade-list')).toContainText('RU000A1038V6');

  const firstCalculation = page.waitForResponse((response) =>
    response.request().method() === 'POST'
    && /\/api\/v1\/workspaces\/[^/]+\/calculations$/.test(response.url()),
  );
  await page.locator('#calculate-btn').click();
  await expect(page.locator('#total-dv01')).toBeVisible();
  const firstRun = await (await firstCalculation).json();

  await page.locator('#trade-list button[title="Редактировать"]').click();
  await page.locator('#trade-list input[type="number"]').fill('120');
  await page.locator('#trade-list button[title="Сохранить"]').click();
  await expect(page.locator('#trade-list')).toContainText('120');
  await page.locator('#calculate-btn').click();
  await expect(page.locator('#total-dv01')).toBeVisible();
  await expect(page.locator('#trade-list')).toContainText('120');

  const historyTab = page.getByRole('banner').getByRole('button', { name: /^История/ });
  await historyTab.click();

  const historySection = page.getByRole('region', { name: 'История расчётов' });
  await expect(historySection.locator('tbody tr')).toHaveCount(1);
  await expect(historySection.locator('tbody tr').first()).toContainText('полный');
  await page.getByRole('button', { name: 'Показать ещё' }).click();
  await expect(historySection.locator('tbody tr')).toHaveCount(2);
  expect(historyOffsets).toContain('0');
  expect(historyOffsets).toContain('1');

  const historicalRow = historySection.locator('tbody tr').last();
  await page.route(`**/api/v1/calculations/${firstRun.id}`, (route) => route.fulfill({
    status: 503,
    json: { code: 'SERVICE_UNAVAILABLE', message: 'Повторите запрос позже', details: [] },
  }), { times: 1 });
  await historicalRow.click();

  const detail = page.getByRole('region', { name: 'Детали сохранённого расчёта' });
  await expect(detail).toContainText('Повторите запрос позже');

  await historySection.locator('tbody tr').first().click();
  await historicalRow.click();
  await expect(detail).toContainText('100');
  await expect(detail).toContainText(`версия ${firstRun.workspace_revision}`);
});

test('История доступна в мобильной шапке и показывает пустое состояние', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const header = page.getByRole('banner');
  const toggle = header.getByRole('button', { name: 'История расчётов' });
  await expect(toggle).toBeInViewport();
  await toggle.click();

  const historySection = page.getByRole('region', { name: 'История расчётов' });
  await expect(historySection.getByText('Сохранённых расчётов пока нет.')).toBeVisible();

  await header.getByRole('button', { name: 'Вернуться в портфель' }).click();
  await expect(page.locator('#empty-trades')).toBeVisible();
});
