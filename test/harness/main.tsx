import 'virtual:hermes.css'

import { AssistantRuntimeProvider, useExternalStoreRuntime } from '@assistant-ui/react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router'

import { ChatBar } from '@/app/chat/composer/index'
import {
  caretOffsetInEditor,
  composerPlainText,
  placeCaretAtOffset,
  renderComposerContents
} from '@/app/chat/composer/rich-editor'
import { registry } from '@/contrib/registry'
import { I18nProvider } from '@/i18n'
import { $busy } from '@/store/session'

import plugin from '../../plugin.js'

const page = window as any
const busy = location.search === '?busy'
const state: any = {
  model: { canSwitch: false, model: '', provider: '' },
  tools: { enabled: false, label: '' },
  voice: { enabled: false, active: false }
}

function Page() {
  const runtime = useExternalStoreRuntime({
    convertMessage: (message: any) => message,
    isRunning: false,
    messages: [] as any[],
    onNew: async () => {}
  })

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <MemoryRouter>
        <I18nProvider configClient={null} initialLocale="en">
          <ChatBar
            busy={busy}
            disabled={false}
            gateway={null}
            onCancel={() => void page.test.stops++}
            onSubmit={async (text: any) => {
              page.test.sent.push(text)
              return true
            }}
            state={state}
          />
        </I18nProvider>
      </MemoryRouter>
    </AssistantRuntimeProvider>
  )
}

const editor = () => document.querySelector<HTMLElement>('[data-slot="composer-rich-input"]')!
const disposers: (() => void)[] = []

function set(text: string, at: number) {
  editor().focus()
  renderComposerContents(editor(), text)
  placeCaretAtOffset(editor(), at)
  editor().dispatchEvent(new InputEvent('input', { bubbles: true }))
}

page.test = {
  sent: [],
  stops: 0,
  setBusy: (value: boolean) => $busy.set(value),
  mode: () => document.documentElement.dataset.vimMode,
  html: () => editor().innerHTML,
  /** The message with `|` at the caret. */
  show: () => {
    const text = composerPlainText(editor())
    const at = caretOffsetInEditor(editor())
    return `${text.slice(0, at)}|${text.slice(at)}`
  },
  /** Start from `message`, with `|` at the caret and an undo history of its own. */
  start: (message: string) => {
    // Hermes skips an undo step whose text equals the last one, which would let one test's caret into the next.
    set(`reset ${Math.random()}`, 0)
    editor().dispatchEvent(new ClipboardEvent('cut', { bubbles: true }))
    set(message.replace('|', ''), message.indexOf('|'))
  },
  dispose: () => disposers.forEach(dispose => dispose())
}

$busy.set(busy)
createRoot(document.getElementById('root')!).render(<Page />)
plugin.register({
  register: (item: any) => registry.register({ ...item, id: `vim-mode:${item.id}`, source: 'plugin:vim-mode' }),
  addEventListener: (target: any, type: any, listener: any, options: any) =>
    target.addEventListener(type, listener, options),
  onDispose: (dispose: any) => void disposers.push(dispose)
} as any)
