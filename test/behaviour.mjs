// What a message and some keys can't express. Each check gets a page of its own, freshly loaded.
const CHIP = '@file:`a b.ts`'
const LONG = `a|${'bcd '.repeat(120)}z`
const LINES = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n')

const clipboard = t => t.page.evaluate(() => navigator.clipboard.readText())
const scrollTop = t => t.page.evaluate(() => document.querySelector('[data-slot="composer-rich-input"]').scrollTop)

/** Ask for a reload the way Hermes does on ^R; true if the page survived. */
async function reload(t) {
  await t.page.evaluate(() => {
    window.alive = true
    location.reload()
  })
  await t.page.waitForTimeout(400)

  return t.page.evaluate(() => window.alive === true)
}

export const behaviour = {
  'the label follows the mode': async t => {
    await t.start('one|')
    for (const [key, label] of [
      ['Escape', 'NORMAL'],
      ['v', 'VISUAL'],
      ['V', 'V-LINE'],
      ['Escape', 'NORMAL'],
      ['i', 'INSERT']
    ]) {
      await t.press([key])
      t.equal(await t.page.getByText(label, { exact: true }).count(), 1, label)
    }
  },
  'Enter sends from NORMAL and goes back to INSERT': async t => {
    await t.start('one|')
    await t.press(['Escape', 'Enter'])
    await t.page.waitForTimeout(300)
    t.equal(await t.page.evaluate(() => window.test.sent), ['one'])
    t.equal(await t.mode(), 'INSERT')
  },
  'Escape never stops a running turn': async t => {
    const stops = () => t.page.evaluate(() => window.test.stops)
    await t.start('draft|')
    await t.press(['Escape'])
    await t.press(['Escape'])
    t.equal(await stops(), 0)
    // Without the plugin's say, the same key does stop it.
    await t.page.evaluate(() => window.test.setBusy(false))
    await t.press(['Escape'])
    t.equal(await stops(), 1, 'the check can tell')
  },
  '^R in NORMAL redoes instead of reloading': async t => {
    await t.start('one t|wo three')
    await t.press(['Escape', ...'dwu'])
    t.equal(await reload(t), true)
    t.equal(await t.show(), 'one |three')
  },
  '^R in INSERT does nothing': async t => {
    await t.start('one|')
    t.equal(await reload(t), true)
    t.equal(await t.show(), 'one|')
  },
  '^R outside the composer still reloads': async t => {
    await t.page.evaluate(() => document.activeElement?.blur())
    t.equal(await reload(t), false)
  },
  'a click ends VISUAL': async t => {
    await t.start('one two|')
    await t.press(['Escape', 'v', 'b'])
    t.equal(await t.page.evaluate(() => getSelection().toString()), 'two')
    await t.page.click('[data-slot="composer-rich-input"]')
    t.equal(await t.mode(), 'NORMAL')
  },
  "Vim's register and the clipboard stay apart": async t => {
    await t.page.evaluate(() => navigator.clipboard.writeText('SYS'))
    await t.start('|one two')
    await t.press(['Escape', ...'yyywdw'])
    t.equal(await clipboard(t), 'SYS')
    await t.press(['P'])
    t.equal(await t.show(), 'one| two')
  },
  '^C and ^X take a VISUAL selection and end it': async t => {
    await t.start('|one two')
    await t.press(['Escape', 'v', 'e', 'Control+c'])
    t.equal([await clipboard(t), await t.mode(), await t.show()], ['one', 'NORMAL', '|one two'])
    await t.press(['w', 'v', 'e', 'Control+x'])
    t.equal([await clipboard(t), await t.mode(), await t.show()], ['two', 'NORMAL', 'one| '])
    await t.press(['u'])
    t.equal((await t.show()).replace('|', ''), 'one two')
  },
  '^X on V-LINE leaves an empty line': async t => {
    await t.start('a\nb|\nc')
    await t.press(['Escape', 'V', 'Control+x'])
    t.equal([await clipboard(t), await t.mode(), await t.show()], ['b', 'NORMAL', 'a\n|\nc'])
  },
  '^V replaces a VISUAL selection': async t => {
    await t.page.evaluate(() => navigator.clipboard.writeText('SYS'))
    await t.start('|ab')
    await t.press(['Escape', 'v', 'Control+v'])
    t.equal([await t.mode(), (await t.show()).replace('|', '')], ['NORMAL', 'SYSb'])
  },
  'j moves by drawn lines': async t => {
    await t.start(LONG)
    await t.press(['Escape', 'j'])
    const at = (await t.show()).indexOf('|')
    t.equal(at > 20 && at < LONG.length - 20, true, `caret at ${at}`)
  },
  'a long message scrolls with the caret': async t => {
    await t.start(`${LINES}|`)
    await t.press(['Escape', 'g', 'g'])
    t.equal((await scrollTop(t)) < 20, true, 'gg')
    await t.press(['G'])
    t.equal((await scrollTop(t)) > 500, true, 'G')
  },
  'a pasted chip is still a chip': async t => {
    await t.start(`x\n|see ${CHIP}`)
    await t.press(['Escape', ...'ddp'])
    t.equal(await t.show(), `x\n|see ${CHIP}`)
    t.equal(await t.page.locator('[data-slot="composer-rich-input"] [data-ref-text]').count(), 1)
  },
  'gU leaves a chip alone': async t => {
    await t.start(`|ab ${CHIP} cd`)
    await t.press(['Escape', ...'gUU'])
    t.equal(await t.show(), `|AB ${CHIP} CD`)
  },
  'unloading leaves nothing behind': async t => {
    await t.start('one|')
    await t.press(['Escape'])
    await t.page.evaluate(() => window.test.dispose())
    t.equal(await t.mode(), undefined)
  }
}
