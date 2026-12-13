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

// What the queue holds: the shares the server took are let go and counted, a refusal waits with its reason until
// it is closed, and a failure waits for Retry. A body with no answer is still with iOS.
actor PendingShares {
  static let shared = PendingShares()
  private static let foreground: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 240
    return URLSession(configuration: configuration, delegate: ShareRedirectGuard(), delegateQueue: nil)
  }()
  // The shares Retry is sending now, which a look reports as on their way whatever their age.
  private var retrying = Set<String>()

  func settle() async throws -> [String: Any] {
    let queue = try ShareQueue(app: .main)
    let manager = FileManager.default
    guard manager.fileExists(atPath: queue.folder.path) else { return ["accepted": 0, "queued": []] }
    var accepted = 0
    var queued: [[String: String]] = []
    let now = Date()
    for body in try manager.contentsOfDirectory(at: queue.folder, includingPropertiesForKeys: [.contentModificationDateKey])
    where ShareQueue.types[body.pathExtension] != nil {
      let id = body.deletingPathExtension().lastPathComponent
      if retrying.contains(id) {
        queued.append(["cause": "", "id": id, "state": "sending"])
        continue
      }
      // Give the extension time to enqueue every file. A crash between writing and resuming leaves no task.
      if Self.answer(for: body) == nil {
        let queuedAt = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
        if now.timeIntervalSince(queuedAt) < 15 {
          queued.append(["cause": "", "id": id, "state": "sending"])
          continue
        }
        let uploading = await ShareSessions.shared.hasUpload(id, queue: queue)
        guard manager.fileExists(atPath: body.path) else { continue }
        if retrying.contains(id) || (uploading && Self.answer(for: body) == nil) {
          queued.append(["cause": "", "id": id, "state": "sending"])
          continue
        }
      }
      guard let answer = Self.answer(for: body) else {
        queued.append(["cause": "Upload interrupted. Retry this ticket.", "id": id, "state": "failed"])
        continue
      }
      if answer.accepted, answer.unmatched == nil {
        // The server took it but its receipt could not be read, so whether it all applied is unknown: said until it
        // is closed, never sent again.
        queued.append(["cause": "Sent, but its receipt couldn’t be read. Check the trip.", "id": id, "state": "refused"])
      } else if answer.accepted, let unmatched = answer.unmatched, unmatched > 0 {
        // The server took it, but a cancellation in it matched no reservation: said until it is closed.
        queued.append(["cause": "No matching reservation for a cancellation.", "id": id, "state": "refused"])
      } else if answer.accepted {
        Self.remove(body)
        accepted += 1
      } else {
        queued.append(["cause": answer.message, "id": id, "state": answer.refused ? "refused" : "failed"])
      }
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
      answer = ShareAnswer(data: data, response: response)
    } catch {
      answer = ShareAnswer(data: Data(error.localizedDescription.utf8), response: nil)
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

  private static func answer(for body: URL) -> ShareAnswer? {
    try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: ShareAnswer.file(for: body)))
  }

  private static func remove(_ body: URL) {
    try? FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
  }
}
