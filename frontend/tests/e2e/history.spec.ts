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
  const initialQuote = await page.getByText(/TEST.*торги.*котировка/).innerText();
  await page.locator('#trade-list button[title="Редактировать"]').click();
  await page.locator('#trade-list input[type="number"]').fill('120');
  await page.locator('#trade-list button[title="Сохранить"]').click();
  await expect(page.locator('#trade-list')).toContainText('120');
  await page.locator('#calculate-btn').click();
  await expect(page.locator('#total-dv01')).toBeVisible();
  await expect(page.getByRole('cell', { name: '120', exact: true })).toBeVisible();

  const historyToggle = page.getByRole('banner').getByRole('button', { name: 'История расчётов' });
  await expect(page.getByRole('button', { name: 'История расчётов' })).toHaveCount(1);
  await expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
  expect(historyOffsets).toEqual([]);
  await historyToggle.click();

  const history = page.getByRole('list', { name: 'Сохранённые расчёты' });
  await expect(history.getByRole('listitem')).toHaveCount(1);
  await expect(history.getByRole('listitem').first()).toContainText('Полный расчёт');
  await expect(history.getByRole('listitem').first()).toContainText('МСК');
  await page.getByRole('button', { name: 'Показать ещё' }).click();
  await expect(history.getByRole('listitem')).toHaveCount(2);
  expect(historyOffsets).toEqual(['0', '1']);

  const historicalRow = history.getByRole('listitem').last();
  const open = historicalRow.getByRole('button', { name: /Открыть расчёт/ });
  await page.route(`**/api/v1/calculations/${firstRun.id}`, (route) => route.fulfill({
    status: 503,
    json: { code: 'SERVICE_UNAVAILABLE', message: 'Повторите запрос позже', details: [] },
  }), { times: 1 });
  await open.click();
  await expect(historicalRow.getByRole('alert')).toContainText('Не удалось открыть расчёт');
  await expect(historyToggle).toHaveAttribute('aria-expanded', 'true');
  await open.click();
  await expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
  const result = page.getByRole('region', { name: 'Результаты расчёта', exact: true });
  await expect(result).toBeFocused();
  await expect(result).toBeInViewport();
  await expect(page.getByRole('cell', { name: '100', exact: true })).toBeVisible();
  await expect(page.locator('#trade-list')).toContainText('120');
  await expect(page.getByText('Из истории', { exact: true })).toBeVisible();
  await expect(page.getByText('Дата оценки', { exact: false }).locator('time'))
    .toHaveAttribute('datetime', firstRun.valuation_date);
  await expect(page.locator('[title="Время сохранённого запуска расчёта"] time'))
    .toHaveAttribute('datetime', firstRun.completed_at ?? firstRun.created_at);
  await expect(page.getByText(initialQuote, { exact: true })).toBeVisible();

  await historyToggle.click();
  await page.getByRole('button', { name: 'Показать ещё' }).click();
  await expect(historicalRow.getByRole('alert')).toHaveCount(0);
  await expect(historicalRow.getByRole('button')).toHaveAttribute('aria-current', 'true');
});

test('История сразу видна в мобильной шапке и закрывается клавишей Escape и кликом снаружи', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const header = page.getByRole('banner');
  const toggle = header.getByRole('button', { name: 'История расчётов' });
  const history = header.getByRole('region', { name: 'История расчётов' });
  await expect(toggle).toBeInViewport();
  await toggle.press('Enter');
  await expect(history.getByText('Сохранённых расчётов пока нет.')).toBeVisible();
  const panel = await history.boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(390);

  await page.keyboard.press('Escape');
  await expect(history).toBeHidden();
  await expect(toggle).toBeFocused();

  await toggle.click();
  await expect(history).toBeVisible();
  await header.getByRole('heading', { name: 'Система расчёта рыночного риска' }).click();
  await expect(history).toBeHidden();
});
