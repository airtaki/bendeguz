# Testing the voice by hand

The automated tests cover the voice socket with a real server but a scripted
model and a fake speech engine (`src/api/voice.test.ts`), the web client's
audio player without a browser (`web/test/audio.test.ts`), and the iPhone
app's conversation with a fake socket and fake audio (`swift test` in
`ios/BendeguzKit`). These steps try the real thing: a model, a speech engine,
a browser, a phone and your ears. Every
answered turn is archived in `data/<persona>.db`.

You need `API_TOKEN` and `TTS_ENGINE` in `.env` (see [Voice](voice.md)). With
`TTS_ENGINE=piper`, Piper must be running.

## Start

In one terminal, Piper (skip it with ElevenLabs):

```bash
npm run piper
```

For spoken questions, whisper.cpp in another terminal (skip it with
ElevenLabs Scribe), and `STT_ENGINE` set in `.env`:

```bash
npm run whisper
```

In a second terminal, the server. Its trace (requests, tool calls, the time
to the first audio) shows up here:

```bash
npm run server
```

## From the command line

In a third terminal, ask one question over the voice socket. The answer is
printed as it comes, then the speech plays:

```bash
npm run voice -- "Milyen idő van Budapesten?"
```

Ask for something long ("Mesélj egy történetet egy macskáról.") and press
Ctrl+C while it is being written: it prints "Cancelled: the turn is
forgotten." and exits with code 130; the server traces "Voice: answer
cancelled."

## In the browser

Open <http://127.0.0.1:8787>, paste the token from `.env` and sign in.

| Check             | How                                                     | Expected                                                                                                         |
| ----------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Wrong token       | Sign in with anything else                              | "Hibás token."                                                                                                   |
| An answer         | Ask "Hány óra van most?"                                | "→ get_current_datetime" in grey, the answer as it is written, then speech; the status reads "Beszél…"           |
| Enter             | Shift+Enter, then Enter                                 | A new line, then the question is sent                                                                            |
| Stop              | Ask for a long story, press "Állj" while it speaks      | Silence at once, "Megszakítva." at the end; the next question works                                              |
| A new question    | Ask again while the last answer is still speaking       | The old speech stops, the new answer starts                                                                      |
| Server restart    | Restart the server (Ctrl+C, `npm run server`), then ask | "Az előző beszélgetés lejárt, újat kezdtem.", then the answer: the server forgot the conversation, not the facts |
| Server down       | Stop the server, then ask                               | An error line, and the page keeps working once the server is back                                                |
| Tab closed        | Close the tab, open the page again                      | The token is asked for again: it was kept for that tab only                                                      |
| Sign out          | Press "Kilépés"                                         | The sign-in form, an empty conversation; the server traces the session's `DELETE`                                |
| Without speech    | Start the server with `TTS_ENGINE=` and ask             | The answer is written, nothing plays                                                                             |
| A phone-sized tab | Open the browser's device toolbar at a phone's width    | The conversation fits, the question box stays at the bottom                                                      |

In the browser's developer tools, the console shows no Content Security
Policy errors, and the page's response headers include
`Content-Security-Policy`.

### Speaking

With `STT_ENGINE` set, a "Beszélj" button is shown next to "Küldés"; without
it, there is none.

| Check               | How                                                             | Expected                                                                                  |
| ------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The microphone      | Hold "Beszélj" the first time                                   | The browser asks for the microphone                                                       |
| Refused             | Refuse it                                                       | "A mikrofon nem használható: engedélyezd a böngészőben."                                  |
| A spoken question   | Hold "Beszélj", ask "Hány óra van most?", let go                | "Hallgatlak…" and a red button while held; "…" turns into what was heard, then the answer |
| The space key       | Click outside the question box, hold space while asking         | The same; in the question box, space types a space                                        |
| A tap               | Tap "Beszélj"                                                   | "Nem hallottam kérdést. Tartsd nyomva a gombot, amíg beszélsz."; the model is not asked   |
| Silence             | Hold it for two seconds without a word                          | The same                                                                                  |
| Interrupting        | Ask for a long story, hold "Beszélj" while it speaks, ask again | Silence at once, "Megszakítva.", then the new question and its answer                     |
| Thirty seconds      | Hold it and keep talking for more than 30 seconds               | The recording stops by itself at 30 seconds and is answered                               |
| The trace           | Look at the server's terminal                                   | "Voice: heard a question in … ms" (or "heard nothing"); never what was said               |
| Without whisper.cpp | Stop `npm run whisper`, ask aloud                               | An error line; a typed question still works                                               |

## From a phone

Set up Tailscale as in [From a phone](api.md#from-a-phone), open the server's
`https://<machine>.<tailnet>.ts.net` address on the phone and sign in.

| Check              | How                                                       | Expected                                                                            |
| ------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| An answer          | Ask "Hány óra van most?"                                  | The answer is written and spoken on the phone                                       |
| Silent switch      | Turn on the iPhone's silent switch, then ask              | The answer is still spoken                                                          |
| Locked screen      | Lock the phone for a minute, unlock, ask                  | It answers; the server traces a new `GET /v1/voice` for the same session            |
| Another network    | Turn off Wi-Fi in Settings, come back to the page, ask    | It answers                                                                          |
| No network at all  | Ask for a long story, turn on airplane mode, press "Állj" | "Megszakítva." within a few seconds; with the network back, the next question works |
| Not in the tailnet | Turn off Tailscale on the phone, open the address         | No connection                                                                       |
| Speaking           | Hold "Beszélj", ask, let go                               | The answer, spoken on the loudspeaker, not on the quiet earpiece                    |
| Holding on a phone | Hold "Beszélj" for a few seconds                          | No text selection or menu comes up, the page does not scroll                        |
| The first press    | Reload the page, then hold "Beszélj" at once              | It records; if not, "Tartsd nyomva…" and the second press does                      |
| Silent switch      | With the silent switch on, ask aloud                      | The answer is still spoken                                                          |

## The iPhone app

Install it as in [iPhone app](iphone.md), with the server reachable through
Tailscale, `TTS_ENGINE` and `STT_ENGINE` set.

| Check              | How                                                                | Expected                                                                                      |
| ------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| First start        | Open the app the first time                                        | The settings: the server's address and the token                                              |
| Wrong token        | Save a wrong token, then ask                                       | "Hibás token: írd be újra a beállításokban."                                                  |
| The microphone     | Ask aloud the first time                                           | iOS asks for the microphone once; never again, not after a locked screen either               |
| Refused            | Refuse it, then ask                                                | "A mikrofont a Beállítások › Bendegúz alatt engedélyezheted."                                 |
| At rest            | Look at the eye                                                    | A faint red glow, breathing slowly; "KÉSZENLÉT"                                               |
| Holding            | Hold the big button, ask "Hány óra van most?", let go              | "FIGYELEK" and a turning ring while held; what was heard, then the answer, written and spoken |
| Toggle             | Tap the small button, ask, tap it again                            | The button turns red while it listens; the same answer                                        |
| The eye speaks     | Watch the eye during an answer                                     | It pulses with the speech, and dims in its pauses                                             |
| A tap              | Tap the big button                                                 | "Nem hallottam kérdést."; the model is not asked                                              |
| Stop               | Ask for a long story, press the square while it speaks             | Silence at once; the next question works                                                      |
| A new question     | Ask again aloud while the last answer still speaks                 | The old speech stops, the new answer starts                                                   |
| Locked, listening  | Tap the small button, start asking, lock the phone, finish, unlock | Still listening after the lock; tapping the button again sends it, and the answer comes       |
| Locked, answering  | Ask for a long story, lock the phone while it speaks               | The answer is spoken to its end with the screen locked                                        |
| The end of a turn  | Listen to the speaker as an answer ends                            | No click or noise                                                                             |
| Server restart     | Restart the server, then ask                                       | "Az előző beszélgetés lejárt, újat kezdtem.", then the answer                                 |
| Server down        | Stop the server, then ask                                          | "A szerver nem érhető el.", and the app works once the server is back                         |
| A phone call       | Call the phone while it answers                                    | The speech stops, "A hangot elvette egy hívás vagy egy másik app."                            |
| Restart the app    | Close the app in the app switcher, open it again                   | No settings asked for: the address and the token were kept                                    |
| A new conversation | In the settings, tap "Új beszélgetés", ask what was said before    | It does not know: the server forgot the conversation, not the facts                           |
| Silent switch      | With the silent switch on, ask aloud                               | The answer is still spoken                                                                    |

## The socket without a client

With the token in the shell, as in [Testing the API by hand](api-manual-testing.md):

```bash
export API_TOKEN=$(grep '^API_TOKEN=' .env | cut -d= -f2-)
```

Not a WebSocket request: `426 {"error":"Expected a WebSocket upgrade"}`.

```bash
curl -i http://127.0.0.1:8787/v1/voice
```

A ticket that is wrong, used, or older than 30 seconds: `401`.

```bash
curl -i -H "Connection: Upgrade" -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  "http://127.0.0.1:8787/v1/voice?ticket=wrong"
```

With a fresh ticket (`POST /v1/sessions/<sessionId>/voice`) the same command
answers `101 Switching Protocols` and stays open; Ctrl+C ends it, and the same
ticket then answers `401`.
