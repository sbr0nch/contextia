# --reversible: the API gets a placeholder, the answer streams back with the real value in it.
Output docs/media/cli-reversible.gif
Output docs/media/cli-reversible.mp4
# VHS reads Set only before the first action: the size goes before the shared setup.
Set Width 1320
Set Height 430
Source docs/tapes/setup.tape

Hide
Type "node $REPO/docs/tapes/upstream.mjs & sleep 0.3; jq '. + {stream: true}' prompt.json > ask.json; text_of_stream() { sed -un 's/^data: //p' | jq --unbuffered -rj '.delta.text // empty'; echo; }; clear" Enter
Sleep 600ms
Show

Type "(contextia proxy --reversible --upstream http://127.0.0.1:9999 &); sleep 1" Sleep 400ms Enter
Sleep 1.8s
Type "jq -r '.messages[0].content' ask.json" Sleep 400ms Enter
Sleep 1.6s
Type "curl -sN localhost:8787/v1/messages -d @ask.json | text_of_stream" Sleep 400ms Enter
Sleep 6s
