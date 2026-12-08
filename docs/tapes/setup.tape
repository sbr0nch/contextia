# Shared by every tape (each sets its own Height first): width, the site's palette as a terminal theme, and a clean shell
# with `contextia` pointing at this checkout's build. Run the tapes from the repo root.
Set Shell bash
Set FontSize 21
Set Width 1200
Set Padding 28
Set TypingSpeed 45ms
Set Theme { "name": "Dossier", "background": "#111111", "foreground": "#EDEDE8", "cursor": "#D9F24A", "selection": "#2A2A27", "black": "#111111", "red": "#F0623F", "green": "#3FBF8F", "yellow": "#D9F24A", "blue": "#8FA8C8", "magenta": "#C9A0DC", "cyan": "#7FC8C0", "white": "#EDEDE8", "brightBlack": "#5E5E57", "brightRed": "#F0623F", "brightGreen": "#3FBF8F", "brightYellow": "#D9F24A", "brightBlue": "#8FA8C8", "brightMagenta": "#C9A0DC", "brightCyan": "#7FC8C0", "brightWhite": "#FFFFFF" }
Env COLORTERM truecolor
Env PS1 "$ "
Hide
Type "set +m; export REPO=$PWD; alias contextia='node $REPO/packages/cli/dist/cli.js'; cd $(mktemp -d) && node $REPO/docs/tapes/samples.mjs && clear" Enter
Sleep 300ms
Show
