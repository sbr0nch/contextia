# The proxy between an agent and the model API: the secret never reaches the API.
Output docs/media/cli-proxy.gif
Output docs/media/cli-proxy.mp4
# VHS reads Set only before the first action: the size goes before the shared setup.
Set Width 1200
Set Height 660
Source docs/tapes/setup.tape

Hide
Type "node $REPO/docs/tapes/upstream.mjs & sleep 0.3; clear" Enter
Sleep 600ms
Show

Type "(contextia proxy --mode redact --upstream http://127.0.0.1:9999 &); sleep 1" Sleep 400ms Enter
Sleep 1.8s
Type "cat prompt.json" Sleep 400ms Enter
Sleep 2s
Type "curl -s localhost:8787/v1/messages -d @prompt.json -o /dev/null" Sleep 400ms Enter
Sleep 4s
