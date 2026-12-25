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

// What the queue holds: each share on its way, waiting with its cause to be sent again, refused, or in Trips until that was seen. One that only failed to arrive is sent again by itself first: Trips takes each id once, so a second send adds nothing.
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

  // The newest first, where it is seen to arrive.
  func look() async throws -> [SharedBookings.Share] {
    guard let queue = try ShareQueue(app: .main) else { return [] }
    var shares: [SharedBookings.Share] = []
    let now = Date()
    for (body, queued) in try queue.waiting(now: now).reversed() {
      let state = await state(of: body, queued: queued, in: queue, now: now)
      // It may have been let go meanwhile.
      guard FileManager.default.fileExists(atPath: body.path) else { continue }
      // Its rides are deleted again, so there is nothing to lead to; or it was shared twice, and one row says so.
      if state == .landed([]) || shares.contains(where: { $0.rides != nil && $0.state == state }) {
        try drop(ShareUploads.id(body))
        continue
      }
      shares.append(.init(id: ShareUploads.id(body), kind: body.pathExtension, name: ShareQueue.name(of: body), state: state))
    }
    return shares
  }

  private func state(of body: URL, queued: Date, in queue: ShareQueue, now: Date) async -> SharedBookings.Share.State {
    let id = ShareUploads.id(body)
    // A crash between writing a body and handing it to iOS leaves no upload.
    if ShareAnswer.read(for: body) == nil, now.timeIntervalSince(queued) < ShareQueue.busy { return .sending }
    let uploading = ShareAnswer.read(for: body) == nil ? await ShareSessions.shared.hasUpload(id, queue: queue) : false
    let answer = ShareAnswer.read(for: body)
    if retrying.contains(id) || (uploading && answer == nil) { return .sending }
    if let answer, answer.accepted { return .landed(answer.rides) }
    if let answer, !answer.passing { return .refused(answer.cause) }
    if now.timeIntervalSince(resent[id] ?? .distantPast) > Self.pause {
      Task { try? await send(id) }
      // Held from here, so a second look at once sees it on its way.
      retrying.insert(id)
      return .sending
    }
    return .waiting(answer?.cause ?? "The upload was cut off.")
  }

  func retry(_ id: String) async throws {
    if retrying.insert(id).inserted { try await send(id) }
  }

  // Sends the body again now, in the foreground, and records the answer as the background session would.
  private func send(_ id: String) async throws {
    resent[id] = Date()
    defer { retrying.remove(id) }
    guard let queue = try ShareQueue(app: .main), let body = try Self.body(id, in: queue), let request = queue.request(for: body) else { return }
    // One that fails at once is still seen to have been tried.
    async let seen: ()? = try? Task.sleep(for: .milliseconds(600))
    let answer: ShareAnswer
    do {
      let (data, response) = try await Self.foreground.upload(for: request, fromFile: body)
      answer = ShareAnswer(data: data, response: response, error: nil)
    } catch {
      answer = ShareAnswer(data: Data(), response: nil, error: error)
    }
    _ = await seen
    try answer.record(for: body)
  }

  func drop(_ id: String) throws {
    guard let queue = try ShareQueue(app: .main), let body = try Self.body(id, in: queue) else { return }
    try FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
    ShareFailure.settled(id)
  }

  private static func body(_ id: String, in queue: ShareQueue) throws -> URL? {
    try queue.waiting(now: .now).map(\.body).first { ShareUploads.id($0) == id }
  }
}

// The bookings shared from other apps, each a row at the foot of the page until it was seen in Trips or let go.
@MainActor @Observable
final class SharedBookings {
  struct Share: Identifiable, Equatable, Sendable {
    enum State: Equatable, Sendable {
      case sending
      case landed([ShareAnswer.Ride])
      // Sending it again may help.
      case waiting(String)
      case refused(String)
    }

    let id: String
    // The kind of its body, a key of `ShareQueue.types`.
    let kind: String
    let name: String
    var state: State

    var rides: [ShareAnswer.Ride]? { if case .landed(let rides) = state { rides } else { nil } }
    // Why it is not in Trips.
    var cause: String? {
      switch state {
      case .waiting(let cause), .refused(let cause): cause
      case .sending, .landed: nil
      }
    }
    var refused: Bool { if case .refused = state { true } else { false } }
  }

  struct Sought: Equatable {
    let share: String
    let ride: String
  }

  private(set) var shares: [Share] = []
  // Grows with each look that found one landed and each that found one newly failed, for one haptic each.
  private(set) var landed = 0
  private(set) var failed = 0
  // Those that landed and whose row was in sight.
  var seen = Set<String>()
  // The ride a row led to last, for the line to go to.
  private(set) var sought: Sought?

  // Looks at once, whenever the queue changes, such as a booking shared from beside Trips or an answer that came, and every few seconds while one is on its way.
  func watch() async {
    ShareFailure.ask()
    guard let folder = try? ShareQueue(app: .main)?.folder else { return }
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let (changes, change) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
    let watched = DispatchSource.makeFileSystemObjectSource(fileDescriptor: open(folder.path, O_EVTONLY), eventMask: .write)
    watched.setEventHandler { change.yield() }
    watched.setCancelHandler { [handle = watched.handle] in close(Int32(handle)) }
    watched.resume()
    var again: Task<Void, Error>?
    defer {
      watched.cancel()
      again?.cancel()
    }
    change.yield()
    for await _ in changes {
      await look()
      again?.cancel()
      guard shares.contains(where: { $0.state == .sending }) else { continue }
      again = Task {
        try await Task.sleep(for: .seconds(ShareQueue.busy))
        change.yield()
      }
    }
  }

  private func look() async {
    // A look that fails says nothing new.
    guard let next = try? await PendingShares.shared.look(), next != shares else { return }
    let known = Dictionary(uniqueKeysWithValues: shares.map { ($0.id, $0) })
    if next.contains(where: { $0.rides != nil && known[$0.id]?.rides == nil }) {
      landed += 1
    } else if next.contains(where: { $0.cause != nil && known[$0.id]?.cause == nil }) {
      failed += 1
    }
    show(next)
  }

  private func show(_ next: [Share]) {
    withTransaction(.change(still: UIAccessibility.isReduceMotionEnabled)) { shares = next }
  }

  func retry(_ share: Share) async {
    show(shares.map { $0.id == share.id ? Share(id: $0.id, kind: $0.kind, name: $0.name, state: .sending) : $0 })
    try? await PendingShares.shared.retry(share.id)
    await look()
  }

  func drop(_ share: Share) async {
    show(shares.filter { $0.id != share.id })
    try? await PendingShares.shared.drop(share.id)
  }

  func lead(to ride: ShareAnswer.Ride, of share: Share) async {
    sought = Sought(share: share.id, ride: ride.id)
    await drop(share)
  }

  // Whoever leaves has seen what landed.
  func left() async {
    for share in shares where share.rides != nil && seen.contains(share.id) { await drop(share) }
  }
}
