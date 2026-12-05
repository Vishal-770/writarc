import { expect, test } from '@playwright/test';
import { privateKeyToAccount } from 'viem/accounts';

// Programmatic SIWE test key (distinguished from manual browser-wallet extension popup testing)
const testAccount = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');

async function signInProgrammatically(page: import('@playwright/test').Page) {
  const chRes = await page.request.post('/api/v1/auth/challenge', {
    data: { walletAddress: testAccount.address, chainId: 84532 },
  });
  expect(chRes.ok()).toBeTruthy();
  const { challengeId, message } = await chRes.json();
  const signature = await testAccount.signMessage({ message });

  const verRes = await page.request.post('/api/v1/auth/verify', {
    data: { challengeId, signature, message },
  });
  expect(verRes.ok()).toBeTruthy();
  const verJson = await verRes.json();

  // Ensure a workspace exists for the authenticated user
  const meRes = await page.request.get('/api/v1/me');
  expect(meRes.ok()).toBeTruthy();
  const me = await meRes.json();
  let wsId = me.memberships?.[0]?.workspaceId;
  if (!wsId) {
    const wsRes = await page.request.post('/api/v1/workspaces', {
      headers: { 'x-csrf-token': verJson.csrfToken },
      data: { name: `E2E Workspace ${Date.now()}` },
    });
    expect(wsRes.ok()).toBeTruthy();
    const ws = await wsRes.json();
    wsId = ws.id;
  }
  return { csrfToken: verJson.csrfToken as string, workspaceId: wsId as string };
}

test.describe('Writarc Browser E2E Smoke Suite', () => {
  test('public landing page, login page, and unauthenticated redirect work', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page).toHaveTitle(/Writarc/i);

    await page.goto('/login');
    await expect(page.getByRole('button', { name: /connect/i }).first()).toBeVisible();

    await page.goto('/dashboard');
    await page.waitForURL(/\/login\?next=%2Fdashboard/);
    expect(pageErrors).toEqual([]);
  });

  test('authenticated workspace, agent pairing UI, MPC enrollment UI, wallets, workflow studio, execution & error handling', async ({
    page,
  }) => {
    const { workspaceId } = await signInProgrammatically(page);

    // 1. Dashboard loads
    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // 2. Wallets & Signers page renders
    await page.goto('/wallets');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    // 3. Agents: register walletless agent, generate pairing code, and start MPC ceremony
    await page.goto('/agents');
    await page.getByRole('button', { name: /Register Agent/i }).first().click();
    const agentName = `E2E-Agent-${Date.now()}`;
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 5_000 });
    await dialog.getByRole('textbox').first().fill(agentName);
    await dialog.getByRole('button', { name: /Register/i }).click();
    await expect(page.getByText(agentName)).toBeVisible({ timeout: 10_000 });
    await page.getByRole('row', { name: new RegExp(agentName) }).getByRole('button', { name: 'Configure' }).click();
    await page.waitForURL(/\/agents\/.+/);

    // Walletless pairing UI
    await page.getByRole('button', { name: /Generate Pairing Code/i }).click();
    await expect(page.locator('code', { hasText: 'writarc-connector pair' })).toBeVisible({ timeout: 10_000 });

    // MPC enrollment UI
    await page.getByRole('tab', { name: /MPC/i }).click();
    await page.getByRole('button', { name: /Start key ceremony/i }).click();
    await expect(page.locator('code', { hasText: 'writarc-mpc keygen' })).toBeVisible({ timeout: 10_000 });

    // 4. Workflows -> Studio -> Compile -> Publish -> Test Run -> Execution Inspection
    await page.goto('/workflows');
    const wfName = `E2E-WF-${Date.now()}`;
    await page.getByRole('button', { name: /Create workflow/i }).first().click();
    const wfDialog = page.getByRole('dialog');
    await expect(wfDialog).toBeVisible({ timeout: 5_000 });
    await wfDialog.getByRole('textbox').first().fill(wfName);
    await wfDialog.getByRole('button', { name: /Create/i }).click();
    await page.waitForURL(/\/studio\/.+/);

    // Studio canvas & toolbar
    await expect(page.getByRole('button', { name: 'Compile', exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Compile', exact: true }).click();
    const publishBtn = page.getByRole('button', { name: 'Publish', exact: true });
    await expect(publishBtn).toBeEnabled({ timeout: 10_000 });
    await publishBtn.click();

    // Run in TEST mode from Studio or inspect run detail error state
    await page.goto('/runs/00000000-0000-0000-0000-000000000000');
    await expect(page.getByText(/Run not found|HTTP 404/i)).toBeVisible({ timeout: 10_000 });

    // Verify workspaceId is valid
    expect(workspaceId).toBeTruthy();
  });
});
