import ImageIO
import Security
import SwiftUI
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    guard let context = extensionContext else { return }
    let host = UIHostingController(rootView: SaveView(context: context))
    host.view.backgroundColor = .clear
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addChild(host)
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

private enum Phase: Equatable {
  case sending
  case finished(String)
  case failed(String, retry: Bool)
}

private struct Receipt: Decodable {
  struct Change: Decodable {
    let count: Int
  }
  let inserted: Change
  let updated: Change
  let removed: Change
  let unchanged: Change
  let cancelled: [String]
  let unmatchedCancellations: Int
}

private struct Totals {
  var inserted = 0
  var updated = 0
  var removed = 0
  var unchanged = 0
  var cancelled = 0
  var unmatched = 0

  mutating func add(_ receipt: Receipt) {
    inserted += receipt.inserted.count
    updated += receipt.updated.count
    removed += receipt.removed.count
    unchanged += receipt.unchanged.count
    cancelled += receipt.cancelled.count
    unmatched += receipt.unmatchedCancellations
  }

  var changes: String {
    var parts: [String] = []
    if inserted > 0 { parts.append("\(inserted) added") }
    if updated > 0 { parts.append("\(updated) updated") }
    if removed > 0 { parts.append("\(removed) removed") }
    return parts.joined(separator: " · ")
  }

  var summary: String {
    var parts = [changes]
    if cancelled > 0 { parts.append("Cancellation matched.") }
    if unmatched > 0 { parts.append("No matching reservation for a cancellation.") }
    if unchanged > 0 { parts.append("\(unchanged) unchanged") }
    return parts.filter { !$0.isEmpty }.joined(separator: "\n")
  }
}

private struct ShareFailure: LocalizedError, Decodable {
  let message: String
  var errorDescription: String? { message }
}

private struct UnknownShareOutcome: LocalizedError {
  var errorDescription: String? {
    "Trips didn’t confirm the import. Check your board before retrying."
  }
}

private enum Theme {
  static let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
  static let background = Color.black
  static let foreground = Color.white
  static let muted = Color(white: 0.63)
  static let tile = Color(white: 0.17)
  static let destructive = Color(uiColor: .systemRed)
  static let logo = UIImage(named: "TripsMark", in: .main, compatibleWith: nil)
}

// The Trips mark on the neutral tile every logo sits on.
private struct MarkTile: View {
  let size: CGFloat

  var body: some View {
    RoundedRectangle(cornerRadius: size * 0.25, style: .continuous)
      .fill(Theme.tile)
      .frame(width: size, height: size)
      .overlay {
        if let logo = Theme.logo {
          Image(uiImage: logo).resizable().interpolation(.none).padding(size * 0.1)
        }
      }
      .accessibilityHidden(true)
  }
}

private struct SaveView: View {
  let context: NSExtensionContext
  @State private var phase = Phase.sending
  @State private var attempt = 0
  @State private var startedAttempt: Int?
  @State private var next = 0
  @State private var totals = Totals()
  @State private var pending: (Data, String)?

  // iOS always presents the extension as a full-height sheet, so the status fills its center,
  // under the app's name as its own screens show it.
  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        MarkTile(size: 28)
        Text("Trips").font(.headline).foregroundStyle(Theme.foreground)
      }
      .padding(.top, 20)
      status
        .multilineTextAlignment(.center)
        .padding(.horizontal, 32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
    .background(Theme.background)
    .environment(\.colorScheme, .dark)
    .animation(.default, value: phase)
    .sensoryFeedback(trigger: phase) { _, next in
      switch next {
      case .finished: .success
      case .failed: .error
      default: nil
      }
    }
    .task(id: attempt) {
      guard startedAttempt != attempt else { return }
      startedAttempt = attempt
      await save()
    }
  }

  @ViewBuilder private var status: some View {
    switch phase {
    case .sending:
      VStack(spacing: 12) {
        ProgressView().controlSize(.large)
        Text("Sending…").font(.headline).foregroundStyle(Theme.foreground)
      }
      .transition(.opacity)
    case .finished(let result):
      VStack(spacing: 12) {
        Image(systemName: "checkmark").font(.system(size: 36, weight: .semibold)).foregroundStyle(Theme.foreground)
          .frame(height: 44)
        Text(result).font(.headline).foregroundStyle(Theme.foreground)
      }
      .transition(.opacity)
    case .failed(let message, let retry):
      ContentUnavailableView {
        Label("Not added", systemImage: "exclamationmark.triangle").foregroundStyle(Theme.destructive)
      } description: {
        Text(message)
      } actions: {
        HStack(spacing: 12) {
          Button("Close") { context.completeRequest(returningItems: nil) }
            .buttonStyle(.bordered)
          if retry {
            Button("Retry import") {
              phase = .sending
              attempt += 1
            }
            .buttonStyle(.borderedProminent)
          }
        }
        .tint(Theme.foreground)
      }
      .transition(.opacity)
    }
  }

  // A share can hold one image per ticket; each is read, sent and released in order, so one
  // ticket is in memory at a time and the ones sent before a failure stay saved.
  private func save() async {
    do {
      guard let address = Theme.app?.object(forInfoDictionaryKey: "DeslopServer") as? String,
        let server = URL(string: address)
      else { throw CocoaError(.featureUnsupported) }
      let tickets = SharedTicket.providers(in: context)
      while next < max(tickets.count, 1) {
        try Task.checkCancellation()
        if pending == nil {
          if tickets.isEmpty {
            let text = try await SharedTicket.text(from: context)
            pending = (Data(text.utf8), "text/plain; charset=utf-8")
          } else {
            pending = try await SharedTicket.read(tickets[next])
          }
        }
        guard let (data, type) = pending else { return }
        let receipt = try await send(data, type, to: server)
        totals.add(receipt)
        next += 1
        pending = nil
      }
      let summary = totals.summary
      phase = .finished(summary.isEmpty ? "No changes." : summary)
      try await Task.sleep(for: .milliseconds(700))
      context.completeRequest(returningItems: nil)
    } catch is CancellationError {
      return
    } catch {
      let changes = totals.changes
      let previous = changes.isEmpty ? "" : "\(changes) before this item. "
      phase = .failed(previous + error.localizedDescription, retry: error is UnknownShareOutcome)
    }
  }

  private func send(_ data: Data, _ type: String, to server: URL) async throws -> Receipt {
    var request = URLRequest(url: server.appendingPathComponent("share"))
    request.httpMethod = "POST"
    request.timeoutInterval = 240
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    authorize(&request)
    let reply: (Data, URLResponse)
    do {
      reply = try await URLSession.shared.upload(for: request, from: data)
    } catch {
      try Task.checkCancellation()
      throw UnknownShareOutcome()
    }
    let (body, response) = reply
    guard let response = response as? HTTPURLResponse else { throw UnknownShareOutcome() }
    switch response.statusCode {
    case 200:
      guard let receipt = try? JSONDecoder().decode(Receipt.self, from: body) else { throw UnknownShareOutcome() }
      return receipt
    case 401, 403:
      throw ShareFailure(message: "Open Trips and sign in, then share again.")
    case 422:
      guard let failure = try? JSONDecoder().decode(ShareFailure.self, from: body) else { throw UnknownShareOutcome() }
      throw failure
    case 400, 413, 415:
      throw ShareFailure(message: String(decoding: body, as: UTF8.self))
    default:
      throw UnknownShareOutcome()
    }
  }

  // Auth names the caller from the session cookie the app saved in the Keychain; a device on the tailnet has none and needs none.
  private func authorize(_ request: inout URLRequest) {
    request.httpShouldHandleCookies = false
    guard request.url?.scheme == "https",
      let group = Theme.app?.object(forInfoDictionaryKey: "DeslopKeychainGroup") as? String,
      let service = Theme.app?.object(forInfoDictionaryKey: "DeslopSessionService") as? String,
      let account = Theme.app?.object(forInfoDictionaryKey: "DeslopSessionAccount") as? String
    else { return }
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: Data(account.utf8), kSecAttrAccessGroup as String: group,
      kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var value: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess, let data = value as? Data,
      let secret = String(data: data, encoding: .utf8), !secret.isEmpty
    else { return }
    request.setValue("__Secure-deslop-session=\(secret)", forHTTPHeaderField: "Cookie")
  }
}

private enum SharedTicket {
  // The server's limit for one ticket; a larger one is refused here before it is read into memory.
  static let maxBytes = 4_000_000

  static func tooLarge() -> NSError {
    NSError(domain: "Trips", code: 413, userInfo: [NSLocalizedDescriptionKey: "This ticket is larger than 4 MB."])
  }

  // Every attached pass, PDF or image is a ticket; text and links count only when nothing else was shared.
  static func providers(in context: NSExtensionContext) -> [NSItemProvider] {
    context.inputItems.compactMap { $0 as? NSExtensionItem }.flatMap { $0.attachments ?? [] }.filter {
      $0.hasItemConformingToTypeIdentifier("com.apple.pkpass")
        || $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        || $0.hasItemConformingToTypeIdentifier(UTType.image.identifier)
    }
  }

  static func read(_ provider: NSItemProvider) async throws -> (Data, String) {
    if provider.hasItemConformingToTypeIdentifier("com.apple.pkpass") {
      return (try await file(provider, "com.apple.pkpass"), "application/vnd.apple.pkpass")
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
      return (try await file(provider, UTType.pdf.identifier), "application/pdf")
    }
    let item = try await provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil)
    guard let data = jpeg(from: item) else { throw CocoaError(.fileReadCorruptFile) }
    return (data, "image/jpeg")
  }

  static func text(from context: NSExtensionContext) async throws -> String {
    let providers = context.inputItems.compactMap { $0 as? NSExtensionItem }.flatMap { $0.attachments ?? [] }
    var texts: [String] = []
    for provider in providers {
      if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
        let text = try await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) as? String
      { texts.append(text) }
      if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
        let url = try await provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) as? URL,
        !url.isFileURL, !texts.contains(where: { $0.contains(url.absoluteString) })
      { texts.append(url.absoluteString) }
    }
    let text = texts.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty else {
      throw NSError(domain: "Trips", code: 0,
        userInfo: [NSLocalizedDescriptionKey: "Share booking text, an image, a PDF or a Wallet pass."])
    }
    return text
  }

  // The file's size is checked before its bytes are read, and closing the sheet cancels the provider's copy.
  private static func file(_ provider: NSItemProvider, _ identifier: String) async throws -> Data {
    let progress = Progress()
    return try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data, Error>) in
        progress.addChild(
          provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
            guard let url else {
              continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
              return
            }
            // The temporary URL is valid only while this handler runs.
            continuation.resume(with: Result(catching: {
              let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max
              guard size <= SharedTicket.maxBytes else { throw SharedTicket.tooLarge() }
              return try Data(contentsOf: url)
            }))
          }, withPendingUnitCount: 1)
      }
    } onCancel: {
      progress.cancel()
    }
  }

  // Every image, whatever the provider hands over, is drawn at most 4096 pixels on its long side, then smaller until
  // its JPEG fits the server's limit.
  private static func jpeg(from item: NSSecureCoding) -> Data? {
    let render: (CGFloat) -> UIImage?
    if let image = item as? UIImage {
      render = { side in
        let longest = max(image.size.width, image.size.height) * image.scale
        let factor = min(1, side / longest) * image.scale
        return image.preparingThumbnail(of: CGSize(width: image.size.width * factor, height: image.size.height * factor))
      }
    } else {
      let source: CGImageSource?
      if let data = item as? Data {
        source = CGImageSourceCreateWithData(data as CFData, nil)
      } else if let url = item as? URL {
        source = CGImageSourceCreateWithURL(url as CFURL, nil)
      } else { source = nil }
      guard let source else { return nil }
      render = { side in
        let options: [CFString: Any] = [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: side,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { UIImage(cgImage: $0) }
      }
    }
    for side: CGFloat in [4096, 2048, 1024] {
      guard let data = render(side)?.jpegData(compressionQuality: 0.85) else { return nil }
      if data.count <= maxBytes { return data }
    }
    return nil
  }
}
