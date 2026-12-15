# Testing the API by hand

The automated tests cover the API without a model or a network
(`src/api/*.test.ts`). These steps try the real thing: the server, a model and
the persona's own memory. Every answered turn is archived in
`data/<persona>.db`, just as on the command line.

You need `API_TOKEN` in `.env` (see [Starting the server](api.md#starting-the-server)), `curl`, and `jq` to read the
session id.

## Start

In one terminal, start the server. Its trace (requests, tool calls, errors)
shows up here:

```bash
npm run server
```

In a second terminal, in the project folder, load the token from `.env`
without printing it:

```bash
export API_TOKEN=$(grep '^API_TOKEN=' .env | cut -d= -f2-)
```

## The happy path

Health check, no token needed:

```bash
curl http://127.0.0.1:8787/health
```

Start a session and keep its id:

```bash
SID=$(curl -s -X POST -H "Authorization: Bearer $API_TOKEN" http://127.0.0.1:8787/v1/sessions | jq -r .sessionId); echo $SID
```

Send a message. `-N` turns off curl's buffering, so the events show up as
they arrive:

```bash
curl -N -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" -d '{"text":"Hány óra van?"}' http://127.0.0.1:8787/v1/sessions/$SID/messages
```

Ask back in the same session: it remembers the conversation.

```bash
curl -N -H "Authorization: Bearer $API_TOKEN" -H "Content-Type: application/json" -d '{"text":"Mit kérdeztem az előbb?"}' http://127.0.0.1:8787/v1/sessions/$SID/messages
```

End the session (`204 No Content`):

```bash
curl -i -X DELETE -H "Authorization: Bearer $API_TOKEN" http://127.0.0.1:8787/v1/sessions/$SID
```

## What else to check

| Check             | How                                                                                          | Expected                                                                                                   |
| ----------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| No token          | Leave out the `Authorization` header of any `/v1` request                                    | `401 {"error":"Unauthorized"}`                                                                             |
| Malformed header  | `-H "Authorization: Basic x"`                                                                | `400 {"error":"Malformed Authorization header"}`                                                           |
| Bad message       | `-d '{"text":""}'` or a body that is not JSON                                                | `400` with the expected format                                                                             |
| Busy session      | While an answer is streaming, send another message to the same session from a third terminal | `409 {"error":"This session is still answering"}`                                                          |
| Client goes away  | Press Ctrl+C in curl while an answer is streaming                                            | The server traces "The client went away: answer cancelled."; the next question does not remember that turn |
| Separate sessions | Start a new session and ask "Mit kérdeztem az előbb?"                                        | It does not know the other session's conversation, but it knows the saved facts                            |
| Unknown session   | Send a message to a made-up session id                                                       | `404 {"error":"Session not found"}`                                                                        |
| Localhost only    | `curl http://<this machine's LAN address>:8787/health` from another device                   | No connection, unless `API_HOST` is set                                                                    |
