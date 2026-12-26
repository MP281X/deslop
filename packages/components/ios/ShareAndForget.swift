import Foundation
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// A share extension with no view: iOS closes the share menu at once while this copies the share out of the host app and hands its upload to a background session. Only a failure speaks up, in a notification.
@MainActor class ShareAndForget: NSObject, NSExtensionRequestHandling {
  // ExtensionKit constructs the principal class on its request queue.
  nonisolated override init() { super.init() }

  var failure: String { "Not shared" }
  func queue(_ context: NSExtensionContext) async throws {}

  nonisolated func beginRequest(with context: NSExtensionContext) {
    nonisolated(unsafe) let context = context
    Task { @MainActor in
      var ended = false
      var timeout: Task<Void, Never>?
      @MainActor func finish(_ error: Error?) async {
        guard !ended else { return }
        ended = true
        timeout?.cancel()
        if let error {
          let body = [ShareFailure.name(of: context), error.localizedDescription].compactMap(\.self).joined(separator: ": ")
          await ShareFailure.post(UUID().uuidString.lowercased(), title: self.failure, cause: body)
        }
        // Always complete rather than cancel: on iOS 27, cancelRequest from a headless share extension leaves a blank full-height sheet stuck on screen.
        context.completeRequest(returningItems: nil)
      }
      let queueing = Task { @MainActor in
        do {
          try await self.queue(context)
          await finish(nil)
        } catch {
          await finish(error)
        }
      }
      timeout = Task { @MainActor in
        // One the other app never hands over does not hold the share menu for good.
        try? await Task.sleep(for: .seconds(30))
        guard !Task.isCancelled else { return }
        queueing.cancel()
        await finish(NotHandedOver())
      }
    }
  }
}

private struct NotHandedOver: LocalizedError {
  var errorDescription: String? { "The app you shared from did not hand it over. Try again." }
}

// Tells of a queued share that did not arrive, once its sheet is long gone: whichever process iOS gives the answer to says it, and the app lists the share until it is settled.
public enum ShareFailure {
  // For an app that asks for alerts for no other reason; iOS puts the question once.
  public static func ask() {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
  }

  // `waits` says whether the share still does: one settled while iOS took the alert in has it withdrawn again.
  public static func tell(_ id: String, title: String, cause: String, waits: @escaping @Sendable () -> Bool) {
    UNUserNotificationCenter.current().add(request(id, title: title, cause: cause)) { _ in if !waits() { settled(id) } }
  }

  static func post(_ id: String, title: String, cause: String) async {
    try? await UNUserNotificationCenter.current().add(request(id, title: title, cause: cause))
  }

  // It arrived after all, or the person let it go; called once the share is gone, so no later alert finds it waiting.
  public static func settled(_ id: String) {
    UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["share.\(id)"])
    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["share.\(id)"])
  }

  static func name(of context: NSExtensionContext) -> String? {
    let attachments = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attachments }.flatMap { $0 }
    if let named = attachments.compactMap(\.suggestedName).map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }).first(where: { !$0.isEmpty }) {
      return String(named.prefix(60))
    }
    let ids = attachments.flatMap(\.registeredTypeIdentifiers)
    let types = ids.compactMap(UTType.init)
    if ids.contains("com.apple.pkpass") { return "Wallet pass" }
    for (kind, label) in [(UTType.pdf, "PDF"), (.image, "Photo"), (.calendarEvent, "Calendar event")] where types.contains(where: { $0.conforms(to: kind) }) { return label }
    if types.contains(where: { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }) { return "Link" }
    return types.contains(where: { $0.conforms(to: .text) }) ? "Text" : nil
  }

  private static func request(_ id: String, title: String, cause: String) -> UNNotificationRequest {
    let content = UNMutableNotificationContent()
    content.title = title; content.body = cause; content.sound = .default
    // Asked by the share's own id, so a share that fails again replaces its alert.
    return UNNotificationRequest(identifier: "share.\(id)", content: content, trigger: nil)
  }
}

enum ProviderFailure: LocalizedError {
  case timedOut

  var errorDescription: String? { "The app did not finish sharing the item within 20 seconds." }
}

@MainActor func loaded<T: Sendable>(
  until deadline: ContinuousClock.Instant? = nil,
  _ start: (@escaping @Sendable (T?, Error?) -> Void) -> Progress
) async throws -> T {
  try Task.checkCancellation()
  if let deadline, .now >= deadline { throw ProviderFailure.timedOut }
  let (answers, answer) = AsyncThrowingStream<T, Error>.makeStream()
  let timeout = deadline.map { deadline in
    Task {
      try await Task.sleep(until: deadline)
      answer.finish(throwing: ProviderFailure.timedOut)
    }
  }
  defer { timeout?.cancel() }
  let progress = start { value, error in
    if let deadline, .now >= deadline { answer.finish(throwing: ProviderFailure.timedOut) }
    else if let value { answer.yield(value); answer.finish() }
    else { answer.finish(throwing: error ?? CocoaError(.fileReadUnknown)) }
  }
  do {
    for try await value in answers { return value }
    throw CancellationError()
  } catch {
    // Progress is allowed to call the provider's callback immediately.
    if Task.isCancelled || error is ProviderFailure { DispatchQueue.global().async { progress.cancel() } }
    throw error
  }
}

// An image shared straight from memory may be a keyed archive, not an image file.
func archivedImage(_ url: URL) -> UIImage? {
  guard let bytes = try? Data(contentsOf: url, options: .mappedIfSafe), bytes.starts(with: "bplist".utf8) else { return nil }
  return try? NSKeyedUnarchiver.unarchivedObject(ofClass: UIImage.self, from: bytes)
}

// A title shared alongside a link can arrive as an archived string rather than encoded text.
func archivedText(_ bytes: Data) -> String? {
  guard bytes.starts(with: "bplist".utf8),
    let item = try? NSKeyedUnarchiver.unarchivedObject(ofClasses: [NSString.self, NSAttributedString.self], from: bytes)
  else { return nil }
  return (item as? String) ?? (item as? NSAttributedString)?.string
}
