import DeslopComponents
import ExpoModulesCore
import Foundation
import SwiftUI
import UIKit

// The background sessions the app holds for queued shares, so an upload the sheet started reports its answer to the
// app once the sheet is gone, whether iOS wakes the app for it or the app is already open.
@MainActor
final class ShareSessions {
  static let shared = ShareSessions()
  private var sessions: [String: URLSession] = [:]
  // What iOS waits on after it woke the app for a session's events.
  private var completions: [String: [() -> Void]] = [:]

  func hasUpload(_ id: String, queue: ShareQueue) async -> Bool {
    attach(id, queue: queue)
    guard let session = sessions[id] else { return false }
    let tasks = await session.allTasks
    for task in tasks where task.state == .suspended { task.resume() }
    if tasks.contains(where: { $0.state == .running || $0.state == .suspended }) { return true }
    if sessions[id] === session, completions[id] == nil {
      sessions.removeValue(forKey: id)?.finishTasksAndInvalidate()
    }
    return false
  }

  func attach(_ id: String, queue: ShareQueue, finished: (() -> Void)? = nil) {
    if let finished { completions[id, default: []].append(finished) }
    guard sessions[id] == nil else { return }
    sessions[id] = queue.uploads.session(id) { [weak self] session in
      MainActor.assumeIsolated {
        guard let self, self.sessions[id] === session else { return }
        self.sessions.removeValue(forKey: id)?.finishTasksAndInvalidate()
        for done in self.completions.removeValue(forKey: id) ?? [] { done() }
      }
    }
  }
}

public final class TripsAppSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    guard let queue = try? ShareQueue(app: .main), let id = queue.uploads.id(ofSession: identifier) else {
      completionHandler()
      return
    }
    Task { @MainActor in ShareSessions.shared.attach(id, queue: queue, finished: completionHandler) }
  }
}

// What the queue holds: the shares the server took are let go and counted; every other one is sending or waits with its
// cause to be sent again or let go. One that only failed to arrive is sent again by itself first: Trips takes each id once, so a second send adds nothing.
actor PendingShares {
  static let shared = PendingShares()
  private static let foreground: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = ShareQueue.patience
    return URLSession(configuration: configuration, delegate: RedirectGuard(), delegateQueue: nil)
  }()
  // The shares being sent again now, which a look reports as on their way whatever their age.
  private var retrying = Set<String>()
  // When each was last sent again, by itself or on request.
  private var resent: [String: Date] = [:]
  private static let pause: TimeInterval = 300

  func settle() async throws -> SharedBookings.Look {
    ShareFailure.ask()
    let queue = try ShareQueue(app: .main)
    let manager = FileManager.default
    guard manager.fileExists(atPath: queue.folder.path) else { return SharedBookings.Look() }
    var look = SharedBookings.Look()
    let now = Date()
    // Trips looks again while anything is sending.
    look.sending += queue.finish(before: now.addingTimeInterval(-15)).count
    for body in try manager.contentsOfDirectory(at: queue.folder, includingPropertiesForKeys: [.contentModificationDateKey])
    where ShareQueue.types[body.pathExtension] != nil {
      let id = body.deletingPathExtension().lastPathComponent
      if retrying.contains(id) {
        look.sending += 1
        continue
      }
      // Give the extension time to enqueue every file. A crash between writing and resuming leaves no task.
      if ShareAnswer.read(for: body) == nil {
        let queuedAt = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
        if now.timeIntervalSince(queuedAt) < 15 {
          look.sending += 1
          continue
        }
        let uploading = await ShareSessions.shared.hasUpload(id, queue: queue)
        guard manager.fileExists(atPath: body.path) else { continue }
        if retrying.contains(id) || (uploading && ShareAnswer.read(for: body) == nil) {
          look.sending += 1
          continue
        }
      }
      let answered = ShareAnswer.read(for: body)
      if answered?.passing != false, now.timeIntervalSince(resent[id] ?? .distantPast) > Self.pause {
        // Held from here, so a second look at once sees it on its way.
        retrying.insert(id)
        Task { try? await send(id) }
        look.sending += 1
        continue
      }
      if let answered, answered.accepted {
        Self.remove(body)
        look.landed += 1
        continue
      }
      // Without an answer the upload was cut off.
      let told = answered?.told ?? ("Booking not added yet", "The upload stopped before Trips answered.")
      look.shares.append(.init(id: id, title: told.0, cause: told.1, retry: answered?.passing != false))
    }
    return look
  }

  // Sends the body again now, in the foreground, and records the answer as the background session would.
  func retry(_ id: String) async throws {
    if retrying.insert(id).inserted { try await send(id) }
  }

  private func send(_ id: String) async throws {
    resent[id] = Date()
    defer { retrying.remove(id) }
    let queue = try ShareQueue(app: .main)
    guard let body = Self.body(id, in: queue), let request = queue.request(for: body) else { return }
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
    let answer: ShareAnswer
    do {
      let (data, response) = try await Self.foreground.upload(for: request, fromFile: body)
      answer = ShareAnswer(data: data, response: response, error: nil)
    } catch {
      answer = ShareAnswer(data: Data(), response: nil, error: error)
    }
    try? answer.record(for: body)
  }

  func drop(_ id: String) throws {
    let queue = try ShareQueue(app: .main)
    if let body = Self.body(id, in: queue) { Self.remove(body) }
  }

  private static func body(_ id: String, in queue: ShareQueue) -> URL? {
    guard UUID(uuidString: id) != nil else { return nil }
    return ShareQueue.types.keys.lazy
      .map { queue.folder.appendingPathComponent("\(id).\($0)") }
      .first { FileManager.default.fileExists(atPath: $0.path) }
  }

  private static func remove(_ body: URL) {
    try? FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
    ShareFailure.settled(ShareUploads.id(body))
  }
}

// The bookings shared from other apps, as the cards over the line tell them.
@MainActor @Observable
final class SharedBookings {
  struct Share: Identifiable, Sendable {
    let id: String
    let title: String
    let cause: String
    // Whether sending it again may help.
    let retry: Bool
  }

  struct Look: Sendable {
    var sending = 0
    var landed = 0
    var shares: [Share] = []
  }

  private(set) var look = Look()
  // Grows with each booking that landed and each that newly failed, for one haptic each.
  private(set) var landed = 0
  private(set) var failed = 0

  // Looks once, and every three seconds while one is on its way.
  func watch() async {
    repeat {
      // A look that fails says nothing new.
      if let next = try? await PendingShares.shared.settle() {
        let known = Set(look.shares.map(\.id))
        if next.landed > 0 { landed += 1 } else if next.shares.contains(where: { !known.contains($0.id) }) { failed += 1 }
        show(next)
      }
      if look.sending == 0 { return }
      try? await Task.sleep(for: .seconds(3))
    } while !Task.isCancelled
  }

  // The line slides to make room for a card, and stays where it stood.
  private func show(_ next: Look) {
    withTransaction(.change(still: UIAccessibility.isReduceMotionEnabled)) { look = next }
  }

  func settle(_ share: Share, retry: Bool) async {
    var next = look
    next.shares.removeAll { $0.id == share.id }
    if retry { next.sending += 1 }
    show(next)
    if retry {
      try? await PendingShares.shared.retry(share.id)
    } else {
      try? await PendingShares.shared.drop(share.id)
    }
    await watch()
  }
}
