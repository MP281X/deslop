import Foundation
import UniformTypeIdentifiers
import UserNotifications

// A share extension with no view: iOS closes the share menu at once while this copies the share out of the host app and hands its upload to a background session. Only a failure speaks up, in a notification.
class ShareAndForget: NSObject, NSExtensionRequestHandling {
  var failure: String { "Not shared" }
  @MainActor func queue(_ context: NSExtensionContext) async throws {}

  func beginRequest(with context: NSExtensionContext) {
    nonisolated(unsafe) let context = context
    nonisolated(unsafe) let handler = self
    let queueing = Task { @MainActor in try await handler.queue(context) }
    // One the other app never hands over does not hold the share menu for good.
    let timeout = Task { try await Task.sleep(for: .seconds(30)); queueing.cancel() }
    Task { @MainActor in
      // Always complete rather than cancel: on iOS 27, cancelRequest from a headless share extension leaves a blank full-height sheet stuck on screen.
      defer {
        timeout.cancel()
        context.completeRequest(returningItems: nil)
      }
      do {
        try await queueing.value
      } catch {
        let reason: Error = queueing.isCancelled ? NotHandedOver() : error
        let body = [ShareFailure.name(of: context), reason.localizedDescription].compactMap(\.self).joined(separator: ": ")
        await ShareFailure.post(UUID().uuidString.lowercased(), title: handler.failure, cause: body)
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
    let items = context.inputItems.compactMap { $0 as? NSExtensionItem }
    let attachments = items.flatMap { $0.attachments ?? [] }
    if let named = (attachments.compactMap(\.suggestedName) + items.compactMap { $0.attributedTitle?.string })
      .map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }).first(where: { !$0.isEmpty })
    { return String(named.prefix(60)) }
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
