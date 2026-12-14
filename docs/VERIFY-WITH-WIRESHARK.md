# Check it yourself with Wireshark

Contextia makes two claims you can check without taking our word for it:

1. what leaves your computer for the AI holds placeholders (`[EMAIL_1]`), not your values;
2. the extension sends nothing anywhere else: no account, no analytics, no server of ours.

[Wireshark](https://www.wireshark.org) (free, open source) records what your computer sends.
The check takes about fifteen minutes. Wireshark only watches: it does not change the traffic, so
it is a way to check Contextia, not a part of it.

You need Wireshark for Windows (the installer includes Npcap; leave its options as they are),
Chrome or Edge with Contextia, and a test value nobody else has. The steps below use
`zebra42@example.com` and the test IBAN `CH93 0076 2011 6238 5295 7`.

## 1. Let Wireshark read the browser's traffic

Traffic to an AI chat is encrypted. The browser can write the keys of its connections to a file
on your computer, which Wireshark then uses to read them. The file stays on your computer.

1. Close Chrome completely: every window, and Chrome in the system tray. In Task Manager there
   should be no `chrome.exe` left.
2. Open PowerShell and run:

   ```powershell
   $env:SSLKEYLOGFILE = "$env:USERPROFILE\Desktop\tls-keys.txt"
   Start-Process chrome -ArgumentList '--disable-quic'
   ```

   For Edge, write `msedge` instead of `chrome`. The setting holds only for the browser started
   from this window; nothing is changed for good. `--disable-quic` makes the browser use HTTP/2,
   which Wireshark reads in full.
3. In Wireshark: **Edit › Preferences › Protocols › TLS**, and under
   **(Pre)-Master-Secret log filename** choose `tls-keys.txt` on your desktop. OK.

## 2. Record one message

1. In Wireshark, double-click your internet connection (Wi-Fi or Ethernet). It starts recording.
2. In the browser, open ChatGPT, Claude or Gemini. In Contextia's toolbar popup set the mode to
   **Auto-redact before send**, and in Settings turn on **Personal data**.
3. Type `Please write to zebra42@example.com about the refund to CH93 0076 2011 6238 5295 7`.
   The box shows `[EMAIL_1]` and `[IBAN_1]`. Send it.
4. In Wireshark, stop the recording (the red square).

## 3. Look

Type each filter into the bar at the top of Wireshark and press Enter:

| Filter | What you should see |
|---|---|
| `http2 contains "EMAIL_1"` | at least one line: the message as it left, with the placeholder |
| `http2 contains "zebra42"` | nothing: the address did not leave |
| `http2 contains "6238"` | nothing: the IBAN did not leave |
| `dns.qry.name contains "contextia" or tls.handshake.extensions_server_name contains "contextia"` | nothing: the extension did not contact us |

Click a line found by the first filter: the **Decrypted TLS** tab at the bottom shows the
request as it was sent.

To see that the check can fail, set the mode to **Off**, record and send the same sentence again:
`http2 contains "zebra42"` now finds it.

We ran this check on a local copy of a chat page (Chromium with Contextia, Wireshark 4.2). In
Auto-redact, `EMAIL_1` was found and `zebra42` and `6238` were not; with the extension off,
`zebra42` and `6238` were found.

## 4. Clean up

Delete `tls-keys.txt` and the recording: with the two together, anyone can read that session.
Close the browser; it starts normally the next time.

## The command-line proxy

`contextia proxy` sits between your AI agent and its API, so there are two legs:

- **agent to proxy**, on your computer (`127.0.0.1:8787`, not encrypted). It holds your original
  request and never leaves the computer. In Wireshark it is on the interface **Adapter for
  loopback traffic capture**, filter `tcp.port == 8787`.
- **proxy to API**, encrypted. This is what leaves. To read it, start the proxy like this:

  ```powershell
  $env:NODE_OPTIONS = "--tls-keylog=$env:USERPROFILE\Desktop\tls-keys-proxy.txt"
  contextia proxy
  ```

  The proxy prints a warning that it writes its keys to a file: that is what this check needs.
  Choose `tls-keys-proxy.txt` in Wireshark as above, record your internet connection, and send a
  prompt with a test key in it (`AKIAIOSFODNN7EXAMPLE`). `http contains "AKIA"` finds nothing,
  `http contains "redacted"` finds the request. Delete the file afterwards.

We ran this with the standalone binary against a local stand-in for the API: the key was on the
`8787` leg and not on the one that leaves.

## A recording you already have

Wireshark can also tell you which secrets are in a recording. **File › Export Objects › HTTP ›
Save All** writes the bodies of the requests and responses to a folder (with the keys file set as
above for encrypted traffic), and Contextia scans that folder:

```powershell
contextia scan --personal C:\path\to\the\folder
```
