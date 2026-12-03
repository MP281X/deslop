import Foundation

enum ProviderFailure: LocalizedError {
  case timedOut

  var errorDescription: String? { "The app did not finish sharing the item within 20 seconds." }
}

func loaded<T: Sendable>(
  until deadline: DispatchTime,
  discard: @escaping @Sendable (T) -> Void = { _ in },
  _ start: (@escaping @Sendable (T?, Error?) -> Void) -> Progress
) async throws -> T {
  let load = ProviderLoad<T>(deadline: deadline)
  return try await withTaskCancellationHandler {
    try await withCheckedThrowingContinuation { continuation in
      guard load.wait(continuation) else { return }
      let timer = DispatchWorkItem { load.end(.failure(ProviderFailure.timedOut), cancelLoad: true) }
      guard load.install(timer) else { return }
      if DispatchTime.now() >= deadline {
        load.end(.failure(ProviderFailure.timedOut), cancelLoad: true)
        return
      }
      DispatchQueue.global().asyncAfter(deadline: deadline, execute: timer)
      let progress = start { value, error in
        if let value {
          if !load.end(.success(value), fromCallback: true) { discard(value) }
        } else {
          load.end(.failure(error ?? CocoaError(.fileReadUnknown)), fromCallback: true)
        }
      }
      load.install(progress)
    }
  } onCancel: {
    load.end(.failure(CancellationError()), cancelLoad: true)
  }
}

private final class ProviderLoad<T: Sendable>: @unchecked Sendable {
  private let lock = NSLock()
  private let deadline: DispatchTime
  private var finished = false
  private var earlyAnswer: Result<T, Error>?
  init(deadline: DispatchTime) { self.deadline = deadline }
  private var continuation: CheckedContinuation<T, Error>?
  private var timer: DispatchWorkItem?
  private var progress: Progress?
  private var cancelled = false

  func wait(_ continuation: CheckedContinuation<T, Error>) -> Bool {
    let ended = lock.withLock {
      if !finished { self.continuation = continuation }
      defer { earlyAnswer = nil }
      return earlyAnswer
    }
    guard let ended else { return true }
    continuation.resume(with: ended)
    return false
  }

  func install(_ timer: DispatchWorkItem) -> Bool {
    lock.withLock {
      guard !finished else { return false }
      self.timer = timer
      return true
    }
  }

  func install(_ progress: Progress) {
    let cancel = lock.withLock {
      if !finished { self.progress = progress }
      return cancelled
    }
    if cancel { DispatchQueue.global().async { progress.cancel() } }
  }

  @discardableResult
  func end(_ answer: Result<T, Error>, cancelLoad: Bool = false, fromCallback: Bool = false) -> Bool {
    let winner = lock.withLock {
      () -> (CheckedContinuation<T, Error>?, DispatchWorkItem?, Progress?, Result<T, Error>, Bool)? in
      guard !finished else { return nil }
      let late = fromCallback && DispatchTime.now() >= deadline
      let resolved = late ? .failure(ProviderFailure.timedOut) : answer
      finished = true
      if continuation == nil { earlyAnswer = resolved }
      cancelled = cancelLoad || late
      let handles = (continuation, timer, cancelled ? progress : nil, resolved, late)
      continuation = nil
      timer = nil
      progress = nil
      return handles
    }
    guard let (continuation, timer, progress, resolved, late) = winner else { return false }
    timer?.cancel()
    continuation?.resume(with: resolved)
    // Progress is allowed to call the provider's callback immediately.
    if let progress { DispatchQueue.global().async { progress.cancel() } }
    return !late
  }
}

// URL, text, and file representations from the same provider share its monotonic deadline.
struct ShareProviders {
  let items: [NSItemProvider]
  private var deadlines: [ObjectIdentifier: DispatchTime] = [:]
  var timedOut = false

  init(_ context: NSExtensionContext) {
    items = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attachments }.flatMap { $0 }
  }

  mutating func deadline(for provider: NSItemProvider) -> DispatchTime {
    let key = ObjectIdentifier(provider)
    if let deadline = deadlines[key] { return deadline }
    let deadline = DispatchTime.now() + 20
    deadlines[key] = deadline
    return deadline
  }
}
