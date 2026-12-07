# Bendegúz 1.1.0

Bendegúz now remembers. It keeps what matters in a long-term memory, can look
up what we talked about weeks ago, and searches the web for what it does not
know. And it has a voice of its own: Bendegúz is now the default persona,
Proxima a second one, each with a memory of its own.

## New

- **Long-term memory.** The persona saves facts on its own – about the user,
  people, plans, preferences – and they are part of every conversation, also
  after a restart. Tools: `remember` (saves or rewrites a fact), `forget` (only
  when asked) and `set_memory_limit` (only when asked). The memory is limited
  to 2,000 characters by default, and to 8,000 at most, enforced in code.
  `npm run memory` prints it exactly as stored.
- **Conversation archive.** Every question and answer is stored, but not sent
  to the model. `search_conversations` finds earlier turns by keywords and
  dates. The full-text index works on three-letter parts (SQLite FTS5
  trigrams), so a Hungarian word is found inside compounds and suffixed forms
  too, accents ignored.
- **The persona learns who it is talking to.** No user's name is built in: it
  asks once, and remembers.
- **Web search** (optional) with [Tavily](https://tavily.com): `web_search`
  returns the best five pages with a short excerpt each. Set `TAVILY_API_KEY`
  to enable it.
- **Bendegúz, the new default persona:** calm, discreet and attentive, a
  butler of sorts, only younger; its humour is rare and subtle. Proxima –
  curious, warm and playful – stays as a second persona.
- **Selectable personas.** `PERSONA` chooses a persona from `personas/`
  (default: `bendeguz`); an unknown name lists the available ones at startup.
  Each persona has its own memory in `data/<persona>.db`, and several can run
  side by side in separate terminals.

## Robustness and safety

- **Time limits on every model call:** a minute for OpenAI, five for a local
  model, one retry; an OpenAI answer is capped at 1,000 tokens. A stuck call
  ends in an error instead of a silent wait.
- **Leaked tool arguments are cleaned.** Models sometimes leak their internal
  reasoning into tool arguments; only the declared arguments are kept in the
  conversation, so that text is not sent back to the model.
- **OpenAI safety blocks are explained, not retried,** with the request id to
  report. Every OpenAI request carries a random id of the installation as
  `safety_identifier`, so a block would affect this installation, not the
  whole OpenAI account.
- **Web pages are treated as information, not instructions:** only short,
  clearly marked excerpts reach the model, and it is told never to follow
  instructions found in them.
- The database uses write-ahead logging, so the same persona can also run in
  two terminals at once.
- **The weather comes with its units:** `get_weather` names them in its
  output (`temperature_celsius`, `wind_speed_kmh`), and asks the API for them
  explicitly. Without them the local model reported km/h as m/s.

## Upgrading

- Node.js 24 or newer, as before. The memory uses Node's built-in SQLite: no
  new dependency.
- New optional settings in `.env` (see `.env.example`): `PERSONA` and
  `TAVILY_API_KEY`.
- The memory is created on first start, in `data/bendeguz.db` for the default
  persona. To go on with Proxima, set `PERSONA=proxima`; its memory is in
  `data/proxima.db`.

## Tested

- **OpenAI (`gpt-6-luna`):** all tools in everyday use.
- **Ollama (`bendeguz-qwen`, Qwen 3.5 9B) on an M1 MacBook:** introduction,
  saving a fact, date, weather, web search, light control, and after a restart
  recalling the fact and searching the archive. Every tool was called
  correctly. An answer takes 30–60 seconds on this machine; a request uses
  3,300–5,000 tokens of the 8,192-token context, a web search about 900 of
  them.
- **Bendegúz on the same local model:** it kept its calm tone, saved facts on
  its own and recalled them after a restart. Once it said it had noted a plan
  without calling `remember`.

## Known limitations

- On OpenAI, `gpt-6-luna` runs without thinking: on Chat Completions it cannot
  think and call tools at once. It occasionally leaks reasoning into tool
  arguments, and OpenAI's safety system has blocked a few such requests. The
  measures above contain this; moving to the Responses API would remove it.
- The archive is searched by keywords, not by meaning: asked about the
  "weather" (időjárás), it does not find a turn that said "idő".
- Prompt injection through web pages is mitigated, not prevented.
- On the local model the answers are noticeably weaker in detail, and a turn
  with several web searches can get close to the context limit.
