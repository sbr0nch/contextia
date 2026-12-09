# contextia scan --verify on keys found in an old repository: each key is asked of its own
# provider. The keys are fake, so every provider that can be asked says no. Needs network.
Output docs/media/cli-verify.gif
Output docs/media/cli-verify.mp4
# VHS reads Set only before the first action: the size goes before the shared setup.
Set Width 1320
Set Height 760
Set WaitTimeout 60s
Source docs/tapes/setup.tape

Type "contextia scan --verify old-keys.env" Sleep 500ms Enter
Wait /^\$\s*$/
Sleep 6s
