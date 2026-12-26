# Bendegúz

[![CI](https://github.com/airtaki/bendeguz/actions/workflows/ci.yml/badge.svg)](https://github.com/airtaki/bendeguz/actions/workflows/ci.yml)

Bendegúz is a local-first personal AI agent that speaks Hungarian. It is a small
TypeScript tool-calling agent that runs on a local model through
[Ollama](https://ollama.com) or on OpenAI, and controls my smart home lights
through [Wizsla](https://github.com/airtaki/wizsla), my own REST API for Wiz
bulbs.

By default it talks as Bendegúz: calm, discreet and attentive, a butler of
sorts, only younger. The other persona, Proxima, is curious, warm and playful. A
persona is the same on every model, and each has a long-term memory of its own;
more can be added as Markdown files and chosen at startup. Bendegúz is named
after my first PC program, written in dBase in 1994.

## Quick start

You need [Node.js](https://nodejs.org) 24 or newer and
[Ollama](https://ollama.com). The default model, Qwen 3.5 9B, runs on a laptop.

```bash
git clone https://github.com/airtaki/bendeguz.git
cd bendeguz
npm ci
cp .env.example .env
ollama pull qwen3.5:9b
ollama create bendeguz-qwen -f ollama/qwen3.5-9b.Modelfile
npm run cli
```

Ask something in Hungarian, such as "Milyen idő van Budapesten?" or "Hány óra
van?". An empty line exits.

**With OpenAI instead.** Skip the two `ollama` lines, and set these in `.env`:

```ini
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-…
```

**In the browser.** Set `API_TOKEN` in `.env` to a random string of at least 32
characters (`openssl rand -base64 32` makes one), then start the server:

```bash
npm run server
```

Open <http://127.0.0.1:8787> and sign in with the token. To hear the answers, or
to ask aloud, add a speech engine: see [Voice](docs/voice.md).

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
| `club_finances`        | Sums my running club's income or expenses by category, partner, month and so on           |
| `club_report`          | The club's campaigns, membership fees, jersey orders, member growth, balances             |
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

Room names are understood the way people say them in Hungarian: "kapcsold fel a
lámpát a **hálóban**" ("turn on the light in the bedroom") finds the `bedroom`
room.

The persona decides on its own what is worth remembering – about me, the home,
plans, what we talked about – and saves it as short facts. They are part of
every conversation, also after a restart. `npm run memory` prints them exactly
as stored, without a model in between.

Every conversation is archived too, but not sent to the model: when I ask about
something we talked about before that is not among the facts, it searches the
archive.

It can also speak, in the cloud through [ElevenLabs](https://elevenlabs.io) or
locally through [Piper](https://github.com/OHF-Voice/piper1-gpl): the answer is
read aloud sentence by sentence while it is still being written. The API streams
it over a WebSocket together with the text, and a small web page served by the
API plays it: ask in writing, listen to the answer.

A native iPhone app asks aloud too, through the same socket. A red eye glows
while it waits, and pulses with the speech while it answers. A question started
in the app goes on when the screen locks: it is heard, answered and spoken with
the phone in a pocket.

## Optional features

Each is switched on in `.env`; without its settings, Bendegúz runs without it.

| Feature            | What it needs                                                | How to set it up                                           |
| ------------------ | ------------------------------------------------------------ | ---------------------------------------------------------- |
| Lights             | a [Wizsla](https://github.com/airtaki/wizsla) server         | [Setup](docs/setup.md#lights)                              |
| Web search         | a [Tavily](https://tavily.com) key; the free plan is plenty  | [Setup](docs/setup.md#web-search)                          |
| Club finances      | a PostgreSQL ledger with the views it reads                  | [Setup](docs/setup.md#club-finances)                       |
| Better Hungarian   | Gemma 4 31B, on a Mac with 64 GB                             | [Setup](docs/setup.md#a-local-model-default)               |
| Spoken answers     | an [ElevenLabs](https://elevenlabs.io) key, or Piper locally | [Voice](docs/voice.md#spoken-answers-text-to-speech)       |
| Spoken questions   | an ElevenLabs key, or whisper.cpp locally                    | [Voice](docs/voice.md#spoken-questions-speech-to-text)     |
| API and web client | an `API_TOKEN`                                               | [API and web client](docs/api.md)                          |
| From a phone       | [Tailscale](https://tailscale.com)                           | [API and web client](docs/api.md#from-a-phone)             |
| Another persona    | a Markdown file in `personas/`                               | [Setup](docs/setup.md#personas)                            |
| iPhone app         | a Mac with Xcode 26, an iPhone on iOS 26, Tailscale          | [iPhone app](docs/iphone.md)                               |
| Running for good   | [PM2](https://pm2.keymetrics.io)                             | [Development](docs/development.md#running-it-as-a-service) |

## Commands

| Command                        | What it does                                        |
| ------------------------------ | --------------------------------------------------- |
| `npm run cli`                  | a conversation on the command line                  |
| `npm run memory`               | prints the long-term memory, exactly as stored      |
| `npm run server`               | the API server and the web client                   |
| `npm run speak -- "…"`         | one question, answered aloud                        |
| `npm run voice -- "…"`         | one question over the running server's voice socket |
| `npm run transcribe -- <file>` | writes down a recording (`--mic`: the microphone)   |
| `npm run piper`                | starts Piper, the local speech engine               |
| `npm run whisper`              | starts whisper.cpp, the local speech recognition    |
| `npm run stt-bench`            | measures speech recognition models                  |
| `npm run check`                | type check, formatting check and tests, as in CI    |

## Documentation

- [Setup](docs/setup.md): models, OpenAI, lights, web search, club
  finances, personas
- [Voice](docs/voice.md): spoken answers and questions, choosing a speech model
- [API and web client](docs/api.md): the HTTP API, the voice socket, the web
  client, the phone
- [Architecture](docs/architecture.md): the components, the source tree, the
  agent loop
- [Design decisions](docs/design-decisions.md): why it is built the way it is
- [iPhone app](docs/iphone.md): installing it on your own phone, using it
- [Development](docs/development.md): tests, releases, running it as a service
- Testing by hand: [the API](docs/api-manual-testing.md) and
  [the voice](docs/voice-manual-testing.md)

## Limitations and next steps

- Proxima was tuned on the local Qwen model, Bendegúz only tried on it. The
  cloud model follows the same text, but sounds noticeably different.
- Old turns are forgotten, not summarised: the persona does not remember what
  was said a dozen questions ago. A single turn with many large tool results can
  still outgrow the local model's context window on its own.
- The archive is searched by keywords, not by meaning: "kert" (garden) does not
  find a conversation about planting tomatoes. Nothing can be deleted from it,
  other than by deleting the persona's `data/<name>.db`.
- Prompt injection is mitigated, not prevented: a web page can still try to
  instruct the model, which may then call another tool.
- A spoken question needs the button held: nothing listens on its own, and
  speaking does not interrupt an answer, holding the button does. The voice is
  set in `.env`, not by the persona. A period after a capitalised abbreviation
  ("Dr. Kovács") still ends a sentence: it is read with a pause. Piper reads
  units letter by letter: "°C" as "fok cé", "km/h" as "kilométer per há".
- The iPhone app is built from Xcode, not distributed: with a free Apple ID it
  has to be run again every 7 days. CI does not run its tests yet, as that needs
  a macOS runner. It has no typed questions.
- It is for a single user: the API has one token and no rate limit. The token
  and the localhost-only default are what protect it. The web client keeps the
  token for one tab, so a phone asks for it in every new tab.

## License

[MIT](LICENSE) © airtaki. Use it, change it and share it freely; keep the
copyright notice and the license text with every copy.
