import Foundation
@testable import BendeguzKit

/// Answers requests from a script, one route at a time, and keeps them.
final class FakeTransport: HTTPTransport, @unchecked Sendable {
    typealias Reply = (status: Int, body: String)

    private let lock = NSLock()
    private var replies: [String: [Reply]]
    private var sent: [URLRequest] = []

    /// Replies by "METHOD path", used in order; the last one repeats.
    init(_ replies: [String: [Reply]]) {
        self.replies = replies
    }

    var requests: [URLRequest] { lock.withLock { sent } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let key = "\(request.httpMethod ?? "GET") \(request.url!.path())"
        let reply: Reply = lock.withLock {
            sent.append(request)
            guard var queue = replies[key], !queue.isEmpty else { return (404, #"{"error":"Not found"}"#) }
            let next = queue.count > 1 ? queue.removeFirst() : queue[0]
            replies[key] = queue
            return next
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: nil, headerFields: nil)!
        return (Data(reply.body.utf8), response)
    }
}

/// A socket that hands out scripted frames, then ends as scripted, or stays
/// open until closed; it keeps what was sent.
final class FakeSocket: WebSocketConnection, @unchecked Sendable {
    let url: URL
    private let lock = NSLock()
    private var frames: [SocketFrame]
    private let ending: SocketClosed?
    private var sentFrames: [SocketFrame] = []
    private var closed = false

    init(url: URL, frames: [SocketFrame] = [], ending: SocketClosed? = nil) {
        self.url = url
        self.frames = frames
        self.ending = ending
    }

    var sent: [SocketFrame] { lock.withLock { sentFrames } }
    var isClosed: Bool { lock.withLock { closed } }

    func open() async throws {}

    func send(_ frame: SocketFrame) async throws {
        lock.withLock { sentFrames.append(frame) }
    }

    func receive() async throws -> SocketFrame {
        if let frame = lock.withLock({ frames.isEmpty ? nil : frames.removeFirst() }) { return frame }
        if let ending { throw ending }
        // Open until closed: closing cancels the reader, which ends this.
        try await Task.sleep(for: .seconds(3_600))
        throw SocketClosed()
    }

    func close() {
        lock.withLock { closed = true }
    }
}

let testSettings = ServerSettings(baseURL: URL(string: "https://mac.example.ts.net")!, token: "secret")

extension VoiceChannel {
    /// Every event up to and including `closed`.
    func allEvents() async -> [VoiceEvent] {
        var all: [VoiceEvent] = []
        for await event in events { all.append(event) }
        return all
    }
}
