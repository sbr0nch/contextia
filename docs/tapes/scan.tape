# contextia scan on a deploy log: every secret, on its line, masked. Then the clean copy.
Output docs/media/cli-scan.gif
Output docs/media/cli-scan.mp4
# VHS reads Set only before the first action: the size goes before the shared setup.
Set Width 1200
Set Height 620
Source docs/tapes/setup.tape

Type "contextia scan deploy.log" Sleep 500ms Enter
Sleep 3s
Hide
Type "clear" Enter
Show
Type "contextia redact deploy.log" Sleep 500ms Enter
Sleep 3.5s
