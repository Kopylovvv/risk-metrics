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

test('Валюты фильтруют текстовый поиск, но сами не запускают подсказки', async ({ page }) => {
  await page.clock.install();
  const searchRequests: Array<{ q: string; currencies: string[] }> = [];
  await page.route(url => url.pathname === '/api/v1/instruments', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const currencies = params.getAll('currency');
    searchRequests.push({ q: params.get('q') ?? '', currencies });
    const items = [OFZ, EUR_BOND].filter(item => (
      !currencies.length || currencies.includes(item.currency)
    ));
    return route.fulfill({ json: { items, total: items.length } });
  });
  await page.route(`**/api/v1/instruments/${EUR_BOND.isin}`, route => route.fulfill({
    status: 404,
    json: { code: 'INSTRUMENT_NOT_FOUND', message: 'Инструмент не найден' },
  }));
  await page.goto('/');

  const field = page.getByRole('combobox', { name: 'Название или ISIN' });
  const list = page.getByRole('listbox', { name: 'Найденные облигации' });
  await field.focus();

  const filter = page.getByRole('group', { name: 'Валюта облигации' });
  const eur = filter.getByRole('button', { name: /EUR/ });
  const rub = filter.getByRole('button', { name: /RUB/ });
  await expect(filter.getByRole('button', { pressed: false })).toHaveCount(4);
  await expect(filter.getByText('Валюты: Все', { exact: true })).toBeVisible();

  await eur.click();
  await expect(eur).toHaveAttribute('aria-pressed', 'true');
  await rub.press('Space');
  await expect(rub).toHaveAttribute('aria-pressed', 'true');
  await expect(list).toBeHidden();
  await expect(field).toHaveAttribute('aria-busy', 'false');
  await page.clock.runFor(250);
  expect(searchRequests).toEqual([]);

  await field.fill('ГазКЗ');
  await expect(list.getByRole('option')).toHaveCount(2);
  expect(searchRequests).toContainEqual({ q: 'ГазКЗ', currencies: ['EUR', 'RUB'] });

  const searchCount = searchRequests.length;
  await eur.click();
  await expect(list).toBeHidden();
  await expect(field).toHaveAttribute('aria-busy', 'false');
  await rub.click();
  await expect(filter.getByRole('button', { pressed: false })).toHaveCount(4);
  await expect(filter.getByText('Валюты: Все', { exact: true })).toBeVisible();

  await eur.click();
  await page.clock.runFor(250);
  expect(searchRequests).toHaveLength(searchCount);
  await expect(list).toBeHidden();
  await field.click();
  await expect(list.getByRole('option')).toHaveCount(1);
  await expect(list.getByRole('option')).toContainText(EUR_BOND.isin);
  expect(searchRequests).toContainEqual({ q: 'ГазКЗ', currencies: ['EUR'] });
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect(field).toHaveValue(EUR_BOND.isin);
  await expect(list).toBeHidden();

  await page.locator('#quantity-input').fill('-10');
  await page.locator('#add-trade-btn').click();
  await expect(page.locator('#trade-list')).toContainText(EUR_BOND.isin);
});

test('Ответ по прежнему запросу не заменяет свежий список, при сбое работает ручной ввод', async ({ page }) => {
  const clockStart = Date.UTC(2026, 11, 9, 12);
  await page.clock.install({ time: clockStart });
  const requestedQueries: string[] = [];
  let releaseOldResponse!: () => void;
  let markOldResponseHandled!: () => void;
  const oldResponseGate = new Promise<void>(resolve => { releaseOldResponse = resolve; });
  const oldResponseHandled = new Promise<void>(resolve => { markOldResponseHandled = resolve; });
  await page.route(url => url.pathname === '/api/v1/instruments', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    requestedQueries.push(q ?? '');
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
  await expect(field).toBeVisible();
  await page.clock.pauseAt(clockStart + 60_000);
  const rub = page.getByRole('group', { name: 'Валюта облигации' }).getByRole('button', { name: /RUB/ });

  await field.fill('отложенный');
  await expect(field).toHaveAttribute('aria-busy', 'true');
  await rub.press('Space');
  await page.clock.runFor(250);
  await expect(list).toBeHidden();
  expect(requestedQueries).toEqual([]);

  const oldRequest = page.waitForRequest(request =>
    new URL(request.url()).searchParams.get('q') === 'старый',
  );
  await field.fill('старый');
  await page.clock.runFor(250);
  await oldRequest;
  try {
    await rub.press('Space');
    await expect(field).toHaveAttribute('aria-busy', 'false');
    await expect(list).toBeHidden();
    await page.clock.runFor(250);
    expect(requestedQueries).toEqual(['старый']);
    await field.fill('26238');
    await page.clock.runFor(250);
    await expect(list.getByRole('option')).toContainText(OFZ.isin);
    releaseOldResponse();
    await oldResponseHandled;
    await expect(list.getByRole('option')).toContainText(OFZ.isin);
    await page.clock.resume();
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
