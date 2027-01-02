internal import DeslopComponents
internal import DeslopShare
internal import ExpoModulesCore
import Foundation
import SwiftUI
import UIKit

final class ShareSubscriber: ExpoAppDelegateSubscriber {
  func application(
    _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    Task { await PendingShares.shared.start() }
    guard let queue = try? ShareQueue(app: .main), let id = queue.uploads.id(ofSession: identifier) else {
      completionHandler()
      return
    }
    ShareSessions.shared.attach(id, uploads: queue.uploads, finished: completionHandler)
  }
}

struct TripsSharePolicy: SharePolicy {
  typealias Answer = ShareAnswer
  typealias Item = SharedBookings.Share

  let patience: TimeInterval = ShareQueue.patience
  let handoffGrace: TimeInterval = ShareQueue.busy
  let retryPause: TimeInterval = 300
  let checkBackgroundUpload = true
  // One that fails at once is still seen to have been tried.
  let minimumAttempt: Duration = .milliseconds(600)
  let newestFirst = true
  let dropOnAccept = false
  let recordTransientFailure = true

  func uploads() throws -> ShareUploads? { try ShareQueue(app: .main)?.uploads }
  func isBody(_ url: URL) -> Bool { ShareQueue.isBody(url) }
  func isAnswer(_ url: URL) -> Bool { url.pathExtension == "answer" }
  func answerFile(for body: URL) -> URL { ShareAnswer.file(for: body) }

  func request(for body: URL, confirmed: KeychainSession.Confirmed) -> URLRequest? {
    try? ShareQueue(app: .main)?.request(for: body, confirmed: confirmed)
  }

  func makeAnswer(data: Data, response: URLResponse?, error: Error?) -> ShareAnswer {
    ShareAnswer(data: data, response: response, error: error)
  }

  func isAccepted(_ answer: ShareAnswer) -> Bool { answer.accepted }
  func isFinal(_ answer: ShareAnswer) -> Bool { !answer.passing }

  func record(_ answer: ShareAnswer, owner: String, for body: URL) throws {
    try answer.record(owner: owner, for: body)
  }

  func item(for body: URL, queued: Date, state: SharePendingState<ShareAnswer>) -> SharedBookings.Share? {
    let mapped: SharedBookings.Share.State
    switch state {
    case .handoff, .uploading, .retrying:
      mapped = .sending
    case .accepted(let answer):
      guard let rides = answer.rides else { return nil }
      mapped = .landed(rides)
    case .refused(let answer):
      mapped = .refused(answer.cause)
    case .waiting(let answer):
      mapped = .waiting(answer?.cause ?? "The upload was cut off.")
    }
    return SharedBookings.Share(
      id: ShareUploads.id(body), kind: body.pathExtension, name: ShareQueue.name(of: body), state: mapped)
  }

  // Its rides are deleted again, so there is nothing to lead to; or it was shared twice, and one row says so.
  func shouldDropDuplicate(item: SharedBookings.Share, existing: [SharedBookings.Share]) -> Bool {
    item.state == .landed([]) || existing.contains(where: { $0.rides != nil && $0.state == item.state })
  }
}

enum PendingShares {
  static let shared = SharePending(policy: TripsSharePolicy())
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
    let kind, name: String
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
    let share, ride: String
  }

  private(set) var shares: [Share] = []
  // Grows with each look that found one landed and each that found one newly failed, for one haptic each.
  private(set) var landed = 0
  private(set) var failed = 0
  // Those that landed and whose row was in sight.
  var seen = Set<String>()
  // The ride a row led to last, for the line to go to.
  private(set) var sought: Sought?
  private var displayedOwner: String?
  private var hasLoaded = false

  // Wakes on queue changes, account changes, background session finishes, foreground return and the next real deadline.
  func watch() async {
    await PendingShares.shared.opened()
    for await _ in await PendingShares.shared.watch() {
      guard !Task.isCancelled else { return }
      await look()
    }
  }

  private func look() async {
    // A look that fails or was superseded by an account/key rotation says nothing new.
    guard let snapshot = try? await PendingShares.shared.settle() else { return }
    if snapshot.owner != nil { ShareFailure.ask() }
    if hasLoaded, snapshot.owner != displayedOwner {
      displayedOwner = snapshot.owner
      seen = []
      sought = nil
      show(snapshot.items, moves: false)
      return
    }
    hasLoaded = true
    displayedOwner = snapshot.owner
    let next = snapshot.items
    guard next != shares else { return }
    let known = Dictionary(uniqueKeysWithValues: shares.map { ($0.id, $0) })
    if next.contains(where: { $0.rides != nil && known[$0.id]?.rides == nil }) {
      landed += 1
    } else if next.contains(where: { $0.cause != nil && known[$0.id]?.cause == nil }) {
      failed += 1
    }
    show(next)
  }

  private func show(_ next: [Share], moves: Bool = true) {
    Motion.change(moves: moves) { shares = next }
  }

  func retry(_ share: Share) async {
    show(shares.map { $0.id == share.id ? Share(id: $0.id, kind: $0.kind, name: $0.name, state: .sending) : $0 })
    try? await PendingShares.shared.retry(share.id)
    await look()
  }

  func drop(_ share: Share) async {
    show(shares.filter { $0.id != share.id })
    try? await PendingShares.shared.discard(share.id)
  }

  func lead(to ride: ShareAnswer.Ride, of share: Share) async {
    sought = Sought(share: share.id, ride: ride.id)
    await drop(share)
  }

  // Whoever leaves has seen what landed.
  func left() async {
    let owner = displayedOwner
    for share in shares where share.rides != nil && seen.contains(share.id) {
      guard displayedOwner == owner else { return }
      await drop(share)
    }
  }
}
