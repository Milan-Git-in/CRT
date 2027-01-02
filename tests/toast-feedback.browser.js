// Run: playwright-cli run-code --filename=tests/toast-feedback.browser.js
// Open a local dev server first. API responses are mocked; no database writes.
async page => {
  const origin = new URL(page.url()).origin;
  const failures = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.unrouteAll();
  await page.route(`${origin}/**`, async route => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch();
    const headers = { ...response.headers() };
    // Browser-only override: production CSP blocks Next's dev bundler eval.
    delete headers['content-security-policy'];
    await route.fulfill({ response, headers });
  });
  let mode = 'error';
  let submissions = 0;
  await page.route(`${origin}/api/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/forgot-password') {
      submissions++;
      if (mode === 'network') return route.abort();
      return route.fulfill({
        status: mode === 'success' ? 200 : 503,
        contentType: 'application/json',
        body: JSON.stringify(mode === 'success' ? { ok: true, data: {} } : {
          ok: false, error: { code: 'DATABASE_UNAVAILABLE', message: 'Database unavailable. Please try again.' },
        }),
      });
    }
    return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: { message: 'Sign in required.' } }) });
  });
  const notifications = page.locator('[aria-label="Notifications"]');
  const submit = page.getByRole('button', { name: 'Send reset link' });
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  await page.goto(`${origin}/forgot-password`);
  await submit.click();
  await notifications.getByRole('alert').waitFor();
  check((await notifications.innerText()).includes('Validation error'), 'Required validation must use toast');
  check(submissions === 0, 'Invalid form must not submit');
  check(await page.getByLabel('User ID').evaluate(el => el === document.activeElement), 'Invalid input must receive focus');
  await notifications.getByRole('button', { name: 'Dismiss notification' }).click();
  await page.getByLabel('User ID').fill('toast-test');
  await submit.click();
  await notifications.getByText('Database unavailable. Please try again.').waitFor();
  check(await page.getByText('Database unavailable. Please try again.', { exact: true }).count() === 1, 'No duplicate inline API error');
  await submit.click();
  check(await notifications.getByRole('alert').count() === 1, 'Repeated failures must deduplicate');
  await notifications.getByRole('button', { name: 'Dismiss notification' }).click();
  await submit.click();
  await notifications.getByText('Database unavailable. Please try again.').waitFor();
  await notifications.getByRole('alert').waitFor({ state: 'hidden', timeout: 10000 });
  mode = 'network';
  await submit.click();
  await notifications.getByText('Could not reach the server.').waitFor();
  await notifications.getByRole('button', { name: 'Dismiss notification' }).click();
  mode = 'success';
  await submit.click();
  await notifications.getByRole('status').waitFor();
  check((await notifications.innerText()).includes('a reset link is on its way'), 'Success must use toast');
  check(await page.locator('main').getByText('a reset link is on its way', { exact: false }).count() === 0, 'No inline success banner');
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await page.waitForURL(`${origin}/login`);
  check(await notifications.count() === 1, 'Exactly one provider across routes');
  await page.setViewportSize({ width: 375, height: 812 });
  const box = await notifications.boundingBox();
  check(box && box.x >= 0 && box.x + box.width <= 375, 'Toast must fit mobile viewport');
  check(failures.length === 0, `Runtime errors: ${failures.join('; ')}`);
  console.log('PASS: validation, focus, API/database error, no inline duplicates, repeated failure, dismissal, timeout, network error, success, navigation, mobile viewport. Mocked API; no database writes.');
}
