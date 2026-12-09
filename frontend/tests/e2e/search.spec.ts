import { expect, test } from '@playwright/test';

const OFZ = {
  isin: 'RU000A1038V6',
  name: 'ОФЗ-ПД 26238 15/05/2041',
  short_name: 'ОФЗ 26238',
  currency: 'RUB',
};
const EUR_BOND = {
  isin: 'RU000A105QX1',
  name: 'Газпром Капитал БЗО26-1-Е',
  short_name: 'ГазКЗ-Б26Е',
  currency: 'EUR',
};

test('Поиск по названию и валюте, выбор с клавиатуры и добавление новой бумаги', async ({ page }) => {
  const searchRequests: Array<{ q: string; currency: string | null }> = [];
  await page.route(url => url.pathname === '/api/v1/instruments', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const currency = params.get('currency');
    searchRequests.push({ q: params.get('q') ?? '', currency });
    const items = currency === 'EUR' ? [EUR_BOND] : [OFZ, EUR_BOND];
    return route.fulfill({ json: { items, total: items.length } });
  });
  await page.route(`**/api/v1/instruments/${EUR_BOND.isin}`, route => route.fulfill({
    status: 404,
    json: { code: 'INSTRUMENT_NOT_FOUND', message: 'Инструмент не найден' },
  }));
  await page.goto('/');

  const field = page.getByRole('combobox', { name: 'Название или ISIN' });
  const list = page.getByRole('listbox', { name: 'Найденные облигации' });
  const filter = page.getByRole('combobox', { name: 'Валюта облигации' });
  await filter.selectOption('EUR');
  await expect(list.getByRole('option')).toHaveCount(1);
  expect(searchRequests).toContainEqual({ q: '', currency: 'EUR' });

  await field.fill('ГазКЗ');
  await expect(list.getByRole('option')).toContainText(EUR_BOND.isin);
  expect(searchRequests).toContainEqual({ q: 'ГазКЗ', currency: 'EUR' });
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(field).toHaveValue(EUR_BOND.isin);
  await expect(list).toBeHidden();
  await expect(page.getByText('ГазКЗ-Б26Е', { exact: true })).toBeVisible();

  await page.locator('#quantity-input').fill('-10');
  await page.locator('#add-trade-btn').click();
  await expect(page.locator('#trade-list')).toContainText(EUR_BOND.isin);
});

test('Ответ по прежнему запросу не заменяет свежий список, при сбое работает ручной ввод', async ({ page }) => {
  let releaseOldResponse!: () => void;
  let markOldResponseHandled!: () => void;
  const oldResponseGate = new Promise<void>(resolve => { releaseOldResponse = resolve; });
  const oldResponseHandled = new Promise<void>(resolve => { markOldResponseHandled = resolve; });
  await page.route(url => url.pathname === '/api/v1/instruments', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    if (q === 'старый') {
      await oldResponseGate;
      await route.fulfill({ json: { items: [EUR_BOND], total: 1 } }).catch(() => undefined);
      markOldResponseHandled();
      return;
    }
    if (q === '26238') {
      await route.fulfill({ json: { items: [OFZ], total: 1 } });
      return;
    }
    await route.fulfill({ status: 503, json: { code: 'PROVIDER_UNAVAILABLE' } });
  });
  await page.goto('/');

  const field = page.getByRole('combobox', { name: 'Название или ISIN' });
  const list = page.getByRole('listbox', { name: 'Найденные облигации' });
  const oldRequest = page.waitForRequest(request =>
    new URL(request.url()).searchParams.get('q') === 'старый',
  );
  await field.fill('старый');
  await oldRequest;
  try {
    await field.fill('26238');
    await expect(list.getByRole('option')).toContainText(OFZ.isin);
    releaseOldResponse();
    await oldResponseHandled;
    await expect(list.getByRole('option')).toContainText(OFZ.isin);
    await list.getByRole('option').click();
    await expect(field).toHaveValue(OFZ.isin);
  } finally {
    releaseOldResponse();
  }

  await field.fill('RU000A105A95');
  await expect(page.getByText('Справочник недоступен. Полный ISIN можно ввести вручную.'))
    .toBeVisible();
  await page.locator('#quantity-input').fill('-10');
  await page.locator('#add-trade-btn').click();
  await expect(page.locator('#trade-list')).toContainText('RU000A105A95');
});
