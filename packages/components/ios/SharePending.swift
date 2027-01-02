import Foundation
import UIKit

public extension Notification.Name {
  static let deslopReconnected = Notification.Name("deslop.network.reconnected")
}

// Where a queued share stands for the confirmed account that made it.
public enum SharePendingState<Answer: Sendable>: Sendable {
  case handoff
  case uploading
  case retrying(Answer?)
  case accepted(Answer)
  case refused(Answer)
  case waiting(Answer?)
}

// The current confirmed owner and the items belonging only to that account.
public struct SharePendingSnapshot<Item: Equatable & Sendable>: Equatable, Sendable {
  public let owner: String?
  public let items: [Item]

  public init(owner: String?, items: [Item]) {
    self.owner = owner
    self.items = items
  }
}

// What distinguishes one app's share queue from another: its folder, request shape, receipt encoding and retry windows.
public protocol SharePolicy: Sendable {
  associatedtype Answer: Codable & Sendable
  associatedtype Item: Equatable & Sendable

  var patience: TimeInterval { get }
  var handoffGrace: TimeInterval { get }
  var retryPause: TimeInterval { get }
  var checkBackgroundUpload: Bool { get }
  var minimumAttempt: Duration { get }
  var newestFirst: Bool { get }
  var dropOnAccept: Bool { get }
  var recordTransientFailure: Bool { get }

  func uploads() throws -> ShareUploads?
  func isBody(_ url: URL) -> Bool
  func isAnswer(_ url: URL) -> Bool
  func answerFile(for body: URL) -> URL
  func request(for body: URL, confirmed: KeychainSession.Confirmed) -> URLRequest?
  func makeAnswer(data: Data, response: URLResponse?, error: Error?) -> Answer
  func isAccepted(_ answer: Answer) -> Bool
  func isFinal(_ answer: Answer) -> Bool
  func record(_ answer: Answer, owner: String, for body: URL) throws
  func item(for body: URL, queued: Date, state: SharePendingState<Answer>) -> Item?
  func shouldDropDuplicate(item: Item, existing: [Item]) -> Bool
}

// One owner-bound share queue and event-driven scheduler shared by Stash and Trips.
// Isolates every body, batch, answer, upload and alert to the Gateway-confirmed owner; wakes on real events and the earliest unfinished deadline instead of polling.
public actor SharePending<Policy: SharePolicy> {
  private struct ActiveRetry {
    let attempt: UUID
    let owner: String
    let task: Task<Void, Never>
  }

  private let policy: Policy
  private let foreground: URLSession
  private var retrying: [String: ActiveRetry] = [:]
  private var resent: [String: Date] = [:]
  private var uploadChecked: [String: Date] = [:]
  private var activeOwner: String?
  private var ownerVersion = 0
  private var retiredCancelled = Set<String>()
  private var observers: [UUID: AsyncStream<Void>.Continuation] = [:]
  private var wakeTask: Task<Void, Never>?
  private var watched: (any DispatchSourceFileSystemObject)?
  private var started = false

  public init(policy: Policy) {
    self.policy = policy
    foreground = RedirectGuard.foreground(patience: policy.patience)
    Task { await self.start() }
  }

  // Starts permanent observers for account changes, background session finishes, foreground return, reconnect and App Group folder writes.
  public func start() {
    guard !started else { return }
    started = true
    activeOwner = (try? KeychainSession(app: .main).confirmed())?.owner
    watched = try? policy.uploads()?.watch { [weak self] in
      Task { await self?.signal() }
    }
    Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: KeychainSession.changedNotification) {
        guard let self else { return }
        await self.accountChanged()
      }
    }
    Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: ShareSessions.finishedNotification) {
        guard let self else { return }
        await self.signal()
      }
    }
    Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: UIApplication.didBecomeActiveNotification) {
        guard let self else { return }
        await self.opened()
      }
    }
    Task { [weak self] in
      for await _ in NotificationCenter.default.notifications(named: .deslopReconnected) {
        guard let self else { return }
        await self.opened()
      }
    }
  }

  // Stream of wake signals: emits at once and whenever the queue, account, connectivity, background session or next real deadline fires.
  public func watch() -> AsyncStream<Void> {
    start()
    let id = UUID()
    return AsyncStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
      observers[id] = continuation
      continuation.yield()
      continuation.onTermination = { [weak self] _ in
        Task { await self?.removeObserver(id) }
      }
    }
  }

  private func removeObserver(_ id: UUID) {
    observers.removeValue(forKey: id)
  }

  private func signal() {
    for continuation in observers.values { continuation.yield() }
  }

  // Whoever opens the app or regains signal finds waiting shares retried at once.
  public func opened() {
    start()
    resent = [:]
    signal()
  }

  // Cancels retiring uploads and withdraws all share notifications the instant the session or confirmed account changes.
  public func accountChanged() {
    let current = (try? KeychainSession(app: .main).confirmed())?.owner
    for (id, active) in retrying {
      active.task.cancel()
      retrying.removeValue(forKey: id)
    }
    resent = [:]
    uploadChecked = [:]
    ownerVersion &+= 1
    if current != activeOwner {
      ShareFailure.clearAll()
      retiredCancelled.removeAll()
      activeOwner = current
    }
    wakeTask?.cancel()
    wakeTask = nil
    let now = Date()
    if let uploads = try? policy.uploads(), FileManager.default.fileExists(atPath: uploads.folder.path) {
      let entries = (try? FileManager.default.contentsOfDirectory(
        at: uploads.folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
      for entry in entries where policy.isBody(entry) {
        guard current == nil || ShareUploads.owner(of: entry) != current else { continue }
        let queued = (try? entry.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now
        retire(id: ShareUploads.id(entry), entry: entry, uploads: uploads, queued: queued, now: now)
      }
    }
    signal()
  }

  // Lists only the confirmed owner's items, unpacks abandoned batches of that owner, starts foreground retries where due, and arms one wake for the earliest real deadline.
  public func settle() async throws -> SharePendingSnapshot<Policy.Item> {
    start()
    let confirmed = try KeychainSession(app: .main).confirmed()
    if confirmed?.owner != activeOwner {
      ownerVersion &+= 1
      for (id, active) in retrying where active.owner != confirmed?.owner {
        active.task.cancel()
        retrying.removeValue(forKey: id)
      }
      ShareFailure.clearAll()
      retiredCancelled.removeAll()
      uploadChecked = [:]
      activeOwner = confirmed?.owner
    }
    let version = ownerVersion
    let manager = FileManager.default
    guard let uploads = try policy.uploads() else {
      scheduleWake(nil)
      return SharePendingSnapshot(owner: confirmed?.owner, items: [])
    }

    let now = Date()
    pruneStaging(uploads.staging, now: now)

    guard manager.fileExists(atPath: uploads.folder.path) else {
      scheduleWake(nil)
      return SharePendingSnapshot(owner: confirmed?.owner, items: [])
    }

    var earliestWake: Date?
    func noteWake(_ date: Date) {
      if earliestWake == nil || date < earliestWake! { earliestWake = date }
    }

    func list() throws -> [(file: URL, written: Date)] {
      try manager.contentsOfDirectory(at: uploads.folder, includingPropertiesForKeys: [.contentModificationDateKey])
        .map { ($0, (try? $0.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now) }
        .sorted { $0.written < $1.written }
    }

    var files = try list()
    var unpackedAny = false
    for (entry, written) in files where entry.pathExtension == "batch" {
      guard let confirmed, ShareUploads.owner(of: entry) == confirmed.owner else { continue }
      if now.timeIntervalSince(written) >= policy.handoffGrace {
        _ = uploads.unpack(entry, refreshDate: false)
        unpackedAny = true
      } else {
        noteWake(written.addingTimeInterval(policy.handoffGrace))
      }
    }
    if unpackedAny { files = try list() }

    let names = Set(files.map(\.file.lastPathComponent))
    let ordered = policy.newestFirst ? Array(files.reversed()) : files
    var items: [Policy.Item] = []
    var seenUploading = Set<String>()

    for (entry, queued) in ordered {
      if !policy.isBody(entry) {
        // Orphaned answer file whose body was already dropped.
        if policy.isAnswer(entry),
          !names.contains(entry.deletingPathExtension().lastPathComponent),
          now.timeIntervalSince(queued) > 300
        {
          try? manager.removeItem(at: entry)
        }
        continue
      }

      let id = ShareUploads.id(entry)
      guard let confirmed, ShareUploads.owner(of: entry) == confirmed.owner else {
        retire(id: id, entry: entry, uploads: uploads, queued: queued, now: now)
        continue
      }

      let answerFile = policy.answerFile(for: entry)
      let answer = ShareUploads.readAnswer(Policy.Answer.self, at: answerFile, for: entry, owner: confirmed.owner)
      let wasCancelled = ShareUploads.isCancelled(entry)
      let state: SharePendingState<Policy.Answer>

      if let answer, policy.isAccepted(answer) {
        if policy.dropOnAccept {
          try? uploads.drop(entry, answer: answerFile)
          continue
        }
        state = .accepted(answer)
      } else if let answer, policy.isFinal(answer) {
        state = .refused(answer)
      } else if retrying[id] != nil {
        state = .retrying(answer)
      } else if answer == nil, !wasCancelled, now.timeIntervalSince(queued) < policy.handoffGrace {
        state = .handoff
        noteWake(queued.addingTimeInterval(policy.handoffGrace))
      } else if answer == nil, !wasCancelled, policy.checkBackgroundUpload {
        let uploading = await ShareSessions.shared.hasUpload(id, uploads: uploads)
        // Re-check owner after suspension: if the account or key rotated meanwhile, abort this stale scan so the fresh wake answers cleanly without flickering.
        guard ownerVersion == version, (try? KeychainSession(app: .main).confirmed()) == confirmed else {
          throw CancellationError()
        }
        if uploading {
          state = .uploading
          seenUploading.insert(id)
          let lastCheck = uploadChecked[id] ?? now
          let nextWake = lastCheck.addingTimeInterval(policy.patience)
          let wakeAt = nextWake > now ? nextWake : now.addingTimeInterval(policy.patience)
          uploadChecked[id] = nextWake > now ? lastCheck : now
          // Background session writes the answer or posts finishedNotification; one fallback wake from check time covers an unseen completion without busy-looping after patience elapses.
          noteWake(wakeAt)
        } else if let latest = ShareUploads.readAnswer(Policy.Answer.self, at: answerFile, for: entry, owner: confirmed.owner) {
          if policy.isAccepted(latest) {
            if policy.dropOnAccept {
              try? uploads.drop(entry, answer: answerFile)
              continue
            }
            state = .accepted(latest)
          } else if policy.isFinal(latest) {
            state = .refused(latest)
          } else if retrying[id] != nil {
            state = .retrying(latest)
          } else if let last = resent[id], now.timeIntervalSince(last) < policy.retryPause {
            state = .waiting(latest)
            noteWake(last.addingTimeInterval(policy.retryPause))
          } else {
            startRetry(id: id, body: entry, confirmed: confirmed, uploads: uploads)
            state = .retrying(latest)
          }
        } else if retrying[id] != nil {
          state = .retrying(answer)
        } else if let last = resent[id], now.timeIntervalSince(last) < policy.retryPause {
          state = .waiting(answer)
          noteWake(last.addingTimeInterval(policy.retryPause))
        } else {
          startRetry(id: id, body: entry, confirmed: confirmed, uploads: uploads)
          state = .retrying(answer)
        }
      } else if let last = resent[id], now.timeIntervalSince(last) < policy.retryPause {
        state = .waiting(answer)
        noteWake(last.addingTimeInterval(policy.retryPause))
      } else {
        startRetry(id: id, body: entry, confirmed: confirmed, uploads: uploads)
        state = .retrying(answer)
      }

      guard manager.fileExists(atPath: entry.path), ShareUploads.owner(of: entry) == confirmed.owner else { continue }
      guard let item = policy.item(for: entry, queued: queued, state: state) else { continue }
      if policy.shouldDropDuplicate(item: item, existing: items) {
        try? uploads.drop(entry, answer: answerFile)
        continue
      }
      items.append(item)
    }

    guard ownerVersion == version, (try? KeychainSession(app: .main).confirmed()) == confirmed else {
      throw CancellationError()
    }
    uploadChecked = uploadChecked.filter { seenUploading.contains($0.key) }
    scheduleWake(earliestWake)
    return SharePendingSnapshot(owner: confirmed?.owner, items: items)
  }

  // Retries one share of the current confirmed owner right away, in the foreground.
  public func retry(_ id: String) async throws {
    start()
    guard let confirmed = try KeychainSession(app: .main).confirmed(),
      let uploads = try policy.uploads(),
      let body = try ownedBody(id: id, owner: confirmed.owner, uploads: uploads)
    else { return }
    if let existing = retrying[id] {
      await existing.task.value
      return
    }
    resent.removeValue(forKey: id)
    let task = startRetry(id: id, body: body, confirmed: confirmed, uploads: uploads)
    await task.value
  }

  // Drops a share owned by the current confirmed owner, cancelling any foreground or background upload for it.
  public func discard(_ id: String) throws {
    start()
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    guard let confirmed = try KeychainSession(app: .main).confirmed(),
      let uploads = try policy.uploads()
    else { return }
    if let active = retrying[id], active.owner == confirmed.owner {
      active.task.cancel()
      retrying.removeValue(forKey: id)
    }
    guard let body = try ownedBody(id: id, owner: confirmed.owner, uploads: uploads) else { return }
    try uploads.drop(body, answer: policy.answerFile(for: body))
  }

  @discardableResult
  private func startRetry(id: String, body: URL, confirmed: KeychainSession.Confirmed, uploads: ShareUploads) -> Task<Void, Never> {
    let attempt = UUID()
    let task = Task { await self.send(id: id, attempt: attempt, body: body, confirmed: confirmed, uploads: uploads) }
    retrying[id] = ActiveRetry(attempt: attempt, owner: confirmed.owner, task: task)
    return task
  }

  private func send(id: String, attempt: UUID, body: URL, confirmed: KeychainSession.Confirmed, uploads: ShareUploads) async {
    resent[id] = Date()
    defer {
      if retrying[id]?.attempt == attempt { retrying.removeValue(forKey: id) }
      signal()
    }
    guard !Task.isCancelled,
      ShareUploads.owner(of: body) == confirmed.owner,
      (try? KeychainSession(app: .main).confirmed()) == confirmed,
      let request = policy.request(for: body, confirmed: confirmed)
    else { return }
    async let seen: ()? = policy.minimumAttempt > .zero ? (try? Task.sleep(for: policy.minimumAttempt)) : ()
    let answer: Policy.Answer
    do {
      let (data, response) = try await foreground.upload(for: request, fromFile: body)
      if Task.isCancelled { return }
      answer = policy.makeAnswer(data: data, response: response, error: nil)
    } catch {
      if Task.isCancelled || (error as? URLError)?.code == .cancelled { return }
      answer = policy.makeAnswer(data: Data(), response: nil, error: error)
    }
    _ = await seen
    guard ShareUploads.owner(of: body) == confirmed.owner else { return }
    if policy.isAccepted(answer) {
      if policy.dropOnAccept {
        try? uploads.drop(body, answer: policy.answerFile(for: body))
      } else {
        try? policy.record(answer, owner: confirmed.owner, for: body)
      }
    } else if policy.isFinal(answer) || policy.recordTransientFailure {
      try? policy.record(answer, owner: confirmed.owner, for: body)
    }
  }

  private func ownedBody(id: String, owner: String, uploads: ShareUploads) throws -> URL? {
    guard FileManager.default.fileExists(atPath: uploads.folder.path) else { return nil }
    let files = try FileManager.default.contentsOfDirectory(at: uploads.folder, includingPropertiesForKeys: nil)
    return files.first { policy.isBody($0) && ShareUploads.id($0) == id && ShareUploads.owner(of: $0) == owner }
  }

  private func retire(id: String, entry: URL, uploads: ShareUploads, queued: Date, now: Date) {
    let age = now.timeIntervalSince(queued)
    // Skip re-cancelling old foreign files once cancelled in this session, but allow re-cancelling freshly-raced files (< 60s) whose sheet may call send right after moveItem.
    if retiredCancelled.contains(id), age > 60 { return }
    retiredCancelled.insert(id)
    ShareFailure.settled(id)
    let owned = ShareUploads.owner(of: entry) != nil
    if owned { ShareUploads.markCancelled(entry) }
    // Never spin up background sessions for ancient untagged legacy files past iOS's 7-day upload window.
    if !owned, age > 7 * 86_400 { return }
    Task { await ShareSessions.shared.cancel(id, uploads: uploads) }
  }

  // Removes orphaned staging files left by a killed share extension (extensions time out after 30s).
  private func pruneStaging(_ staging: URL, now: Date) {
    let manager = FileManager.default
    guard manager.fileExists(atPath: staging.path),
      let entries = try? manager.contentsOfDirectory(at: staging, includingPropertiesForKeys: [.contentModificationDateKey])
    else { return }
    for entry in entries {
      let modified = (try? entry.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
      if now.timeIntervalSince(modified) > 60 { try? manager.removeItem(at: entry) }
    }
  }

  private func scheduleWake(_ deadline: Date?) {
    wakeTask?.cancel()
    wakeTask = nil
    guard let deadline else { return }
    let delay = max(0.05, deadline.timeIntervalSinceNow)
    wakeTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(delay))
      guard !Task.isCancelled, let self else { return }
      await self.signal()
    }
  }
}
