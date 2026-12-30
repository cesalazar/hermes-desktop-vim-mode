// Everything the tests borrow from the installed Hermes, so that this repo needs no dependencies of its own.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

export const root = path.resolve(import.meta.dirname, '..')
export const hermes = process.env.HERMES_REPO ?? path.join(os.homedir(), '.hermes/hermes-agent')
export const app = path.join(hermes, 'apps/desktop')

if (!fs.existsSync(path.join(app, 'node_modules'))) {
  console.error(`No Hermes desktop source with its node_modules at ${app}. Set HERMES_REPO to the hermes-agent folder.`)
  process.exit(2)
}

export const { chromium } = createRequire(path.join(app, 'package.json'))('@playwright/test')

/** Playwright's own browser, else the newest one it left in its cache, else the system's Chromium. */
export function browserPath() {
  const cache = path.join(os.homedir(), '.cache/ms-playwright')
  const cached = fs.existsSync(cache)
    ? fs
        .globSync('chromium_headless_shell-*/*/{chrome-headless-shell,headless_shell}', { cwd: cache })
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        .map(file => path.join(cache, file))
    : []
  const found = [chromium.executablePath(), ...cached, '/usr/bin/chromium'].find(file => fs.existsSync(file))

  if (!found) throw new Error('No Chromium found. Install one, or run `playwright install chromium`.')

  return found
}
