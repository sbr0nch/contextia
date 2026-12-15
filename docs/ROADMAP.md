# Roadmap

What is planned next, roughly in order. Nothing here has a date.

## Getting it to people

- Publish 2.4.2 in the Chrome and Firefox stores, and the listing in Italian, Spanish, German
  and French on Chrome. Edge runs the Chrome Web Store version.

## Extension

- Read the text inside PDFs attached to a chat. Today text files and Word, Excel, PowerPoint
  and OpenDocument files are checked; PDFs, images and other files pass untouched. A PDF
  reader is a large library to ship and keep up to date, which is why it is not there yet.
- Safari.

## Agents and editors

- See the output of a command an agent runs. A hook sees the command before it runs, not what
  it prints, so `printenv` or a script that prints a file is stopped only by the proxy.
- `contextia check`: read Windsurf's chats, and the chats of the desktop apps of ChatGPT and
  Claude where they keep any on the computer.

## Detection

- Keep measuring false alarms on third-party code before each new detector ships, and publish
  the numbers with the release.

## Teams

- One place to set the policy for every install and to see the counts they export. Today each
  browser reads the policy from its own managed storage, and the CLI writes counts to a local
  file a SIEM can collect.
