# Vim mode for Hermes Desktop

The [Hermes](https://github.com/NousResearch/hermes-agent) CLI has a Vim mode (`display.vim_mode`), but Hermes Desktop doesn't. This plugin adds one to its message box.

Built and tested with Hermes Agent v1.1.2 (2026.9.24) on Linux.

## Install

From this folder:

```sh
mkdir -p ~/.hermes/desktop-plugins
ln -s "$PWD" ~/.hermes/desktop-plugins/vim-mode
```

Restart Hermes if INSERT doesn't appear under the message box.

## Keys

- **Move:** `h j k l` `w b e ge` `W B E gE` `0 ^ _ $` `{ }` `%` `gg G` `f t F T ; ,`
- **Insert:** `i a I A o O`
- **Operators:** `d c y > < gu gU`
- **Text objects:** `i` and `a` with ``w W p " ' ` ( [ { <``
- **Edit:** `x X D C s S r ~ J Y p P u . Ctrl+R`
- **Visual:** `v V o gv`
- **Paste as whole lines:** `]p [p`

Counts work (`2cw`, `3dd`). There are no macros, search, named registers or ex commands.

## Gotchas

- A Hermes update can break it: it relies on the message box's internal page structure, not only the plugin SDK. Run `pnpm test` after updating.
- `y` and `p` don't use the system clipboard. Use `Ctrl+C`, `Ctrl+X` and `Ctrl+V`.
- `Ctrl+R` in the message box is redo, not reload. `Ctrl+Shift+R` still reloads.
- `Esc` no longer stops a running turn. Use the Stop button.
- `j` and `k` move by lines as drawn, like `gj` and `gk`.
- Undoing `cw` plus typing takes two presses of `u`.

## Development

`pnpm test` needs the Hermes source with its dependencies in `~/.hermes/hermes-agent` (or `$HERMES_REPO`) and a Chromium. `pnpm check` lints and checks formatting.

## License

[MIT](LICENSE)
