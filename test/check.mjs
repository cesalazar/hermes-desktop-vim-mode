// Lint and formatting, with the tools and settings Hermes uses.
import { spawnSync } from 'node:child_process'
import path from 'node:path'

import { hermes, root } from './hermes.mjs'

const files = ['plugin.js', 'test']
const run = (tool, ...args) =>
  spawnSync(path.join(hermes, 'node_modules/.bin', tool), args, { cwd: root, stdio: 'inherit' }).status

const failed = [
  run('oxlint', '--deny-warnings', ...files),
  run('oxfmt', process.argv.includes('--fix') ? '--write' : '--check', ...files)
].some(status => status !== 0)

process.exit(failed ? 1 : 0)
