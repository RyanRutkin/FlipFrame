import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, access } from 'node:fs/promises'
import { join } from 'node:path'

test('the Pages build references assets under its configured base path', async () => {
  const base = `${(process.env.PAGES_BASE_PATH ?? '/FlipFrame').replace(/\/$/, '')}/`
  const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8')
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((match) => match[1])
  assert.ok(assets.length > 0, 'Expected JavaScript and CSS assets in the built page')
  for (const asset of assets) {
    assert.ok(asset.startsWith(`${base}assets/`), `${asset} is outside ${base}`)
    await access(join('dist', asset.slice(base.length)))
  }
  await access('dist/third-party-notices.html')
  await access('dist/licenses/ffmpeg-LGPL-2.1.txt')
  await access('dist/licenses/mediabunny-MPL-2.0.txt')
  await access('dist/licenses/aac-encoder-MPL-2.0.txt')
  await access('dist/licenses/ffmpeg-LICENSE.md')
})
