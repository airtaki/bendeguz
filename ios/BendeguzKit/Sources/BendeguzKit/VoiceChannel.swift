import Foundation

/// One WebSocket frame.
public enum SocketFrame: Equatable, Sendable {
    case text(String)
    case binary(Data)
}

/// How a socket ended: the server's close code and reason, or none when the
/// connection was lost or closed here.
public struct SocketClosed: Error, Equatable, Sendable {
    public var code: Int?
    public var reason: String?

    public init(code: Int? = nil, reason: String? = nil) {
        self.code = code
        self.reason = reason
    }

    /// The session behind the socket has ended: a new one is needed.
    public var sessionEnded: Bool { code == VoiceCloseCode.sessionEnded }
}

/// A WebSocket connection. URLSession's in the app; tests script one.
public protocol WebSocketConnection: Sendable {
    /// Connects, and returns once the socket is open.
    func open() async throws
    func send(_ frame: SocketFrame) async throws
    /// The next frame. Throws SocketClosed once the socket is closed.
    func receive() async throws -> SocketFrame
    func close()
}

public struct URLSessionWebSocket: WebSocketConnection {
    private let task: URLSessionWebSocketTask

    public init(url: URL, session: URLSession = .shared) {
        task = session.webSocketTask(with: url)
    }

    public func open() async throws {
        task.resume()
        // The task opens lazily: a ping's answer proves the handshake went
        // through, and a refused ticket fails here, not at the first frame.
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            task.sendPing { error in
                if let error { done.resume(throwing: error) } else { done.resume() }
            }
        }
    }

    public func send(_ frame: SocketFrame) async throws {
        switch frame {
        case .text(let text): try await task.send(.string(text))
        case .binary(let data): try await task.send(.data(data))
        }
    }

    public func receive() async throws -> SocketFrame {
        do {
            switch try await task.receive() {
            case .string(let text): return .text(text)
            case .data(let data): return .binary(data)
            @unknown default: throw SocketClosed(reason: "Unknown frame")
            }
        } catch {
            guard task.closeCode != .invalid else { throw SocketClosed() }
            throw SocketClosed(
                code: task.closeCode.rawValue,
                reason: task.closeReason.map { String(decoding: $0, as: UTF8.self) }
            )
        }
    }

    public func close() {
        task.cancel(with: .normalClosure, reason: nil)
    }
}

/// What comes in on the voice socket, in the order it came.
public enum VoiceEvent: Equatable, Sendable {
    case message(ServerMessage)
    /// A piece of the answer's speech, 16-bit mono PCM at the rate
    /// `audioStart` gave.
    case audio(Data)
    /// The socket is closed; nothing follows.
    case closed(SocketClosed)
}

/// An open voice socket: questions and audio out, the answer's events in.
public final class VoiceChannel: Sendable {
    /// Whether the server takes spoken questions on it.
    public let listens: Bool
    /// Everything the server sends, ending with `closed`.
    public let events: AsyncStream<VoiceEvent>
    private let connection: WebSocketConnection
    private let reader: Task<Void, Never>

    init(connection: WebSocketConnection, listens: Bool) {
        self.connection = connection
        self.listens = listens
        let (events, continuation) = AsyncStream.makeStream(of: VoiceEvent.self)
        self.events = events
        reader = Task {
            continuation.yield(.closed(await Self.read(connection, into: continuation)))
            continuation.finish()
        }
    }

    deinit {
        close()
    }

    public func send(_ message: ClientMessage) async throws {
        try await connection.send(.text(message.json))
    }

    /// A piece of a spoken question's recording, 16-bit mono PCM at
    /// SpeechFormat.sampleRate, between `speechStart` and `speechEnd`.
    public func sendAudio(_ pcm: Data) async throws {
        try await connection.send(.binary(pcm))
    }

    public func close() {
        reader.cancel()
        connection.close()
    }

    /// Passes frames on until the socket closes, and says how it did.
    private static func read(
        _ connection: WebSocketConnection,
        into events: AsyncStream<VoiceEvent>.Continuation
    ) async -> SocketClosed {
        while true {
            let frame: SocketFrame
            do {
                frame = try await connection.receive()
            } catch let closed as SocketClosed {
                return closed
            } catch {
                return SocketClosed()
            }
            switch frame {
            case .binary(let pcm):
                events.yield(.audio(pcm))
            case .text(let text):
                do {
                    if let message = try ServerMessage.decode(text) { events.yield(.message(message)) }
                } catch {
                    connection.close()
                    return SocketClosed(reason: "Not a voice message: \(text.prefix(80))")
                }
            }
        }
    }
}

/// Opens voice channels for one conversation: it starts the session, and a
/// new one when the old has ended (idle too long, or a server restart).
public actor VoiceConnector {
    public typealias SocketFactory = @Sendable (URL) -> WebSocketConnection

    public nonisolated let api: ServerAPI
    private let makeSocket: SocketFactory
    private var sessionId: String?
    /// A session was lost, so the next one starts the conversation over.
    private var lost = false

    public init(api: ServerAPI, makeSocket: @escaping SocketFactory = { URLSessionWebSocket(url: $0) }) {
        self.api = api
        self.makeSocket = makeSocket
    }

    /// An open channel, and whether the conversation had to start over:
    /// what was said before is then forgotten by the server.
    public func connect() async throws -> (channel: VoiceChannel, startedOver: Bool) {
        var startedOver = false
        let ticket: VoiceTicket
        do {
            ticket = try await api.voiceTicket(for: currentSession(startedOver: &startedOver))
        } catch ServerError.sessionNotFound {
            sessionId = nil
            lost = true
            ticket = try await api.voiceTicket(for: currentSession(startedOver: &startedOver))
        }
        let connection = makeSocket(api.voiceSocketURL(ticket: ticket.ticket))
        try await connection.open()
        return (VoiceChannel(connection: connection, listens: ticket.listens), startedOver)
    }

    /// The channel closed because the session had ended: the next connect
    /// starts a new one.
    public func sessionEnded() {
        sessionId = nil
        lost = true
    }

    /// Ends the conversation on the server, if one is going.
    public func end() async {
        guard let id = sessionId else { return }
        sessionId = nil
        lost = false
        try? await api.endSession(id)
    }

    private func currentSession(startedOver: inout Bool) async throws -> String {
        if let sessionId { return sessionId }
        let id = try await api.createSession()
        sessionId = id
        startedOver = lost
        lost = false
        return id
    }
}
