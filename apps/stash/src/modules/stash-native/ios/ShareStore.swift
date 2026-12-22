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
    configuration.timeoutIntervalForResource = 60
    return URLSession(configuration: configuration, delegate: StashRedirectGuard(), delegateQueue: nil)
  }()


  private let origin: URL
  private let keychainGroup: String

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
    self.keychainGroup = keychainGroup
  }

  func request(_ path: String, method: String, type: String? = nil) -> URLRequest {
    var request = URLRequest(url: origin.appendingPathComponent(path))
    request.httpMethod = method
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    request.httpShouldHandleCookies = false
    // Gateway already recognizes a tailnet device; otherwise both targets read the session from the shared Keychain.
    if origin.scheme == "https", let secret = try? secret() {
      request.setValue("__Secure-deslop-session=\(secret)", forHTTPHeaderField: "Cookie")
    }
    return request
  }

  private var sessionQuery: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "Deslop",
      kSecAttrAccount as String: "session",
      kSecAttrAccessGroup as String: keychainGroup,
    ]
  }

  func secret() throws -> String? {
    var query = sessionQuery
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    guard let data = value as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  func writeSecret(_ secret: String?) throws {
    let query = sessionQuery
    if let secret {
      let data = Data(secret.utf8)
      let updated = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
      if updated == errSecSuccess { return }
      guard updated == errSecItemNotFound else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(updated))
      }
      var entry = query
      entry[kSecValueData as String] = data
      entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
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
  let group: String
  let folder: URL
  private let server: StashServer

  init(app: Bundle) throws {
    guard
      let identifier = app.bundleIdentifier,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.\(identifier)")
    else {
      throw CocoaError(.featureUnsupported)
    }
    group = "group.\(identifier)"
    folder = container.appendingPathComponent("uploads", isDirectory: true)
    server = try StashServer(app: app)
  }

  func request(_ path: String, type: String) -> URLRequest {
    server.request(path, method: "POST", type: type)
  }

  func backgroundConfiguration(_ identifier: String) -> URLSessionConfiguration {
    let configuration = URLSessionConfiguration.background(withIdentifier: identifier)
    configuration.sharedContainerIdentifier = group
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.isDiscretionary = false
    configuration.timeoutIntervalForResource = 86_400
    return configuration
  }
}

// Do not send an authenticated request to an endpoint other than the one the app configured.
class StashRedirectGuard: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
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

  // Tells of a save that did not land. One that landed says nothing.
  func tell(of body: URL) {
    let id = body.deletingPathExtension().lastPathComponent
    if accepted { return ShareFailure.settled(id) }
    let reason = message.trimmingCharacters(in: .whitespacesAndNewlines)
    ShareFailure.tell(
      id, title: final ? "Not saved" : "Not saved yet",
      cause: final ? (reason.isEmpty || reason.contains("<") ? "Stash refused it." : reason) : "Stash could not be reached. It is sent again when you open Stash.",
      waits: { FileManager.default.fileExists(atPath: body.path) })
  }

  // Sign-in, a request that timed out, a locked or early request and rate limits pass with time, so only other 4xx
  // answers are a final refusal.
  private static let passing: Set<Int> = [401, 403, 408, 423, 425, 429]

  var accepted: Bool { (200..<300).contains(status) || status == 410 }
  var final: Bool { (400..<500).contains(status) && !Self.passing.contains(status) }
}

final class ShareUploadRecorder: StashRedirectGuard, URLSessionDataDelegate, @unchecked Sendable {
  private let folder: URL
  private let finished: (() -> Void)?
  // Each instance belongs to one session, whose default delegate queue is serial.
  private var answers: [Int: Data] = [:]

  init(folder: URL, finished: (() -> Void)? = nil) {
    self.folder = folder
    self.finished = finished
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    let identifier = dataTask.taskIdentifier
    let remaining = 1_000 - (answers[identifier]?.count ?? 0)
    answers[identifier, default: Data()].append(data.prefix(remaining))
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let data = answers.removeValue(forKey: task.taskIdentifier) ?? Data()
    guard let name = task.taskDescription else { return }
    // A share let go meanwhile keeps no answer.
    let body = folder.appendingPathComponent(name)
    guard FileManager.default.fileExists(atPath: body.path) else { return }
    // iOS's transfer daemon follows redirects without asking its delegate. Never count that response as Stash's receipt.
    let response = error == nil && task.originalRequest?.url == task.response?.url ? task.response : nil
    let answer = ShareAnswer(data: data, response: response)
    try? answer.record(for: body)
    answer.tell(of: body)
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    if let finished { DispatchQueue.main.async { finished() } }
  }
}
