// PM2: Bendegúz and the local services it needs, on the Mac Studio.
//
//   pm2 start ecosystem.config.cjs     the apps .env asks for
//   pm2 restart bendeguz-server        one app
//   pm2 logs                           all logs
//
// After changing an engine or provider in .env, start over, so apps no
// longer needed are stopped and new ones started:
//
//   pm2 delete all && pm2 start ecosystem.config.cjs && pm2 save
//
// .cjs because package.json says "type": "module". Every app runs in this
// folder: .env, data/voices and data/models/whisper are found from here.

const { execFileSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { parseEnv } = require("node:util");

// The same settings as src/config.ts: the shell wins over .env, and an empty
// value counts as not set.
let dotenv = {};
try {
  dotenv = parseEnv(readFileSync(`${__dirname}/.env`, "utf8"));
} catch {}
const setting = (name, fallback) =>
  process.env[name] || dotenv[name] || fallback;

const provider = setting("LLM_PROVIDER", "ollama");
const model = setting("LLM_MODEL", "bendeguz-qwen");
const ollamaUrl = new URL(
  setting("LOCAL_LLM_URL", "http://localhost:11434/v1"),
);
const ttsEngine = setting("TTS_ENGINE", "");
const piperUrl = new URL(setting("PIPER_URL", "http://127.0.0.1:8788"));
const piperVoice = setting("PIPER_VOICE", "hu_HU-imre-medium");
const sttEngine = setting("STT_ENGINE", "");
const whisperUrl = new URL(setting("WHISPER_URL", "http://127.0.0.1:8789"));

/** Only a service on this machine is started here; another host runs its own. */
const isLocal = (url) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
const portOf = (url) => url.port || (url.protocol === "https:" ? "443" : "80");

const wants = {
  ollama: provider === "ollama" && isLocal(ollamaUrl),
  piper: ttsEngine === "piper" && isLocal(piperUrl),
  whisper: sttEngine === "whisper" && isLocal(whisperUrl),
};

// Programs by full path: a bare "ollama" would be the repo's ollama/ folder.
const bin = (name) => {
  try {
    return execFileSync("/bin/sh", ["-c", `command -v ${name}`], {
      encoding: "utf8",
    }).trim();
  } catch {
    throw new Error(`${name} is not on the PATH`);
  }
};

const common = {
  cwd: __dirname,
  autorestart: true,
  max_restarts: 10,
  restart_delay: 3000,
  time: true, // timestamps in the logs
};

const apps = [];

if (wants.ollama) {
  // Bound to 127.0.0.1 whichever local name the URL uses.
  const host = `127.0.0.1:${portOf(ollamaUrl)}`;
  apps.push(
    {
      // Ollama itself, instead of `brew services`: here the environment is
      // ours, so the model stays in memory (keep alive forever).
      ...common,
      name: "ollama",
      script: bin("ollama"),
      args: "serve",
      interpreter: "none",
      env: { OLLAMA_HOST: host, OLLAMA_KEEP_ALIVE: "-1" },
    },
    {
      // Loads the model and pins it (keep_alive -1), then exits. PM2 runs it
      // again every 10 minutes: a no-op while the model is loaded, a reload
      // after Ollama restarted.
      ...common,
      name: "ollama-warmup",
      script: "scripts/ollama-warmup.sh",
      interpreter: "bash",
      autorestart: false,
      cron_restart: "*/10 * * * *",
      env: { WARMUP_MODEL: model, OLLAMA_URL: `http://${host}` },
    },
  );
}

if (wants.whisper) {
  // whisper.ts always listens on 8789 (defaultWhisperPort).
  if (portOf(whisperUrl) !== "8789") {
    console.warn(
      `WHISPER_URL is on port ${portOf(whisperUrl)}, but whisper.ts listens on 8789`,
    );
  }
  apps.push({
    ...common,
    name: "whisper",
    script: "src/whisper.ts",
    interpreter: "node",
    interpreter_args: "--import tsx",
    // whisper.ts passes SIGTERM on to whisper-server (it ignores SIGINT).
    kill_signal: "SIGTERM",
  });
}

if (wants.piper) {
  apps.push({
    ...common,
    name: "piper",
    script: bin("uv"),
    args: [
      // Python 3.14: onnxruntime has no wheels for 3.15 yet.
      "tool",
      "run",
      "--python",
      "3.14",
      "--from",
      "piper-tts[http]",
      "python",
      "-m",
      "piper_tts.http_server",
      "--host",
      "127.0.0.1",
      "--port",
      portOf(piperUrl),
      "--data-dir",
      "data/voices",
      "-m",
      piperVoice,
    ],
    interpreter: "none",
  });
}

apps.push({
  ...common,
  name: "bendeguz-server",
  script: "src/server.ts",
  interpreter: "node",
  interpreter_args: "--import tsx",
  kill_signal: "SIGTERM",
});

const skipped = Object.keys(wants).filter((name) => !wants[name]);
if (skipped.length) console.log(`Not started, per .env: ${skipped.join(", ")}`);

module.exports = { apps };
