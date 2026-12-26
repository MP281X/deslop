import Foundation
import Security
#if canImport(DeslopComponents)
  import DeslopComponents
#endif

struct StashServer: Sendable {
  static let foreground: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    // KeptPictures keeps what may be kept, and clears it.
    configuration.urlCache = nil
    configuration.timeoutIntervalForResource = 60
    return URLSession(configuration: configuration, delegate: RedirectGuard(), delegateQueue: nil)
  }()

  private let origin: URL
  private let session: KeychainSession

  init(app: Bundle) throws {
    guard
      let address = app.object(forInfoDictionaryKey: "DeslopServer") as? String,
      let origin = URL(string: address), origin.host != nil, origin.path.isEmpty,
      origin.user == nil, origin.password == nil, origin.query == nil, origin.fragment == nil,
      let keychainGroup = app.object(forInfoDictionaryKey: "DeslopKeychainGroup") as? String,
      !keychainGroup.isEmpty
    else {
      throw URLError(.badURL)
    }
    #if DEBUG
    guard origin.scheme == "https" || origin.scheme == "http" else { throw URLError(.badURL) }
    #elseif targetEnvironment(simulator)
    // The scratch Simulator uses a Release bundle pointed at its own loopback server.
    let scratch = app.bundleIdentifier?.hasPrefix("xyz.mp281x.scratch.") == true
    guard origin.scheme == "https" || (scratch && origin.scheme == "http" && origin.host == "127.0.0.1")
    else { throw URLError(.badURL) }
    #else
    guard origin.scheme == "https" else { throw URLError(.badURL) }
    #endif
    self.origin = origin
    session = KeychainSession(group: keychainGroup, service: "Deslop", account: "session")
  }

  func request(_ path: String, method: String, type: String? = nil) -> URLRequest {
    var request = URLRequest(url: origin.appendingPathComponent(path))
    request.httpMethod = method
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    session.sign(&request)
    return request
  }

  func secret() throws -> String? { try session.secret() }

  func writeSecret(_ secret: String?) throws {
    let query = session.item
    if let secret {
      let data = Data(secret.utf8)
      let updated = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
      if updated == errSecSuccess { return }
      guard updated == errSecItemNotFound else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(updated))
      }
      var entry = query
      entry[kSecValueData as String] = data
      entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
      let added = SecItemAdd(entry as CFDictionary, nil)
      guard added == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(added)) }
    } else {
      let removed = SecItemDelete(query as CFDictionary)
      guard removed == errSecSuccess || removed == errSecItemNotFound else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(removed))
      }
    }
  }
}

struct ShareStore: Sendable {
  let uploads: ShareUploads
  private let server: StashServer

  init?(app: Bundle) throws {
    guard let uploads = ShareUploads(app: app, folder: "uploads", answered: { body, data, response, _ in
      let answer = ShareAnswer(data: data, response: response)
      try? answer.record(for: body)
      answer.tell(of: body)
    }) else { return nil }
    self.uploads = uploads
    server = try StashServer(app: app)
  }

  var folder: URL { uploads.folder }

  func request(_ path: String, type: String) -> URLRequest {
    server.request(path, method: "POST", type: type)
  }
}

// The extension or the app's background wake records the answer alongside the body it sent.
struct ShareAnswer: Codable {
  let message: String
  let status: Int

  init(data: Data, response: URLResponse?) {
    message = String(decoding: data.prefix(1_000), as: UTF8.self)
    status = (response as? HTTPURLResponse)?.statusCode ?? 0
  }

  func record(for body: URL) throws {
    try JSONEncoder().encode(self).write(to: Self.file(for: body), options: .atomic)
  }

  static func file(for body: URL) -> URL {
    body.appendingPathExtension("outcome")
  }

  // Why it is refused for good, in the alert and on its tile alike: a page that a proxy put in the answer's place is no reason.
  var refusal: String {
    let reason = message.trimmingCharacters(in: .whitespacesAndNewlines)
    return reason.isEmpty || reason.contains("<") ? "Stash refused it." : reason
  }

  // Tells of a save that did not land. One that landed says nothing.
  func tell(of body: URL) {
    let id = ShareUploads.id(body)
    if accepted { return ShareFailure.settled(id) }
    let reason = final ? refusal : "Stash could not be reached. It is sent again when you open Stash."
    ShareFailure.tell(id, title: final ? "Not saved" : "Not saved yet", cause: "\(Self.item(of: body)): \(reason)") {
      FileManager.default.fileExists(atPath: body.path)
    }
  }

  private static func item(of body: URL) -> String {
    guard body.pathExtension == "json" else { return "Photo" }
    struct Queued: Decodable { let text: String }
    let line = (try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text
      .split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
    return line.flatMap { URL(string: $0)?.host ?? String($0.prefix(60)) } ?? "Text"
  }

  var accepted: Bool { (200..<300).contains(status) || status == 410 }
  var final: Bool { ShareUploads.refused(status) }
}
