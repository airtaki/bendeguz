# Setup

The [quick start](../README.md#quick-start) gets a conversation going with a
local model. This page covers the rest: [the models](#models),
[lights](#lights), [web search](#web-search),
[club finances](#club-finances), [personas](#personas) and
[everyday use](#everyday-use). Speech is in [Voice](voice.md); the HTTP API, the
web client and the phone are in [API and web client](api.md).

## Requirements

- [Node.js](https://nodejs.org) 24 or newer
- [Ollama](https://ollama.com) for a local model, or an OpenAI API key
- Optional: a [Wizsla](https://github.com/airtaki/wizsla) server for the lights,
  a [Tavily](https://tavily.com) key for web search, and for speech the tools
  listed in [Voice](voice.md)

## Install

```bash
git clone https://github.com/airtaki/bendeguz.git
cd bendeguz
npm ci
cp .env.example .env
```

Every setting is described in [`.env.example`](../.env.example), and checked at
startup: every problem is reported at once. Variables set in the shell override
`.env`, so switching providers for one run is:

```bash
LLM_PROVIDER=ollama npm run cli
```

## Models

### A local model (default)

Create the `bendeguz-qwen` model from its Modelfile:

```bash
ollama pull qwen3.5:9b
ollama create bendeguz-qwen -f ollama/qwen3.5-9b.Modelfile
```

On a Mac with 64 GB, Gemma 4 31B writes much better Hungarian: its Modelfile,
`ollama/gemma4-31b-mxfp8.Modelfile`, starts with its `pull` and `create`
commands and the `.env` settings it wants. Mixture-of-experts models, with only
a few billion parameters at work per token, were tried too and were weaker in
Hungarian.

A local model answers without thinking first, so that it answers in reasonable
time on modest hardware too. Set `LLM_THINKING=on` in `.env` to let it think
before it answers: some models make better tool calls that way, but the first
word may take a minute, or much longer on a slower machine.

Any other Ollama model works too, with the same persona: set `LLM_MODEL` in
`.env`, or add a Modelfile for it under `ollama/`.

### OpenAI

Set `LLM_PROVIDER=openai` and `OPENAI_API_KEY` in `.env`. The model is
`gpt-6-luna` unless `LLM_MODEL` names another.

## Lights

Set `WIZSLA_URL` and `WIZSLA_API_KEY` to a running
[Wizsla](https://github.com/airtaki/wizsla) server. The key must be a `control`
key: the light tool both reads the rooms and switches the lights. Without these
settings the light tool is simply not offered to the model.

## Web search

Set `TAVILY_API_KEY` to a [Tavily](https://app.tavily.com) key; the free plan is
plenty for personal use. Without it the model has no `web_search` tool. The
search query leaves the house: Tavily receives it.

## Club finances

Set `LEDGER_URL` to the PostgreSQL database of the club's ledger, e.g.
`postgres://ai_reader@localhost:5432/club`. Without it the model has no
`club_finances` and `club_report` tools. The database is a project of its own;
Bendegúz reads only its `ai` schema: the views `campaigns`,
`membership_fee_stats`, `jersey_orders`, `member_growth`, `account_balances`,
`yearly_summary` and `data_status`, and the function `summarize`. Use a role that
can read that schema and nothing else, never a superuser.

With a cloud model, the results leave the house: OpenAI receives the figures and
the names of those who paid or were paid, members included. A cloud voice
receives the answers it reads aloud. To keep them at home, use a local model
with Piper.

## Personas

Bendegúz talks by default; Proxima comes with it too. A persona is a Markdown
file, sent as the system prompt to every model, local or OpenAI alike.

Add `personas/<name>.md` (lowercase letters, digits and hyphens), and choose it
with `PERSONA=<name>`, in `.env` or for one run:

```bash
PERSONA=<name> npm run cli
```

Each persona has a memory of its own, in `data/<name>.db`, so two personas can
run side by side in two terminals.

## Everyday use

Start a conversation (an empty line exits):

```bash
npm run cli
```

Tool calls are traced in grey on stderr, with how long each answer took;
`npm run cli 2>/dev/null` shows only the conversation.

See what the persona remembers, exactly as stored:

```bash
npm run memory
```
