# Voice

Bendegúz can read its answers aloud and write down spoken questions, each in the
cloud through [ElevenLabs](https://elevenlabs.io) or locally. Both are optional:
without them it answers in text. The command line always does; speech is used by
`npm run speak`, the API's voice socket and the [web client](api.md#web-client).

- [Spoken answers (text-to-speech)](#spoken-answers-text-to-speech)
- [Spoken questions (speech-to-text)](#spoken-questions-speech-to-text)
- [Choosing a speech model](#choosing-a-speech-model)

How it works, and why, is in [Design decisions](design-decisions.md#speech).

## Spoken answers (text-to-speech)

### In the cloud: ElevenLabs

Set `TTS_ENGINE=elevenlabs`, `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` (a
voice from the ElevenLabs voice library). `ELEVENLABS_MODEL` chooses another
model than the fastest, `eleven_flash_v2_5`, such as `eleven_multilingual_v2`;
it must be one that streams over a WebSocket, which `eleven_v3` and
`eleven_v4_turbo` do not.

### Locally: Piper

Install Piper with uv, which brings its own Python, download the Hungarian
voices into `data/voices/` (63 MB each), and start Piper's server; it listens on
`127.0.0.1:8788` (port 5000, its default, is AirPlay's on macOS):

```bash
brew install uv
uv tool install --python 3.14 "piper-tts[http]"
uv tool run --from piper-tts python -m piper_tts.download_voices hu_HU-imre-medium hu_HU-anna-medium hu_HU-berta-medium --data-dir data/voices
npm run piper
```

Then set `TTS_ENGINE=piper`, and `PIPER_VOICE` if not imre, e.g.
`hu_HU-anna-medium` for Proxima. Bendegúz asks for its voice with every
sentence, so one server speaks with any downloaded voice.

Piper's server also has a test page at <http://127.0.0.1:8788>: a sentence read
aloud with its speed and variation set by sliders. It speaks the voice the
server was started with, imre unless named last:

```bash
npm run piper anna
```

### Try it

With either engine, ask a question aloud. The answer is printed, saved as a WAV
file and played on macOS; the trace shows how long it took until the first
audio:

```bash
npm run speak -- "Milyen idő van Budapesten?"
```

## Spoken questions (speech-to-text)

### Locally: whisper.cpp

Install whisper.cpp and ffmpeg, download a model and the voice activity detector
into `data/models/whisper/`, and start whisper.cpp's server; it listens on
`127.0.0.1:8789`:

```bash
brew install whisper-cpp ffmpeg
mkdir -p data/models/whisper
curl -L -o data/models/whisper/ggml-large-v3-turbo-q5_0.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin
curl -L -o data/models/whisper/ggml-silero-v6.2.0.bin https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin
npm run whisper
```

Then set `STT_ENGINE=whisper`. Another downloaded model is named last, e.g.
`npm run whisper small` for `ggml-small.bin`.

### In the cloud: ElevenLabs Scribe

Set `STT_ENGINE=elevenlabs`: ElevenLabs Scribe, with the same key as speech, if
it has the `speech_to_text` permission.

### Try it

Write down a recording, or what the Mac's microphone hears until Enter:

```bash
npm run transcribe -- recording.m4a
npm run transcribe -- --mic
```

In the web client, hold "Beszélj" (or the space key) while asking aloud: see
[Web client](api.md#web-client).

## Choosing a speech model

Which Whisper model is good enough in Hungarian, and fast enough on a given
machine, is measured, not guessed: how, and what the numbers do not tell, is in
[Design decisions](design-decisions.md#a-speech-model-chosen-by-measurement).

To compare models, download
[Common Voice's Hungarian corpus](https://mozilladatacollective.com/datasets/cmu5wq4u200dknq072xswzofb)
(an account and its terms are needed; it may not be shared further), and unpack
the archive into `data/`, as `data/cv-corpus-<version>-<date>/hu`; the newest
release there is used, or another folder given with `--corpus`. Then measure the
downloaded models on a fixed sample of 500 clips; a server of the bench's own is
started for each. `elevenlabs` measures Scribe too, at about 330 credits a
minute of audio:

```bash
npm run stt-bench -- small large-v3-turbo-q5_0
npm run stt-bench -- --clips 100 elevenlabs
```

It prints a table, and saves what was heard in every clip to `data/bench/`.

[Testing the voice by hand](voice-manual-testing.md) walks through the web
client, `npm run voice` and the voice socket's error cases.
