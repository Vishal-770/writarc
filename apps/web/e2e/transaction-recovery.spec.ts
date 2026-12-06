import { expect, test } from '@playwright/test';

test('funding confirmation survives a timeout and reload without sending another transfer', async ({ page }) => {
  const hash = '0x' + 'ab'.repeat(32);
  const account = '0x' + '12'.repeat(20);
  const mutations: string[] = [];
  let checks = 0;
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/api/v1'.length);
    if (route.request().method() === 'POST') mutations.push(path);
    if (path === '/me') return route.fulfill({ json: {
      user: { walletAddress: account }, memberships: [{ workspaceId: 'demo', workspaceName: 'Demo', role: 'OWNER' }],
    } });
    if (path === '/deployments/demo') return route.fulfill({ json: {
      deployment: { id: 'demo', account: { address: account, owner: account }, vaultAddress: account,
        policyHash: hash, state: 'ACTIVE', chainId: 84532 },
    } });
    if (path.endsWith('/fund/reconcile')) {
      expect(route.request().postDataJSON()).toEqual({ txHash: hash });
      checks++;
      return checks === 1
        ? route.fulfill({ status: 503, json: { error: { message: 'RPC timed out\ncalldata: private test fixture' } } })
        : route.fulfill({ json: {} });
    }
    return route.fulfill({ json: { tokenBalance: checks === 2 ? '1000' : '0', revoked: false } });
  });
  await page.goto('/login');
  await page.evaluate(value => localStorage.setItem('deployment:demo:fund', value), hash);
  await page.goto('/deployments/demo');
  const check = page.getByRole('button', { name: 'Check transaction confirmation' });
  await expect(page.locator(`a[href="https://sepolia.basescan.org/tx/${hash}"]`)).toBeVisible();
  await check.click();
  await expect(page.getByText(/Network confirmation is unavailable/)).toBeVisible();
  await expect(page.getByText(/private test fixture/)).toHaveCount(0);
  await page.reload();
  await check.click();
  await expect(check).toHaveCount(0);
  await expect(page.getByText('1000', { exact: true })).toBeVisible();
  expect(mutations).toEqual(['/deployments/demo/fund/reconcile', '/deployments/demo/fund/reconcile']);
});
