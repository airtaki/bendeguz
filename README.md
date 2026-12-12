# Bendegúz

[![CI](https://github.com/airtaki/bendeguz/actions/workflows/ci.yml/badge.svg)](https://github.com/airtaki/bendeguz/actions/workflows/ci.yml)

Bendegúz is a local-first personal AI agent that speaks Hungarian. It is a
small TypeScript tool-calling agent that runs on a local model through
[Ollama](https://ollama.com) or on OpenAI, and controls my smart home lights
through [Wizsla](https://github.com/airtaki/wizsla), my own REST API for Wiz
bulbs.

By default it talks as Bendegúz: calm, discreet and attentive, a butler of
sorts, only younger. The other persona, Proxima, is curious, warm and playful.
A persona is the same on every model, and each has a long-term memory of its
own; more can be added as Markdown files and chosen at startup. Bendegúz is
named after my first PC program, written in dBase in 1994.

## What it can do

| Tool                   | What it does                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `calculate`            | Evaluates a math expression precisely ([math.js](https://mathjs.org))                     |
| `get_current_datetime` | Local date, time, weekday and time zone                                                   |
| `wait`                 | Waits up to a minute, e.g. between two light changes                                      |
| `geocode_city`         | Coordinates of a city ([Open-Meteo](https://open-meteo.com))                              |
| `get_weather`          | Current weather at given coordinates (Open-Meteo)                                         |
| `light_control`        | Switches the lights of a room, sets brightness, colour, scene                             |
| `remember`             | Saves a fact to long-term memory, or rewrites one                                         |
| `forget`               | Deletes a fact from memory, when asked to                                                 |
| `set_memory_limit`     | Changes the size of the memory, when asked to (up to a fixed maximum)                     |
| `search_conversations` | Searches earlier conversations by keywords and dates                                      |
| `web_search`           | Searches the web: the best few pages, with an excerpt each ([Tavily](https://tavily.com)) |

A session, with the tool calls traced in grey on stderr:

```
> Milyen idő van most Budapesten?
→ geocode_city {"city":"Budapest"}
← {"name":"Budapest","country":"Hungary","latitude":47.49835,"longitude":19.04045}
→ get_weather {"latitude":47.49835,"longitude":19.04045}
← {"time":"2026-12-05T20:15","temperature_celsius":-0.6,"wind_speed_kmh":6.5,…}

Budapesten most derült az idő, a hőmérséklet −0,6 °C, a szél pedig 6,5 km/h körüli.
```

_("What is the weather like in Budapest now?" – "Clear sky in Budapest, −0.6 °C,
with a wind of about 6.5 km/h.")_

Room names are understood the way people say them in Hungarian:
"kapcsold fel a lámpát a **hálóban**" ("turn on the light in the bedroom")
finds the `bedroom` room.

The persona decides on its own what is worth remembering – about me, the home,
plans, what we talked about – and saves it as short facts. They are part of
every conversation, also after a restart. `npm run memory` prints them exactly
as stored, without a model in between.

Every conversation is archived too, but not sent to the model: when I ask
about something we talked about before that is not among the facts, it
searches the archive.

It can also speak, in the cloud through [ElevenLabs](https://elevenlabs.io)
or locally through [Piper](https://github.com/OHF-Voice/piper1-gpl): the
answer is read aloud sentence by sentence while it is still being written.
The API streams it over a WebSocket together with the text, and a small web
page served by the API plays it: ask in writing, listen to the answer.

A native iPhone app asks aloud too, through the same socket. A red eye
glows while it waits, and pulses with the speech while it answers. A question
started in the app goes on when the screen locks: it is heard, answered and
spoken with the phone in a pocket.

## Architecture

```mermaid
flowchart LR
  cli["cli.ts<br/>(prompt loop)"] --> config["config.ts<br/>env + .env, validated"]
  cli --> app["app.ts<br/>(composition root, sessions)"]
  server["server.ts<br/>(HTTP server)"] --> config
  server --> routes["api/routes.ts<br/>createApi: auth, routes"]
  routes --> sessions["api/sessions.ts<br/>createSessionStore"]
  routes --> turn["turn.ts<br/>runTurn: one answer, spoken"]
  web["web/public<br/>(web client)"] -. "HTTP + voice socket" .-> routes
  ios["ios/<br/>(iPhone app)"] -. "HTTP + voice socket" .-> routes
  sessions --> app
  app --> llm["llm/client.ts<br/>createLlm"]
  app --> wizsla["integrations/wizsla<br/>createWizslaClient"]
  app --> tavily["integrations/tavily<br/>createTavilyClient"]
  app --> tts["voice/tts.ts<br/>createTts"]
  app --> tools["tools/index.ts<br/>createTools"]
  app --> agent["llm/agent.ts<br/>createAgent"]
  app --> memory["memory/<br/>facts, conversation archive"]
  tools --> wizsla
  tools --> tavily
  tools --> memory
  agent --> llm
  agent --> exec["tools/define.ts<br/>executeTool"]
  llm --> providers[("OpenAI / Ollama<br/>OpenAI-compatible API")]
  wizsla --> api[("Wizsla REST API")]
  tavily --> search[("Tavily search API")]
  speak["speak.ts<br/>(one spoken answer)"] --> app
  speak --> turn
  turn --> speech["voice/speech.ts<br/>createSpeech"]
  speech --> tts
  tts --> eleven[("ElevenLabs<br/>WebSocket TTS")]
  tts --> piper[("Piper<br/>local HTTP server")]
  memory --> db[("SQLite<br/>data/&lt;persona&gt;.db")]
```

```
src/
  cli.ts                  the command line: runs the prompt loop (npm run cli)
  server.ts               the HTTP API server (npm run server)
  speak.ts                one question, answered aloud (npm run speak)
  transcribe.ts           a recording written down (npm run transcribe)
  whisper.ts              starts whisper.cpp's server (npm run whisper)
  stt-bench.ts            measures speech recognition (npm run stt-bench)
  voice-client.ts         one question over the voice socket (npm run voice)
  app.ts                  wires everything together, starts conversations
  turn.ts                 runTurn: one answer streamed, spoken and archived
  show-memory.ts          prints the long-term memory (npm run memory)
  config.ts               reads and validates the settings
  persona.ts              lists and loads the personas in personas/
  api/
    routes.ts             createApi: the HTTP routes, token check, CORS
    sessions.ts           createSessionStore: the clients' conversations
    tickets.ts            createTicketStore: single-use voice socket tickets
    voice.ts              voiceSocket: the voice socket's protocol
    protocol.ts           what the routes share: message limits, errors
    listen.ts             listen: serves the API and its WebSockets
  llm/
    client.ts             createLlm: one streaming call for both providers
    agent.ts              createAgent: the conversation and the tool-call loop,
                          streamed as events
    history.ts            trimHistory: forgets the oldest turns beyond a budget
  memory/
    database.ts           opens the SQLite database, migrates its schema
    facts.ts              createFactStore: the facts and the memory limit
    archive.ts            createConversationArchive: every turn, searchable
    prompt.ts             the memory section of the system prompt
  tools/
    define.ts             defineTool, executeTool, JSON schemas for the model
    index.ts              the tool registry
    *.tool.ts             the tools
  integrations/
    open-meteo.ts         geocoding and current weather
    tavily.ts             web search
    elevenlabs.ts         streaming text-to-speech over a WebSocket
    piper.ts              local text-to-speech, a request per sentence
    whisper.ts            local speech-to-text: whisper.cpp's server, started and called
    elevenlabs-stt.ts     speech-to-text with ElevenLabs Scribe
    wizsla/
      client.ts           typed client for the lights API
      rooms.ts            free-form (Hungarian) room name resolution
  voice/
    sentences.ts          createSentenceChunker: streamed text → sentences
    speech.ts             createSpeech: an answer's events → audio, in order
    tts.ts                the TtsEngine interface, createTts
    stt.ts                the SttEngine interface, createStt, the silence check
    wav.ts                writes and reads WAV files
  bench/
    common-voice.ts       reads Common Voice, takes a fixed sample
    wer.ts                word and character error rates
  libs/
    ffmpeg.lib.ts         any audio file, or the microphone, as raw PCM
    http.lib.ts           fetch with a timeout that validates every response
    log.lib.ts            trace output on stderr
    print.lib.ts          prints a streamed answer on stdout
    queue.lib.ts          an async queue: callbacks in, for await out
    time.lib.ts           local date and time as ISO 8601
web/
  public/                 the web client, served at / (no build step)
    index.html, style.css the page
    app.js                the conversation over the voice socket
    audio.js              plays the speech as it arrives
    recorder.js           records a spoken question, at 16 kHz
    capture-worklet.js    hands the microphone's samples to the page
  test/                   its tests (Vitest, no browser)
  tsconfig.json           type checks the JavaScript through its JSDoc
ios/
  Bendeguz.xcodeproj      the iPhone app's project (Xcode, no generator)
  Signing.xcconfig        signing settings; your team in Signing.local.xcconfig
  Bendeguz/               the app: SwiftUI, thin
    BendeguzApp.swift     the app, and which screen it shows
    Audio/VoiceAudio.swift  the microphone, the speech and its loudness
    Conversation/         the red eye, the buttons, the conversation's text
    Settings/             the server's address, the token in the Keychain
    Assets.xcassets       the app icon
  BendeguzKit/            a Swift package: what the app does, tested on a Mac
    Sources/BendeguzKit/
      VoiceProtocol.swift the voice socket's messages, typed
      ServerAPI.swift     sessions and tickets over HTTP
      VoiceChannel.swift  the voice socket; a new session when one expires
      Conversation.swift  one question at a time: listen, ask, answer, stop
      Speech.swift        PCM in, loudness, the 30-second cap
      SpeechConverter.swift  the microphone at 16 kHz
    Tests/                its tests (Swift Testing, fakes for socket and audio)
  Tools/
    render-app-icon.swift draws the app icon
personas/
  bendeguz.md             the default persona: the system prompt for every model
  proxima.md              another persona, chosen with PERSONA=proxima
ollama/
  *.Modelfile             runtime settings of a local model, without a persona:
                          Qwen 3.5 9B for a laptop, Gemma 4 31B for 64 GB
data/
  bendeguz.db             a persona's memory (created on first run, not in git)
  voices/                 Piper's voices (downloaded, not in git)
  models/whisper/         whisper.cpp's models (downloaded, not in git)
  cv-corpus-…/hu/         Common Voice, to measure with (downloaded, not in git)
  bench/                  measurements: every clip, and the audio converted once
```

**The agent loop.** Each question is added to the conversation and sent to the
model with the tool definitions. If the model asks for tools, they run, their
results go back to the model, and it is asked again – until it answers in
text, or after 8 rounds at most. If a round fails (say the LLM server is
down), its messages are dropped, so the conversation is not left half-written.
After each answer, the oldest turns are forgotten if the conversation has grown
beyond its budget.

## Design decisions

**One code path for local and cloud models.** Ollama serves an
OpenAI-compatible API, so both providers use the official `openai` SDK. The
difference is reduced to configuration: base URL, key, model and request
parameters. The agent only sees `llm.stream({ messages, tools })`.

**One persona for every model, runtime settings per model.** Who the agent is
does not depend on the model: the persona is a Markdown file the app sends as
the system prompt, to a local model and to OpenAI alike. How a local model runs
does depend on it – Qwen and Gemma want different sampling parameters – so
those live in one Modelfile per base model, which also sets what Ollama's
OpenAI-compatible API cannot (`num_ctx`, `top_k`, `min_p`). Trying another
local model means adding a Modelfile, not copying the persona. The persona's
style examples are part of the system prompt, not few-shot `MESSAGE`s: Ollama
sends those as real conversation history, and the model then "remembered"
questions nobody had asked.

**A memory per persona.** `PERSONA` chooses who talks, and each persona keeps
its facts and conversations in its own database file. A persona is a companion
that gets to know the user itself; with a shared memory its archive would
quote what another persona said as its own words. Separate files also need no
schema change, and two personas can run side by side in two terminals. Even
the same persona can: the database uses write-ahead logging, and a write
waits for the other terminal instead of failing.

**Answers stream, as events.** The model's answer is shown as it is written,
also what it says before a tool call ("I'll check"). The agent yields events
(text, tool call, tool result, done) that any front end can render: the
command line prints them, and a voice front end will read them aloud. A turn
that fails or is cancelled is dropped from the history whole. Streamed tool
calls are put together by a small builder of our own instead of the SDK's
stream helper, which parses arguments as they arrive: the agent must see the
garbled arguments a model sometimes sends, to clean them up itself. An aborted
stream is an error, never a shorter answer: the SDK would end it quietly. A
local model's thinking is not shown, but it stays in the history until the
turn is over: without it, Qwen tends to write its answer after a tool call
into its thinking, and the answer comes out empty. Then it is dropped, as
Gemma's and Qwen's model cards ask, and so that it does not fill the history.
Thinking can also be turned off with `LLM_THINKING=off`, which Ollama takes as
`reasoning_effort: "none"`: a large local model may think for a minute before
its first word, which no streaming can hide.

**Speech, a sentence at a time.** A speech engine needs whole sentences for
the right intonation, but waiting for the whole answer would make the user
wait for the model and the engine one after the other. So the streamed text
is cut into sentences, and each goes to the engine as soon as the next one
has begun. In Hungarian a period is not always a sentence end: ordinal
numbers ("a 3. fázis", "december 10. reggel") and abbreviations ("pl.") have
one too. One rule covers both: a period followed by a lowercase word ends
no sentence. The text between two tool calls is one stretch of speech, so
"Megnézem." is heard while the tool runs, and each stretch gets its own
ElevenLabs connection, opened when its first sentence is ready: none waits
idle through a tool call. Engines sit behind a small `TtsEngine` interface
(sentences in, PCM audio out, both streamed), so the rest does not know
which one speaks. The command line stays text only: speech is added on the
voice path, never by changing how the text is written. Numbers and units are
left to the engine: ElevenLabs' text normalization reads "4,8 °C" as "négy
vessző nyolc Celsius-fok" (without it the models say "degC"), and Piper's
espeak-ng reads Hungarian numbers and dates too.

**Piper as a service of its own.** Piper runs as its own HTTP server, like
Ollama, and Bendegúz only calls it: the voices stay loaded between
sentences, the Python side needs no bridge in the TypeScript code, and the
GPL-licensed program is used, not built in. A sentence is one request, and
the next one is asked for after it: synthesis is several times faster than
speech, so the audio should stay ahead of playback. One server serves every persona, since the
voice is chosen per request. Piper's server answers in its default voice
when it does not have the one asked for, with nothing but a log line, so
the engine checks the voice once before the first sentence and refuses an
unknown one. Piper is installed with [uv](https://docs.astral.sh/uv/) on
Python 3.14: onnxruntime, which it runs on, has no build for 3.15 yet.

**Speech recognition, a recording at a time.** Questions are spoken while a
button is held, so the whole recording is there when the button is let go:
it goes to the speech engine in one piece, with no streaming to build. Both
engines hear the same format, 16 kHz mono PCM, so neither converts. The local
one is whisper.cpp's own server, kept apart like Piper: the model stays
loaded, and the language is sent with every request. Whisper does not answer
silence with nothing: it makes up a sentence that sounded like an ending in
its training data, such as "Köszönöm, hogy megnézted!". So a recording that
is too short or too quiet never reaches the engine, the server drops the
silent parts (voice activity detection) and leaves out tokens that are not
speech, and nothing heard is an empty answer, not a question.

**A speech model chosen by measurement.** Whisper comes in sizes from tiny
to large, and each in quantised builds; which is good enough in Hungarian,
and fast enough on a given machine, is measured, not guessed.
`npm run stt-bench` runs each model on the same fixed sample of Common
Voice's Hungarian test set (sentences read by over a thousand volunteers,
none of them seen in training) and reports the word and character error
rates with the time per clip. The sample is chosen by a hash of the file
names, so it is the same on every machine; every model gets a server of its
own, started like `npm run whisper`, and goes through the same code as
Bendegúz. The comparison has known weaknesses: a model that writes "40"
where "negyven" was read counts as wrong (the report says how often digits
came up); a compound written apart ("nagy mértékben" for "nagymértékben")
is two word errors, so in Hungarian the character error rate tells more;
and Common Voice is read sentences, not spoken commands, so it ranks the
models rather than predicting their accuracy at home.

**The tool schema is the single source of truth.** Each tool declares its
arguments once, as a [zod](https://zod.dev) schema. It validates the model's
arguments at run time, gives the tool typed arguments, and is turned into the
JSON schema the model sees.

**Tool errors are answers, not exceptions.** `executeTool` never throws: an
unknown tool, malformed JSON, an invalid argument or a failing API call comes
back to the model as a readable message, so it can correct its call or explain
the problem. Invalid arguments list every failing field. A question may take
at most eight model calls, and the last one may only answer, not call a tool:
when the limit is reached, the user still hears what was done and what was
not, instead of a bare error. The conversation keeps only the arguments a tool
declares (`{}` for malformed ones): models sometimes leak their internal
reasoning into tool arguments, and that text is not sent back to them.

**Every boundary is validated.** zod checks what comes in at each edge, not
only the model's tool arguments: the settings at startup, and every response
from an external API. `fetchJson` takes a schema and returns its inferred
type, so there is no `any` in between, and a changed API fails with a clear
"unexpected response" error instead of an `undefined` deep inside a tool.
Every call is limited in time too: 10 seconds for the tools' APIs; for the
model, a minute (five for a slow local model) until its answer starts, with
one retry, and as long again between two pieces of it; and an OpenAI answer
is capped at 1000 tokens. A stuck or runaway call ends in a visible error, not
in a silent wait.

**Guarding the OpenAI account.** On Chat Completions, OpenAI does not let
`gpt-6-luna` think and call tools at once, so it runs without thinking. Then it
sometimes thinks aloud into its tool arguments, and now and then OpenAI's safety
system blocks a request. That leaked text is cleaned out of the conversation, a
blocked request ends in an error that says so, and it is not retried. Every
request also carries a random id of this installation as `safety_identifier`:
should OpenAI ever block it, it blocks this Bendegúz, not the whole OpenAI
account.

**A composition root instead of globals.** Modules do not read the environment
or create clients on import. `app.ts` builds the clients, the memory and the
tools from the configuration once, and passes them in; a front end (now the
command line) only asks it for a new conversation. That is what makes the
agent testable with a scripted fake model and the light tool with a fake API
client, without network access.

**Configuration fails fast and completely.** Settings come from the
environment, falling back to `.env`, and are validated at startup with zod:
every problem is reported at once, not one per restart. `process.env` itself
is never modified. Wizsla is optional: without it the light tool is simply not
offered to the model.

**Least privilege, when it pays off.** Wizsla has `read`, `control` and `admin`
keys. Bendegúz uses one `control` key, because its only Wizsla tool needs to
both read rooms and switch lights. The client takes its key as a parameter, so
a future read-only tool (e.g. "are the lights on?") can get a `read` key of
its own – then a prompt-injected model could not switch anything through it.

**Web pages are information, not instructions.** `web_search` is the only tool
that brings text written by strangers into the conversation, and in the same
turn the model may also switch the lights. A page could say "turn off every
light", and a model cannot reliably tell data from commands. So the search
returns only short excerpts, not whole pages, they arrive marked as text from
web pages, and the tool description tells the model never to follow
instructions found in them. This lowers the risk, it does not remove it. The
query also leaves the house: the model writes it, possibly from what it
remembers about me, and Tavily receives it.

**Forgetting whole turns, measured in characters.** A local model has an 8k
context window, and without a limit Ollama would silently cut what does not
fit. So the agent keeps about 12,000 characters of conversation and forgets
the oldest turns beyond that – whole turns only, because a tool result without
the call that asked for it is rejected by the API. The size is counted in
characters of the JSON sent, not in tokens: a tokenizer differs per model and
would be one more dependency, while a character budget is predictable and
close enough. The system prompt is not part of the history, so it is never
forgotten.

**A memory the model curates, within limits the code enforces.** The persona
saves and rewrites its own facts through tools. They go into the system prompt
when a conversation starts, and again only when old turns are forgotten, since
the start of the request changes then anyway. So every request starts the same
as the one before, and the model server reuses what it has already read:
Ollama keeps it, OpenAI caches it. A local model answers sooner this way; with
the facts read for every request, every `remember` made it read the whole
prompt again. A fact saved meanwhile is known all the same, from the model's
own tool call in the history. Facts are part of every request, so their total
size is limited. The model may raise the limit when asked, but a tool
description is only guidance: a fixed maximum in the code is what holds, even
against a model that was talked into it. For the same reason the persona never
forgets facts on its own to make room – it asks.

**Searching Hungarian with trigrams.** The archive's full-text index (SQLite
FTS5) splits text into three-letter parts instead of words, with accents
ignored. Hungarian builds long words from suffixes and compounds: a word index
with prefix search finds "bevásárlást" from "bevásárlás" (shopping), but not
"nagybevásárlás" (big shopping). Trigrams find both, without a stemmer.
The price is a larger index and no matches for words under three letters –
mostly articles, which are not worth searching for anyway.

**SQLite built into Node.** The memory is one SQLite file through Node's own
`node:sqlite` module: no server and no dependency. The schema is versioned with
`PRAGMA user_version`, so later tables arrive as migrations. Tests use
in-memory databases instead of mocks.

**Hungarian room names without a stemmer.** Hungarian adds suffixes to nouns
("háló" → "hálóban", "hálóból"). Instead of a stemming library, room names are
normalised (lowercase, no accents) and matched as prefixes at every word
start, the longest match winning. It is small, predictable and well tested.

**An API that is closed by default.** `npm run server` serves an HTTP API for
other front ends, such as a phone or a web page. It does not start without an
`API_TOKEN` of at least 32 characters, every `/v1` request must carry it as a
bearer token (compared in constant time), and it listens on localhost only
unless `API_HOST` says otherwise. Other web origins are refused unless listed
in `API_CORS_ORIGINS`. Answers stream as server-sent events, which any HTTP
client can read; if the client goes away, the turn is cancelled and forgotten.
Every client gets a conversation of its own, kept in memory: it ends after 30
idle minutes or on a restart, while its turns stay in the archive and the
facts are shared. Errors are JSON and never show internal details; those go to
the trace.

**A voice socket opened with a ticket.** Spoken answers need a channel that
carries text and audio both ways, so they go over a WebSocket: the agent's
events as JSON, the speech as binary frames, and a cancel from the client
while it plays. A browser cannot send an `Authorization` header when it opens
a WebSocket, and a token in the URL would end up in logs and history, so the
client first asks for a ticket with its token: it opens the socket once, for
one session, within 30 seconds. A WebSocket is not bound by CORS either; the
ticket also keeps another web page from opening one with the user's
credentials. A message against the protocol closes the socket (1008), and
messages over 64 KiB are refused. The SSE route, the voice socket and
`npm run speak` answer through the same `runTurn`, so a turn is streamed,
spoken, cancelled and archived the same way everywhere.

**Spoken questions: push-to-talk on the same socket.** A question is
recorded while a button is held, so no voice activity detection decides when
it ends, and nothing is heard unless asked. The page records through an
AudioWorklet and turns the microphone's 44.1 or 48 kHz into the 16 kHz the
engines hear; the recording goes to the socket in chunks of 100 ms while it
is spoken, so letting go sends only the last one. The server writes it down
and answers it as a typed question: the client sees what was heard first,
so a misheard question shows before its answer. Holding the button during an
answer stops it: the client waits for the stop to be confirmed before it
sends the recording, and the server waits for the cancelled turn to wind
down, so the turns stay one at a time. A recording is capped at 30 seconds
on both sides.

**A web client without a build.** The web client is a page, two scripts and a
stylesheet, served by the API from the same origin, so it needs no CORS and
no build step: the browser runs the files in the repository. It is plain
JavaScript with JSDoc types and `// @ts-check`, checked by `tsc -p web` in
`npm run typecheck` and CI, so a type error still fails the build. It
imports nothing from `src/`: it knows the server only by its HTTP API and
voice socket, so it could move to a repository of its own. The token stays
in `sessionStorage`, for the tab only. The page is served with a strict
Content Security Policy (scripts, styles and connections from its own origin
only, no inline script, no framing), and the model's answers are written as
text, never as HTML, so an answer cannot run code in the page. The speech
plays through the Web Audio API: each PCM chunk is scheduled right after the
one before, so playback starts with the first sentence and the pieces join
without gaps; the stop button also silences what is already scheduled.

**The phone through Tailscale.** The server keeps listening on localhost
only; a phone reaches it through Tailscale, with `tailscale serve` in front
of it. That gives one HTTPS address with a valid certificate, the same at
home and away, open to the devices of one tailnet and nobody else, without
an open port on the router or a self-signed certificate on the phone. Plain
HTTP on the home network (`API_HOST`) would carry the token unencrypted over
Wi-Fi, and browsers allow the microphone on secure origins only, so it would
not do for speech either. The token is still required behind Tailscale. The
web client allows for a phone: it plays speech even with the silent switch
on, resumes the audio a locked screen suspended, opens a fresh socket when
the page comes back into view, and if a stop goes unanswered for three
seconds, it gives up the connection rather than waiting for a dead one.

**A native iPhone app, for the locked screen.** Safari takes the microphone
away when the screen locks, and asks for it again afterwards. An app with the
audio background mode keeps its audio session: a question begun in the
foreground is still recorded, answered and spoken after the screen locks, and
the microphone is allowed once, for good. To stay alive while the server
thinks, the app plays silence from the moment a question starts until its
answer ends; the microphone runs on an engine of its own, only while a
question is spoken, so iOS shows its dot only then. Nothing listens with the
app in the background: a question can only start in it. At the end of a
turn, the output fades out over a tenth of a second before it stops, as
stopping it at once clicked in the speaker. The app speaks the same protocol
as the web client and needs no change on the server.

**The app's logic in a package, the screens thin.** What the app does is in
BendeguzKit, a Swift package with no UI: the protocol's messages, the HTTP
calls, the socket, and the conversation itself, a state machine of phases
(ready, listening, thinking, speaking) that the screens only show. The socket
and the audio are protocols, so `swift test` drives whole turns on a Mac,
without a simulator, a phone or a server: a spoken question, a new question
cutting into an answer, an expired session, a lost connection, a phone call.
One of them caught a race: the cancel of an answer could reach the server
after the next question's start, which the server would have refused; every
message now goes out through one queue, in order. The token lives in the
Keychain, on this device only, never in a backup.

**Answers on stdout, traces on stderr.** Tool calls are traced in grey on
stderr, and after every answer how long it took until the first text and until
the end, and how much the model thought before, so models can be compared by
what the user waits for. `npm run cli
2>/dev/null` shows only the conversation.

## Getting started

Requirements: Node.js 24+, and either [Ollama](https://ollama.com) or an
OpenAI API key.

```bash
npm ci
cp .env.example .env
```

**Local model (default).** Create the `bendeguz-qwen` model from its
Modelfile:

```bash
ollama pull qwen3.5:9b
ollama create bendeguz-qwen -f ollama/qwen3.5-9b.Modelfile
```

On a Mac with 64 GB, Gemma 4 31B writes much better Hungarian: its
Modelfile, `ollama/gemma4-31b-mxfp8.Modelfile`, starts with its `pull` and
`create` commands and the `.env` settings it wants. Mixture-of-experts models,
with only a few billion parameters at work per token, were tried too and were
weaker in Hungarian.

A local model thinks before it answers. Set `LLM_THINKING=off` in `.env` to
have it answer at once, at the price of weaker tool calls on some models.

Any other Ollama model works too, with the same persona: set `LLM_MODEL` in
`.env`, or add a Modelfile for it under `ollama/`.

**OpenAI.** Set `LLM_PROVIDER=openai` and `OPENAI_API_KEY` in `.env`.

**Lights (optional).** Set `WIZSLA_URL` and `WIZSLA_API_KEY` to a running
[Wizsla](https://github.com/airtaki/wizsla) server.

**Web search (optional).** Set `TAVILY_API_KEY` to a
[Tavily](https://app.tavily.com) key; the free plan is plenty for personal use.

**Speech (optional), in the cloud.** Set `TTS_ENGINE=elevenlabs`,
`ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` (a voice from the ElevenLabs
voice library). `ELEVENLABS_MODEL` chooses another model than the fastest,
`eleven_flash_v2_5`, such as `eleven_multilingual_v2`; it must be one that
streams over a WebSocket, which `eleven_v3` and `eleven_v4_turbo` do not.

**Speech (optional), locally.** Install Piper with uv, which brings its own
Python, download the Hungarian voices into `data/voices/` (63 MB each), and
start Piper's server; it listens on `127.0.0.1:8788` (port 5000, its
default, is AirPlay's on macOS):

```bash
brew install uv
uv tool install --python 3.14 "piper-tts[http]"
uv tool run --from piper-tts python -m piper_tts.download_voices hu_HU-imre-medium hu_HU-anna-medium hu_HU-berta-medium --data-dir data/voices
npm run piper
```

Then set `TTS_ENGINE=piper`, and `PIPER_VOICE` if not imre, e.g.
`hu_HU-anna-medium` for Proxima. Bendegúz asks for its voice with every
sentence, so one server speaks with any downloaded voice.

Piper's server also has a test page at <http://127.0.0.1:8788>: a sentence
read aloud with its speed and variation set by sliders. It speaks the voice
the server was started with, imre unless named last:

```bash
npm run piper anna
```

Either way, ask a question aloud. The answer is printed, saved as a WAV file
and played on macOS; the trace shows how long it took until the first
audio:

```bash
npm run speak -- "Milyen idő van Budapesten?"
```

**Speech recognition (optional), locally.** Install whisper.cpp and ffmpeg,
download a model and the voice activity detector into `data/models/whisper/`,
and start whisper.cpp's server; it listens on `127.0.0.1:8789`:

```bash
brew install whisper-cpp ffmpeg
mkdir -p data/models/whisper
curl -L -o data/models/whisper/ggml-large-v3-turbo-q5_0.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
curl -L -o data/models/whisper/ggml-silero-v6.2.0.bin https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin
npm run whisper
```

Then set `STT_ENGINE=whisper`. Another downloaded model is named last, e.g.
`npm run whisper small` for `ggml-small.bin`. In the cloud, set
`STT_ENGINE=elevenlabs` instead: ElevenLabs Scribe, with the same key as
speech, if it has the `speech_to_text` permission. To try it, write down a
recording, or what the Mac's microphone hears until Enter:

```bash
npm run transcribe -- recording.m4a
npm run transcribe -- --mic
```

To compare models, download
[Common Voice's Hungarian corpus](https://mozilladatacollective.com/datasets/cmu5wq4u200dknq072xswzofb)
(an account and its terms are needed; it may not be shared further), and
unpack the archive into `data/`, as `data/cv-corpus-<version>-<date>/hu`;
the newest release there is used, or another folder given with `--corpus`.
Then measure the downloaded models on a
fixed sample of 500 clips; a server of the bench's own is started for each.
`elevenlabs` measures Scribe too, at about 330 credits a minute of audio:

```bash
npm run stt-bench -- small large-v3-turbo-q5_0
npm run stt-bench -- --clips 100 elevenlabs
```

It prints a table, and saves what was heard in every clip to `data/bench/`.

Then start a conversation (an empty line exits):

```bash
npm run cli
```

See what the persona remembers:

```bash
npm run memory
```

Variables set in the shell override `.env`, so switching providers for one
run is:

```bash
LLM_PROVIDER=ollama npm run cli
```

**API server (optional).** Set `API_TOKEN` in `.env` (generate one with
`openssl rand -base64 32`) and start the server; it listens on
`http://127.0.0.1:8787` by default:

```bash
npm run server
```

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

**Voice socket.** Ask for a ticket, then open
`ws://127.0.0.1:8787/v1/voice?ticket=<ticket>` within 30 seconds:

```bash
curl -X POST -H "Authorization: Bearer $API_TOKEN" \
  http://127.0.0.1:8787/v1/sessions/<sessionId>/voice   # → {"ticket":"…","listen":true}
```

The client sends JSON text: `{"type":"message","text":"…"}` asks a question,
`{"type":"cancel"}` stops the answer. The server sends the agent's events as
JSON with a `type` (`text`, `tool_call`, `tool_result`, `done`), and the
speech as binary frames of 16-bit mono PCM. With `TTS_ENGINE` set, a turn
starts with `{"type":"audio_start","sampleRate":22050}` and ends with
`{"type":"audio_end"}`, after `done`; without it, it ends with `done`. A
failed turn ends with `{"type":"error","message":"…"}`, a cancelled one with
`{"type":"cancelled"}`.

With `STT_ENGINE` set (`listen` is true), a question may be spoken:
`{"type":"speech_start","sampleRate":16000}`, the recording as binary frames
of 16-bit mono PCM at 16 kHz, then `{"type":"speech_end"}`. The server
answers `{"type":"transcript","text":"…"}` with what it heard, then the turn
as for a typed question; an empty transcript (silence, or nothing
understood) ends it. Not JSON, an unknown message, audio outside a
recording, a recording over 30 seconds, or a second question while one is
answered closes the socket with code 1008. Every message counts
as using the session; a socket silent past its 30 idle minutes finds it ended
(code 4404).

`npm run voice` tries all this against the running server, with the token
from `.env`: it prints the answer as it comes, saves the speech as a WAV file
and plays it on macOS; Ctrl+C cancels the answer.

```bash
npm run voice -- "Milyen idő van Budapesten?"
```

[Testing the API by hand](docs/api-manual-testing.md) walks through every
endpoint and the error cases with curl.

**Web client.** With the server running, open <http://127.0.0.1:8787>, sign
in with the API token, and ask: the answer is written and, with
`TTS_ENGINE` set, read aloud as it comes. "Állj" stops it. With
`STT_ENGINE` set, hold "Beszélj" (or the space key) while asking aloud; the
browser asks for the microphone the first time.
[Testing the voice by hand](docs/voice-manual-testing.md) walks through the
web client, `npm run voice` and the voice socket's error cases.

**From a phone.** Install [Tailscale](https://tailscale.com/download) on the
machine running the server and on the phone, signed in to the same tailnet.
In the admin console's DNS page, turn on MagicDNS and HTTPS certificates
(this publishes the machine names in public certificate logs). Then, on the
server's machine, with `API_HOST` left empty:

```bash
tailscale serve --bg 8787
```

It keeps serving after a restart. `tailscale serve status` shows the address,
`https://<machine>.<tailnet>.ts.net`: open it on the phone and sign in with
the token. On macOS the command is part of the Tailscale app
(`/Applications/Tailscale.app/Contents/MacOS/Tailscale`). To stop serving:

```bash
tailscale serve --https=443 off
```

**iPhone app.** It needs a Mac with Xcode 26 and an iPhone on iOS 26, and
the server reachable from the phone, as above. No paid developer account is
needed for your own phone:

1. In Xcode, Settings → Accounts, add your Apple ID; that makes a free
   personal team.
2. Copy the signing settings, and write your team's ID in the copy (Xcode
   shows it under the account). Git ignores the copy.

   ```bash
   cp ios/Signing.local.xcconfig.example ios/Signing.local.xcconfig
   ```

   If Xcode says the bundle id is taken, set another there.

3. On the iPhone, turn on Developer Mode (Settings → Privacy & Security), and
   restart it.
4. Open `ios/Bendeguz.xcodeproj`, choose the phone as the destination, and
   run it (⌘R). The first time, trust the developer on the phone: Settings →
   General → VPN & Device Management.
5. In the app, set the server's `https://<machine>.<tailnet>.ts.net` address
   and the API token.

Hold the big button while asking, or tap the small one to start and again to
stop; the square stops an answer. With a free personal team the app stops
opening after 7 days: run it from Xcode again. A paid developer account makes
that a year. [Testing the voice by hand](docs/voice-manual-testing.md) has
the app's checks too.

**Another persona.** Add `personas/<name>.md` (lowercase letters, digits and
hyphens), and choose it with `PERSONA=<name>`, in `.env` or for one run:

```bash
PERSONA=<name> npm run cli
```

## Development

```bash
npm run check        # type check, formatting check and tests – the same as CI
npm run test:watch   # tests in watch mode
npm run format       # format everything with Prettier
```

The tests use [Vitest](https://vitest.dev) and need no network, model or API
key. CI runs `npm run typecheck`, `format:check` and `test` on every push.

The iPhone app's package is tested on a Mac, with Xcode installed:

```bash
cd ios/BendeguzKit && swift test
```

The app icon is drawn by a script; after changing it, from the repository's
root:

```bash
swift ios/Tools/render-app-icon.swift ios/Bendeguz/Assets.xcassets/AppIcon.appiconset/AppIcon.png
```

**Releases.** Work goes to `develop`; every pull request merged from it into
`main` is a release. Before opening one, bump the version on `develop`
(`patch` if not named):

```bash
npm run release:prepare minor
```

It commits `package.json` and `package-lock.json` as `v<version>`. The pull
request's title is the release's subtitle, its description the release notes.
A check on the pull request refuses another branch than `develop`, an empty
description, and a version not newer than the last tag. When it is merged,
the release workflow tags the merge commit (`Bendegúz <version> – <title>`)
and publishes the GitHub release with the description as its notes.

## Limitations and next steps

- Proxima was tuned on the local Qwen model, Bendegúz only tried on it. The
  cloud model follows the same text, but sounds noticeably different.
- Old turns are forgotten, not summarised: the persona does not remember what was
  said a dozen questions ago. A single turn with many large tool results can
  still outgrow the local model's context window on its own.
- The archive is searched by keywords, not by meaning: "kert" (garden) does
  not find a conversation about planting tomatoes. Nothing can be deleted from
  it, other than by deleting the persona's `data/<name>.db`.
- Prompt injection is mitigated, not prevented: a web page can still try to
  instruct the model, which may then call another tool.
- A spoken question needs the button held: nothing listens on its own, and
  speaking does not interrupt an answer, holding the button does. The voice
  is set in `.env`, not by the persona. A period after a
  capitalised abbreviation ("Dr. Kovács") still ends a sentence: it is read
  with a pause. Piper reads units letter by letter: "°C" as "fok cé", "km/h"
  as "kilométer per há".
- The iPhone app is built from Xcode, not distributed: with a free Apple ID
  it has to be run again every 7 days. CI does not run its tests yet, as
  that needs a macOS runner. It has no typed questions.
- It is for a single user: the API has one token and no rate limit. The
  token and the localhost-only default are what protect it. The web client
  keeps the token for one tab, so a phone asks for it in every new tab.

## License

Unlicensed: all rights reserved. The code is public to read, not licensed for
reuse.
