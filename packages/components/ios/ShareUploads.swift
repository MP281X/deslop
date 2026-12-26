import Foundation
import Security
import Synchronization

// The shares a sheet queued in the App Group, each a body file named by its id. iOS sends one after the sheet has closed, and whichever process hears the answer hands it over: the extension, or the app when it is open or woken for it.
public struct ShareUploads: Sendable {
  // The body an answer is for, what the server sent, and why nothing arrived. No response when it is not the configured server's.
  public typealias Answered = @Sendable (_ body: URL, _ data: Data, _ response: URLResponse?, _ error: Error?) -> Void

  public let folder: URL
  private let group: String
  private let patience: TimeInterval
  private let answered: Answered

  // None in a build without the App Group, as a scratch one: no sheet can queue there, so there is nothing to send either. `patience` is how long a request waits while the server sends nothing.
  public init?(app: Bundle, folder: String, patience: TimeInterval = 60, answered: @escaping Answered) {
    guard
      let identifier = app.bundleIdentifier,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.\(identifier)")
    else { return nil }
    group = "group.\(identifier)"
    self.folder = container.appendingPathComponent(folder, isDirectory: true)
    self.patience = patience
    self.answered = answered
  }

  // Whether an answer is final. Signing in, a request that took too long, a locked or early one and too many at once all pass with time.
  public static func refused(_ status: Int) -> Bool { (400..<500).contains(status) && ![401, 403, 408, 423, 425, 429].contains(status) }

  public static func id(_ body: URL) -> String { body.deletingPathExtension().lastPathComponent }

  // The task carries the body's name, so whichever process hears the answer knows its body.
  public func send(_ request: URLRequest, body: URL) {
    let session = session(Self.id(body))
    let task = session.uploadTask(with: request, fromFile: body)
    task.taskDescription = body.lastPathComponent
    task.resume()
    session.finishTasksAndInvalidate()
  }

  // The background session of one body. iOS keeps trying while the iPhone is offline.
  public func session(_ id: String, finished: (@MainActor @Sendable (URLSession) -> Void)? = nil) -> URLSession {
    let configuration = URLSessionConfiguration.background(withIdentifier: "\(group).share.\(id)")
    configuration.sharedContainerIdentifier = group
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.isDiscretionary = false
    configuration.timeoutIntervalForRequest = patience
    configuration.timeoutIntervalForResource = 86_400
    return URLSession(
      configuration: configuration, delegate: RedirectGuard(folder: folder, answered: answered, finished: finished), delegateQueue: nil)
  }

  // The body's id from its background session's identifier, when the session is one of these.
  public func id(ofSession identifier: String) -> String? {
    let prefix = "\(group).share."
    return identifier.hasPrefix(prefix) ? String(identifier.dropFirst(prefix.count)) : nil
  }
}

extension URL {
  public func leaveOutOfBackup() throws {
    var file = self
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try file.setResourceValues(values)
  }
}

extension Data {
  // Whole or not at all, unreadable until the first unlock and in no backup.
  public func keep(at file: URL) throws {
    try write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    try file.leaveOutOfBackup()
  }
}

// Do not send an authenticated request to an endpoint other than the one the app configured.
public final class RedirectGuard: NSObject, URLSessionDataDelegate {
  public func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  private let recorder: (folder: URL, answered: ShareUploads.Answered)?
  private let finished: (@MainActor @Sendable (URLSession) -> Void)?
  private let answers = Mutex<[Int: Data]>([:])

  public override init() { recorder = nil; finished = nil }

  fileprivate init(folder: URL, answered: @escaping ShareUploads.Answered, finished: (@MainActor @Sendable (URLSession) -> Void)?) {
    recorder = (folder, answered)
    self.finished = finished
  }

  public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard recorder != nil else { return }
    answers.withLock { answers in
      let id = dataTask.taskIdentifier
      let left = 64_000 - (answers[id]?.count ?? 0)
      answers[id, default: Data()].append(data.prefix(left))
    }
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let (folder, answered) = recorder else { return }
    let data = answers.withLock { $0.removeValue(forKey: task.taskIdentifier) } ?? Data()
    guard let name = task.taskDescription else { return }
    // A share let go meanwhile keeps no answer.
    let body = folder.appendingPathComponent(name)
    guard FileManager.default.fileExists(atPath: body.path) else { return }
    // iOS's transfer daemon follows redirects without asking its delegate. Never count that response as the server's.
    answered(body, data, error == nil && task.originalRequest?.url == task.response?.url ? task.response : nil, error)
  }

  public func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    if let finished { DispatchQueue.main.async { finished(session) } }
  }
}

// The session an app saved in the Keychain it shares with its extension.
public struct KeychainSession: Sendable {
  public let item: [String: any Sendable]

  // The account is a String or Data, whichever the app saved it with.
  public init(group: String, service: String, account: any Sendable) {
    item = [
      kSecClass as String: kSecClassGenericPassword as String, kSecAttrService as String: service,
      kSecAttrAccount as String: account, kSecAttrAccessGroup as String: group,
    ]
  }

  public func secret() throws -> String? {
    let query = item.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne as String]) { $1 }
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    return (value as? Data).flatMap { String(data: $0, encoding: .utf8) }
  }

  // Gateway names the caller from the session's cookie; a device on the tailnet has none and needs none.
  public func sign(_ request: inout URLRequest) {
    request.httpShouldHandleCookies = false
    if let secret = try? secret() { Self.sign(&request, with: secret) }
  }

  public static func sign(_ request: inout URLRequest, with secret: String) {
    request.httpShouldHandleCookies = false
    guard request.url?.scheme == "https", !secret.isEmpty else { return }
    request.setValue("__Secure-deslop-session=\(secret)", forHTTPHeaderField: "Cookie")
  }
}
