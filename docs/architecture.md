# Architecture

How Bendegúz is put together: [the components](#components),
[the source tree](#source-tree) and [the agent loop](#the-agent-loop). Why it is
built this way is in [Design decisions](design-decisions.md).

## Components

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
  app --> ledger["integrations/ledger<br/>createLedgerClient"]
  app --> tts["voice/tts.ts<br/>createTts"]
  app --> tools["tools/index.ts<br/>createTools"]
  app --> agent["llm/agent.ts<br/>createAgent"]
  app --> memory["memory/<br/>facts, conversation archive"]
  tools --> wizsla
  tools --> tavily
  tools --> ledger
  tools --> memory
  agent --> llm
  agent --> exec["tools/define.ts<br/>executeTool"]
  llm --> providers[("OpenAI / Ollama<br/>OpenAI-compatible API")]
  wizsla --> api[("Wizsla REST API")]
  tavily --> search[("Tavily search API")]
  ledger --> books[("PostgreSQL<br/>the club's ledger")]
  speak["speak.ts<br/>(one spoken answer)"] --> app
  speak --> turn
  turn --> speech["voice/speech.ts<br/>createSpeech"]
  speech --> tts
  tts --> eleven[("ElevenLabs<br/>WebSocket TTS")]
  tts --> piper[("Piper<br/>local HTTP server")]
  memory --> db[("SQLite<br/>data/&lt;persona&gt;.db")]
```

## Source tree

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
    ledger.ts             the running club's ledger, a PostgreSQL database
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

## The agent loop

Each question is added to the conversation and sent to the model with the tool
definitions. If the model asks for tools, they run, their results go back to the
model, and it is asked again – until it answers in text, or after 8 rounds at
most. If a round fails (say the LLM server is down), its messages are dropped,
so the conversation is not left half-written. After each answer, the oldest
turns are forgotten if the conversation has grown beyond its budget.
