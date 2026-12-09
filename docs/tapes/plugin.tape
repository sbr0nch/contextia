# The Claude Code plugin's hook, run on the input Claude Code gives it: it blocks the prompt.
Output docs/media/cli-plugin.gif
Output docs/media/cli-plugin.mp4
# VHS reads Set only before the first action: the size goes before the shared setup.
Set Width 1200
Set Height 470
Source docs/tapes/setup.tape

Hide
Type "ln -s $REPO/plugins/contextia contextia-plugin && clear" Enter
Sleep 300ms
Show

Type "cat hook-input.json" Sleep 400ms Enter
Sleep 2s
Type "node contextia-plugin/hooks/guard.mjs < hook-input.json | jq" Sleep 500ms Enter
Sleep 4s
