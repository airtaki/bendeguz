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

## Architecture

```mermaid
flowchart LR
  cli["cli.ts<br/>(prompt loop)"] --> config["config.ts<br/>env + .env, validated"]
  cli --> app["app.ts<br/>(composition root, sessions)"]
  server["server.ts<br/>(HTTP server)"] --> config
  server --> routes["api/routes.ts<br/>createApi: auth, routes"]
  routes --> sessions["api/sessions.ts<br/>createSessionStore"]
  sessions --> app
  app --> llm["llm/client.ts<br/>createLlm"]
  app --> wizsla["integrations/wizsla<br/>createWizslaClient"]
  app --> tavily["integrations/tavily<br/>createTavilyClient"]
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
  memory --> db[("SQLite<br/>data/&lt;persona&gt;.db")]
```

```
src/
  cli.ts                  the command line: runs the prompt loop (npm run cli)
  server.ts               the HTTP API server (npm run server)
  app.ts                  wires everything together, starts conversations
  show-memory.ts          prints the long-term memory (npm run memory)
  config.ts               reads and validates the settings
  persona.ts              lists and loads the personas in personas/
  api/
    routes.ts             createApi: the HTTP routes, token check, CORS
    sessions.ts           createSessionStore: the clients' conversations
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
    wizsla/
      client.ts           typed client for the lights API
      rooms.ts            free-form (Hungarian) room name resolution
  libs/
    http.lib.ts           fetch with a timeout that validates every response
    log.lib.ts            trace output on stderr
    time.lib.ts           local date and time as ISO 8601
personas/
  bendeguz.md             the default persona: the system prompt for every model
  proxima.md              another persona, chosen with PERSONA=proxima
ollama/
  *.Modelfile             runtime settings of a local model, without a persona:
                          Qwen 3.5 9B for a laptop, Gemma 4 31B for 64 GB
data/
  bendeguz.db             a persona's memory (created on first run, not in git)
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
[Testing the API by hand](docs/api-manual-testing.md) walks through every
endpoint and the error cases with curl.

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
- It is for a single user: the API has one token and no rate limit. The
  token and the localhost-only default are what protect it.

## License

Unlicensed: all rights reserved. The code is public to read, not licensed for
reuse.
