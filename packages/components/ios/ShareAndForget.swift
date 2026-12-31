import ImageIO
import UIKit
import UniformTypeIdentifiers
import UserNotifications

// A share sheet with nothing on it: it copies the share out of the host app, hands its upload to a background session and closes by itself. Only a failure speaks up, in a notification.
// It closes once the share is settled and iOS has finished presenting it, whichever comes last: closed any earlier, the host app stays under a sheet nobody sees, which takes its taps.
// It keeps iOS's own filled background: iOS shows that one as every share ends, so a clear one flashes.
class ShareAndForget: UIViewController {
  private var ended = false
  private var settled = false
  private var appeared = false
  private var closed = false

  var failure: String { "Not shared" }
  func queue(_ context: NSExtensionContext) async throws {}

  override func viewDidLoad() {
    super.viewDidLoad()
    guard let context = extensionContext else { return }
    let queueing = Task {
      do {
        try await queue(context)
        await settle(nil, in: context)
      } catch {
        await settle(error, in: context)
      }
    }
    Task {
      // A copy that takes this long, such as a photo still in iCloud, holds the sheet open, which has to show for it.
      try? await Task.sleep(for: .seconds(1))
      if !ended { spin() }
      // One the other app never hands over does not hold the sheet for good, nor does a sheet that never came up.
      try? await Task.sleep(for: .seconds(29))
      appeared = true
      if !ended { queueing.cancel() }
      await settle(NotHandedOver(), in: context)
      close(context)
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    appeared = true
    if let context = extensionContext { close(context) }
  }

  private func settle(_ error: Error?, in context: NSExtensionContext) async {
    guard !ended else { return }
    ended = true
    if let error {
      let body = [ShareFailure.name(of: context), error.localizedDescription].compactMap(\.self).joined(separator: ": ")
      await ShareFailure.post(UUID().uuidString.lowercased(), title: failure, cause: body)
    }
    settled = true
    close(context)
  }

  private func close(_ context: NSExtensionContext) {
    guard settled, appeared, !closed else { return }
    closed = true
    // A failed share completes too: a cancelled one goes back to the share menu, or leaves a blank sheet standing.
    context.completeRequest(returningItems: nil)
  }

  private func spin() {
    let spinner = UIActivityIndicatorView(style: .large)
    spinner.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(spinner)
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
    ])
    spinner.startAnimating()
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

  // iOS takes an alert in within milliseconds, or holds the call itself for good, so it is made aside and the sheet waits 2 seconds at most.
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
