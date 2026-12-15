# Development

- [Checks and tests](#checks-and-tests)
- [Releases](#releases)
- [Running it as a service](#running-it-as-a-service)

How the code is laid out is in [Architecture](architecture.md).

## Checks and tests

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

## Releases

Work goes to `develop`; every pull request merged from it into `main` is a
release. Before opening one, bump the version on `develop` (`patch` if not
named):

```bash
npm run release:prepare minor
```

It commits `package.json` and `package-lock.json` as `v<version>`. The pull
request's title is the release's subtitle, its description the release notes. A
check on the pull request refuses another branch than `develop`, an empty
description, and a version not newer than the last tag. When it is merged, the
release workflow tags the merge commit (`Bendegúz <version> – <title>`) and
publishes the GitHub release with the description as its notes.

## Running it as a service

On the machine it runs on for good, [PM2](https://pm2.keymetrics.io) keeps the
API server and the local services it needs running, restarts them after a crash,
and keeps their logs. [`ecosystem.config.cjs`](../ecosystem.config.cjs) reads
`.env` the same way the app does, and starts only what it asks for:

| App               | Started when                                             | What it is                                                                                   |
| ----------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `ollama`          | `LLM_PROVIDER=ollama`, with `LOCAL_LLM_URL` on this host | `ollama serve`, keeping the model in memory for good                                         |
| `ollama-warmup`   | the same                                                 | loads the model and pins it; again every 10 minutes, so it is reloaded after Ollama restarts |
| `whisper`         | `STT_ENGINE=whisper`, with `WHISPER_URL` on this host    | whisper.cpp's server, as `npm run whisper`                                                   |
| `piper`           | `TTS_ENGINE=piper`, with `PIPER_URL` on this host        | Piper's server with `PIPER_VOICE`, as `npm run piper`                                        |
| `bendeguz-server` | always                                                   | the API server and the web client, as `npm run server`                                       |

A service at an address on another machine is left to that machine. PM2 starts
Ollama itself, instead of `brew services`, so that the model stays in memory: if
Ollama already runs, as a Homebrew service or as the Ollama app, stop it first,
since both want the same port.

```bash
npm install -g pm2
pm2 start ecosystem.config.cjs
pm2 save
```

To start them again after a reboot too, run `pm2 startup` once, and the command
it prints. Day to day:

```bash
pm2 status                    # what runs
pm2 logs                      # every log; pm2 logs bendeguz-server for one
pm2 restart bendeguz-server   # after a change in the code or in .env
```

After changing an engine or the provider in `.env`, start over, so that apps no
longer needed are stopped and new ones started. It deletes every PM2 app, also
those not started from here:

```bash
npm run pm2:apply
```

A model can also be loaded by hand, for example right after creating it:

```bash
WARMUP_MODEL=bendeguz-gemma4-31b-mxfp8 bash scripts/ollama-warmup.sh
```
