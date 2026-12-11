// @ts-check

// The web client: talks to the API's voice socket on this origin, shows the
// conversation and plays the speech. See the README, "Voice socket".

import { createSpeechPlayer } from "./audio.js";

/**
 * What the voice socket sends as JSON; the speech comes in binary frames.
 * @typedef {{ type: "text", text: string }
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
 * sends until it stops is neither shown nor played.
 * @typedef {{ text?: HTMLElement, audio: boolean, silenced: boolean }} Turn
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
/** @type {ReturnType<typeof createSpeechPlayer> | undefined} */
let player;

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
    ({ ticket } = await call("POST", `/v1/sessions/${sessionId}/voice`));
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 404)) throw e;
    // Ended while idle, or the server restarted: what was said is gone.
    addLine("note", "Az előző beszélgetés lejárt, újat kezdtem.");
    await newSession();
    ({ ticket } = await call("POST", `/v1/sessions/${sessionId}/voice`));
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
  statusLine.textContent = connecting
    ? "Kapcsolódás…"
    : speaking
      ? "Beszél…"
      : turn
        ? "Válaszol…"
        : "";
  sendButton.disabled = turn !== undefined;
  stopButton.disabled = turn === undefined && !speaking;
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
  render();
}

/** Asks the question on the voice socket. */
async function ask() {
  const question = questionInput.value.trim();
  if (!question || turn) return;
  // Sound may only start after the user did something, as here.
  if (!player) {
    const context = new AudioContext();
    player = createSpeechPlayer(context, { onIdle: render });
  }
  player.stop(); // a new question silences the last answer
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

/** Stops the answer and its speech. */
function stop() {
  if (turn) {
    turn.silenced = true;
    socket?.send(JSON.stringify({ type: "cancel" }));
  }
  player?.stop();
  render();
}

/** Ends the session, forgets the token, and asks for it again. */
function logout(message = "") {
  if (sessionId)
    void call("DELETE", `/v1/sessions/${sessionId}`).catch(() => {});
  socket?.close();
  socket = undefined;
  sessionId = undefined;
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
logoutButton.addEventListener("click", () => logout());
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
