import Foundation
import ImageIO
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

  // Discard can run in another process even while the answer is being written.
  public static func record(_ answer: some Encodable, at file: URL, for body: URL) throws {
    try JSONEncoder().encode(answer).write(to: file, options: .atomic)
    if !FileManager.default.fileExists(atPath: body.path) { try? FileManager.default.removeItem(at: file) }
  }

  public static func id(_ body: URL) -> String { body.deletingPathExtension().lastPathComponent }

  // The task carries the body's name, so whichever process hears the answer knows its body.
  public func send(_ request: URLRequest, body: URL) {
    let session = session(Self.id(body))
    let task = session.uploadTask(with: request, fromFile: body)
    task.taskDescription = body.lastPathComponent
    task.resume()
    session.finishTasksAndInvalidate()
  }

  // Tells whenever either process queues, answers or lets go of a share, until cancelled.
  public func watch(_ changed: @escaping @Sendable () -> Void) -> (any DispatchSourceFileSystemObject)? {
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let handle = open(folder.path, O_EVTONLY)
    guard handle >= 0 else { return nil }
    let watched = DispatchSource.makeFileSystemObjectSource(fileDescriptor: handle, eventMask: .write)
    watched.setEventHandler(handler: changed)
    watched.setCancelHandler { @Sendable in close(handle) }
    watched.resume()
    return watched
  }

  // The background session of one body. iOS keeps trying for a week while the iPhone is offline.
  fileprivate func session(_ id: String, finished: (@MainActor @Sendable (URLSession) -> Void)? = nil) -> URLSession {
    let configuration = URLSessionConfiguration.background(withIdentifier: "\(group).share.\(id)")
    configuration.sharedContainerIdentifier = group
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.isDiscretionary = false
    configuration.timeoutIntervalForRequest = patience
    return URLSession(
      configuration: configuration, delegate: RedirectGuard(folder: folder, answered: answered, finished: finished), delegateQueue: nil)
  }

  // The body's id from its background session's identifier, when the session is one of these.
  public func id(ofSession identifier: String) -> String? {
    let prefix = "\(group).share."
    return identifier.hasPrefix(prefix) ? String(identifier.dropFirst(prefix.count)) : nil
  }
}

// The background sessions the app holds for queued shares, so an upload the sheet started reports its answer to the
// app once the sheet is gone, whether iOS wakes the app for it or the app is already open.
@MainActor
public final class ShareSessions {
  public static let shared = ShareSessions()
  private var sessions: [String: URLSession] = [:]
  // What iOS waits on after it woke the app for a session's events.
  private var completions: [String: [() -> Void]] = [:]

  public func hasUpload(_ id: String, uploads: ShareUploads) async -> Bool {
    attach(id, uploads: uploads)
    guard let session = sessions[id] else { return false }
    let tasks = await session.allTasks
    for task in tasks where task.state == .suspended { task.resume() }
    if tasks.contains(where: { $0.state == .running || $0.state == .suspended }) { return true }
    if sessions[id] === session, completions[id] == nil {
      sessions.removeValue(forKey: id)?.finishTasksAndInvalidate()
    }
    return false
  }

  // Ends the upload of a share let go, whichever process began it.
  public func cancel(_ id: String, uploads: ShareUploads) async {
    attach(id, uploads: uploads)
    guard let session = sessions[id] else { return }
    for task in await session.allTasks { task.cancel() }
    // Its last event may have let it go meanwhile.
    guard sessions[id] === session else { return }
    sessions.removeValue(forKey: id)?.finishTasksAndInvalidate()
    for done in completions.removeValue(forKey: id) ?? [] { done() }
  }

  public func attach(_ id: String, uploads: ShareUploads, finished: (() -> Void)? = nil) {
    if let finished { completions[id, default: []].append(finished) }
    guard sessions[id] == nil else { return }
    sessions[id] = uploads.session(id) { [weak self] session in
      guard let self, self.sessions[id] === session else { return }
      self.sessions.removeValue(forKey: id)?.finishTasksAndInvalidate()
      for done in self.completions.removeValue(forKey: id) ?? [] { done() }
    }
  }
}

extension Bundle {
  // Both share sheets and widgets live in the app’s PlugIns folder.
  public static var containingApp: Bundle? { Bundle(url: main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()) }
}

extension CGImageSource {
  public func thumbnail(_ pixels: CGFloat, decode: Bool = false) -> CGImage? {
    CGImageSourceCreateThumbnailAtIndex(self, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: decode, kCGImageSourceThumbnailMaxPixelSize: pixels
    ] as CFDictionary)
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

  // Only silence ends a request, for `patience` long: a big upload on a slow line takes the time it needs.
  public static func foreground(patience: TimeInterval = 60) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    configuration.timeoutIntervalForRequest = patience
    return URLSession(configuration: configuration, delegate: RedirectGuard(), delegateQueue: nil)
  }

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
  private let item: [String: any Sendable]

  public init(app: Bundle) throws {
    guard let group = app.object(forInfoDictionaryKey: "DeslopKeychainGroup") as? String else {
      throw CocoaError(.featureUnsupported)
    }
    item = [
      kSecClass as String: kSecClassGenericPassword as String, kSecAttrService as String: "Deslop",
      kSecAttrAccount as String: "auth.session", kSecAttrAccessGroup as String: group,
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

  public func write(_ secret: String?) throws {
    if let secret {
      let data = Data(secret.utf8)
      let status = SecItemUpdate(item as CFDictionary, [kSecValueData as String: data] as CFDictionary)
      if status == errSecItemNotFound {
        var entry = item
        entry[kSecValueData as String] = data
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
        let added = SecItemAdd(entry as CFDictionary, nil)
        guard added == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(added)) }
      } else if status != errSecSuccess {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
      }
    } else {
      let removed = SecItemDelete(item as CFDictionary)
      guard removed == errSecSuccess || removed == errSecItemNotFound else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(removed))
      }
    }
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
