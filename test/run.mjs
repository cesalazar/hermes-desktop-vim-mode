// `pnpm test`, or `pnpm test dw` for the tests with "dw" in their name.
import os from 'node:os'
import { isDeepStrictEqual } from 'node:util'

import { behaviour } from './behaviour.mjs'
import { cases } from './cases.mjs'
import { browserPath, chromium } from './hermes.mjs'
import { serve } from './server.mjs'

const filter = process.argv[2] ?? ''
const tests = [
  // First, as each takes longest.
  ...Object.entries(behaviour).map(([name, check]) => ({ name, check })),
  ...cases.map(([name, message, keys, result]) => ({ name, message, keys, result }))
].filter(({ name }) => name.includes(filter))

if (!tests.length) {
  console.error(`No test has "${filter}" in its name.`)
  process.exit(2)
}

const server = await serve()
const failures = []
let done = 0

async function open(browser, query = '') {
  const page = await browser.newPage({ permissions: ['clipboard-read', 'clipboard-write'] })
  page.on('pageerror', error => failures.push(`page error: ${error.message}`))
  await page.goto(server.url + query, { waitUntil: 'commit', timeout: 10_000 })
  await page.waitForSelector('[data-slot="composer-rich-input"]', { timeout: 40_000 })

  // The composer saves its draft a frame after an edit, then checks for completions in a timer.
  const settle = () =>
    page.evaluate(
      () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve))))
    )

  const t = {
    page,
    mode: () => page.evaluate(() => window.test.mode()),
    show: () => page.evaluate(() => window.test.show()),
    equal(got, want, note = 'result') {
      if (!isDeepStrictEqual(got, want)) {
        throw new Error(`${note}: want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`)
      }
    },
    async press(keys) {
      for (const key of keys) await page.keyboard.press(key === ' ' ? 'Space' : key)
      await settle()
    },
    async start(message) {
      if ((await t.mode()).startsWith('V')) await t.press(['Escape'])
      if ((await t.mode()) === 'NORMAL') await t.press(['i'])
      await page.evaluate(text => window.test.start(text), message)
      await settle()
    }
  }

  await settle()

  return t
}

async function work(browser) {
  let shared

  for (let test; (test = tests.shift()); done++) {
    try {
      if (test.check) {
        const t = await open(browser, test.name.includes('running turn') ? '?busy' : '')
        try {
          await test.check(t)
        } finally {
          await t.page.close()
        }
        continue
      }

      shared ??= await open(browser)
      await shared.start(test.message)
      await shared.press(['Escape'])
      await shared.press([...test.keys])
      const got = await shared.show()
      if (got !== test.result) {
        const { message, keys, result } = test
        failures.push(`${test.name}: ${JSON.stringify({ message, keys, want: result, got })}`)
      }
    } catch (error) {
      failures.push(`${test.name}: ${error.message}`)
      await shared?.page.close()
      shared = undefined
    }
  }
}

const executablePath = browserPath()
const browsers = []

try {
  // One page first: it makes the server build everything the others then share.
  const first = await chromium.launch({ executablePath })
  browsers.push(first)
  await (await open(first)).page.close()

  // Half the cores, to leave the computer usable. A browser each, as only one page in a browser has focus.
  const workers = Math.min(tests.length, 12, Math.max(1, Math.floor(os.availableParallelism() / 2)))
  while (browsers.length < workers) browsers.push(await chromium.launch({ executablePath }))
  await Promise.all(browsers.map(work))
} finally {
  await Promise.all(browsers.map(browser => browser.close()))
  await server.close()
}

for (const failure of failures) console.error(`FAIL ${failure}`)
console.log(`${done} tests, ${failures.length} failures`)
process.exit(failures.length ? 1 : 0)
