import Foundation

/// Where the server is and the token it takes.
public struct ServerSettings: Equatable, Sendable {
    /// The server's address, such as https://mac.tailnet.ts.net; a path in
    /// it (a server behind a proxy) is kept.
    public var baseURL: URL
    public var token: String

    public init(baseURL: URL, token: String) {
        self.baseURL = baseURL
        self.token = token
    }
}

public enum ServerError: Error, Equatable {
    /// The token is wrong.
    case unauthorized
    /// The session has ended (idle too long, or the server restarted).
    case sessionNotFound
    /// The server has no voice socket (started without speech).
    case noVoice
    /// Any other answer that is not a success, with the server's message.
    case http(status: Int, message: String?)
    /// A success whose body is not what the API promises.
    case invalidResponse
}

/// A ticket to open a session's voice socket, within 30 seconds.
public struct VoiceTicket: Equatable, Sendable {
    public var ticket: String
    /// Whether the socket takes spoken questions too.
    public var listens: Bool
}

/// Sends one request. URLSession does it in the app; tests answer it.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: HTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ServerError.invalidResponse }
        return (data, http)
    }
}

/// The server's HTTP API: sessions, and tickets to their voice socket.
/// Every call carries the bearer token.
public struct ServerAPI: Sendable {
    public let settings: ServerSettings
    private let transport: HTTPTransport

    public init(settings: ServerSettings, transport: HTTPTransport = URLSessionTransport()) {
        self.settings = settings
        self.transport = transport
    }

    /// Starts a conversation of its own; it also proves the token works.
    public func createSession() async throws -> String {
        try await call("POST", "v1/sessions", as: CreatedSession.self).sessionId
    }

    /// Ends a session; one that has ended already is no error.
    public func endSession(_ id: String) async throws {
        do {
            try await send("DELETE", "v1/sessions/\(id)")
        } catch ServerError.sessionNotFound {}
    }

    public func voiceTicket(for session: String) async throws -> VoiceTicket {
        do {
            let issued = try await call("POST", "v1/sessions/\(session)/voice", as: IssuedTicket.self)
            return VoiceTicket(ticket: issued.ticket, listens: issued.listen)
        } catch ServerError.http(404, _) {
            // Not the session's 404: the route itself is missing.
            throw ServerError.noVoice
        }
    }

    /// The voice socket's address for a ticket: ws or wss as the server's
    /// own address is http or https.
    public func voiceSocketURL(ticket: String) -> URL {
        var components = URLComponents(
            url: settings.baseURL.appending(path: "v1/voice"),
            resolvingAgainstBaseURL: false
        )!
        components.scheme = components.scheme == "https" ? "wss" : "ws"
        // As encodeURIComponent: URLComponents leaves "+" and "=" as they
        // are, and many servers read a "+" in a query as a space.
        let unreserved = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        components.percentEncodedQuery = "ticket=" + ticket.addingPercentEncoding(withAllowedCharacters: unreserved)!
        return components.url!
    }

    /// Sends a request and returns the body of a success; anything else is
    /// a ServerError, with the server's `{ error }` message where it has one.
    @discardableResult
    private func send(_ method: String, _ path: String) async throws -> Data {
        var request = URLRequest(url: settings.baseURL.appending(path: path))
        request.httpMethod = method
        request.setValue("Bearer \(settings.token)", forHTTPHeaderField: "Authorization")
        request.timeoutInterval = 15
        let (data, response) = try await transport.send(request)
        guard (200..<300).contains(response.statusCode) else {
            let message = try? JSONDecoder().decode(ErrorBody.self, from: data).error
            throw switch (response.statusCode, message) {
            case (401, _): ServerError.unauthorized
            case (404, "Session not found"): ServerError.sessionNotFound
            case (let status, let message): ServerError.http(status: status, message: message)
            }
        }
        return data
    }

    private func call<T: Decodable>(_ method: String, _ path: String, as type: T.Type) async throws -> T {
        let data = try await send(method, path)
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw ServerError.invalidResponse
        }
    }

    private struct CreatedSession: Decodable { let sessionId: String }
    private struct IssuedTicket: Decodable { let ticket: String; let listen: Bool }
    private struct ErrorBody: Decodable { let error: String }
}
