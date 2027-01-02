import CryptoKit
import Foundation
import ImageIO
import Security
import Synchronization

// The shares a sheet queued in the App Group, each a body file named by its id and tagged with the Gateway-confirmed account that made it.
// iOS sends one after the sheet has closed, and whichever process hears the answer hands it over: the extension, or the app when it is open or woken for it.
public struct ShareUploads: Sendable {
  // The body an answer is for, the account that queued it, what the server sent, and why nothing arrived. No response when it is not the configured server's.
  public typealias Answered = @Sendable (_ body: URL, _ owner: String, _ data: Data, _ response: URLResponse?, _ error: Error?) -> Void

  // A recorded answer stays tied to the account that sent the body; legacy or mismatched records are ignored.
  public struct OwnedAnswer<Answer: Codable & Sendable>: Codable, Sendable {
    public let owner: String
    public let answer: Answer

    public init(owner: String, answer: Answer) {
      self.owner = owner
      self.answer = answer
    }
  }

  public static let ownerAttribute = "xyz.mp281x.deslop.owner"
  public static let cancelledAttribute = "xyz.mp281x.deslop.cancelled"
  public static let ownerHeader = "X-Deslop-Share-Owner"

  public let folder: URL
  public let staging: URL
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
    staging = container.appendingPathComponent("\(folder)-staging", isDirectory: true)
    self.patience = patience
    self.answered = answered
  }

  // Whether an answer is final. Signing in, a request that took too long, a locked or early one and too many at once all pass with time.
  public static func refused(_ status: Int) -> Bool { (400..<500).contains(status) && ![401, 403, 408, 423, 425, 429].contains(status) }

  public static func owner(of url: URL) -> String? {
    var bytes = [UInt8](repeating: 0, count: 256)
    let count = getxattr(url.path, ownerAttribute, &bytes, bytes.count, 0, 0)
    guard count > 0 else { return nil }
    let value = String(decoding: bytes.prefix(count), as: UTF8.self)
    return value.isEmpty ? nil : value
  }

  public static func tag(_ url: URL, owner: String) throws {
    guard !owner.isEmpty else { throw CocoaError(.fileWriteUnknown) }
    try setAttribute(ownerAttribute, value: Data(owner.utf8), on: url)
  }

  public static func setAttribute(_ name: String, value: Data, on url: URL) throws {
    let bytes = Array(value)
    guard setxattr(url.path, name, bytes, bytes.count, 0, 0) == 0 else {
      throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
  }

  public static func markCancelled(_ url: URL) {
    try? setAttribute(cancelledAttribute, value: Data("1".utf8), on: url)
  }

  public static func isCancelled(_ url: URL) -> Bool {
    getxattr(url.path, cancelledAttribute, nil, 0, 0, 0) > 0
  }

  // Writes to the staging folder on the same volume, attaches the owner and any extra attributes, then moves atomically into the queue so no untagged body ever appears in `folder`.
  public func stage(_ data: Data, named name: String, owner: String, attributes: [String: Data] = [:]) throws -> URL {
    let manager = FileManager.default
    try manager.createDirectory(at: staging, withIntermediateDirectories: true)
    try manager.createDirectory(at: folder, withIntermediateDirectories: true)
    let temp = staging.appendingPathComponent("\(UUID().uuidString.lowercased())-\(name)")
    do {
      try data.write(to: temp, options: .atomic)
      try Self.tag(temp, owner: owner)
      for (key, value) in attributes { try Self.setAttribute(key, value: value, on: temp) }
      let body = folder.appendingPathComponent(name)
      try manager.moveItem(at: temp, to: body)
      return body
    } catch {
      try? manager.removeItem(at: temp)
      throw error
    }
  }

  // A multi-file share gathered in staging under its owner before one atomic move brings the whole batch into the queue.
  public func batch(owner: String) throws -> URL {
    let manager = FileManager.default
    try manager.createDirectory(at: staging, withIntermediateDirectories: true)
    let dir = staging.appendingPathComponent("\(UUID().uuidString.lowercased()).batch", isDirectory: true)
    try manager.createDirectory(at: dir, withIntermediateDirectories: true)
    do {
      try Self.tag(dir, owner: owner)
      return dir
    } catch {
      try? manager.removeItem(at: dir)
      throw error
    }
  }

  public func copy(_ data: Data, named name: String, owner: String, attributes: [String: Data] = [:], into batch: URL) throws {
    let file = batch.appendingPathComponent(name)
    try data.write(to: file, options: .atomic)
    try Self.tag(file, owner: owner)
    for (key, value) in attributes { try Self.setAttribute(key, value: value, on: file) }
  }

  // One move brings the whole share into the queue, so a sheet cut short leaves every item there or none.
  public func commit(_ batch: URL) throws -> [URL] {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let queued = folder.appendingPathComponent(batch.lastPathComponent)
    try FileManager.default.moveItem(at: batch, to: queued)
    return unpack(queued, refreshDate: true)
  }

  // Moves each owned item out of a queued batch into `folder`. `refreshDate` gives a live share sheet time to start background uploads; recovering an abandoned batch preserves its original age so it retries at once.
  public func unpack(_ batch: URL, refreshDate: Bool) -> [URL] {
    guard let batchOwner = Self.owner(of: batch) else { return [] }
    let manager = FileManager.default
    let copies = (try? manager.contentsOfDirectory(at: batch, includingPropertiesForKeys: nil)) ?? []
    let bodies = copies.compactMap { copy -> URL? in
      guard Self.owner(of: copy) == batchOwner else { return nil }
      let body = folder.appendingPathComponent(copy.lastPathComponent)
      if refreshDate { try? manager.setAttributes([.modificationDate: Date.now], ofItemAtPath: copy.path) }
      return (try? manager.moveItem(at: copy, to: body)).map { body }
    }
    // Goes only once it is empty.
    rmdir(batch.path)
    return bodies
  }

  // Discard can run in another process even while the answer is being written.
  public static func record<A: Codable & Sendable>(_ answer: A, owner: String, at file: URL, for body: URL) throws {
    guard !owner.isEmpty, Self.owner(of: body) == owner else { return }
    try JSONEncoder().encode(OwnedAnswer(owner: owner, answer: answer)).write(to: file, options: .atomic)
    if !FileManager.default.fileExists(atPath: body.path) { try? FileManager.default.removeItem(at: file) }
  }

  public static func readAnswer<A: Codable & Sendable>(_ type: A.Type, at file: URL, for body: URL, owner: String) -> A? {
    guard
      Self.owner(of: body) == owner,
      let data = try? Data(contentsOf: file),
      let owned = try? JSONDecoder().decode(OwnedAnswer<A>.self, from: data),
      owned.owner == owner
    else { return nil }
    return owned.answer
  }

  public static func id(_ body: URL) -> String { body.deletingPathExtension().lastPathComponent }

  // The task carries the account and body's name, so whichever process hears the answer knows both and never adopts an untagged legacy task.
  // Re-checks the confirmed owner right before sending; if the account changed while the sheet read providers, the body stays queued and unsent.
  public func send(_ request: URLRequest, body: URL, confirmed: KeychainSession.Confirmed, app: Bundle) {
    guard !confirmed.owner.isEmpty,
      Self.owner(of: body) == confirmed.owner,
      (try? KeychainSession(app: app).confirmed()) == confirmed
    else {
      Self.markCancelled(body)
      return
    }
    var signed = request
    signed.setValue(confirmed.owner, forHTTPHeaderField: Self.ownerHeader)
    let session = session(Self.id(body))
    let task = session.uploadTask(with: signed, fromFile: body)
    task.taskDescription = "\(confirmed.owner)\n\(body.lastPathComponent)"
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
  nonisolated public static let finishedNotification = Notification.Name("deslop.share.sessionFinished")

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

  // Ends the upload of a share let go or retired, whichever process began it.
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
      NotificationCenter.default.post(name: Self.finishedNotification, object: nil)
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
    // Explicit cancellation (discard or account switch) leaves no failure answer or alert.
    if (error as? URLError)?.code == .cancelled { return }
    guard let description = task.taskDescription else { return }
    let parts = description.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false)
    guard parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty else { return }
    let owner = String(parts[0])
    let name = String(parts[1])
    // A share let go meanwhile, or whose owner no longer matches, keeps no answer.
    let body = folder.appendingPathComponent(name)
    guard FileManager.default.fileExists(atPath: body.path), ShareUploads.owner(of: body) == owner else { return }
    // iOS's transfer daemon follows redirects without asking its delegate. Never count that response as the server's.
    answered(body, owner, data, error == nil && task.originalRequest?.url == task.response?.url ? task.response : nil, error)
  }

  public func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    if let finished { DispatchQueue.main.async { finished(session) } }
  }
}

// The session an app saved in the Keychain it shares with its extension, paired with the Gateway-confirmed account id for that exact credential.
public struct KeychainSession: Sendable {
  public static let changedNotification = Notification.Name("deslop.share.accountChanged")

  // A Gateway-confirmed account paired with the exact session secret (or nil on the tailnet) that confirmed it.
  public struct Confirmed: Sendable, Equatable {
    public let owner: String
    public let secret: String?

    public init(owner: String, secret: String?) {
      self.owner = owner
      self.secret = secret
    }
  }

  private struct OwnerRecord: Codable, Equatable {
    let owner: String
    let secret: String?
  }

  private let item: [String: any Sendable]
  private let ownerItem: [String: any Sendable]

  public init(app: Bundle) throws {
    guard let group = app.object(forInfoDictionaryKey: "DeslopKeychainGroup") as? String else {
      throw CocoaError(.featureUnsupported)
    }
    item = [
      kSecClass as String: kSecClassGenericPassword as String, kSecAttrService as String: "Deslop",
      kSecAttrAccount as String: "auth.session", kSecAttrAccessGroup as String: group,
    ]
    ownerItem = [
      kSecClass as String: kSecClassGenericPassword as String, kSecAttrService as String: "Deslop",
      kSecAttrAccount as String: "auth.owner", kSecAttrAccessGroup as String: group,
    ]
  }

  public func secret() throws -> String? {
    try readData(from: item).flatMap { String(data: $0, encoding: .utf8) }
  }

  // Only returns an account when Gateway confirmed it for the credential currently in the Keychain.
  public func confirmed() throws -> Confirmed? {
    let current = try secret()
    guard let data = try readData(from: ownerItem), let record = try? JSONDecoder().decode(OwnerRecord.self, from: data) else {
      return nil
    }
    guard !record.owner.isEmpty, record.secret == Self.digest(current) else { return nil }
    return Confirmed(owner: record.owner, secret: current)
  }

  public func write(_ secret: String?) throws {
    let before = try? self.secret()
    try writeData(secret.map { Data($0.utf8) }, to: item)
    if secret == nil || before != secret {
      try? writeData(nil, to: ownerItem)
      NotificationCenter.default.post(name: Self.changedNotification, object: nil)
    }
  }

  // Binds `owner` only if the Keychain still holds the exact `secret` that Gateway confirmed.
  public func confirm(owner: String, for secret: String?) throws {
    guard !owner.isEmpty else { return }
    let current = try self.secret()
    guard current == secret else { return }
    let next = OwnerRecord(owner: owner, secret: Self.digest(secret))
    if let data = try? readData(from: ownerItem),
      let existing = try? JSONDecoder().decode(OwnerRecord.self, from: data),
      existing == next
    {
      return
    }
    try writeData(try JSONEncoder().encode(next), to: ownerItem)
    NotificationCenter.default.post(name: Self.changedNotification, object: nil)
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

  private static func digest(_ secret: String?) -> String? {
    guard let secret, !secret.isEmpty else { return nil }
    return SHA256.hash(data: Data(secret.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  private func readData(from base: [String: any Sendable]) throws -> Data? {
    let query = base.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne as String]) { $1 }
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    return value as? Data
  }

  private func writeData(_ data: Data?, to base: [String: any Sendable]) throws {
    if let data {
      let status = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
      if status == errSecItemNotFound {
        var entry = base
        entry[kSecValueData as String] = data
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
        let added = SecItemAdd(entry as CFDictionary, nil)
        guard added == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(added)) }
      } else if status != errSecSuccess {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
      }
    } else {
      let removed = SecItemDelete(base as CFDictionary)
      guard removed == errSecSuccess || removed == errSecItemNotFound else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(removed))
      }
    }
  }
}
