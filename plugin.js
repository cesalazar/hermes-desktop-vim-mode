// Vim keys for the chat composer, starting in INSERT.
// Everyday Vim, with counts. Left out on purpose: macros, search, named registers and ex commands.
// Operators: d c y > < gu gU. Text objects: i and a with w W p " ' ` ( [ { < b B.
// Beyond Vim: ]p and [p always paste whole lines. The system clipboard is left to ^C, ^X and ^V.
// ^R in the composer no longer reloads Hermes; ^Shift+R still does.
// Escape never stops a running turn; the Stop button still does.
import { COMPOSER_AREAS, host } from '@hermes/plugin-sdk'
import { jsx } from 'react/jsx-runtime'

const INPUT = '[data-slot="composer-rich-input"]'
const COMPOSER = '[data-slot="composer-root"]'
const REPLY_BAR = '[data-slot="composer-reply-bar"]'
const COMPLETION = '[data-slot="composer-completion-drawer"] [data-highlighted]'
const RECORDING = '[data-slot="portal-dictation-strip"][data-status="recording"]'

// ---------------------------------------------------------------- Text model

const CHIP = '\uFFFC'
const WORDS = /[\p{L}\p{M}\p{N}_]+|\uFFFC|[^\s\p{L}\p{M}\p{N}_\uFFFC]+/gu

const words = (text, big) =>
  [...text.matchAll(big ? /\S+/g : WORDS)].map(m => ({ start: m.index, end: m.index + m[0].length }))
// Guarded because lastIndexOf reads a negative position as 0.
const lineStart = (text, at) => (at > 0 ? text.lastIndexOf('\n', at - 1) + 1 : 0)
const lineEnd = (text, at) => (text.indexOf('\n', at) + 1 || text.length + 1) - 1
/** The start of the line `count` lines below (or above, when negative), stopping at the last (or first). */
function lineBy(text, at, count) {
  for (; count > 0 && lineEnd(text, at) < text.length; count--) at = lineEnd(text, at) + 1
  for (; count < 0 && lineStart(text, at) > 0; count++) at = lineStart(text, at) - 1

  return lineStart(text, at)
}

const firstNonBlank = (text, at) =>
  lineStart(text, at) + text.slice(lineStart(text, at), lineEnd(text, at)).search(/\S|$/)

const next = (text, at) => at + (text.codePointAt(at) > 0xffff ? 2 : 1)
const previous = (text, at) => at - (at > 1 && text.codePointAt(at - 2) > 0xffff ? 2 : 1)

/** The editor as one string, a chip or line break being one character, with the DOM point before each. */
function read(editor) {
  const points = []
  let text = ''

  const walk = parent => {
    parent.childNodes.forEach((node, index) => {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.data
        for (let i = 0; i < node.length; i++) points.push([node, i])
      } else if (node.dataset?.refText || node.nodeName === 'BR') {
        text += node.nodeName === 'BR' ? '\n' : CHIP
        points.push([parent, index])
      } else {
        walk(node)
      }
    })
  }

  walk(editor)

  // Browsers don't draw a final line break, so it is not a line.
  return { points, text: text.replace(/\n$/, '') }
}

function pointAt(editor, { points }, at) {
  const [node, offset] = points[at] ?? [editor, editor.childNodes.length]
  const before = points[at - 1]

  return node.nodeType !== Node.TEXT_NODE && before?.[0].nodeType === Node.TEXT_NODE
    ? [before[0], before[1] + 1]
    : [node, offset]
}

function caretIn(editor, { points, text }) {
  const selection = getSelection()

  if (!selection.rangeCount || !editor.contains(selection.focusNode)) return text.length

  const caret = document.createRange()
  caret.setStart(selection.focusNode, selection.focusOffset)
  const at = points.findIndex(([node, offset]) => caret.comparePoint(node, offset) >= 0)

  return at < 0 ? text.length : Math.min(at, text.length)
}

function placeCaret(editor, at) {
  getSelection().collapse(...pointAt(editor, read(editor), at))

  const caret = getSelection().getRangeAt(0).getClientRects()[0]
  const box = editor.getBoundingClientRect()

  if (caret?.top < box.top) editor.scrollTop -= box.top - caret.top
  if (caret?.bottom > box.bottom) editor.scrollTop += caret.bottom - box.bottom
}

// --------------------------------------------------------------------- Edits

let register = null

function rangeOf(editor, start, end) {
  const model = read(editor)
  const range = document.createRange()
  range.setStart(...pointAt(editor, model, start))
  range.setEnd(...pointAt(editor, model, end))

  return range
}

function edit(editor, change) {
  // The composer banks an undo step on `cut` and saves the draft on `input`.
  editor.dispatchEvent(new ClipboardEvent('cut', { bubbles: true }))
  change()
  editor.dispatchEvent(new InputEvent('input', { bubbles: true }))
}

function yank(editor, start, end, linewise = false) {
  register = { content: rangeOf(editor, start, end).cloneContents(), linewise }
}

// The helpers from here to `remove` belong inside an `edit`.

function cutOut(editor, start, end) {
  const opensLine = read(editor).text[start - 1] === '\n'

  rangeOf(editor, start, end).deleteContents()
  // A last line left empty needs a second break, or it isn't drawn and typing joins the line above.
  if (opensLine && read(editor).points.length === start) editor.append(document.createElement('br'))
}

function insert(editor, at, content) {
  const { text } = read(editor)
  const { length } = read(content).points
  const onEmptyLastLine = at === text.length && at === lineStart(text, at)

  rangeOf(editor, at, at).insertNode(content)

  // The break that kept an empty last line open is no longer needed.
  if (length && onEmptyLastLine && read(editor).points.length > at + length) {
    rangeOf(editor, at + length, at + length + 1).deleteContents()
  }

  return length
}

function openLine(editor, at) {
  placeCaret(editor, at)
  document.execCommand('insertLineBreak')
}

function remove(editor, start, end) {
  if (start < end) edit(editor, () => cutOut(editor, start, end))
}

/** Rewrite the text between two points, leaving chips alone. */
function transform(editor, start, end, change) {
  if (start >= end) return

  edit(editor, () => {
    const range = rangeOf(editor, start, end)
    const content = range.extractContents()
    const nodes = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)

    while (nodes.nextNode()) {
      const node = nodes.currentNode
      if (!node.parentElement?.closest('[data-ref-text]')) node.data = change(node.data)
    }

    range.insertNode(content)
  })
}

const INDENT = '  '

function indent(editor, operator, text, start, end, times) {
  edit(editor, () => {
    // From the bottom up, so that the positions still to come stay right.
    for (let at = lineStart(text, end); ; at = lineBy(text, at, -1)) {
      const line = text.slice(at, lineEnd(text, at))

      if (operator === '>' && line) insert(editor, at, document.createTextNode(INDENT.repeat(times)))
      if (operator === '<')
        cutOut(editor, at, at + line.match(new RegExp(`^(\\t| {1,${INDENT.length}}){0,${times}}`))[0].length)
      if (at <= start) break
    }
  })
  settle(editor, firstNonBlank(read(editor).text, start))
}

function join(editor, at, lines) {
  edit(editor, () => {
    for (let i = 1; i < Math.max(2, lines); i++) {
      const { text } = read(editor)
      const end = lineEnd(text, at)
      if (end === text.length) break

      const from = firstNonBlank(text, end + 1)
      const bare =
        from === lineEnd(text, from) || text[from] === ')' || end === lineStart(text, end) || /\s/.test(text[end - 1])

      cutOut(editor, end, from)
      if (!bare) insert(editor, end, document.createTextNode(' '))
      at = end
    }
  })
  settle(editor, at)
}

function put(editor, text, at, count, { before, linewise = register?.linewise }) {
  if (!register) return

  const content = document.createDocumentFragment()
  for (let i = 0; i < count; i++) {
    if (i && linewise) content.append(document.createElement('br'))
    content.append(register.content.cloneNode(true))
  }

  edit(editor, () => {
    if (linewise) {
      const line = before ? lineStart(text, at) : lineEnd(text, at)
      const start = before ? line : line + 1
      openLine(editor, line)
      insert(editor, start, content)
      placeCaret(editor, start)
    } else {
      const start = !before && at < lineEnd(text, at) ? next(text, at) : at
      const length = insert(editor, start, content)
      placeCaret(editor, Math.max(start, start + length - 1))
    }
  })
}

// ------------------------------------------------------------------- Motions

/** Where f, t, F or T lands on the current line, or undefined when the character isn't there. */
function find(kind, char, text, at) {
  const forward = kind === 'f' || kind === 't'
  const from = lineStart(text, at)
  const index = forward
    ? text.slice(0, lineEnd(text, at)).indexOf(char, next(text, at))
    : from + text.slice(from, at).lastIndexOf(char)

  if (index < from) return undefined
  if (kind === 't') return previous(text, index)

  return kind === 'T' ? next(text, index) : index
}

/** The nearest empty line past the current paragraph, or the text's start or end. */
function paragraph(text, at, step) {
  const edge = step > 0 ? text.length : 0
  const empty = i => lineStart(text, i) === lineEnd(text, i)

  while (at !== edge && empty(at)) at += step
  while (at !== edge && !empty(at)) at += step

  return at
}

const PAIRS = '()[]{}<>'

/** The bracket that matches the one at `at`, or undefined. */
function partner(text, at) {
  const index = PAIRS.indexOf(text[at])
  const step = index % 2 ? -1 : 1

  for (let i = at, depth = 0; i >= 0 && i < text.length; i += step) {
    if (text[i] === text[at]) depth++
    if (text[i] === PAIRS[index ^ 1] && --depth === 0) return i
  }
}

function matchBracket(text, at) {
  const offset = text.slice(at, lineEnd(text, at)).search(/[()[\]{}]/)

  return offset < 0 ? undefined : partner(text, at + offset)
}

function motion(key, text, at) {
  const [, kind, char] = key.match(/^([ftFT])(.)$/u) ?? []
  if (kind) return find(kind, char, text, at)

  switch (key) {
    case 'h':
    case 'Backspace':
      return at > lineStart(text, at) ? previous(text, at) : at
    case 'l':
    case ' ':
      return at < lineEnd(text, at) ? next(text, at) : at
    case 'w':
    case 'W':
      return words(text, key === 'W').find(word => word.start > at)?.start ?? text.length
    case 'b':
    case 'B':
      return words(text, key === 'B').findLast(word => word.start < at)?.start ?? 0
    case 'e':
    case 'E': {
      const word = words(text, key === 'E').find(({ end }) => previous(text, end) > at)
      return word ? previous(text, word.end) : Math.max(at, previous(text, text.length))
    }
    case 'ge':
    case 'gE': {
      const word = words(text, key === 'gE').findLast(({ end }) => previous(text, end) < at)
      return word ? previous(text, word.end) : 0
    }
    case '%':
      return matchBracket(text, at)
    case '^':
      return firstNonBlank(text, at)
    case '{':
      return paragraph(text, at, -1)
    case '}':
      return paragraph(text, at, 1)
    case '0':
      return lineStart(text, at)
    case '$':
      return lineEnd(text, at)
  }
}

let lastFind

/** Turn ; and , into the f, t, F or T that they repeat. */
function resolveFind(parsed, text, at) {
  const { command, count } = parsed

  if (/^[ftFT].$/u.test(command)) lastFind = command
  if ((command !== ';' && command !== ',') || !lastFind) return parsed

  const kind = lastFind[0]
  const turned = kind === kind.toLowerCase() ? kind.toUpperCase() : kind.toLowerCase()
  const found = (command === ';' ? kind : turned) + lastFind.slice(1)
  // t and T already stand beside a match, so on to the one after it.
  const stuck = /^t/i.test(found) && motion(found, text, at) === at

  return { ...parsed, command: found, count: stuck ? (count ?? 1) + 1 : count }
}

/** `motion` repeated, or undefined when f, t, F or T runs out of matches. */
function motions(key, text, at, count) {
  // t and T stop beside a match, so repeating them goes by the matches themselves.
  if (count > 1 && /^[tT]./.test(key)) {
    const match = motions((key[0] === 't' ? 'f' : 'F') + key.slice(1), text, at, count - 1)
    return match === undefined ? undefined : motion(key, text, match)
  }

  if (key === '%') return motion(key, text, at)

  for (let i = 0; i < count; i++) {
    const to = motion(key, text, at)
    if (to === at || to === undefined) return to
    at = to
  }

  return at
}

function innerWord(text, at, big) {
  const word = words(text, big).find(({ start, end }) => start <= at && at < end)
  if (word) return [word.start, word.end]

  const from = lineStart(text, at)
  const line = text.slice(from, lineEnd(text, at))

  return [
    from + line.slice(0, at - from).trimEnd().length,
    lineEnd(text, at) - line.slice(at - from).trimStart().length
  ]
}

function aroundWord(text, at, big) {
  const [start, end] = innerWord(text, at, big)

  // On a space: the spaces and the word after them.
  if (!text.slice(start, end).trim()) return [start, end < lineEnd(text, at) ? innerWord(text, end, big)[1] : end]

  return withSpace(text, start, end)
}

/** Take the spaces after [start, end), or those before it when there are none. */
function withSpace(text, start, end) {
  const after = text.slice(end, lineEnd(text, end)).match(/^\s*/)[0].length
  const before = text.slice(lineStart(text, start), start).match(/\s*$/)[0].length

  return after ? [start, end + after] : [start - before, end]
}

function paragraphObject(around, text, at) {
  const blank = i => !text.slice(lineStart(text, i), lineEnd(text, i)).trim()
  const up = (from, kind) => {
    while (from > 0 && blank(from - 1) === kind) from = lineStart(text, from - 1)
    return from
  }
  const down = (to, kind) => {
    while (to < text.length && blank(to + 1) === kind) to = lineEnd(text, to + 1)
    return to
  }

  const kind = blank(at)
  const start = up(lineStart(text, at), kind)
  const end = down(lineEnd(text, at), kind)

  if (!around) return [start, end, true]

  return end < text.length ? [start, down(end, !kind), true] : [up(start, !kind), end, true]
}

function quoteObject(around, quote, text, at) {
  const from = lineStart(text, at)
  const line = text.slice(from, lineEnd(text, at))
  const quotes = [...line.matchAll(/\\.|["'`]/g)].filter(m => m[0] === quote).map(m => from + m.index)

  for (let i = 0; i + 1 < quotes.length; i += 2) {
    if (quotes[i + 1] >= at) {
      return around ? withSpace(text, quotes[i], quotes[i + 1] + 1) : [quotes[i] + 1, quotes[i + 1]]
    }
  }

  return null
}

function bracketObject(around, open, text, at, count) {
  const close = PAIRS[PAIRS.indexOf(open) + 1]
  let start = at

  for (let depth = 0; start >= 0; start--) {
    if (text[start] === close && start !== at) depth++
    else if (text[start] === open && depth-- === 0) {
      if (--count === 0) break
      depth = 0
    }
  }

  const end = start < 0 ? undefined : partner(text, start)

  if (end === undefined) return null
  if (around) return [start, end + 1]

  // A block over several lines: the lines between the ones that hold its brackets.
  const last = lineStart(text, end)
  if (text[start + 1] === '\n' && last > start + 2 && !text.slice(last, end).trim()) return [start + 2, last - 1, true]

  return [start + 1, end]
}

/** The [start, end, linewise] of a text object such as iw or a(, or null. */
function textObject(key, text, at, count) {
  const around = key[0] === 'a'
  const name = { b: '(', ')': '(', B: '{', '}': '{', ']': '[', '>': '<' }[key[1]] ?? key[1]

  if (name === 'p') return paragraphObject(around, text, at)
  if ('"\'`'.includes(name)) return quoteObject(around, name, text, at)
  if ('([{<'.includes(name)) return bracketObject(around, name, text, at, count)
  if (name !== 'w' && name !== 'W') return null

  const word = around ? aroundWord : innerWord
  let [start, end] = word(text, at, name === 'W')
  for (let i = 1; i < count && end < lineEnd(text, at); i++) end = word(text, end, name === 'W')[1]

  return [start, end]
}

/** The [start, end, linewise] that a text object or an operator's motion covers, or null for one it doesn't know. */
function span(operator, key, text, at, count) {
  if (/^[ia].$/u.test(key)) return textObject(key, text, at, count)

  const big = key === 'W'

  if (key === 'w' || key === 'W') {
    const list = words(text, big)
    const word = list.findIndex(({ start, end }) => start <= at && at < end)

    // Vim's own exception: cw stops at the end of the word.
    if (operator === 'c' && word >= 0) return [at, list[Math.min(word + count, list.length) - 1].end]

    // Only the last word's line break is spared.
    const last = count > 1 ? motions(key, text, at, count - 1) : at

    return [at, Math.min(motion(key, text, last), lineEnd(text, last))]
  }

  const to = motions(key, text, at, count)

  if (to === undefined) return null
  if (/^([eE]$|[ft].)/.test(key)) return [at, Math.min(next(text, to), text.length)]

  if (/^(g[eE]|%)$/.test(key)) return [Math.min(at, to), next(text, Math.max(at, to))]

  return [Math.min(at, to), Math.max(at, to)]
}

// --------------------------------------------------------------------- Modes

/** INSERT, NORMAL, VISUAL or V-LINE, as the label under the composer shows it. */
let mode = 'INSERT'
let pending = ''
// The selection's two ends in VISUAL, both included.
let anchor = 0
let head = 0
// What gv selects again.
let lastVisual = null
let setMode = () => {}

/** NORMAL's caret sits on a character, never after the line's last one. */
const onCharacter = (text, at) => (at === lineEnd(text, at) && at > lineStart(text, at) ? previous(text, at) : at)

const settle = (editor, at) => placeCaret(editor, onCharacter(read(editor).text, at))

function insertAt(editor, at) {
  placeCaret(editor, at)
  setMode('INSERT')
}

const swapCase = text =>
  text.replace(/\p{L}/gu, char => (char === char.toUpperCase() ? char.toLowerCase() : char.toUpperCase()))

const CASES = { gu: text => text.toLowerCase(), gU: text => text.toUpperCase() }

function operate(editor, operator, start, end) {
  if (CASES[operator]) {
    transform(editor, start, end, CASES[operator])
    return settle(editor, start)
  }

  if (start < end) yank(editor, start, end)
  if (operator !== 'y') remove(editor, start, end)
  if (operator === 'c') insertAt(editor, start)
  else settle(editor, start)
}

function operateLines(editor, operator, text, from, to = from, times = 1) {
  const start = lineStart(text, from)
  const end = lineEnd(text, to)

  if (operator === '<' || operator === '>') return indent(editor, operator, text, start, end, times)

  if (CASES[operator]) {
    transform(editor, start, end, CASES[operator])
    return settle(editor, from)
  }

  yank(editor, start, end, true)

  if (operator === 'c') {
    remove(editor, start, end)
    insertAt(editor, start)
  } else if (operator === 'd') {
    const last = end === text.length
    remove(editor, last ? Math.max(0, start - 1) : start, last ? end : end + 1)

    const left = read(editor).text
    settle(editor, lineStart(left, Math.min(start, left.length)))
  }
}

// Where j and k aim across shorter lines, in pixels; any other key clears it.
let column

/** Drawn lines, like gj and gk: a prompt is mostly long wrapped paragraphs. */
function moveLine(editor, text, at, direction) {
  // A caret where a line wraps has a box on both lines; the last is where it is drawn.
  const box = () => [...getSelection().getRangeAt(0).getClientRects()].at(-1)
  const from = box()
  column ??= from?.left

  getSelection().modify('move', direction, 'line')

  const to = caretIn(editor, read(editor))
  // Into the text, where the caret has a box: the browser can leave it beside a line break.
  placeCaret(editor, to)
  const line = box()

  // On the first or last line the browser jumps to its edge instead; Vim stays put.
  if (line?.top === from?.top && !text.slice(Math.min(at, to), Math.max(at, to)).includes('\n')) {
    return placeCaret(editor, at)
  }

  const aimed = line && column && document.caretPositionFromPoint(column, (line.top + line.bottom) / 2)
  if (aimed && editor.contains(aimed.offsetNode)) getSelection().collapse(aimed.offsetNode, aimed.offset)

  settle(editor, caretIn(editor, read(editor)))
}

function moveLines(editor, command, count = 1) {
  for (let i = 0; i < count; i++) {
    const { text, points } = read(editor)
    const at = caretIn(editor, { text, points })
    moveLine(editor, text, at, command === 'j' ? 'forward' : 'backward')
    if (caretIn(editor, read(editor)) === at) return
  }
}

/** Where gg, G or _ goes, all three being linewise after an operator, or undefined for any other key. */
function jump(command, text, at, count) {
  switch (command) {
    case 'gg':
      return lineBy(text, 0, (count ?? 1) - 1)
    case 'G':
      return count ? lineBy(text, 0, count - 1) : lineStart(text, text.length)
    case '_':
      return firstNonBlank(text, lineBy(text, at, (count ?? 1) - 1))
  }
}

/** Count, operator, second count, command: 2d3w. */
const COMMAND = /^([1-9]\d*)?(gu|gU|[dcy<>])?([1-9]\d*)?(.*)$/

/** The keys so far, or null while there are more to come. `count` is undefined when none was typed. */
function parse(keys, visual) {
  // In VISUAL an operator acts at once, so it is a command.
  const [, first, operator, second, command] = visual ? [...keys.match(/^([1-9]\d*)?()()(.*)$/)] : keys.match(COMMAND)
  const unfinished = operator || visual ? /^[ftFTgiar]?$/ : /^[ftFTgr[\]]?$/

  if (unfinished.test(command)) return null

  return { command, operator, count: first || second ? Math.min((first || 1) * (second || 1), 999) : undefined }
}

// The last change, for `.` to repeat: its keys, the size of a VISUAL selection and what was typed in INSERT.
let change = null
// The text on both sides of the caret when that INSERT began, to tell what was typed.
let inserting = null

const CHANGES = /^(Delete|[xXDCsSJ~iaIAoOpP]|r.|[[\]][pP])$/u

function startInsert(editor) {
  if (mode !== 'INSERT') return

  const model = read(editor)
  const at = caretIn(editor, model)
  inserting = { before: model.text.slice(0, at), after: model.text.slice(at) }
}

// shortcut: `.` replays what was typed only if the text around it is untouched, not after deleting back past the start.
function keepInserted(editor) {
  if (!inserting || !change) return

  const { before, after } = inserting
  const { text } = read(editor)

  if (text.length >= before.length + after.length && text.startsWith(before) && text.endsWith(after)) {
    change.inserted = rangeOf(editor, before.length, text.length - after.length).cloneContents()
  }
}

function toNormal(editor) {
  const model = read(editor)
  settle(editor, motion('h', model.text, caretIn(editor, model)))
  setMode('NORMAL')
  inserting = null
}

function repeat(editor, text, at, count) {
  if (!change) return

  const { visual, inserted } = change
  const parsed = count ? { ...change.parsed, count } : change.parsed

  if (visual) {
    anchor = at
    head =
      visual.mode === 'V-LINE'
        ? lineBy(text, at, visual.lines)
        : onCharacter(text, Math.min(at + visual.chars - 1, visual.lines ? text.length : lineEnd(text, at)))
    setMode(visual.mode)
    runVisual(editor, parsed)
  } else {
    runNormal(editor, parsed, text, at)
  }

  if (mode !== 'INSERT') return

  if (inserted) {
    const from = caretIn(editor, read(editor))
    let length
    edit(editor, () => (length = insert(editor, from, inserted.cloneNode(true))))
    placeCaret(editor, from + length)
  }
  toNormal(editor)
}

function select(editor, text) {
  // First on its own, so that a long draft scrolls to the end that moves.
  placeCaret(editor, head)

  const [from, to] = [Math.min(anchor, head), Math.max(anchor, head)]
  const start = mode === 'V-LINE' ? lineStart(text, from) : from
  const end = mode === 'V-LINE' ? lineEnd(text, to) : Math.min(next(text, to), text.length)
  const model = read(editor)
  getSelection().setBaseAndExtent(...pointAt(editor, model, start), ...pointAt(editor, model, end))

  return [start, end]
}

// In VISUAL; those in capitals, and < and >, take whole lines.
const VISUAL_OPERATORS = {
  d: 'd',
  x: 'd',
  Delete: 'd',
  D: 'd',
  X: 'd',
  c: 'c',
  s: 'c',
  C: 'c',
  S: 'c',
  y: 'y',
  Y: 'y',
  '<': '<',
  '>': '>',
  u: 'gu',
  gu: 'gu',
  U: 'gU',
  gU: 'gU'
}

function visualKey(editor, key) {
  const keys = pending + key
  const parsed = parse(keys, true)
  pending = parsed ? '' : keys
  if (!parsed) return

  const { command } = parsed
  if (command !== 'j' && command !== 'k') column = undefined

  const { text } = read(editor)
  anchor = Math.min(anchor, text.length)
  head = Math.min(head, text.length)

  if ((VISUAL_OPERATORS[command] ?? 'y') !== 'y' || /^([~JpP]|r.)$/u.test(command)) {
    const covered = text.slice(Math.min(anchor, head), Math.max(anchor, head) + 1)
    change = { parsed, visual: { mode, chars: covered.length, lines: covered.slice(0, -1).split('\n').length - 1 } }
  }

  runVisual(editor, parsed)
  startInsert(editor)
}

function runVisual(editor, parsed) {
  const { text } = read(editor)
  const [start, end] = select(editor, text)
  const { command, count } = resolveFind(parsed, text, head)
  const operator = VISUAL_OPERATORS[command]

  if (operator) {
    const linewise = mode === 'V-LINE' || /^[DXCSY<>]$/.test(command)
    placeCaret(editor, start)
    setMode('NORMAL')
    if (linewise) operateLines(editor, operator, text, start, end, count)
    else operate(editor, operator, start, end)
    return
  }

  if (command === '~' || /^r.$/u.test(command)) {
    setMode('NORMAL')
    transform(editor, start, end, command === '~' ? swapCase : data => data.replace(/[^\n]/gu, () => command.slice(1)))
    return settle(editor, start)
  }

  if (/^[ia].$/u.test(command)) {
    const [from, to, linewise] = textObject(command, text, head, count ?? 1) ?? []
    if (from === undefined || (from === to && !linewise)) return

    anchor = from
    head = Math.max(from, previous(text, to))
    if (linewise) setMode('V-LINE')
    return select(editor, text)
  }

  switch (command) {
    case 'v':
    case 'V': {
      const wanted = command === 'v' ? 'VISUAL' : 'V-LINE'
      if (mode === wanted) return leaveVisual(editor)
      setMode(wanted)
      break
    }
    case 'J':
      setMode('NORMAL')
      return join(editor, start, text.slice(start, end).split('\n').length)
    case 'p':
    case 'P':
      return replaceSelection(editor, start, end)
    case 'o':
      ;[anchor, head] = [head, anchor]
      break
    case 'j':
    case 'k':
      placeCaret(editor, head)
      moveLines(editor, command, count)
      head = caretIn(editor, read(editor))
      break
    default:
      head = onCharacter(text, jump(command, text, head, count) ?? motions(command, text, head, count ?? 1) ?? head)
  }

  select(editor, text)
}

function leaveVisual(editor) {
  setMode('NORMAL')
  settle(editor, head)
}

// shortcut: whole lines put over part of a line join that line, where Vim would split it.
function replaceSelection(editor, start, end) {
  if (!register) return

  const content = register.content.cloneNode(true)
  const linewise = mode === 'V-LINE'
  setMode('NORMAL')
  placeCaret(editor, start)

  edit(editor, () => {
    yank(editor, start, end, linewise)
    const range = rangeOf(editor, start, end)
    range.deleteContents()
    range.insertNode(content)
  })
  settle(editor, start)
}

function history(editor, inputType) {
  editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }))
  settle(editor, caretIn(editor, read(editor)))
}

function operatorKey(editor, { command, operator, count }, text, at) {
  const times = count ?? 1

  // dd, or guu and gugu.
  if (command === operator || command === operator.at(-1))
    return operateLines(editor, operator, text, at, lineBy(text, at, times - 1))

  const vertical = command === 'j' || command === 'k'
  const line = vertical ? lineBy(text, at, command === 'j' ? times : -times) : jump(command, text, at, count)

  if (line !== undefined) {
    // As in Vim, dj on the last line and dk on the first do nothing.
    if (vertical && line === lineStart(text, at)) return

    operateLines(editor, operator, text, Math.min(at, line), Math.max(at, line))
    if (operator === 'y') settle(editor, Math.min(at, line))
    return
  }

  const [start, end, linewise] = span(operator, command, text, at, times) ?? []

  if (start === undefined) return

  if (linewise || operator === '<' || operator === '>') {
    operateLines(editor, operator, text, start, linewise ? end : Math.max(start, end - 1))
    if (operator === 'y') settle(editor, start)
    return
  }

  // Vim's rule: stopping at a line's start leaves that line break alone, and from a line's start takes whole lines.
  if (/[{}]/.test(command[0]) && end > start && text[end - 1] === '\n') {
    if (text.slice(lineStart(text, start), start).trim()) return operate(editor, operator, start, end - 1)

    operateLines(editor, operator, text, start, end - 1)
    if (operator === 'y') settle(editor, start)
    return
  }

  operate(editor, operator, start, end)
}

function normalKey(editor, key) {
  const model = read(editor)
  const at = onCharacter(model.text, caretIn(editor, model))
  const keys = pending + key
  const parsed = parse(keys)
  pending = parsed ? '' : keys
  if (!parsed) return

  const { command, operator, count } = parsed
  if (command !== 'j' && command !== 'k') column = undefined
  if (command === '.' && !operator) return repeat(editor, model.text, at, count)

  const resolved = resolveFind(parsed, model.text, at)
  if (operator ? operator !== 'y' : CHANGES.test(command)) change = { parsed: resolved }

  runNormal(editor, resolved, model.text, at)
  startInsert(editor)
}

function runNormal(editor, parsed, text, at) {
  const { command, operator, count } = parsed

  if (operator) return operatorKey(editor, parsed, text, at)
  if (/^[[\]][pP]$/.test(command)) {
    return put(editor, text, at, count ?? 1, { before: command[0] === '[', linewise: true })
  }

  if (/^r.$/u.test(command)) {
    const end = motions('l', text, at, count ?? 1)
    if (Array.from(text.slice(at, end)).length < (count ?? 1)) return

    transform(editor, at, end, data => data.replace(/./gu, () => command.slice(1)))
    return settle(editor, end - command.length + 1)
  }

  switch (command) {
    case 'i':
      return insertAt(editor, at)
    case 'a':
      return insertAt(editor, motion('l', text, at))
    case 'I':
      return insertAt(editor, firstNonBlank(text, at))
    case 'A':
      return insertAt(editor, lineEnd(text, at))
    case 'o':
      edit(editor, () => openLine(editor, lineEnd(text, at)))
      return setMode('INSERT')
    case 'O':
      edit(editor, () => openLine(editor, lineStart(text, at)))
      return insertAt(editor, lineStart(text, at))
    case 'x':
    case 'Delete':
      return at < lineEnd(text, at) && operate(editor, 'd', at, motions('l', text, at, count ?? 1))
    case 'X':
      return operate(editor, 'd', motions('h', text, at, count ?? 1), at)
    case 's':
      return operate(editor, 'c', at, motions('l', text, at, count ?? 1))
    case 'S':
      return operateLines(editor, 'c', text, at, lineBy(text, at, (count ?? 1) - 1))
    case '~': {
      const end = motions('l', text, at, count ?? 1)
      transform(editor, at, end, swapCase)
      return settle(editor, end)
    }
    case 'J':
      return join(editor, at, count ?? 2)
    case 'gv':
      if (!lastVisual) return
      anchor = Math.min(lastVisual.anchor, text.length)
      head = Math.min(lastVisual.head, text.length)
      setMode(lastVisual.mode)
      return select(editor, text)
    case 'D':
      return operate(editor, 'd', at, lineEnd(text, at))
    case 'C':
      return operate(editor, 'c', at, lineEnd(text, at))
    case 'Y':
      return operateLines(editor, 'y', text, at, lineBy(text, at, (count ?? 1) - 1))
    case 'p':
    case 'P':
      return put(editor, text, at, count ?? 1, { before: command === 'P' })
    case 'u':
      for (let i = 0; i < (count ?? 1); i++) history(editor, 'historyUndo')
      return
    case 'v':
    case 'V':
      anchor = head = at
      setMode(command === 'v' ? 'VISUAL' : 'V-LINE')
      return select(editor, text)
    case 'j':
    case 'k':
      placeCaret(editor, at)
      return moveLines(editor, command, count)
  }

  const to = jump(command, text, at, count) ?? motions(command, text, at, count ?? 1)
  if (to !== undefined) settle(editor, to)
}

// ---------------------------------------------------------------------- Keys

const turnRunning = () => host.state.busy.get() || Object.values(host.state.busyBySession.get()).some(Boolean)

// Hermes's own "an overlay owns Escape" marker: chats and group rooms don't stop while it is in the DOM.
const marker = document.createElement('div')
marker.hidden = true
marker.setAttribute('data-overlay-surface', '')

function onEscape(event, editor) {
  if (document.querySelector(RECORDING)) return

  if (editor && !document.querySelector(COMPLETION) && (mode !== 'NORMAL' || pending)) {
    event.preventDefault()
    event.stopPropagation()

    if (mode === 'VISUAL' || mode === 'V-LINE') {
      leaveVisual(editor)
    } else if (mode === 'INSERT') {
      keepInserted(editor)
      toNormal(editor)
    }

    pending = ''
    return
  }

  const composer = event.target.closest?.(COMPOSER)

  if (!composer) {
    document.body.append(marker)
    // A bare timer, not ctx.setTimeout: unloading the plugin must not strand the marker.
    setTimeout(() => marker.remove(), 0)
    return
  }

  const nearerThingToClose = composer.parentElement.querySelector(REPLY_BAR) || document.querySelector(COMPLETION)

  // The composer's handler ignores the marker, so keep the key from reaching it.
  // shortcut: Escape can't cancel a queued-message edit mid-turn (no DOM hook for it), use its Cancel button.
  if (turnRunning() && !nearerThingToClose) event.stopPropagation()
}

// VISUAL has no caret for the arrows to move, so there they stand for motions.
const ARROWS = { ArrowLeft: 'h', ArrowDown: 'j', ArrowUp: 'k', ArrowRight: 'l', Home: '0', End: '$' }

/** ^R reaches the page only as a reload: Hermes's main process takes the key itself. */
function onNavigate(event) {
  const editor = document.activeElement?.closest(INPUT)

  if (event.navigationType !== 'reload' || !editor) return

  event.preventDefault()
  if (mode === 'NORMAL') history(editor, 'historyRedo')
}

/** A click moves the caret, which ends a selection made with keys and what `.` takes as typed. */
function onMouseDown() {
  const editor = document.activeElement?.closest(INPUT)

  if (editor) keepInserted(editor)
  inserting = null
  if (mode.startsWith('V')) setMode('NORMAL')
}

/** ^C, ^X and ^V act on a VISUAL selection as anywhere else, and end it. */
function onClipboard(event) {
  const editor = event.target.closest?.(INPUT)

  // An untrusted `cut` is this plugin's own, from `edit`.
  if (!editor || !event.isTrusted || !mode.startsWith('V')) return

  const start = Math.min(anchor, head)
  const from = mode === 'V-LINE' ? lineStart(read(editor).text, start) : start
  // Once the browser and Hermes are done with the selection.
  setTimeout(() => {
    const model = read(editor)
    setMode('NORMAL')
    settle(editor, event.type === 'paste' ? caretIn(editor, model) : Math.min(from, model.text.length))
  }, 0)
}

function onKeyDown(event) {
  if (event.defaultPrevented || event.isComposing) return

  const editor = event.target.closest?.(INPUT)

  if (event.key === 'Escape') return onEscape(event, editor)
  if (!editor) return

  if (event.key === 'Enter') {
    if (pending) {
      // r or f and then Enter must not send a half-edited message.
      event.preventDefault()
      event.stopPropagation()
      pending = ''
    } else if (mode === 'INSERT') {
      keepInserted(editor)
    } else {
      // Enter sends as usual; the next message starts in INSERT.
      setMode('INSERT')
    }
    return
  }

  if (mode === 'INSERT') return

  const altGraph = event.getModifierState('AltGraph')
  const shortcut = (event.ctrlKey || event.metaKey || event.altKey) && !altGraph
  const visual = mode !== 'NORMAL'
  const key = (visual && ARROWS[event.key]) || event.key
  const handled = key.length === 1 || ['Backspace', 'Delete', 'Dead'].includes(key)

  if (shortcut || !handled) return

  event.preventDefault()
  event.stopPropagation()
  if (visual) visualKey(editor, key)
  else normalKey(editor, key)
}

export default {
  id: 'vim-mode',
  name: 'Vim Mode',
  register(ctx) {
    let hideLabel = () => {}

    const style = document.createElement('style')
    style.textContent = `html[data-vim-mode='NORMAL'] ${INPUT} { caret-shape: block; caret-animation: manual }`
    document.head.append(style)

    setMode = value => {
      if (mode.startsWith('V') && !value.startsWith('V')) lastVisual = { mode, anchor, head }
      mode = value
      pending = ''
      document.documentElement.dataset.vimMode = value
      hideLabel()
      hideLabel = ctx.register({
        id: 'mode',
        area: COMPOSER_AREAS.underside,
        render: () => jsx('span', { className: 'px-2 font-mono text-xs text-muted-foreground', children: value })
      })
    }
    setMode('INSERT')

    // On body: after the app's window/document capture handlers, before React's root.
    ctx.addEventListener(document.body, 'keydown', onKeyDown, { capture: true })
    ctx.addEventListener(document.body, 'mousedown', onMouseDown, { capture: true })
    for (const type of ['copy', 'cut', 'paste'])
      ctx.addEventListener(document.body, type, onClipboard, { capture: true })
    ctx.addEventListener(window.navigation, 'navigate', onNavigate)
    ctx.onDispose(() => {
      style.remove()
      document.documentElement.removeAttribute('data-vim-mode')
    })
  }
}
