# API and web client

`npm run server` serves an HTTP API for other front ends, the web client that
comes with it and, [through Tailscale](#from-a-phone), a phone. It is closed by
default: it does not start without a token, every request must carry it, and it
listens on this machine only. Why it is built this way is in
[Design decisions](design-decisions.md#api-and-web-client).

- [Starting the server](#starting-the-server)
- [HTTP API](#http-api)
- [Voice socket](#voice-socket)
- [Web client](#web-client)
- [From a phone](#from-a-phone)

## Starting the server

Set `API_TOKEN` in `.env` (generate one with `openssl rand -base64 32`) and
start the server; it listens on `http://127.0.0.1:8787` by default:

```bash
npm run server
```

`API_HOST` and `API_PORT` change where it listens. Web pages on other origins
may call it only if they are listed in `API_CORS_ORIGINS`.

## HTTP API

Then, with the same token in the shell's `API_TOKEN`:

```bash
curl http://127.0.0.1:8787/health                     # no token needed
curl -X POST -H "Authorization: Bearer $API_TOKEN" \
  http://127.0.0.1:8787/v1/sessions                   # → {"sessionId":"…"}
curl -N -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" -d '{"text": "Hány óra van?"}' \
  http://127.0.0.1:8787/v1/sessions/<sessionId>/messages
curl -X DELETE -H "Authorization: Bearer $API_TOKEN" \
  http://127.0.0.1:8787/v1/sessions/<sessionId>
```

A message's answer streams back as server-sent events, named as the agent's
events; `data` is JSON:

```
event: text          data: {"text":"Megnézem. "}
event: tool_call     data: {"name":"get_current_datetime","arguments":"{}"}
event: tool_result   data: {"name":"get_current_datetime","result":"{…}"}
event: done          data: {"answer":"Kedd reggel kilenc óra van."}
event: error         data: {"message":"…"}
```

A session answers one message at a time (409 while it is busy), a message is
1–4000 characters, and an unknown or expired session is a 404.

## Voice socket

Ask for a ticket, then open `ws://127.0.0.1:8787/v1/voice?ticket=<ticket>`
within 30 seconds:

```bash
curl -X POST -H "Authorization: Bearer $API_TOKEN" \
  http://127.0.0.1:8787/v1/sessions/<sessionId>/voice   # → {"ticket":"…","listen":true}
```

The client sends JSON text: `{"type":"message","text":"…"}` asks a question,
`{"type":"cancel"}` stops the answer. The server sends the agent's events as
JSON with a `type` (`text`, `tool_call`, `tool_result`, `done`), and the speech
as binary frames of 16-bit mono PCM. With `TTS_ENGINE` set, a turn starts with
`{"type":"audio_start","sampleRate":22050}` and ends with
`{"type":"audio_end"}`, after `done`; without it, it ends with `done`. A failed
turn ends with `{"type":"error","message":"…"}`, a cancelled one with
`{"type":"cancelled"}`.

With `STT_ENGINE` set (`listen` is true), a question may be spoken:
`{"type":"speech_start","sampleRate":16000}`, the recording as binary frames of
16-bit mono PCM at 16 kHz, then `{"type":"speech_end"}`. The server answers
`{"type":"transcript","text":"…"}` with what it heard, then the turn as for a
typed question; an empty transcript (silence, or nothing understood) ends it.
Not JSON, an unknown message, audio outside a recording, a recording over 30
seconds, or a second question while one is answered closes the socket with
code 1008. Every message counts as using the session; a socket silent past its
30 idle minutes finds it ended (code 4404).

`npm run voice` tries all this against the running server, with the token from
`.env`: it prints the answer as it comes, saves the speech as a WAV file and
plays it on macOS; Ctrl+C cancels the answer.

```bash
npm run voice -- "Milyen idő van Budapesten?"
```

[Testing the API by hand](api-manual-testing.md) walks through every endpoint
and the error cases with curl.

## Web client

With the server running, open <http://127.0.0.1:8787>, sign in with the API
token, and ask: the answer is written and, with `TTS_ENGINE` set, read aloud as
it comes. "Állj" stops it. With `STT_ENGINE` set, hold "Beszélj" (or the space
key) while asking aloud; the browser asks for the microphone the first time.
[Testing the voice by hand](voice-manual-testing.md) walks through the web
client, `npm run voice` and the voice socket's error cases.

## From a phone

Install [Tailscale](https://tailscale.com/download) on the machine running the
server and on the phone, signed in to the same tailnet. In the admin console's
DNS page, turn on MagicDNS and HTTPS certificates (this publishes the machine
names in public certificate logs). Then, on the server's machine, with
`API_HOST` left empty:

```bash
tailscale serve --bg 8787
```

It keeps serving after a restart. `tailscale serve status` shows the address,
`https://<machine>.<tailnet>.ts.net`: open it on the phone and sign in with the
token. On macOS the command is part of the Tailscale app
(`/Applications/Tailscale.app/Contents/MacOS/Tailscale`). To stop serving:

```bash
tailscale serve --https=443 off
```

The same address works in the [iPhone app](iphone.md), which keeps answering
with the screen locked.
