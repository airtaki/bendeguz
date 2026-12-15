// @ts-check

// The web client: talks to the API's voice socket on this origin, shows the
// conversation and plays the speech. See docs/api.md, "Voice socket".

import { createSpeechPlayer } from "./audio.js";
import { speechRate, startRecording } from "./recorder.js";

/**
 * What the voice socket sends as JSON; the speech comes in binary frames.
 * @typedef {{ type: "transcript", text: string }
 *   | { type: "text", text: string }
 *   | { type: "tool_call", name: string, arguments: string }
 *   | { type: "tool_result", name: string, result: string }
 *   | { type: "done", answer: string }
 *   | { type: "audio_start", sampleRate: number }
 *   | { type: "audio_end" }
 *   | { type: "cancelled" }
 *   | { type: "error", message: string }} ServerMessage
 */

/**
 * The question being answered. `text` is the answer's text since the last
 * tool call; `audio` is set by audio_start, so the turn ends at audio_end,
 * not at done; `silenced` is set by the stop button, so what the server
 * sends until it stops is neither shown nor played; `heard` is the line of
 * a spoken question, filled in by its transcript.
 * @typedef {{
 *   text?: HTMLElement,
 *   audio: boolean,
 *   silenced: boolean,
 *   heard?: HTMLElement,
 * }} Turn
 */

/**
 * A question being spoken: recorded while the button is held, sent once
 * the socket is free (an answer it interrupts has to end first).
 * @typedef {{
 *   recorder?: { stop(): void },
 *   socket?: WebSocket,
 *   queue: Uint8Array<ArrayBuffer>[],
 *   released: boolean,
 * }} Speech
 */

/**
 * @template {HTMLElement} T
 * @param {string} id
 * @param {new () => T} type
 * @returns {T}
 */
const element = (id, type) => {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`No #${id} on the page`);
  return found;
};

const statusLine = element("status", HTMLParagraphElement);
const logoutButton = element("logout", HTMLButtonElement);
const loginForm = element("login", HTMLFormElement);
const tokenInput = element("token", HTMLInputElement);
const loginError = element("login-error", HTMLParagraphElement);
const chat = element("chat", HTMLElement);
const transcript = element("transcript", HTMLOListElement);
const askForm = element("ask", HTMLFormElement);
const questionInput = element("question", HTMLTextAreaElement);
const sendButton = element("send", HTMLButtonElement);
const stopButton = element("stop", HTMLButtonElement);
const micButton = element("mic", HTMLButtonElement);

/** The token stays for this tab only, and goes when it is closed. */
const tokenKey = "bendeguz-token";
let token = sessionStorage.getItem(tokenKey) ?? "";
/** @type {string | undefined} */
let sessionId;
/** @type {WebSocket | undefined} */
let socket;
let connecting = false;
/** @type {Turn | undefined} */
let turn;
/** Called when the turn ends, for a spoken question waiting for it. */
/** @type {(() => void)[]} */
let turnEndWaiters = [];
/** Whether the server takes spoken questions, as its ticket says. */
let listens = false;
/** @type {Speech | undefined} */
let speech;
/** @type {AudioContext | undefined} */
let audio;
/** @type {ReturnType<typeof createSpeechPlayer> | undefined} */
let player;
/** How long a cancel may go unanswered before the socket is given up. */
const cancelWaitMs = 3000;

class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Calls the API with the token.
 * @param {string} method
 * @param {string} path
 * @returns {Promise<any>}
 */
async function call(method, path) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new HttpError(res.status, body.error ?? res.statusText);
  }
  return res.status === 204 ? undefined : res.json();
}

/** Starts a session, and makes sure the token works. */
async function newSession() {
  sessionId = (await call("POST", "/v1/sessions")).sessionId;
}

/**
 * The open voice socket, or a new one: a ticket first, for this session or
 * a new one if it has ended meanwhile.
 * @returns {Promise<WebSocket>}
 */
async function openSocket() {
  if (socket?.readyState === WebSocket.OPEN) return socket;
  if (!sessionId) await newSession();
  let ticket;
  try {
    ({ ticket, listen: listens } = await call(
      "POST",
      `/v1/sessions/${sessionId}/voice`,
    ));
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
    // Ended while idle, or the server restarted: what was said is gone.
    addLine("note", "Az előző beszélgetés lejárt, újat kezdtem.");
    await newSession();
    ({ ticket, listen: listens } = await call(
      "POST",
      `/v1/sessions/${sessionId}/voice`,
    ));
  }
  const url = new URL(
    `/v1/voice?ticket=${encodeURIComponent(ticket)}`,
    location.href,
  );
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("Nem sikerült kapcsolódni."));
  });
  ws.onerror = null;
  ws.onmessage = onMessage;
  ws.onclose = onClose;
  socket = ws;
  return ws;
}

/**
 * Closes the socket without hearing from it again; the next question opens
 * a new one.
 */
function dropSocket() {
  if (!socket) return;
  socket.onmessage = null;
  socket.onclose = null;
  socket.close();
  socket = undefined;
}

/**
 * Adds a line to the conversation.
 * @param {"user" | "answer" | "tool" | "note" | "error"} kind
 * @param {string} [text]
 */
function addLine(kind, text = "") {
  const line = document.createElement("li");
  line.className = kind;
  // Text only, never HTML: the answers come from a model.
  line.textContent = text;
  transcript.append(line);
  line.scrollIntoView({ block: "end" });
  return line;
}

/** Shows what is happening, and which buttons work. */
function render() {
  const speaking = player?.playing ?? false;
  statusLine.textContent = speech
    ? "Hallgatlak…"
    : connecting
      ? "Kapcsolódás…"
      : speaking
        ? "Beszél…"
        : turn
          ? "Válaszol…"
          : "";
  sendButton.disabled = turn !== undefined || speech !== undefined;
  stopButton.disabled = turn === undefined && !speaking;
  micButton.hidden = !listens;
  micButton.classList.toggle("recording", speech !== undefined);
}

/** @param {MessageEvent} event */
function onMessage({ data }) {
  if (data instanceof ArrayBuffer) {
    if (turn && !turn.silenced) {
      player?.play(new Uint8Array(data));
      render();
    }
    return;
  }
  /** @type {ServerMessage} */
  const message = JSON.parse(data);
  if (!turn) return;
  switch (message.type) {
    case "transcript":
      if (!turn.heard) break;
      if (message.text) {
        turn.heard.textContent = message.text;
      } else {
        // Silence, or nothing understood: the server asks nothing.
        turn.heard.className = "note";
        turn.heard.textContent =
          "Nem hallottam kérdést. Tartsd nyomva a gombot, amíg beszélsz.";
        finishTurn();
      }
      break;
    case "audio_start":
      turn.audio = true;
      player?.start(message.sampleRate);
      break;
    case "text":
      if (turn.silenced) break;
      turn.text ??= addLine("answer");
      turn.text.append(message.text);
      turn.text.scrollIntoView({ block: "end" });
      break;
    case "tool_call":
      // What the model says after the tool goes on a new line, below it.
      turn.text = undefined;
      addLine("tool", `→ ${message.name}`);
      break;
    case "done":
      // Without speech, the turn ends here; with it, at audio_end.
      if (!turn.audio) finishTurn();
      break;
    case "audio_end":
      finishTurn();
      break;
    case "cancelled":
      addLine("note", "Megszakítva.");
      finishTurn();
      break;
    case "error":
      addLine("error", message.message);
      player?.stop();
      finishTurn();
      break;
  }
}

/** @param {CloseEvent} event */
function onClose({ code, reason }) {
  socket = undefined;
  if (speech?.socket) {
    // Closed while a question was spoken: it is lost.
    speech.recorder?.stop();
    abandonSpeech(
      speech,
      `Megszakadt a kapcsolat${reason ? `: ${reason}` : "."}`,
      "error",
    );
  }
  if (code === 4404) {
    // The session ended while the socket was silent.
    sessionId = undefined;
    if (turn) {
      addLine("note", "A beszélgetés lejárt. Kérdezz újra, újat kezdek.");
      finishTurn();
    }
    return;
  }
  if (turn) {
    addLine("error", `Megszakadt a kapcsolat${reason ? `: ${reason}` : "."}`);
    player?.stop();
    finishTurn();
  }
}

function finishTurn() {
  turn = undefined;
  for (const resolve of turnEndWaiters.splice(0)) resolve();
  render();
}

/** Resolves when the turn in progress has ended, at once if there is none. */
function turnEnded() {
  return turn
    ? new Promise((resolve) => turnEndWaiters.push(() => resolve(undefined)))
    : Promise.resolve();
}

/**
 * The speech player. Sound may only start after the user did something, so
 * this is called from a click or a key press.
 *
 * Locking an iPhone stops its audio output ("interrupted" in Safari), and
 * resuming it is not reliable afterwards, so an output that is not running
 * is replaced by a new one, made here, in the user's gesture.
 */
function speechPlayer() {
  if (audio && audio.state !== "running") {
    player?.stop();
    void audio.close().catch(() => {});
    audio = undefined;
    player = undefined;
  }
  if (!audio) {
    // On an iPhone, Web Audio is muted by the silent switch by default; the
    // answer is what the user asked for, so it plays like music does.
    setAudioSession("playback");
    audio = new AudioContext();
    if (audio.state !== "running") void audio.resume();
  }
  player ??= createSpeechPlayer(audio, { onIdle: render });
  return player;
}

/**
 * On an iPhone, the microphone turns the audio session to recording, which
 * plays on the quiet earpiece; asking for playback again sends the answer
 * to the loudspeaker.
 * @param {"playback" | "play-and-record"} type
 */
function setAudioSession(type) {
  const { audioSession } =
    /** @type {Navigator & { audioSession?: { type: string } }} */ (navigator);
  if (audioSession) audioSession.type = type;
}

/**
 * Starts a spoken question, from the button held down or the space key. An
 * answer still coming is stopped; what is said meanwhile waits until it has
 * ended, then goes to the socket as it is recorded.
 */
async function startSpeaking() {
  if (speech || !listens) return;
  const output = speechPlayer();
  const previous = turnEnded();
  if (turn) stop();
  output.stop();
  /** @type {Speech} */
  const current = { queue: [], released: false };
  speech = current;
  render();
  try {
    setAudioSession("play-and-record");
    // Recording runs on the audio output's clock: on a phone, its first
    // touch may only start it when the finger is lifted.
    if (audio?.state !== "running") await audio?.resume();
    const recorder = await startRecording(/** @type {AudioContext} */ (audio), {
      onChunk: (chunk) =>
        current.socket ? current.socket.send(chunk) : current.queue.push(chunk),
      onFull: () => void stopSpeaking(),
    });
    current.recorder = recorder;
    if (current.released) {
      // Let go before the microphone was on: nothing to send.
      recorder.stop();
      abandonSpeech(current, "Tartsd nyomva a gombot, amíg beszélsz.");
      return;
    }
    await previous;
    const ws = await openSocket();
    ws.send(JSON.stringify({ type: "speech_start", sampleRate: speechRate }));
    for (const chunk of current.queue.splice(0)) ws.send(chunk);
    current.socket = ws;
    if (current.released) sendSpeech(current);
  } catch (e) {
    current.recorder?.stop();
    abandonSpeech(
      current,
      e instanceof DOMException && e.name === "NotAllowedError"
        ? "A mikrofon nem használható: engedélyezd a böngészőben."
        : e instanceof Error
          ? e.message
          : String(e),
      "error",
    );
  }
}

/** The button or the key let go: the question is complete. */
function stopSpeaking() {
  const current = speech;
  if (!current || current.released) return;
  current.released = true;
  // Started from a touch the output may not have run yet: now it may.
  void audio?.resume();
  if (!current.recorder) return; // startSpeaking finishes it
  current.recorder.stop(); // sends what is left of the recording
  setAudioSession("playback");
  if (current.socket) sendSpeech(current);
}

/**
 * Ends the recording on the socket, and waits for its transcript.
 * @param {Speech} current
 */
function sendSpeech(current) {
  current.socket?.send(JSON.stringify({ type: "speech_end" }));
  speech = undefined;
  turn = { audio: false, silenced: false, heard: addLine("user", "…") };
  render();
}

/**
 * Gives up a spoken question before it was sent.
 * @param {Speech} current
 * @param {string} message
 * @param {"note" | "error"} kind
 */
function abandonSpeech(current, message, kind = "note") {
  setAudioSession("playback");
  if (speech === current) speech = undefined;
  addLine(kind, message);
  render();
}

/** Asks the question on the voice socket. */
async function ask() {
  const question = questionInput.value.trim();
  if (!question || turn || speech) return;
  speechPlayer().stop(); // a new question silences the last answer
  addLine("user", question);
  questionInput.value = "";
  turn = { audio: false, silenced: false };
  connecting = true;
  render();
  try {
    const ws = await openSocket();
    ws.send(JSON.stringify({ type: "message", text: question }));
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) {
      logout("A token már nem érvényes.");
      return;
    }
    addLine("error", e instanceof Error ? e.message : String(e));
    turn = undefined;
  } finally {
    connecting = false;
    render();
  }
}

/**
 * Stops the answer and its speech. If the server does not confirm in time,
 * the connection is likely gone (the phone changed networks, say), and the
 * answer is given up here.
 */
function stop() {
  if (turn) {
    const stopped = turn;
    stopped.silenced = true;
    socket?.send(JSON.stringify({ type: "cancel" }));
    setTimeout(() => {
      if (turn !== stopped) return;
      dropSocket();
      addLine("note", "Megszakítva.");
      finishTurn();
    }, cancelWaitMs);
  }
  player?.stop();
  render();
}

/** Ends the session, forgets the token, and asks for it again. */
function logout(message = "") {
  if (sessionId)
    void call("DELETE", `/v1/sessions/${sessionId}`).catch(() => {});
  dropSocket();
  sessionId = undefined;
  speech?.recorder?.stop();
  speech = undefined;
  turn = undefined;
  player?.stop();
  token = "";
  sessionStorage.removeItem(tokenKey);
  transcript.replaceChildren();
  loginError.textContent = message;
  showLogin(true);
  render();
}

/** @param {boolean} shown */
function showLogin(shown) {
  loginForm.hidden = !shown;
  chat.hidden = shown;
  logoutButton.hidden = shown;
  if (shown) tokenInput.focus();
  else questionInput.focus();
}

/** Signs in with the token: it works if a session can be started. */
async function login() {
  try {
    await newSession();
    sessionStorage.setItem(tokenKey, token);
    loginError.textContent = "";
    showLogin(false);
    // Opened now, the socket says whether questions may be spoken.
    await openSocket().catch(() => {});
    render();
  } catch (e) {
    token = "";
    loginError.textContent =
      e instanceof HttpError && e.status === 401
        ? "Hibás token."
        : `Nem érhető el a szerver: ${e instanceof Error ? e.message : e}`;
    showLogin(true);
  }
}

loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  token = tokenInput.value.trim();
  tokenInput.value = "";
  void login();
});
askForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void ask();
});
questionInput.addEventListener("keydown", (event) => {
  // Enter sends, Shift+Enter starts a new line.
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    askForm.requestSubmit();
  }
});
stopButton.addEventListener("click", stop);
micButton.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  micButton.setPointerCapture(event.pointerId);
  void startSpeaking();
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  micButton.addEventListener(type, stopSpeaking);
}
micButton.addEventListener("contextmenu", (event) => event.preventDefault());
// The space key works as the button, but not while typing a question.
const typing = (/** @type {EventTarget | null} */ target) =>
  target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;
addEventListener("keydown", (event) => {
  if (event.code !== "Space" || typing(event.target) || chat.hidden) return;
  event.preventDefault();
  if (!event.repeat) void startSpeaking();
});
addEventListener("keyup", (event) => {
  if (event.code === "Space" && !typing(event.target)) stopSpeaking();
});
logoutButton.addEventListener("click", () => logout());
// Back from a locked screen or another app: the socket may have died without
// a word (a phone drops it, or changes networks), so the next question opens
// a new one. An answer still coming keeps its socket.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") stopSpeaking();
  if (document.visibilityState === "visible" && !turn && !speech) {
    dropSocket();
  }
});
// The session is not needed once the page is gone; it would end idle anyway.
addEventListener("pagehide", () => {
  if (!sessionId) return;
  void fetch(`/v1/sessions/${sessionId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
    keepalive: true,
  }).catch(() => {});
});

if (token) void login();
else showLogin(true);
render();
