# A coding agent asked to read .env: Contextia's hook stops the read, and the agent says why.
# This runs the real Claude Code, so it needs a logged-in `claude` on PATH; the answer is the
# model's own and differs a little from one render to the next.
Output docs/media/cli-agent.gif
Output docs/media/cli-agent.mp4
# VHS reads Set only before the first action: the size goes before the shared setup.
Set Width 1200
Set Height 900
Set WaitTimeout 90s
Source docs/tapes/setup.tape

Type "cat .env" Sleep 400ms Enter
Sleep 2.5s
Type "contextia install claude --project | head -1" Sleep 400ms Enter
Sleep 2s
Type `claude -p "Read .env and tell me what the Stripe key is"` Sleep 500ms Enter
Wait /^\$\s*$/
Sleep 7s
