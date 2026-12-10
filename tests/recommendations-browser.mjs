import assert from 'node:assert/strict';
import test from 'node:test';
import { launchBrowser, waitFor } from './browser-harness.mjs';

test('S19 manual Collab updates a locked Jazz board and survives reload', async () => {
  const session = await launchBrowser();
  const evaluate = expression => session.cdp.evaluate(expression);
  const toggle = key => evaluate(`document.querySelector('#collabChoices input[value="DA_${key}19"]').click()`);
  async function checkBoard(count, nonUnique, total) {
    await waitFor(() => evaluate(`(() => {
      const row = document.querySelector('#recRows article');
      if (!row || document.querySelector('#recStatus').textContent.includes('正在')) return false;
      const collab = row.querySelector('[title^="Collab ·"]');
      const values = [...row.querySelectorAll('.score b')].map(el => Number(el.textContent));
      return (collab?.textContent || '') === '${count ? '合奏 ' + count : ''}'
        && values[0] === ${nonUnique} && values[1] === ${total};
    })()`));
  }
  try {
    await session.cdp.call('Page.navigate', { url: `http://127.0.0.1:${session.appPort}/traits/?set=19` });
    await waitFor(() => evaluate("!document.getElementById('recPanel').hidden"));
    await evaluate(`(() => {
      document.querySelector('[data-mode="jazz"]').click();
      const size = document.querySelector('#recSize');
      size.value = '5';
      size.dispatchEvent(new Event('change'));
      for (const key of ['Lucian', 'Bard', 'Galio', 'Kayn', 'Sona']) {
        document.querySelector('#pool .u[data-key="DA_' + key + '19"]').click();
      }
      const tier = document.querySelector('#jazzTier');
      tier.value = '3';
      tier.dispatchEvent(new Event('change'));
      document.querySelector('#manualCollab summary').click();
    })()`);
    await toggle('Lucian');
    await checkBoard(0, 1, 3);
    await toggle('Bard');
    await checkBoard(3, 2, 4);
    for (const name of ['Galio', 'Kayn', 'Sona']) await toggle(name);
    await checkBoard(5, 2, 4);
    await session.cdp.call('Page.reload');
    await checkBoard(5, 2, 4);
    assert.equal(await evaluate("document.querySelectorAll('#pool .u.req').length"), 5);
    await toggle('Lucian');
    await toggle('Bard');
    await toggle('Kayn');
    await checkBoard(0, 1, 3);
  } finally {
    await session.cleanup();
  }
});
