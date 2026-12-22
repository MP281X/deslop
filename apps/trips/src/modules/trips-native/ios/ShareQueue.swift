import Foundation
import Security

// The bookings the share sheet queued in the App Group, each a body file named by its id; the app and the extension
// both read it, so a share sent from the sheet is answered and resent by the app.
struct ShareQueue: Sendable {
  // The server's limit for one ticket; a larger one is refused before it is queued.
  static let maxBytes = 4_000_000

  // Each body's kind by its file extension, as the server's /share route reads it.
  static let types = [
    "pdf": "application/pdf",
    "jpg": "image/jpeg",
    "captioned": "application/json",
    "pkpass": "application/vnd.apple.pkpass",
    "txt": "text/plain; charset=utf-8",
  ]

  let group: String
  let folder: URL
  private let server: URL
  private let app: Bundle

  init(app: Bundle) throws {
    guard
      let identifier = app.bundleIdentifier,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.\(identifier)"),
      let address = app.object(forInfoDictionaryKey: "DeslopServer") as? String,
      let server = URL(string: address), server.host != nil
    else {
      throw CocoaError(.featureUnsupported)
    }
    group = "group.\(identifier)"
    folder = container.appendingPathComponent("shares", isDirectory: true)
    self.server = server
    self.app = app
  }

  // A ticket copied out of the app that shared it, kept out of the queue until the whole share is in.
  func copy(_ data: Data, kind: String) throws -> URL {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString.lowercased()).\(kind)")
    try data.write(to: file, options: .atomic)
    return file
  }

  // The copy as a body of the queue, dated now, since Trips gives one just queued the time to be sent.
  func add(_ copy: URL) throws -> URL {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let body = folder.appendingPathComponent(copy.lastPathComponent)
    try FileManager.default.setAttributes([.modificationDate: Date.now], ofItemAtPath: copy.path)
    try FileManager.default.moveItem(at: copy, to: body)
    return body
  }

  // Extraction takes up to three and a half minutes, during which the server sends nothing, so the request waits four.
  func request(for body: URL) -> URLRequest? {
    guard let type = Self.types[body.pathExtension] else { return nil }
    var request = URLRequest(url: server.appendingPathComponent("share"))
    request.httpMethod = "POST"
    request.timeoutInterval = 240
    request.httpShouldHandleCookies = false
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    request.setValue(Self.id(body), forHTTPHeaderField: "Idempotency-Key")
    return signed(request)
  }

  // The share sheet's Undo for every ticket it sent: what they added goes, and a reading still underway never lands.
  func undoRequest(for bodies: [URL]) throws -> URLRequest {
    try ask("share/undo", bodies.map(Self.id), within: 20)
  }

  // The trip the taken tickets became, each told with the text of the page each of its codes was on.
  func cardRequest(for tickets: [(body: URL, texts: [String])]) throws -> URLRequest {
    struct Ticket: Encodable {
      let id: String
      let texts: [String]
    }
    return try ask("share/card", tickets.map { Ticket(id: Self.id($0.body), texts: $0.texts) }, within: 10)
  }

  static func id(_ body: URL) -> String { body.deletingPathExtension().lastPathComponent }

  private func ask(_ path: String, _ body: some Encodable, within seconds: TimeInterval) throws -> URLRequest {
    var request = URLRequest(url: server.appendingPathComponent(path))
    request.httpMethod = "POST"
    request.timeoutInterval = seconds
    request.httpShouldHandleCookies = false
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONEncoder().encode(body)
    return signed(request)
  }

  // Gateway names the caller from the session cookie the app saved in the Keychain; a device on the tailnet has none and needs none.
  private func signed(_ request: URLRequest) -> URLRequest {
    var request = request
    if server.scheme == "https", let secret = secret() {
      request.setValue("__Secure-deslop-session=\(secret)", forHTTPHeaderField: "Cookie")
    }
    return request
  }

  // A background session sends the body after the sheet closes; iOS keeps trying while the iPhone is offline.
  func background(_ id: String) -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.background(withIdentifier: "\(group).share.\(id)")
    configuration.sharedContainerIdentifier = group
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.isDiscretionary = false
    configuration.timeoutIntervalForRequest = 240
    configuration.timeoutIntervalForResource = 86_400
    return configuration
  }

  // The body's id from its background session's identifier, when the session is one of these.
  func id(ofSession identifier: String) -> String? {
    let prefix = "\(group).share."
    guard identifier.hasPrefix(prefix) else { return nil }
    return String(identifier.dropFirst(prefix.count))
  }

  private func secret() -> String? {
    guard
      let group = app.object(forInfoDictionaryKey: "DeslopKeychainGroup") as? String,
      let service = app.object(forInfoDictionaryKey: "DeslopSessionService") as? String,
      let account = app.object(forInfoDictionaryKey: "DeslopSessionAccount") as? String
    else { return nil }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: Data(account.utf8), kSecAttrAccessGroup as String: group,
      kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var value: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess, let data = value as? Data,
      let secret = String(data: data, encoding: .utf8), !secret.isEmpty
    else { return nil }
    return secret
  }
}

// The server's answer to a body, recorded beside it by whichever process heard it. Only what the server said for a
// person is kept: its JSON or plain-text refusal, else why no answer arrived. Trips turns it into the cause it shows.
struct ShareAnswer: Codable {
  // The most of an answer kept: a receipt naming every flight of a long trip.
  static let maxBytes = 64_000

  let message: String
  // 0 when no answer from the configured server arrived.
  let status: Int
  // The cancellations a taken share held that matched no reservation, so they changed nothing.
  let unmatched: Int?

  init(data: Data, response: URLResponse?, error: Error?) {
    let http = response as? HTTPURLResponse
    status = http?.statusCode ?? 0
    struct Refusal: Decodable { let message: String }
    struct Receipt: Decodable { let unmatchedCancellations: Int }
    unmatched = (try? JSONDecoder().decode(Receipt.self, from: data))?.unmatchedCancellations
    if let error {
      message = error.localizedDescription
    } else if http == nil {
      message = "The upload was redirected away from Trips."
    } else if let refusal = try? JSONDecoder().decode(Refusal.self, from: data) {
      message = refusal.message
    } else if http?.mimeType == "text/plain" {
      message = String(decoding: data.prefix(1_000), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    } else {
      message = ""
    }
  }

  static func file(for body: URL) -> URL {
    body.appendingPathExtension("answer")
  }

  static func read(for body: URL) -> ShareAnswer? {
    try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: file(for: body)))
  }

  var accepted: Bool { (200..<300).contains(status) }

  // Whether asking again may help: no answer, a session that ran out, a wait or an outage. A ticket Trips refused is refused again.
  var passing: Bool { status == 0 || status >= 500 || [401, 403, 408, 429].contains(status) }
}

// Do not send an authenticated request to an endpoint other than the one the app configured.
class ShareRedirectGuard: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

// Writes each background upload's answer beside its body.
final class ShareRecorder: ShareRedirectGuard, URLSessionDataDelegate, @unchecked Sendable {
  private let folder: URL
  private let finished: ((URLSession) -> Void)?
  // Each instance belongs to one session, whose default delegate queue is serial.
  private var answers: [Int: Data] = [:]

  init(folder: URL, finished: ((URLSession) -> Void)? = nil) {
    self.folder = folder
    self.finished = finished
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let identifier = dataTask.taskIdentifier
    let remaining = ShareAnswer.maxBytes - (answers[identifier]?.count ?? 0)
    answers[identifier, default: Data()].append(data.prefix(max(remaining, 0)))
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let data = answers.removeValue(forKey: task.taskIdentifier) ?? Data()
    guard let name = task.taskDescription else { return }
    // An undone share's body is gone; its cancelled upload leaves nothing beside it.
    guard FileManager.default.fileExists(atPath: folder.appendingPathComponent(name).path) else { return }
    // iOS's transfer daemon follows redirects without asking its delegate. Never count that response as the server's.
    let response = error == nil && task.originalRequest?.url == task.response?.url ? task.response : nil
    if let encoded = try? JSONEncoder().encode(ShareAnswer(data: data, response: response, error: error)) {
      try? encoded.write(to: ShareAnswer.file(for: folder.appendingPathComponent(name)), options: .atomic)
    }
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    if let finished { DispatchQueue.main.async { finished(session) } }
  }
}
