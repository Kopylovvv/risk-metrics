import { test, expect } from '@playwright/test';

test.describe('Основной пользовательский сценарий (E2E)', () => {
  test('Ошибочный ISIN отменяет отображение старого ответа справочника', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#trade-form')).toBeVisible();
    let releaseLookup!: () => void;
    const lookupGate = new Promise<void>((resolve) => { releaseLookup = resolve; });
    await page.route('**/api/v1/instruments/RU000A1038V6', async (route) => {
      await lookupGate;
      await route.continue();
    }, { times: 1 });
    const requested = page.waitForRequest('**/api/v1/instruments/RU000A1038V6');
    await page.locator('#isin-input').fill('RU000A1038V6');
    await page.locator('#isin-input').blur();
    await requested;
    await page.locator('#isin-input').fill('BAD');
    await page.locator('#isin-input').blur();
    const responded = page.waitForResponse('**/api/v1/instruments/RU000A1038V6');
    releaseLookup();
    await responded;
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('ДЕМО ОФЗ, фиксированный купон', { exact: true })).not.toBeVisible();
  });

  test('Полный цикл: добавление, правка, удаление, расчёт, partial без итога, устаревание и перезагрузка', async ({ page }) => {
    // 1. Открытие страницы: чистая сессия и пустой портфель
    await page.goto('/');
    await expect(page.locator('#trade-form')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#empty-trades')).toContainText('Добавьте первую облигацию');
    await expect(page.locator('#calculate-btn')).toBeDisabled();

    // 2. Добавление первой сделки: ОФЗ 26238 (+100 шт, лонг)
    await page.locator('#isin-input').fill('RU000A1038V6');
    await page.locator('#isin-input').blur();
    await page.locator('#quantity-input').fill('100');
    await page.locator('#add-trade-btn').click();

    await expect(page.locator('#trade-list')).toContainText('RU000A1038V6');
    await expect(page.locator('#trade-list')).toContainText('100');
    await expect(page.getByText(/1 бумага · минус означает/)).toBeVisible();

    // 3. Добавление второй сделки: ГазКЗ-34Д (-20 шт, шорт)
    await page.locator('#isin-input').fill('RU000A105A95');
    await page.locator('#isin-input').blur();
    await page.locator('#quantity-input').fill('-20');
    await page.locator('#add-trade-btn').click();

    await expect(page.locator('#trade-list')).toContainText('RU000A105A95');
    await expect(page.getByText(/2 бумаги · минус означает/)).toBeVisible();

    // 4. Редактирование первой сделки: 100 -> 150
    const editBtn = page.locator('#trade-list button[title="Редактировать"]').first();
    await editBtn.click();
    const editInput = page.locator('#trade-list input[type="number"]');
    await expect(editInput).toBeVisible();
    await editInput.fill('150');
    const saveBtn = page.locator('#trade-list button[title="Сохранить"]');
    await saveBtn.click();
    await expect(page.locator('#trade-list')).toContainText('150');

    // 5. Удаление второй сделки (ГазКЗ-34Д)
    const removeBtn = page.locator('#trade-list button[title="Удалить сделку"]').last();
    await removeBtn.click();
    await expect(page.locator('#trade-list')).not.toContainText('RU000A105A95');
    await expect(page.getByText(/1 бумага · минус означает/)).toBeVisible();

    // Hold the real calculation request to verify pending UI without a timing race.
    let releaseCalculation!: () => void;
    const calculationGate = new Promise<void>((resolve) => { releaseCalculation = resolve; });
    await page.route('**/api/v1/workspaces/*/calculations', async (route) => {
      await calculationGate;
      await route.continue();
    }, { times: 1 });

    // 6. Запуск расчёта (полный расчёт success)
    await expect(page.locator('#calculate-btn')).toBeEnabled();
    await page.locator('#calculate-btn').click();

    await expect(page.locator('#calculate-btn')).toBeDisabled();
    await expect(page.locator('#isin-input')).toBeDisabled();
    await expect(page.locator('#quantity-input')).toBeDisabled();
    await expect(page.locator('#add-trade-btn')).toBeDisabled();
    await expect(page.locator('#trade-list button[title="Редактировать"]').first()).toBeDisabled();
    releaseCalculation();

    // Проверяем успешный результат
    await expect(page.getByText('актуален', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#total-dv01')).toBeVisible();
    await expect(page.locator('#test-data-notice')).toBeVisible();
    await expect(page.locator('#trade-list')).toContainText('RU000A1038V6');
    await expect(page.locator('#trade-list')).toContainText('150');
    await expect(page.getByText('Что если ставки сдвинутся')).toBeVisible();

    // 7. Проверка устаревания (isStale) при изменении состава портфеля
    await page.locator('#isin-input').fill('RU000A105A95');
    await page.locator('#quantity-input').fill('50');
    await page.locator('#add-trade-btn').click();
    await expect(page.getByText(/2 бумаги · минус означает/)).toBeVisible();

    await expect(page.locator('#stale-badge')).toHaveText('устарел');
    await expect(page.locator('#portfolio-stale-warning')).toBeVisible();
    await expect(page.locator('#portfolio-stale-warning')).toContainText('Набор изменён после расчёта');

    // 8. Проверка partial без общего итога (сделка без дюрации RU000A0JX0J2)
    await page.locator('#isin-input').fill('RU000A0JX0J2');
    await page.locator('#quantity-input').fill('10');
    await page.locator('#add-trade-btn').click();
    await expect(page.getByText(/3 бумаги · минус означает/)).toBeVisible();

    await page.locator('#calculate-btn').click();

    await expect(page.getByText('частичный', { exact: true }).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#total-dv01')).not.toBeVisible();
    await expect(page.getByText('Итог не рассчитан', { exact: true })).toBeVisible();
    const failedRow = page.getByRole('row').filter({ hasText: 'RU000A0JX0J2' });
    const missingRiskInputs = 'нет данных: Для расчёта DV01 не хватает модифицированной дюрации и выпуклости.';
    await expect(failedRow.getByText(missingRiskInputs, { exact: true })).toBeVisible();

    // 9. Восстановление состояния после перезагрузки страницы (F5)
    await page.reload();
    await expect(page.locator('#trade-list')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/3 бумаги · минус означает/)).toBeVisible();
    await expect(page.locator('#trade-list')).toContainText('RU000A1038V6');
    await expect(page.locator('#trade-list')).toContainText('RU000A105A95');
    await expect(page.locator('#trade-list')).toContainText('RU000A0JX0J2');

    await expect(page.getByText('частичный', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Итог не рассчитан', { exact: true })).toBeVisible();
    await expect(failedRow.getByText(missingRiskInputs, { exact: true })).toBeVisible();
  });
});
