# Coding agents and editor chats

`contextia hook <tool>` runs inside a coding agent's hook system. The agent starts it before a
prompt is sent, before a file is read and before a command runs, and passes it the event as
JSON. When the prompt, the file or the command holds a secret, Contextia answers in that tool's
format and the action is stopped, with a message that names the kind of secret and the line,
never the value. Everything runs on your computer; nothing is sent anywhere.

`contextia install` writes the hook into the settings of every coding agent that has run on
this computer, and `contextia uninstall` takes it out again. Name tools to choose them
yourself: `claude` (Claude Code), `cursor`, `windsurf`, `gemini` (Gemini CLI), `copilot`
(GitHub Copilot CLI, and the VS Code agent through the same files) and `codex` (OpenAI Codex).

```bash
npm install -g @sbr0nch/contextia
contextia install                        # every agent found, user level: every project
contextia install cursor                 # only that one, found or not
contextia install cursor --project       # only the repository you are in
contextia install --list                 # what is installed, and where
contextia uninstall                      # from every tool it is in (or name them)
```

## What install does

- With no tool named, it looks for the folder each agent keeps in your home folder once it has
  run: `~/.claude`, `~/.cursor`, `~/.codeium/windsurf`, `~/.gemini`, `~/.copilot` (or
  `$COPILOT_HOME`, or a GitHub Copilot extension in VS Code) and `~/.codex` (or `$CODEX_HOME`).
  It installs for each one it finds, at user level, and names the ones it did not find. With
  `--project`, name the tools.
- It edits one JSON file per tool, at user level by default, or in the current repository with
  `--project` (the folder with `.git` above where you are, or the current folder).
- It keeps everything else in the file: other settings, other hooks, their order. It adds one
  entry per event and prints each one. Running it again changes nothing and says so.
- It refuses a file that is not valid JSON (comments included), or whose `hooks` is not an
  object, and leaves it as it was: rewriting it could lose what is in it. Fix it, then run
  install again.
- `uninstall` removes only the entries that run `contextia hook`, and the groups and events
  they leave empty. The rest of the file stays.
- The file is written to a temporary file beside it and renamed over it, so an interrupted run
  never leaves half a file.

The hook is written with absolute paths: the Node that ran `install` and the CLI script it ran,
for example `'/usr/local/bin/node' '/usr/local/lib/node_modules/@sbr0nch/contextia/dist/cli.js'
hook cursor`. An editor started from the Dock, the Start menu or a desktop launcher does not
read your shell profile, so its `PATH` often lacks the folder where npm, nvm, Volta or Homebrew
put `node` and `contextia`, and a plain `contextia hook cursor` would not start. The cost: when
Node or Contextia moves (an nvm version removed, a reinstall elsewhere), run `contextia install
<tool>` again. `contextia install --list` shows an entry that names another copy. Do not install
from `npx`: its cache can be cleared, and install warns when it runs from there. Installed from
the standalone binary (no Node.js), the hook names the binary alone, for example
`'/home/me/.local/bin/contextia' hook cursor`.

On Windows the command is a PowerShell call (`& 'C:\...\node.exe' 'C:\...\cli.js' hook cursor;
exit $LASTEXITCODE`: PowerShell would otherwise exit 1 whatever the hook's own code), except for
Claude Code, which starts `node.exe` directly with the script as an argument.

## Claude Code

| | |
|---|---|
| Events | `UserPromptSubmit`; `PreToolUse` for `Read`, `Grep`, `Bash`, `PowerShell`, `Write`, `Edit`, `MultiEdit`, `NotebookEdit` and MCP tools (`mcp__*`) |
| Blocks | a prompt that holds a secret or names a file that does (`@.env`); a `Read` or `Grep` of such a file; a command or MCP call with a secret written in it, or a command that prints a file holding one (`cat .env`); an edit of `.contextiaignore` or of the hooks in its settings |
| User file | `~/.claude/settings.json` |
| Project file | `.claude/settings.local.json` (names paths on this computer: keep it out of commits) |
| If the hook cannot start | blocked: the entry sets `"onFailure": "block"`, which Claude Code reads from version 2.1.295; earlier versions let the action through |

```bash
contextia install claude            # or: contextia install claude --project
contextia uninstall claude
```

The Claude Code plugin ([`plugins/contextia`](../plugins/contextia)) does the same without the
CLI: it carries its own copy of the code. Install one or the other, not both, or each block is
reported twice.

## Cursor

| | |
|---|---|
| Events | `beforeSubmitPrompt`, `beforeReadFile`, `beforeShellExecution`, `beforeMCPExecution` |
| Blocks | a prompt that holds a secret or attaches a file that does; a file read by the agent (Cursor sends the content, which is what is checked); a shell command or MCP call with a secret written in it, or a command that prints a file holding one (`cat .env`) |
| User file | `~/.cursor/hooks.json` |
| Project file | `.cursor/hooks.json` |
| If the hook cannot start | blocked: each entry sets `"failClosed": true` |

```bash
contextia install cursor            # or: --project
contextia uninstall cursor
```

Cursor can also run the hooks in Claude Code's settings files. If Contextia is installed for
both, a blocked action is checked twice; `contextia hook claude` recognises a call from Cursor
and answers in Cursor's format, so either way the action is stopped.

## Windsurf

| | |
|---|---|
| Events | `pre_user_prompt`, `pre_read_code`, `pre_run_command`, `pre_mcp_tool_use`, `pre_write_code` |
| Blocks | a prompt that holds a secret or names a file that does; a file Cascade reads; a command or MCP call with a secret written in it, or a command that prints a file holding one (`cat .env`); Cascade writing `.contextiaignore` or its hooks file |
| User file | `~/.codeium/windsurf/hooks.json` |
| Project file | `.windsurf/hooks.json` |
| If the hook cannot start | not blocked: Cascade blocks only on exit code 2 |

```bash
contextia install windsurf          # or: --project
contextia uninstall windsurf
```

Windsurf's editor is now Devin Desktop, and Cascade was removed from it in version 3.9.19. These
hooks are for Windsurf versions that still have Cascade. Windsurf's own hooks reference is no
longer online; the format here follows the copies that third parties keep. Devin Local runs
the hooks in Claude Code's settings: use `contextia install claude` for it.

## Gemini CLI

| | |
|---|---|
| Events | `BeforeAgent`; `BeforeTool` for `read_file`, `read_many_files`, `grep_search`, `search_file_content`, `run_shell_command`, `write_file`, `replace` and MCP tools (`mcp_*`) |
| Blocks | a prompt that holds a secret or names a file that does (`@.env`); a file read, including each file `read_many_files` would read; a command or MCP call with a secret written in it, or a command that prints a file holding one (`cat .env`); edits of `.contextiaignore` |
| User file | `~/.gemini/settings.json` |
| Project file | `.gemini/settings.json` |
| If the hook cannot start | not blocked: Gemini CLI blocks only on exit code 2 or a `deny` answer |

```bash
contextia install gemini            # or: --project
contextia uninstall gemini
```

Gemini CLI runs a project's settings only in a folder you trust, and asks before it runs new
hooks from a project. `--skip-trust` does not make a folder trusted. The user file applies
everywhere.

## GitHub Copilot

| | |
|---|---|
| Events | `userPromptTransformed`, `preToolUse` |
| Blocks | a tool call that reads a file holding a secret (`view`, `grep` and the like), or a command or MCP call with a secret written in it, or a command that prints a file holding one (`cat .env`); edits of `.contextiaignore` |
| Redacts | secrets in the prompt the model receives |
| User file | `~/.copilot/hooks/contextia.json` (or `$COPILOT_HOME/hooks/`) |
| Project file | `.github/hooks/contextia.json` |
| If the hook cannot start | the tool call is denied (Copilot treats a failed `preToolUse` command as a deny); the prompt goes through unredacted |

```bash
contextia install copilot           # or: --project
contextia uninstall copilot
```

Copilot cannot block a prompt from a hook. `userPromptSubmitted` drops whatever a command hook
answers, so a hook there could only watch. Contextia uses `userPromptTransformed` instead,
which may rewrite what the model receives but not stop it: each secret is replaced with a
placeholder such as `⟨redacted:aws_access_key_id⟩`. A file named in the prompt is not checked
there; it is checked when the agent reads it with a tool.

Copilot lets a hook that runs past its timeout through, for `preToolUse` too. The default
timeout is 30 seconds; a whole-file check of the largest file Contextia reads (32 MB) takes a
few seconds.

The project file names paths on your computer, so keep it out of commits. Copilot's cloud
agent reads only the repository's `.github/hooks/`, and there the command could not start and
every tool call would be denied.

## OpenAI Codex

| | |
|---|---|
| Events | `UserPromptSubmit`; `PreToolUse` for `Bash`, `apply_patch` and MCP tools (`mcp__*`) |
| Blocks | a prompt that holds a secret or names a file that does; a command or MCP call with a secret written in it, or a command that prints a file holding one (`cat .env`); a patch or command that touches `.contextiaignore`; an MCP server's read of a file holding a secret |
| User file | `~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`) |
| Project file | `.codex/hooks.json` |
| If the hook cannot start | not blocked: Codex lets a tool run after a hook error |

```bash
contextia install codex             # or: --project
contextia uninstall codex
```

Codex runs a hook only after you review and trust it: open `/hooks` in Codex after installing,
and again after `install` changes the entry. Codex has no file-reading tool of its own; it reads
files with shell commands such as `cat` or `sed -n`. The hook stops a command that prints a file
holding a secret with those tools, but it sees the command, not what it prints, so a script that
opens the file itself gets through. For everything sent to the model, tool output included, run
Codex through the proxy: `contextia run -- codex`. The proxy sets
`OPENAI_BASE_URL`, which Codex follows when it uses an API key; this has not been run against
Codex here. On Windows, which shell Codex uses for a hook is not documented; install writes a
PowerShell command.

## Letting a file through

The person, not the agent, decides which files with secrets the model may read. List them in a
file named `.contextiaignore`, read like `.gitignore`:

```gitignore
# fixtures with fake keys
test/fixtures/**
.env.example
```

- Contextia looks for `.contextiaignore` in the folder of the file being read and in each folder
  above it, up to the root. A pattern is relative to the folder its `.contextiaignore` is in.
- A pattern without a `/` matches a name at any depth; one with a `/` (leading or inside) is
  tied to the folder the list is in. A trailing `/` matches folders only, and a folder covers
  everything under it. `*`, `**`, `?`, `[abc]` and `{a,b}` work as in `.gitignore`; `#` starts
  a comment. Lines starting with `!` and patterns with `..` are ignored: the list can only let
  files through, and only below its own folder.
- The real path is matched, after symlinks are followed, so a link cannot borrow another
  folder's list.
- A listed file is read without a check. A prompt or a command that holds a secret is still
  blocked.
- `contextia scan <folder>` leaves out the files these lists name, and says on stderr how many it
  left out. A file named on the command line is scanned whatever the lists say.
- When a read is blocked, the message names the line to add and the `.contextiaignore` at the top
  of the project to add it to (the folder the agent runs in), and suggests `contextia scan
  --explain <file>` to see what was found.
- The agent cannot write `.contextiaignore`: a write, an edit or a patch of it is blocked, and so
  is a shell command that names it and writes anything, also with the name disguised by quotes,
  escapes, `$'...'` or a split (`.contextia''ignore`, `"$(printf .contextia)ignore"`,
  `'.contexti'+'aignore'`). A command that only reads it (`cat`, `git add`, `git diff`, a commit
  message) runs. Edit it yourself.
- The same goes for the hooks themselves. A write or an edit that changes the hooks in
  `.claude/settings.json`, `.claude/settings.local.json`, `.cursor/hooks.json`,
  `.windsurf/hooks.json`, `.gemini/settings.json`, `.github/hooks/*.json` or `.codex/hooks.json`
  (in the project or the home folder) is blocked, `disableAllHooks` included. An edit is applied
  to the file first, so one that changes other settings runs. A shell command that writes one of
  these files, or removes or moves the folder that holds it (`rm -rf .claude`, `mv .cursor x`,
  `cd .claude && rm settings.local.json`, `find . -name hooks.json -delete`, `git clean -fdX` or
  `git stash -u` when the file is not tracked), is blocked too.
- So is removing or replacing Contextia: `contextia uninstall` (also through `npx` or `node
  .../cli.js`), `npm uninstall` of it, and deleting, emptying or writing over its program (the npm
  package's folder, a `contextia` binary, the Claude Code plugin), with a shell command or a write
  tool.
- Cursor has no hook that runs before an edit, so in Cursor only shell commands are checked for
  these; its edit tool can still change `.contextiaignore` and `.cursor/hooks.json`.
- These checks stop the direct ways and the usual disguises. A program written to build the name
  at run time, or a script file the agent writes and then runs, gets past them. On a machine you
  manage, lock the hooks where the tool allows it (Claude Code's managed settings:
  [DEPLOYMENT.md](DEPLOYMENT.md)), and install Contextia where the agent's user cannot write (a
  global npm install as root).

Keys that providers print in their own documentation do not stop a read or a command: AWS's
`AKIAIOSFODNN7EXAMPLE` and `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` (and every other AWS
example key ending in `EXAMPLE`), Stripe's published test keys, jwt.io's sample token (subject
`1234567890`, name `John Doe`), and placeholders written in a
key's shape (`AKIAXXXXXXXXXXXXXXXX`, `ghp_xxxxxxxx...`). They open nothing, and READMEs and SDK
docs are full of them. A prompt is still checked for them, so the hook can be tried with one;
`contextia scan` and the browser extension still report them.

To stop a particular value or pattern from being reported everywhere (a test key that looks
real), set `CONTEXTIA_CONFIG` to a JSON file with an `allowlist`, as for the Claude Code plugin
(see [`plugins/contextia`](../plugins/contextia)). The variable must be set in the environment
the agent starts hooks in.

## What is checked

- **Prompts**: the whole text, plus each file named with `@` (`@src/app.ts`, `@"a file.txt"`),
  up to 200, and the files Cursor attaches. Claude Code and Gemini CLI put an `@` file in the
  prompt without a tool call, so the prompt hook is the only place to see it.
- **File reads**: the file is read from disk, not taken from the agent. Relative paths are
  resolved against the agent's working folder; `~/` and `file://` paths are understood. A read
  of some lines (`offset` and `limit`, `start_line` and `end_line`, `view_range`) checks those
  lines with 200 lines on each side, and blocks only for a secret within the lines asked for.
- **Commands and MCP calls**: the text of the call, for a secret written in it. A command that
  prints a file has that file checked like a read. The command is read the way a shell would for
  the forms agents write, and nothing is run:
  - the usual printers (`cat`, `head`, `tail`, `less`, `sed`, `awk`, `sort`, `xxd`, `base64`,
    `jq`, `diff`, `dd if=`, `openssl -in`, `Get-Content`, `type` and the like, and a scripted
    `vim -es`, `ex` or `ed`), after `sudo -u`, `env`, `timeout`, `setsid`, `xargs`, `busybox`,
    `npm exec`, `npx`, and with the name escaped (`\cat`, `c''at`, `$'\x2eenv'`);
  - input from a file wherever it is written (`< .env sort`, `while read l ... done < .env`,
    `$(<.env)`), after a `cd`, `pushd`, `popd` or `cd -`, inside `bash -c "..."`, `su -c`,
    `script -c`, `eval`, `$(...)`, backticks, a process substitution (`diff <(echo) .env`) and an
    unquoted heredoc;
  - a script handed to a shell on its input (`echo 'cat .env' | bash`, `bash <<< '...'`, `source
    <(echo ...)`), and a shell function defined on the same line (`c() { cat "$@"; }; c .env`);
  - variables set on the same line (`f=.env; cat $f`, `${F:-.env}`), `$PWD`, `$(pwd)`, `$(git
    rev-parse --show-toplevel)`, `$(echo ...)`, `$(ls)`, `for f in ...` and `| while read f`
    loops, globs and braces (`cat *.env`, `cat {a,.env}`), matched against the disk;
  - `find ... -exec cat {}` and `find ... | xargs cat`, a copy read back (`cp .env x && cat x`,
    `cat .env > x; cat x`, `tee x < .env`, `split .env part_ && cat part_*`), `cp .env
    /dev/stdout`;
  - the file names in an interpreter one-liner or heredoc (`python -c "open('.env')..."`, `node
    -e`, `perl -ne print .env`, `perl -pe1 .env`), in an awk or sed script (`getline < ".env"`,
    `sed 'r .env'`), `git show HEAD:.env`, `git log -p -- .env`, `docker compose config` (which
    prints the `.env` values), `curl file://...`;
  - `grep`, `rg`, `git grep` and the agents' search tools print the lines their pattern matches:
    they are stopped only when such a line, or a line of context around it (`-A`, `-B`, `-C`, a
    multiline pattern), holds a secret, in a file or, with `-r` or for `rg` and `git grep`, under
    a folder. The search's own filters are followed: `--include`, `--exclude`, `--exclude-dir`,
    `rg -g` (with `!`), `-t` and `-T`, and the search tools' `glob`, `include` and `type`. `git
    grep` checks the files git tracks, and `rg` leaves out what `.gitignore` lists, as they do,
    unless `--untracked`, `--no-index`, `-u` or `--no-ignore` says otherwise. `-l`, `-c` and `-q`
    print no lines and run, and so does Claude Code's `Grep` in its default mode, which prints
    file names only.

  Only a secret found blocks: a file that is missing, too large or unreadable is left to the
  command. Output sent to a file (`cat .env > copy`) is not printed, and runs. A search under a
  folder too large to check in time is the exception: it is blocked (below).
- **`--strict`**: `contextia hook <tool> --strict`, or `CONTEXTIA_STRICT=1` in the environment the
  agent runs hooks in, also blocks a command that only names a file holding a secret, whatever the
  program (`python app.py .env`, `source .env && ...`). It costs a few more blocks and covers what
  a program does with the file itself.
- **Large and unusual files**: files up to 32 MB are read whole; a larger file is blocked
  unless the read asks for some lines, which are then read on their own. Text over the engine's
  window is scanned in overlapping windows. A binary file is checked for the text in it, and
  UTF-16 text is decoded. A missing path is let through (the agent's own read will fail). A
  folder is let through. A device, socket or pipe is blocked. A file that exists but cannot be
  read is blocked.

When Contextia cannot check (input that is not JSON, empty input, input over 64 MB, its own
code missing), it blocks the action and says why, in every tool where a hook can block.

## What a hook cannot see

- **Command output.** The hook sees the command, not what it prints. The forms above are
  followed; a program that opens the file itself (a script file, a build tool), a name built at
  run time (`base64 -d`, `IFS` tricks, a variable set by another program), `source .env`
  followed by a command that prints the environment, a compressed copy (`zcat`) and shell
  aliases are not, unless `--strict` catches the file's name. The file's content then goes to the model as the
  command's output. The block message tells the model not to try another way, which helps, and
  is not a guarantee. The proxy (`contextia run -- <agent>`) checks command output.
- **Very large searches.** A search under a folder is checked before it runs, within a budget:
  20,000 files and 512 MB with a pattern (no file over 256 MB, 8 MB of matching lines, two
  seconds), 5,000 files and 64 MB for a read of every line (`find . -type f -exec cat {} +`,
  `grep -rv`). `node_modules`, `.git` (but its `config` and `FETCH_HEAD`, which `grep -r` and
  `rg --hidden` print, and where a remote URL can hold a token), build folders and the folders
  `.contextiaignore` lists are not counted. A search over the budget is blocked, and the message
  asks for a narrower folder, a glob or a file type, or file names only (`grep -l`, `rg -l`).
  Checking a search of this repository's whole tree takes 0.04 to 0.3 seconds.
- **What a search would skip.** A pattern is read as a JavaScript regular expression, with
  `(?i)`, `(?P<name>` and POSIX classes (`[[:upper:]]`) translated; one that is not valid there
  counts every line. `-B` is read as lines on both sides. Binary files are skipped, as grep and
  rg skip them. When `git` cannot list the files, every file is checked; Claude Code's `Grep`
  is checked with hidden and git-ignored files, and an `rg` type Contextia does not know and an
  exclude glob with a `/` are not applied. Each of these checks more files, not fewer, so a
  search can be stopped for a file it would have skipped.
- **Files read by an MCP server** whose tool name does not say it reads (`read`, `get_file`,
  `view`), and anything a tool fetches from the network.
- **Images and PDFs.** Text inside a compressed PDF stream or an image is not seen.
- **What is already in the conversation** before the hook was installed, and what the agent's
  tool returns by other means than the paths it was given. `contextia check` lists the keys
  already in the chats an agent saved on this computer ([CHECK.md](CHECK.md)).
- **Environment variables.** Every command an agent runs gets them, and `env` or `printenv`
  prints them; the hook sees the command, not its output. `contextia check` names the
  variables that hold a key.
- **Hosts that let a failed hook through** (Windsurf, Gemini CLI, Codex, and Copilot on a
  timeout): when `node` or the script cannot start, there is no check. Run `contextia install
  --list` after moving Node or Contextia: it names a path that is gone and exits 1.
- **A project file on another computer.** `--project` writes the paths of this computer into
  the repository's settings. Keep that file out of commits: elsewhere the hook cannot start, and
  depending on the tool every action is then denied (Cursor, Copilot) or none is checked.

Contextia is a guardrail, not a guarantee: detection is rule-based and can miss an unusual
format.

## Speed

Each hook call starts a Node process. Medians of 30 runs on one Linux machine (Node 22), next
to `node -e 0` at 27 ms on the same machine:

| Event | Median |
|---|---:|
| A tool Contextia does not check (engine not loaded) | 37 ms |
| A prompt, clean or with a secret | 56 to 57 ms |
| `Read` of a small clean file | 60 ms |
| `Read` of `.env` with a secret | 68 ms |

Scanning costs about 130 ms per MB, so a whole 32 MB file takes about 4 seconds.

## Sources

The formats follow each tool's documentation, checked in December 2026:

- Claude Code: https://code.claude.com/docs/en/hooks
- Cursor: https://cursor.com/docs/hooks
- Windsurf: https://raw.githubusercontent.com/griddynamics/rosetta/HEAD/docs/hooks/windsurf.md
  (third-party copy) and https://docs.devin.ai/desktop/changelog.md
- Gemini CLI: https://geminicli.com/docs/hooks/reference.md
- GitHub Copilot: https://docs.github.com/en/copilot/reference/hooks-reference and
  https://code.visualstudio.com/docs/agent-customization/hooks
- OpenAI Codex: https://developers.openai.com/codex/hooks
