# Terminal recordings

The GIFs and MP4s of the CLI in `docs/media` (README, website, store listings) are made from the
tapes in this folder with [VHS](https://github.com/charmbracelet/vhs), so they can be redone after
any change to the output instead of being screen-captured by hand.

| Tape | Shows | Output |
|---|---|---|
| `scan.tape` | `contextia scan` on a deploy log, then `contextia redact` | `cli-scan.gif`, `.mp4` |
| `messy.tape` | a hurried paste: a password in a sentence, `pass word :`, a split key, a Basic header, a key in a link | `cli-messy.gif`, `.mp4` |
| `proxy.tape` | the proxy between an agent and the API, and what the API actually received | `cli-proxy.gif`, `.mp4` |
| `reversible.tape` | `proxy --reversible`: the API receives a placeholder and its streamed answer comes back with the real value | `cli-reversible.gif`, `.mp4` |
| `plugin.tape` | the Claude Code plugin's hook on the input Claude Code gives it: the prompt is blocked | `cli-plugin.gif`, `.mp4` |
| `verify.tape` | `scan --verify` on old keys: each provider is asked whether its key still works (needs network) | `cli-verify.gif`, `.mp4` |
| `agent.tape` | the real Claude Code asked to read `.env`: the hook stops the read (needs a logged-in `claude`) | `cli-agent.gif`, `.mp4` |

`setup.tape` is shared: the terminal theme (the site's palette: ink `#111111`, acid `#D9F24A`,
vermilion `#F0623F`), the font size, and a shell where `contextia` is this checkout's build.
`samples.mjs` writes the files the tapes show (every value fake, assembled from parts so the
repository holds no credential-shaped literal). `upstream.mjs` stands in for the model API on
127.0.0.1:9999 and prints what reached it; asked to stream, it answers in server-sent events and
repeats the placeholder it was sent.

## Render

Needs `vhs`, `ttyd` and `ffmpeg` on PATH:

```bash
go install github.com/charmbracelet/vhs@latest
```

```bash
sudo apt-get install -y ttyd ffmpeg
```

(on macOS: `brew install vhs`, which brings the other two). Then, from the repository root:

```bash
npm run media:cli
```

One tape only: `node docs/tapes/render.mjs proxy`.

## Notes

- VHS applies `Set` commands only before the first action, so each tape sets its `Height` before
  `Source docs/tapes/setup.tape`.
- The styled output needs a terminal; VHS gives it one. `COLORTERM=truecolor` is set so the colours
  are the exact palette rather than the nearest 256-colour entries.
