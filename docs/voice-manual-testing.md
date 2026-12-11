# Testing the voice by hand

The automated tests cover the voice socket with a real server but a scripted
model and a fake speech engine (`src/api/voice.test.ts`), and the web client's
audio player without a browser (`web/test/audio.test.ts`). These steps try
the real thing: a model, a speech engine, a browser and your ears. Every
answered turn is archived in `data/<persona>.db`.

You need `API_TOKEN` and `TTS_ENGINE` in `.env` (see the README). With
`TTS_ENGINE=piper`, Piper must be running.

## Start

In one terminal, Piper (skip it with ElevenLabs):

```bash
npm run piper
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
