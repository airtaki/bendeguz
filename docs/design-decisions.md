# Design decisions

Why Bendegúz is built the way it is. How the parts fit together is in
[Architecture](architecture.md).

- [Models and the agent](#models-and-the-agent)
  - [One code path for local and cloud models](#one-code-path-for-local-and-cloud-models)
  - [One persona for every model, runtime settings per model](#one-persona-for-every-model-runtime-settings-per-model)
  - [Answers stream, as events](#answers-stream-as-events)
  - [Guarding the OpenAI account](#guarding-the-openai-account)
  - [Forgetting whole turns, measured in characters](#forgetting-whole-turns-measured-in-characters)
- [Tools](#tools)
  - [The tool schema is the single source of truth](#the-tool-schema-is-the-single-source-of-truth)
  - [Tool errors are answers, not exceptions](#tool-errors-are-answers-not-exceptions)
  - [Hungarian room names without a stemmer](#hungarian-room-names-without-a-stemmer)
  - [Least privilege, when it pays off](#least-privilege-when-it-pays-off)
  - [Web pages are information, not instructions](#web-pages-are-information-not-instructions)
  - [The ledger: fixed queries, not SQL from the model](#the-ledger-fixed-queries-not-sql-from-the-model)
- [Memory](#memory)
  - [A memory per persona](#a-memory-per-persona)
  - [A memory the model curates, within limits the code enforces](#a-memory-the-model-curates-within-limits-the-code-enforces)
  - [Searching Hungarian with trigrams](#searching-hungarian-with-trigrams)
  - [SQLite built into Node](#sqlite-built-into-node)
- [Speech](#speech)
  - [Speech, a sentence at a time](#speech-a-sentence-at-a-time)
  - [Piper as a service of its own](#piper-as-a-service-of-its-own)
  - [Speech recognition, a recording at a time](#speech-recognition-a-recording-at-a-time)
  - [A speech model chosen by measurement](#a-speech-model-chosen-by-measurement)
- [API and web client](#api-and-web-client)
  - [An API that is closed by default](#an-api-that-is-closed-by-default)
  - [A voice socket opened with a ticket](#a-voice-socket-opened-with-a-ticket)
  - [Spoken questions: push-to-talk on the same socket](#spoken-questions-push-to-talk-on-the-same-socket)
  - [A web client without a build](#a-web-client-without-a-build)
  - [The phone through Tailscale](#the-phone-through-tailscale)
- [The iPhone app](#the-iphone-app)
  - [A native iPhone app, for the locked screen](#a-native-iphone-app-for-the-locked-screen)
  - [The app's logic in a package, the screens thin](#the-apps-logic-in-a-package-the-screens-thin)
- [Code and operations](#code-and-operations)
  - [A composition root instead of globals](#a-composition-root-instead-of-globals)
  - [Configuration fails fast and completely](#configuration-fails-fast-and-completely)
  - [Every boundary is validated](#every-boundary-is-validated)
  - [Answers on stdout, traces on stderr](#answers-on-stdout-traces-on-stderr)

## Models and the agent

### One code path for local and cloud models

Ollama serves an OpenAI-compatible API, so both providers use the official
`openai` SDK. The difference is reduced to configuration: base URL, key, model
and request parameters. The agent only sees `llm.stream({ messages, tools })`.

### One persona for every model, runtime settings per model

Who the agent is does not depend on the model: the persona is a Markdown file
the app sends as the system prompt, to a local model and to OpenAI alike. How a
local model runs does depend on it – Qwen and Gemma want different sampling
parameters – so those live in one Modelfile per base model, which also sets what
Ollama's OpenAI-compatible API cannot (`num_ctx`, `top_k`, `min_p`). Trying
another local model means adding a Modelfile, not copying the persona. The
persona's style examples are part of the system prompt, not few-shot `MESSAGE`s:
Ollama sends those as real conversation history, and the model then "remembered"
questions nobody had asked.

### Answers stream, as events

The model's answer is shown as it is written, also what it says before a tool
call ("I'll check"). The agent yields events (text, tool call, tool result,
done) that any front end can render: the command line prints them, and the voice
socket also reads them aloud. A turn that fails or is cancelled is dropped from
the history whole. Streamed tool calls are put together by a small builder of
our own instead of the SDK's stream helper, which parses arguments as they
arrive: the agent must see the garbled arguments a model sometimes sends, to
clean them up itself. An aborted stream is an error, never a shorter answer: the
SDK would end it quietly. A local model's thinking is not shown, but it stays in
the history until the turn is over: without it, Qwen tends to write its answer
after a tool call into its thinking, and the answer comes out empty. Then it is
dropped, as Gemma's and Qwen's model cards ask, and so that it does not fill the
history. Thinking is off unless `LLM_THINKING=on`: off, Ollama gets
`reasoning_effort: "none"`. A large local model may think for a minute before
its first word, and on weaker hardware far longer, which no streaming can hide.

### Guarding the OpenAI account

On Chat Completions, OpenAI does not let `gpt-6-luna` think and call tools at
once, so it runs without thinking. Then it sometimes thinks aloud into its tool
arguments, and now and then OpenAI's safety system blocks a request. That leaked
text is cleaned out of the conversation, a blocked request ends in an error that
says so, and it is not retried. Every request also carries a random id of this
installation as `safety_identifier`: should OpenAI ever block it, it blocks this
Bendegúz, not the whole OpenAI account.

### Forgetting whole turns, measured in characters

A local model has an 8k context window, and without a limit Ollama would
silently cut what does not fit. So the agent keeps about 12,000 characters of
conversation and forgets the oldest turns beyond that – whole turns only,
because a tool result without the call that asked for it is rejected by the API.
The size is counted in characters of the JSON sent, not in tokens: a tokenizer
differs per model and would be one more dependency, while a character budget is
predictable and close enough. The system prompt is not part of the history, so
it is never forgotten.

## Tools

### The tool schema is the single source of truth

Each tool declares its arguments once, as a [zod](https://zod.dev) schema. It
validates the model's arguments at run time, gives the tool typed arguments, and
is turned into the JSON schema the model sees.

### Tool errors are answers, not exceptions

`executeTool` never throws: an unknown tool, malformed JSON, an invalid argument
or a failing API call comes back to the model as a readable message, so it can
correct its call or explain the problem. Invalid arguments list every failing
field. A question may take at most eight model calls, and the last one may only
answer, not call a tool: when the limit is reached, the user still hears what
was done and what was not, instead of a bare error. The conversation keeps only
the arguments a tool declares (`{}` for malformed ones): models sometimes leak
their internal reasoning into tool arguments, and that text is not sent back to
them.

### Hungarian room names without a stemmer

Hungarian adds suffixes to nouns ("háló" → "hálóban", "hálóból"). Instead of a
stemming library, room names are normalised (lowercase, no accents) and matched
as prefixes at every word start, the longest match winning. It is small,
predictable and well tested.

### Least privilege, when it pays off

Wizsla has `read`, `control` and `admin` keys. Bendegúz uses one `control` key,
because its only Wizsla tool needs to both read rooms and switch lights. The
client takes its key as a parameter, so a future read-only tool (e.g. "are the
lights on?") can get a `read` key of its own – then a prompt-injected model
could not switch anything through it.

### Web pages are information, not instructions

`web_search` is the only tool that brings text written by strangers into the
conversation, and in the same turn the model may also switch the lights. A page
could say "turn off every light", and a model cannot reliably tell data from
commands. So the search returns only short excerpts, not whole pages, they
arrive marked as text from web pages, and the tool description tells the model
never to follow instructions found in them. This lowers the risk, it does not
remove it. The query also leaves the house: the model writes it, possibly from
what it remembers about me, and Tavily receives it.

### The ledger: fixed queries, not SQL from the model

The model does not write SQL. A wrong query gives a wrong figure that sounds
just as sure as a right one, and describing the whole schema would fill much of
a local model's context window. What counts as income or as a paid fee is
defined once, in views of the ledger's own database; `club_finances` and
`club_report` only choose among them, and what the model gives is always passed
as a query parameter. The database role can read those views and nothing else,
so that does not depend on this code.

An MCP server would do the same with one more process and a client to write, for
a single user of it. `integrations/ledger.ts` knows nothing of the tools, so one
can still be put on top of it later.

Every result says which year this one and the last one are: a model does not
know the date, and guessed a year when asked about "last year". Long lists end
with how many rows were left out and the total of all of them, instead of being
cut in the middle. The text of bank transfers is written by strangers, like web
pages, so it is not passed on at all; nor are the names of members who owe money.

## Memory

### A memory per persona

`PERSONA` chooses who talks, and each persona keeps its facts and conversations
in its own database file. A persona is a companion that gets to know the user
itself; with a shared memory its archive would quote what another persona said
as its own words. Separate files also need no schema change, and two personas
can run side by side in two terminals. Even the same persona can: the database
uses write-ahead logging, and a write waits for the other terminal instead of
failing.

### A memory the model curates, within limits the code enforces

The persona saves and rewrites its own facts through tools. They go into the
system prompt when a conversation starts, and again only when old turns are
forgotten, since the start of the request changes then anyway. So every request
starts the same as the one before, and the model server reuses what it has
already read: Ollama keeps it, OpenAI caches it. A local model answers sooner
this way; with the facts read for every request, every `remember` made it read
the whole prompt again. A fact saved meanwhile is known all the same, from the
model's own tool call in the history. Facts are part of every request, so their
total size is limited. The model may raise the limit when asked, but a tool
description is only guidance: a fixed maximum in the code is what holds, even
against a model that was talked into it. For the same reason the persona never
forgets facts on its own to make room – it asks.

### Searching Hungarian with trigrams

The archive's full-text index (SQLite FTS5) splits text into three-letter parts
instead of words, with accents ignored. Hungarian builds long words from
suffixes and compounds: a word index with prefix search finds "bevásárlást" from
"bevásárlás" (shopping), but not "nagybevásárlás" (big shopping). Trigrams find
both, without a stemmer. The price is a larger index and no matches for words
under three letters – mostly articles, which are not worth searching for anyway.

### SQLite built into Node

The memory is one SQLite file through Node's own `node:sqlite` module: no server
and no dependency. The schema is versioned with `PRAGMA user_version`, so later
tables arrive as migrations. Tests use in-memory databases instead of mocks.

## Speech

### Speech, a sentence at a time

A speech engine needs whole sentences for the right intonation, but waiting for
the whole answer would make the user wait for the model and the engine one after
the other. So the streamed text is cut into sentences, and each goes to the
engine as soon as the next one has begun. In Hungarian a period is not always a
sentence end: ordinal numbers ("a 3. fázis", "december 10. reggel") and
abbreviations ("pl.") have one too. One rule covers both: a period followed by a
lowercase word ends no sentence. The text between two tool calls is one stretch
of speech, so "Megnézem." is heard while the tool runs, and each stretch gets
its own ElevenLabs connection, opened when its first sentence is ready: none
waits idle through a tool call. Engines sit behind a small `TtsEngine` interface
(sentences in, PCM audio out, both streamed), so the rest does not know which
one speaks. The command line stays text only: speech is added on the voice path,
never by changing how the text is written. Numbers and units are left to the
engine: ElevenLabs' text normalization reads "4,8 °C" as "négy vessző nyolc
Celsius-fok" (without it the models say "degC"), and Piper's espeak-ng reads
Hungarian numbers and dates too.

### Piper as a service of its own

Piper runs as its own HTTP server, like Ollama, and Bendegúz only calls it: the
voices stay loaded between sentences, the Python side needs no bridge in the
TypeScript code, and the GPL-licensed program is used, not built in. A sentence
is one request, and the next one is asked for after it: synthesis is several
times faster than speech, so the audio should stay ahead of playback. One server
serves every persona, since the voice is chosen per request. Piper's server
answers in its default voice when it does not have the one asked for, with
nothing but a log line, so the engine checks the voice once before the first
sentence and refuses an unknown one. Piper is installed with
[uv](https://docs.astral.sh/uv/) on Python 3.14: onnxruntime, which it runs on,
has no build for 3.15 yet.

### Speech recognition, a recording at a time

Questions are spoken while a button is held, so the whole recording is there
when the button is let go: it goes to the speech engine in one piece, with no
streaming to build. Both engines hear the same format, 16 kHz mono PCM, so
neither converts. The local one is whisper.cpp's own server, kept apart like
Piper: the model stays loaded, and the language is sent with every request.
Whisper does not answer silence with nothing: it makes up a sentence that
sounded like an ending in its training data, such as "Köszönöm, hogy
megnézted!". So a recording that is too short or too quiet never reaches the
engine, the server drops the silent parts (voice activity detection) and leaves
out tokens that are not speech, and nothing heard is an empty answer, not a
question.

### A speech model chosen by measurement

Whisper comes in sizes from tiny to large, and each in quantised builds; which
is good enough in Hungarian, and fast enough on a given machine, is measured,
not guessed. `npm run stt-bench` runs each model on the same fixed sample of
Common Voice's Hungarian test set (sentences read by over a thousand volunteers,
none of them seen in training) and reports the word and character error rates
with the time per clip. The sample is chosen by a hash of the file names, so it
is the same on every machine; every model gets a server of its own, started like
`npm run whisper`, and goes through the same code as Bendegúz. The comparison
has known weaknesses: a model that writes "40" where "negyven" was read counts
as wrong (the report says how often digits came up); a compound written apart
("nagy mértékben" for "nagymértékben") is two word errors, so in Hungarian the
character error rate tells more; and Common Voice is read sentences, not spoken
commands, so it ranks the models rather than predicting their accuracy at home.

## API and web client

### An API that is closed by default

`npm run server` serves an HTTP API for other front ends, such as a phone or a
web page. It does not start without an `API_TOKEN` of at least 32 characters,
every `/v1` request must carry it as a bearer token (compared in constant time),
and it listens on localhost only unless `API_HOST` says otherwise. Other web
origins are refused unless listed in `API_CORS_ORIGINS`. Answers stream as
server-sent events, which any HTTP client can read; if the client goes away, the
turn is cancelled and forgotten. Every client gets a conversation of its own,
kept in memory: it ends after 30 idle minutes or on a restart, while its turns
stay in the archive and the facts are shared. Errors are JSON and never show
internal details; those go to the trace.

### A voice socket opened with a ticket

Spoken answers need a channel that carries text and audio both ways, so they go
over a WebSocket: the agent's events as JSON, the speech as binary frames, and a
cancel from the client while it plays. A browser cannot send an `Authorization`
header when it opens a WebSocket, and a token in the URL would end up in logs
and history, so the client first asks for a ticket with its token: it opens the
socket once, for one session, within 30 seconds. A WebSocket is not bound by
CORS either; the ticket also keeps another web page from opening one with the
user's credentials. A message against the protocol closes the socket (1008), and
messages over 64 KiB are refused. The SSE route, the voice socket and
`npm run speak` answer through the same `runTurn`, so a turn is streamed,
spoken, cancelled and archived the same way everywhere.

### Spoken questions: push-to-talk on the same socket

A question is recorded while a button is held, so no voice activity detection
decides when it ends, and nothing is heard unless asked. The page records
through an AudioWorklet and turns the microphone's 44.1 or 48 kHz into the 16
kHz the engines hear; the recording goes to the socket in chunks of 100 ms while
it is spoken, so letting go sends only the last one. The server writes it down
and answers it as a typed question: the client sees what was heard first, so a
misheard question shows before its answer. Holding the button during an answer
stops it: the client waits for the stop to be confirmed before it sends the
recording, and the server waits for the cancelled turn to wind down, so the
turns stay one at a time. A recording is capped at 30 seconds on both sides.

### A web client without a build

The web client is a page, two scripts and a stylesheet, served by the API from
the same origin, so it needs no CORS and no build step: the browser runs the
files in the repository. It is plain JavaScript with JSDoc types and
`// @ts-check`, checked by `tsc -p web` in `npm run typecheck` and CI, so a type
error still fails the build. It imports nothing from `src/`: it knows the server
only by its HTTP API and voice socket, so it could move to a repository of its
own. The token stays in `sessionStorage`, for the tab only. The page is served
with a strict Content Security Policy (scripts, styles and connections from its
own origin only, no inline script, no framing), and the model's answers are
written as text, never as HTML, so an answer cannot run code in the page. The
speech plays through the Web Audio API: each PCM chunk is scheduled right after
the one before, so playback starts with the first sentence and the pieces join
without gaps; the stop button also silences what is already scheduled.

### The phone through Tailscale

The server keeps listening on localhost only; a phone reaches it through
Tailscale, with `tailscale serve` in front of it. That gives one HTTPS address
with a valid certificate, the same at home and away, open to the devices of one
tailnet and nobody else, without an open port on the router or a self-signed
certificate on the phone. Plain HTTP on the home network (`API_HOST`) would
carry the token unencrypted over Wi-Fi, and browsers allow the microphone on
secure origins only, so it would not do for speech either. The token is still
required behind Tailscale. The web client allows for a phone: it plays speech
even with the silent switch on, resumes the audio a locked screen suspended,
opens a fresh socket when the page comes back into view, and if a stop goes
unanswered for three seconds, it gives up the connection rather than waiting for
a dead one.

## The iPhone app

### A native iPhone app, for the locked screen

Safari takes the microphone away when the screen locks, and asks for it again
afterwards. An app with the audio background mode keeps its audio session: a
question begun in the foreground is still recorded, answered and spoken after
the screen locks, and the microphone is allowed once, for good. To stay alive
while the server thinks, the app plays silence from the moment a question starts
until its answer ends; the microphone runs on an engine of its own, only while a
question is spoken, so iOS shows its dot only then. Nothing listens with the app
in the background: a question can only start in it. At the end of a turn, the
output fades out over a tenth of a second before it stops, as stopping it at
once clicked in the speaker. The app speaks the same protocol as the web client
and needs no change on the server.

### The app's logic in a package, the screens thin

What the app does is in BendeguzKit, a Swift package with no UI: the protocol's
messages, the HTTP calls, the socket, and the conversation itself, a state
machine of phases (ready, listening, thinking, speaking) that the screens only
show. The socket and the audio are protocols, so `swift test` drives whole turns
on a Mac, without a simulator, a phone or a server: a spoken question, a new
question cutting into an answer, an expired session, a lost connection, a phone
call. One of them caught a race: the cancel of an answer could reach the server
after the next question's start, which the server would have refused; every
message now goes out through one queue, in order. The token lives in the
Keychain, on this device only, never in a backup.

## Code and operations

### A composition root instead of globals

Modules do not read the environment or create clients on import. `app.ts` builds
the clients, the memory and the tools from the configuration once, and passes
them in; a front end (the command line, the API server or `npm run speak`) only
asks it for a new conversation. That is what makes the agent testable with a
scripted fake model and the light tool with a fake API client, without network
access.

### Configuration fails fast and completely

Settings come from the environment, falling back to `.env`, and are validated at
startup with zod: every problem is reported at once, not one per restart.
`process.env` itself is never modified. Wizsla is optional: without it the light
tool is simply not offered to the model.

### Every boundary is validated

zod checks what comes in at each edge, not only the model's tool arguments: the
settings at startup, and every response from an external API. `fetchJson` takes
a schema and returns its inferred type, so there is no `any` in between, and a
changed API fails with a clear "unexpected response" error instead of an
`undefined` deep inside a tool. Every call is limited in time too: 10 seconds
for the tools' APIs; for the model, a minute (five for a slow local model) until
its answer starts, with one retry, and as long again between two pieces of it;
and an OpenAI answer is capped at 1000 tokens. A stuck or runaway call ends in a
visible error, not in a silent wait.

### Answers on stdout, traces on stderr

Tool calls are traced in grey on stderr, and after every answer how long it took
until the first text and until the end, and how much the model thought before,
so models can be compared by what the user waits for. `npm run cli 2>/dev/null`
shows only the conversation.
