// 渲染 UX 稿：同一份 mockup.html 在 DSH 亮/暗两套 token 下各出一套 PNG。
// 用法：node docs/plugins/teamagents/ux/render.mjs（需仓库根目录的 playwright + chromium）
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const root = process.cwd();
const html = path.join(root, 'docs/plugins/teamagents/ux/mockup.html');
const outDir = path.join(root, 'docs/plugins/teamagents/ux');

const shots = [
  ['s1', '01-config-two-modes'],
  ['s2', '02-plain-team-form'],
  ['s3', '03-flow-editor'],
  ['s4', '04-flow-editor-validation'],
  ['s5', '05-room-status-bar'],
  ['s6', '06-status-states'],
  ['s7', '07-connect-nodes'],
  ['s8', '08-branch-edge'],
  ['s9', '09-bubble-markdown'],
];

const browser = await chromium.launch();

for (const theme of ['dark', 'light']) {
  const page = await browser.newPage({ viewport: { width: 1720, height: 1100 }, deviceScaleFactor: 2 });
  const url = pathToFileURL(html).href + (theme === 'dark' ? '#dark' : '');
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(300);

  for (const [id, base] of shots) {
    const el = page.locator(`#${id}`);
    const box = await el.boundingBox();
    if (!box) throw new Error(`missing #${id}`);
    const file = theme === 'dark' ? `${base}.png` : `${base}-light.png`;
    await el.screenshot({ path: path.join(outDir, file) });
    console.log(`${theme} ${file} ${Math.round(box.width)}x${Math.round(box.height)}`);
  }

  // 溢出检查：section 内元素不得越界
  const overflow = await page.evaluate(() => {
    const out = [];
    for (const sec of document.querySelectorAll('section.shot')) {
      const sb = sec.getBoundingClientRect();
      for (const el of sec.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.bottom > sb.bottom + 1 || r.right > sb.right + 1) {
          out.push(`${sec.id}:${el.className || el.tagName} +${Math.round(r.bottom - sb.bottom)}/+${Math.round(r.right - sb.right)}`);
        }
      }
    }
    return out.slice(0, 10);
  });
  console.log(`${theme} overflow:`, JSON.stringify(overflow));
  await page.close();
}

await browser.close();
