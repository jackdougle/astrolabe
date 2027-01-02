// The same live draft and earlier message should take their colours from the theme.
import assert from 'node:assert/strict';
export const settings = { theme: 'github-light-hc', autoUpdate: false };
export default async function ({ page }) {
  await page.keyboard.press('Control+Meta+i');
  const box = page.locator('.agent-input');
  await box.waitFor({ timeout: 6000 });
  await page.evaluate(() => window.__chat.setState({ messages: [{ id: 'u', role: 'user', provider: 'claude', text: 'Earlier' }] }));
  await box.fill('Unsent draft');
  await page.waitForSelector('.agent-msg.is-user');
  const colours = async (theme) => {
    await page.evaluate((theme) => window.__store.getState().updateSettings({ theme }), theme);
    await page.waitForTimeout(350);
    return page.evaluate(() => {
      const style = (selector) => getComputedStyle(document.querySelector(selector));
      return {
        field: style('.agent-field').backgroundColor, message: style('.agent-msg.is-user').backgroundColor,
        text: style('.agent-input').color, caret: document.querySelector('.agent-field > .rich-caret') ? style('.agent-field > .rich-caret').backgroundColor : style('.agent-input').caretColor,
        focus: style('.agent-field').borderColor,
      };
    });
  };
  const a = await colours('github-light-hc'), b = await colours('pure-white'), c = await colours('antares');
  for (const k of ['field', 'message', 'text', 'focus', 'caret']) {
    assert.notEqual(a[k], b[k], k + ' changes between light themes');
    assert.notEqual(b[k], c[k], k + ' changes on going dark');
  }
  assert.equal(await box.innerText(), 'Unsent draft');
  console.log('PASS live text boxes');
}
