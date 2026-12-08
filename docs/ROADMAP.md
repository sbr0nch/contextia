# Roadmap

What is planned next, roughly in order. Nothing here has a date.

## Getting it to people

- Publish 2.3.0 on npm and in the Chrome, Firefox and Edge stores.

## Extension

- Check text files that are attached or dropped into a chat. Today only what is typed or pasted
  is checked.
- Safari.

## Agents and editors

- Restore `--reversible` values while a response streams, instead of holding it until it ends.
- Chats built into editors (Cursor, Copilot Chat in VS Code and JetBrains), which do not go
  through a proxy the user can set.

## Detection

- An optional check of whether a key found is still live, off by default because it means a
  network request to the provider.
- Keep measuring false alarms on third-party code before each new detector ships, and publish
  the numbers with the release.

## Teams

- One place to set the policy for every install and to see the counts they export. Today each
  browser reads the policy from its own managed storage, and the CLI writes counts to a local
  file a SIEM can collect.
