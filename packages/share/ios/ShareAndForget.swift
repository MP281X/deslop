#if canImport(DeslopComponents)
  import DeslopComponents
#endif
import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// Only errors conforming to this marker may show their message on the Lock Screen; raw system errors can include private filenames.
public protocol SafeShareError: LocalizedError {}

public struct ShareMessageError: SafeShareError {
  public let message: String

  public init(_ message: String) { self.message = message }
  public var errorDescription: String? { message }
}

// An action extension with no view: iOS closes the share menu once this has copied the share out of the host app and handed its upload to a background session. Only a failure speaks up, in a notification.
// It cannot be a share extension, which has its icon in colour among the apps: iOS puts a sheet up for each of those as its view loads, or after 3 seconds without one. One that ends sooner leaves the host app deaf to taps until then, and one that ends later shows the sheet empty.
@MainActor class ShareAndForget: NSObject, NSExtensionRequestHandling {
  // ExtensionKit constructs the principal class on its request queue.
  nonisolated override init() { super.init() }

  var failure: String { "Not shared" }
  func queue(_ context: NSExtensionContext) async throws {}

  nonisolated func beginRequest(with context: NSExtensionContext) {
    // NSExtensionRequestHandling cannot take a sending context. Hand it once to the main actor.
    nonisolated(unsafe) let context = context
    Task { @MainActor in
      let currentOwner: () -> String? = {
        Bundle.containingApp.flatMap { try? KeychainSession(app: $0).confirmed()?.owner }
      }
      let initialOwner = currentOwner()
      var ended = false
      @MainActor func finish(_ error: Error?) async {
        guard !ended else { return }
        ended = true
        if let error, currentOwner() == initialOwner {
          let alertId = UUID().uuidString.lowercased()
          let reason = (error as? any SafeShareError)?.errorDescription ?? "Could not share this item. Try again."
          let body = [ShareFailure.name(of: context), reason].compactMap(\.self).joined(separator: ": ")
          await ShareFailure.post(alertId, title: self.failure, cause: body)
          if currentOwner() != initialOwner { ShareFailure.settled(alertId) }
        }
        // A failed share completes too, as its alert has said why.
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
      Task { @MainActor in
        // One the other app never hands over does not hold the share menu for good.
        try? await Task.sleep(for: .seconds(30))
        // A share that has ended may still wait for its alert, which a cancelled one would not.
        guard !ended else { return }
        queueing.cancel()
        await finish(NotHandedOver())
      }
    }
  }
}

private struct NotHandedOver: SafeShareError {
  var errorDescription: String? { "The app you shared from did not hand it over. Try again." }
}

extension ShareUploads {
  // Lets a share go, landed or deleted: its body, what was answered and said of it, and any upload iOS still holds, which would bring a deleted one back.
  public func drop(_ body: URL, answer: URL) throws {
    for file in [body, answer] {
      do { try FileManager.default.removeItem(at: file) } catch CocoaError.fileNoSuchFile {}
    }
    let id = Self.id(body)
    ShareFailure.settled(id)
    Task { await ShareSessions.shared.cancel(id, uploads: self) }
  }
}

// Tells of a queued share that did not arrive, once its share menu is long gone: whichever process iOS gives the answer to says it, and the app lists the share until it is settled.
public enum ShareFailure {
  // For an app that asks for alerts for no other reason; iOS puts the question once.
  public static func ask() {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
  }

  // `waits` says whether the share still does: one settled or whose account changed while iOS took the alert in has it withdrawn again.
  public static func tell(_ id: String, owner: String, app: Bundle, title: String, cause: String, waits: @escaping @Sendable () -> Bool) {
    guard (try? KeychainSession(app: app).confirmed()?.owner) == owner else {
      settled(id)
      return
    }
    UNUserNotificationCenter.current().add(request(id, title: title, cause: cause)) { _ in
      if (try? KeychainSession(app: app).confirmed()?.owner) != owner || !waits() { settled(id) }
    }
  }

  // iOS takes an alert in within milliseconds, or holds the call itself for good, so it is made aside and the share waits 2 seconds at most.
  @MainActor static func post(_ id: String, title: String, cause: String) async {
    let answered = AsyncStream<Void> { answer in
      DispatchQueue.main.asyncAfter(deadline: .now() + 2) { answer.finish() }
      DispatchQueue(label: "alert").async {
        UNUserNotificationCenter.current().add(request(id, title: title, cause: cause)) { _ in answer.finish() }
      }
    }
    for await _ in answered {}
  }

  // It arrived after all, or the person let it go; called once the share is gone, so no later alert finds it waiting.
  public static func settled(_ id: String) {
    UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ["share.\(id)"])
    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["share.\(id)"])
  }

  // Withdraws every share alert (queued upload or share-sheet failure) when the account leaves or changes.
  public static func clearAll() {
    UNUserNotificationCenter.current().getPendingNotificationRequests { requests in
      let ids = requests.map(\.identifier).filter { $0.hasPrefix("share.") }
      if !ids.isEmpty { UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids) }
    }
    UNUserNotificationCenter.current().getDeliveredNotifications { notifications in
      let ids = notifications.map(\.request.identifier).filter { $0.hasPrefix("share.") }
      if !ids.isEmpty { UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ids) }
    }
  }

  // Generic item kind only: never put a booking or document filename on the Lock Screen.
  static func name(of context: NSExtensionContext) -> String? {
    let attachments = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attachments }.flatMap { $0 }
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

enum ProviderFailure: SafeShareError {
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

extension NSItemProvider {
  // The provider owns the URL only until this callback returns, often on a background queue.
  @MainActor func file<T: Sendable>(_ type: String, until deadline: ContinuousClock.Instant? = nil,
    read: @escaping @Sendable (URL) throws -> T?) async throws -> T {
    try await loaded(until: deadline) { done in
      loadFileRepresentation(forTypeIdentifier: type) { @Sendable url, error in
        do { done(try url.flatMap(read), error) } catch { done(nil, error) }
      }
    }
  }

  @MainActor func link(until deadline: ContinuousClock.Instant? = nil) async throws -> URL {
    try await loaded(until: deadline) { done in loadObject(ofClass: URL.self) { @Sendable url, error in done(url, error) } }
  }

  @MainActor func plain(until deadline: ContinuousClock.Instant? = nil) async throws -> String {
    try await loaded(until: deadline) { done in loadObject(ofClass: String.self) { @Sendable text, error in done(text, error) } }
  }

  // Decode from the file at the requested size before asking for a full image in memory.
  @MainActor func photo(_ type: String, limit: Int = .max, until deadline: ContinuousClock.Instant? = nil,
    fallback: @escaping @Sendable (URL) -> Data? = { _ in nil }) async throws -> Data {
    if let data = try? await file(type, until: deadline, read: { url -> Data? in
      let source = CGImageSourceCreateWithURL(url as CFURL, nil)
      return jpeg(limit) { side in source?.thumbnail(side).map { UIImage(cgImage: $0) } }
        ?? fallback(url) ?? archivedImage(url).flatMap { jpeg($0, limit) }
    }) { return data }
    return try await loaded(until: deadline) { done in
      loadObject(ofClass: UIImage.self) { @Sendable item, error in done((item as? UIImage).flatMap { jpeg($0, limit) }, error) }
    }
  }
}

private func jpeg(_ image: UIImage, _ limit: Int) -> Data? {
  jpeg(limit) { side in
    let scale = side / max(image.size.width, image.size.height, 1)
    guard scale < image.scale else { return image }
    return image.preparingThumbnail(of: CGSize(width: image.size.width * scale, height: image.size.height * scale))
  }
}

private func jpeg(_ limit: Int, render: (CGFloat) -> UIImage?) -> Data? {
  for side: CGFloat in [4096, 2048, 1024] {
    guard let data = render(side)?.jpegData(compressionQuality: 0.85) else { return nil }
    if data.count <= limit { return data }
  }
  return nil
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
