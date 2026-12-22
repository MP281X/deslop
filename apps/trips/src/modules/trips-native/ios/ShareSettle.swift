import DeslopComponents
import ExpoModulesCore
import Foundation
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
    let recorder = ShareRecorder(folder: queue.folder) { [weak self] session in
      MainActor.assumeIsolated {
        guard let self, self.sessions[id] === session else { return }
        self.sessions.removeValue(forKey: id)?.finishTasksAndInvalidate()
        for done in self.completions.removeValue(forKey: id) ?? [] { done() }
      }
    }
    sessions[id] = URLSession(configuration: queue.background(id), delegate: recorder, delegateQueue: nil)
  }
}

public final class TripsAppSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    guard let queue = try? ShareQueue(app: .main), let id = queue.id(ofSession: identifier) else {
      completionHandler()
      return
    }
    Task { @MainActor in ShareSessions.shared.attach(id, queue: queue, finished: completionHandler) }
  }
}

// What the queue holds: the shares the server took cleanly are let go and counted; every other one waits, as it is
// sending, interrupted or answered, for Trips to read its cause and offer Retry or Discard. One that only failed to arrive is sent again by itself first: Trips takes each id once, so a second send adds nothing.
actor PendingShares {
  static let shared = PendingShares()
  private static let foreground: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 240
    return URLSession(configuration: configuration, delegate: ShareRedirectGuard(), delegateQueue: nil)
  }()
  // The shares being sent again now, which a look reports as on their way whatever their age.
  private var retrying = Set<String>()
  // When each was last sent again by itself.
  private var resent: [String: Date] = [:]
  private static let pause: TimeInterval = 300

  func settle() async throws -> [String: Any] {
    ShareFailure.ask()
    let queue = try ShareQueue(app: .main)
    let manager = FileManager.default
    guard manager.fileExists(atPath: queue.folder.path) else { return ["accepted": 0, "queued": []] }
    var accepted = 0
    var queued: [[String: Any]] = []
    let now = Date()
    // Trips looks again while anything is sending.
    for id in queue.finish(before: now.addingTimeInterval(-15)) { queued.append(["_tag": "Sending", "id": id]) }
    for body in try manager.contentsOfDirectory(at: queue.folder, includingPropertiesForKeys: [.contentModificationDateKey])
    where ShareQueue.types[body.pathExtension] != nil {
      let id = body.deletingPathExtension().lastPathComponent
      if retrying.contains(id) {
        queued.append(["_tag": "Sending", "id": id])
        continue
      }
      // Give the extension time to enqueue every file. A crash between writing and resuming leaves no task.
      if ShareAnswer.read(for: body) == nil {
        let queuedAt = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
        if now.timeIntervalSince(queuedAt) < 15 {
          queued.append(["_tag": "Sending", "id": id])
          continue
        }
        let uploading = await ShareSessions.shared.hasUpload(id, queue: queue)
        guard manager.fileExists(atPath: body.path) else { continue }
        if retrying.contains(id) || (uploading && ShareAnswer.read(for: body) == nil) {
          queued.append(["_tag": "Sending", "id": id])
          continue
        }
      }
      let answered = ShareAnswer.read(for: body)
      if answered?.passing != false, now.timeIntervalSince(resent[id] ?? .distantPast) > Self.pause {
        resent[id] = now
        Task { try? await retry(id) }
        queued.append(["_tag": "Sending", "id": id])
        continue
      }
      guard let answer = answered else {
        queued.append(["_tag": "Interrupted", "id": id])
        continue
      }
      if answer.accepted, answer.unmatched == 0 {
        Self.remove(body)
        accepted += 1
        continue
      }
      var share: [String: Any] = ["_tag": "Answered", "id": id, "message": answer.message, "status": answer.status]
      if let unmatched = answer.unmatched { share["unmatched"] = unmatched }
      queued.append(share)
    }
    return ["accepted": accepted, "queued": queued]
  }

  // Sends the body again now, in the foreground, and records the answer as the background session would.
  func retry(_ id: String) async throws {
    let queue = try ShareQueue(app: .main)
    guard let body = Self.body(id, in: queue), let request = queue.request(for: body),
      retrying.insert(id).inserted
    else { return }
    defer { retrying.remove(id) }
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
    let answer: ShareAnswer
    do {
      let (data, response) = try await Self.foreground.upload(for: request, fromFile: body)
      answer = ShareAnswer(data: data, response: response, error: nil)
    } catch {
      answer = ShareAnswer(data: Data(), response: nil, error: error)
    }
    if let encoded = try? JSONEncoder().encode(answer) {
      try? encoded.write(to: ShareAnswer.file(for: body), options: .atomic)
    }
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
    ShareFailure.settled(ShareQueue.id(body))
  }
}
