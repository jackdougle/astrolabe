// Each installed agent, asked for real: prints the models the sidebar offers for it. Sends no prompt.
export default async function ({ page }) {
  await page.keyboard.press('Meta+r'); await page.waitForTimeout(500);
  for (const p of ['claude', 'codex', 'antigravity', 'cursor']) {
    const s = await page.evaluate((id) => window.astrolabe?.agent?.check(id) ?? null, p).catch((e) => String(e));
    console.log(p, JSON.stringify(s?.models?.map((m) => `${m.id}${m.fast ? '+fast' : ''}`) ?? s)?.slice(0, 900));
  }
}
