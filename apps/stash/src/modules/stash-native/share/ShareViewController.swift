import PDFKit
import UIKit
import UniformTypeIdentifiers

// Tapping Stash queues the share in the App Group as a file the background session sends; Stash sends it again until the server takes or refuses it.
final class ShareViewController: ShareAndForget {
  override var failure: String { "Not saved" }

  override func queue(_ context: NSExtensionContext) async throws {
    guard let app = Bundle.containingApp, let store = try? ShareStore(app: app) else {
      throw shareError("This build of Stash can’t queue shares. Update Stash from TestFlight.")
    }
    guard let confirmed = try? KeychainSession(app: app).confirmed() else {
      throw shareError("Sign in to Stash first.")
    }
    try FileManager.default.createDirectory(at: store.folder, withIntermediateDirectories: true)
    var providers = ShareProviders(context)
    let shared = try await SharedText.read(from: context, providers: &providers)
    let id = UUID().uuidString.lowercased()
    // A shared web page keeps its link even when it also offers an image.
    if !shared.preferText, let jpeg = try await SharedPhoto.jpeg(from: &providers) {
      return try store.queue(jpeg, named: "\(id).jpg", confirmed: confirmed)
    }
    guard !shared.text.isEmpty else {
      if providers.timedOut { throw ProviderFailure.timedOut }
      throw shareError("Share a link, text, a text or RTF file, a photo or a PDF.")
    }
    // The server keeps a capture of at most 20,000 UTF-16 units, as JavaScript counts a string.
    guard shared.text.utf16.count <= 20_000 else { throw TextTooLong() }
    try store.queue(JSONEncoder().encode(["id": id, "text": shared.text]), named: "\(id).json", confirmed: confirmed)
  }
}

private func shareError(_ text: String) -> NSError {
  NSError(domain: "Stash", code: 0, userInfo: [NSLocalizedDescriptionKey: text])
}

private struct TextTooLong: LocalizedError {
  var errorDescription: String? { "The text is longer than the 20,000 characters Stash keeps." }
}

private extension ShareStore {
  func queue(_ payload: Data, named name: String, confirmed: KeychainSession.Confirmed) throws {
    try Task.checkCancellation()
    let body = try uploads.stage(payload, named: name, owner: confirmed.owner)
    guard let request = request(for: body, secret: confirmed.secret) else {
      try? uploads.drop(body, answer: ShareAnswer.file(for: body))
      throw URLError(.badURL)
    }
    uploads.send(request, body: body, owner: confirmed.owner)
  }
}

private enum SharedText {
  // TikTok and X share a link, Safari a link and its title or a selection, other apps plain text, Files a text or RTF
  // document.
  @MainActor static func read(from context: NSExtensionContext, providers: inout ShareProviders) async throws
    -> (text: String, preferText: Bool)
  {
    var texts: [String] = []
    var links: [String] = []
    for provider in providers.items {
      let deadline = providers.deadline(for: provider)
      if provider.registeredTypeIdentifiers.contains(UTType.pdf.identifier) {
        let document = try await provider.file(UTType.pdf.identifier, until: deadline, read: pages)
        if !document.isEmpty { return (document, true) }
      }
      if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
        do {
          let url = try await provider.link(until: deadline)
          if !url.isFileURL { links.append(url.absoluteString) }
        } catch is ProviderFailure {
          providers.timedOut = true
        } catch { try Task.checkCancellation() }
      }
      do {
        if let type = plainType(of: provider) {
          do { texts.append(try await provider.file(type, until: deadline, read: fileText)) }
          catch let error as TextTooLong { throw error }
          catch { texts.append(try await provider.plain(until: deadline)) }
        } else if provider.registeredTypeIdentifiers.contains(where: isRichText),
          provider.canLoadObject(ofClass: NSAttributedString.self) {
          texts.append(try await loaded(until: deadline) { done in
            provider.loadObject(ofClass: NSAttributedString.self) { @Sendable item, error in
              done((item as? NSAttributedString)?.string, error)
            }
          })
        }
      } catch is ProviderFailure { providers.timedOut = true }
      catch let error as TextTooLong { throw error }
      catch { try Task.checkCancellation() }
    }
    // Safari hands a selection over as one plain-text attachment with the same text in the item, so the item is read only without one.
    if texts.isEmpty, links.isEmpty {
      texts = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attributedContentText?.string }
    }
    let body = texts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    let extra = links.filter { link in !body.contains { $0.contains(link) } }
    return ((body + extra).joined(separator: "\n"), !links.isEmpty)
  }

  private static func plainType(of provider: NSItemProvider) -> String? {
    provider.registeredTypeIdentifiers.first {
      UTType($0)?.conforms(to: .plainText) == true
        || ["public.json", "public.comma-separated-values-text", "com.apple.ical.ics", "net.daringfireball.markdown"].contains($0)
    }
  }

  // An RTF or RTFD document, such as one shared from Files or Pages, which the system reads as styled text.
  private static func isRichText(_ type: String) -> Bool {
    guard let found = UTType(type) else { return false }
    return found.conforms(to: .rtf) || found.conforms(to: .rtfd) || found.conforms(to: .flatRTFD)
  }

  // A text file larger than this cannot fit in a capture, so it is not read into memory whole.
  private static let largestTextFile = 1_000_000

  // A text file the Files app shares arrives as its URL; its encoding is the one it declares, else UTF-8 or UTF-16.
  private static func fileText(_ url: URL) throws -> String? {
    guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return nil }
    guard size <= largestTextFile else { throw TextTooLong() }
    guard let bytes = try? Data(contentsOf: url) else { return nil }
    if bytes.starts(with: "bplist00".utf8) { return archivedText(bytes) }
    var encoding = String.Encoding.utf8
    if let text = try? String(contentsOf: url, usedEncoding: &encoding) { return text }
    return String(data: bytes, encoding: .utf8) ?? String(data: bytes, encoding: .utf16)
  }

  // Never silently turn a multi-page scan into just its cover.
  private static func pages(_ url: URL) throws -> String? {
    guard let pdf = PDFDocument(url: url) else { return nil }
    guard pdf.pageCount > 1 else { return "" }
    var length = 0
    return try (0..<pdf.pageCount).map { index in
      guard let page = pdf.page(at: index)?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !page.isEmpty else {
        throw shareError("This PDF has scanned pages. Share them one at a time.")
      }
      length += page.utf16.count
      guard length <= 20_000 else { throw TextTooLong() }
      return page
    }.joined(separator: "\n\n")
  }
}

private enum SharedPhoto {
  @MainActor static func jpeg(from providers: inout ShareProviders) async throws -> Data? {
    for kind in [UTType.image, .pdf] {
      guard let provider = providers.items.first(where: { $0.hasItemConformingToTypeIdentifier(kind.identifier)
        || $0.registeredTypeIdentifiers.contains { UTType($0)?.conforms(to: kind) == true } }) else { continue }
      let deadline = providers.deadline(for: provider)
      let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: kind) == true } ?? kind.identifier
      if kind == .pdf { return try await provider.file(type, until: deadline, read: page) }
      do { return try await provider.photo(type, until: deadline, fallback: page) }
      catch is ProviderFailure { throw ProviderFailure.timedOut }
      catch {
        try Task.checkCancellation()
        // Some ticket apps register a PDF under an image type.
        return try await provider.file(UTType.pdf.identifier, until: deadline, read: page)
      }
    }
    return nil
  }

  private static func page(_ url: URL) -> Data? {
    guard let document = PDFDocument(url: url), let page = document.page(at: 0) else { return nil }
    let bounds = page.bounds(for: .mediaBox)
    let longest = max(bounds.width, bounds.height, 1)
    let scale = min(6, 4096 / longest)
    let size = CGSize(width: ceil(bounds.width * scale), height: ceil(bounds.height * scale))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { context in
      UIColor.white.setFill()
      context.fill(CGRect(origin: .zero, size: size))
      context.cgContext.saveGState()
      context.cgContext.translateBy(x: 0, y: size.height)
      context.cgContext.scaleBy(x: scale, y: -scale)
      page.draw(with: .mediaBox, to: context.cgContext)
      context.cgContext.restoreGState()
    }
  }
}
