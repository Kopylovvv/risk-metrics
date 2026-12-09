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

test('Сравнение оставляет портфель прежним, восстановление требует подтверждения', async ({ page }) => {
  const isin = 'XS0191754729';
  await page.goto('/');
  await page.locator('#isin-input').fill(isin);
  await page.locator('#quantity-input').fill('100');
  await page.locator('#add-trade-btn').click();
  await expect(page.locator('#trade-list')).toContainText(isin);

  const completed = page.waitForResponse((response) =>
    response.request().method() === 'POST'
    && /\/api\/v1\/workspaces\/[^/]+\/calculations$/.test(response.url()),
  );
  await page.locator('#calculate-btn').click();
  const original = await (await completed).json();
  expect(original.status).toBe('success');
  const workspaceUrl = `/api/v1/workspaces/${original.workspace_id}`;

  await page.locator('#trade-list button[title="Редактировать"]').click();
  await page.locator('#trade-list input[type="number"]').fill('120');
  await page.locator('#trade-list button[title="Сохранить"]').click();
  await expect(page.locator('#trade-list')).toContainText('120');
  const before = await (await page.request.get(workspaceUrl)).json();

  const changes: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith(workspaceUrl) && request.method() !== 'GET') {
      changes.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });

  await page.getByRole('banner').getByRole('button', { name: /^История/ }).click();
  const detail = page.getByRole('region', { name: 'Детали сохранённого расчёта' });
  const [stored] = original.results;
  await expect(detail).toContainText('Цена 98,5000 %');
  await expect(detail.locator(`time[datetime="${stored.data_as_of}"]`).first()).toBeVisible();
  await expect(detail).toContainText('Курс 92,500000');
  await expect(detail.locator(`time[datetime="${stored.fx_rate_date}"]`).last()).toBeVisible();

  const compare = detail.getByRole('button', { name: 'Сравнить с данными сегодня' });
  const comparisonUrl = `**/api/v1/calculations/${original.id}/source-diff`;
  await page.route(comparisonUrl, (route) => route.fulfill({
    status: 503,
    json: { code: 'SERVICE_UNAVAILABLE', message: 'Источник временно недоступен', details: [] },
  }), { times: 1 });
  await compare.click();
  await expect(detail.getByRole('alert')).toContainText('Источник временно недоступен');

  await page.route(comparisonUrl, async (route) => {
    expect(route.request().method()).toBe('GET');
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const data = await response.json();
    data.rows[0].current.price_pct = '99.25';
    data.rows[0].current_fx.rate_to_rub = '93.25';
    await route.fulfill({ response, json: data });
  });
  await compare.click();
  const comparison = detail.getByRole('region', { name: 'Сравнение с текущими данными' });
  await expect(comparison).toContainText('Цена 98,5000 % → 99,2500 %');
  await expect(comparison).toContainText('Курс 92,500000 ₽ → 93,250000 ₽');
  expect(await (await page.request.get(workspaceUrl)).json()).toEqual(before);
  expect(changes).toEqual([]);

  const restore = detail.getByRole('button', { name: 'Взять за основу' });
  await restore.click();
  const confirmation = page.getByRole('dialog', { name: 'Подтверждение замены портфеля' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Отмена' }).click();
  await expect(confirmation).not.toBeVisible();
  expect(changes).toEqual([]);

  await restore.click();
  const restoreRequest = page.waitForRequest((request) =>
    request.method() === 'POST' && request.url().endsWith(`${workspaceUrl}/restore`),
  );
  await confirmation.getByRole('button', { name: 'Заменить портфель' }).click();
  expect((await restoreRequest).postDataJSON()).toEqual({
    calculation_id: original.id,
    expected_revision: before.revision,
  });
  await expect(page.locator('#trade-list')).toContainText('100');
  const after = await (await page.request.get(workspaceUrl)).json();
  expect(after.revision).toBe(before.revision + 1);
  expect(after.trades.map(({ quantity }: { quantity: number }) => quantity)).toEqual([100]);
  expect(changes).toEqual([`POST ${workspaceUrl}/restore`]);
});
