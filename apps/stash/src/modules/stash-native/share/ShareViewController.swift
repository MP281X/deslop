import ImageIO
import PDFKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Tapping Stash queues the share in the App Group as a file the background session sends, and closes the sheet once
// it is queued; Stash sends it again until the server takes or refuses it. Only a share that cannot be queued keeps
// the sheet, to say why.
final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    guard let context = extensionContext else { return }
    let host = UIHostingController(rootView: ShareStatusView(context: context))
    host.view.backgroundColor = .clear
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addChild(host)
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}

private struct ShareStatusView: View {
  let context: NSExtensionContext
  @State private var phase: ShareStatus.Phase

  init(context: NSExtensionContext) {
    self.context = context
    let items = context.inputItems.compactMap { $0 as? NSExtensionItem }
    let name = items.lazy.compactMap { $0.attachments?.lazy.compactMap(\.suggestedName).first }.first
    _phase = State(initialValue: .sending(name.map { "Sending \($0)" } ?? "Sending to Stash"))
  }

  var body: some View {
    ShareStatus(phase: phase) { context.completeRequest(returningItems: nil) }
      .task {
        do {
          try await Self.queue(context)
          UINotificationFeedbackGenerator().notificationOccurred(.success)
          context.completeRequest(returningItems: nil)
        } catch is CancellationError {
          return
        } catch {
          phase = .failed(error.localizedDescription)
        }
      }
  }

  private static func queue(_ context: NSExtensionContext) async throws {
    let upload = try Upload()
    var providers = ShareProviders(context)
    let shared = try await SharedText.read(from: context, providers: &providers)
    let id = UUID().uuidString.lowercased()
    // A shared web page keeps its link even when it also offers an image.
    if !shared.preferText, let jpeg = try await SharedPhoto.jpeg(from: &providers) {
      try upload.queue(jpeg, named: "\(id).jpg", to: "api/files/\(id)", type: "image/jpeg", id: id)
      return
    }
    guard !shared.text.isEmpty else {
      if providers.timedOut { throw ProviderFailure.timedOut }
      throw NSError(
        domain: "Stash", code: 0,
        userInfo: [NSLocalizedDescriptionKey: "Share a link, text, a text or RTF file, a photo or a PDF."])
    }
    // The server keeps a capture of at most 20,000 UTF-16 units, as JavaScript counts a string.
    guard shared.text.utf16.count <= 20_000 else { throw TextTooLong() }
    let payload = try JSONEncoder().encode(Capture(id: id, text: shared.text))
    try upload.queue(payload, named: "\(id).json", to: "api/capture", type: "application/json", id: id)
  }
}

private struct TextTooLong: LocalizedError {
  var errorDescription: String? { "The text is longer than the 20,000 characters Stash keeps." }
}

private struct Capture: Encodable {
  let id: String
  let text: String
}

// A background session sends the body after the sheet closes, and it uploads only from a file in the App Group.
private struct Upload {
  let store: ShareStore

  init() throws {
    // The extension runs from the app's PlugIns/ folder, so the containing app's bundle is two levels up.
    guard let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()) else {
      throw CocoaError(.featureUnsupported)
    }
    store = try ShareStore(app: app)
    try FileManager.default.createDirectory(at: store.folder, withIntermediateDirectories: true)
  }

  // The task carries the body's name, so whichever process hears the answer records it beside the body; the server
  // keys each save by its id, so a resend is not a duplicate.
  func queue(_ payload: Data, named name: String, to path: String, type: String, id: String) throws {
    let body = store.folder.appendingPathComponent(name)
    try payload.write(to: body, options: .atomic)
    let configuration = store.backgroundConfiguration("\(store.group).share.\(id)")
    let session = URLSession(
      configuration: configuration, delegate: ShareUploadRecorder(folder: store.folder), delegateQueue: nil)
    let task = session.uploadTask(with: store.request(path, type: type), fromFile: body)
    task.taskDescription = body.lastPathComponent
    task.resume()
    session.finishTasksAndInvalidate()
  }
}

private enum SharedText {
  // TikTok and X share a link, Safari a link and its title or a selection, other apps plain text, Files a text or RTF
  // document.
  static func read(from context: NSExtensionContext, providers: inout ShareProviders) async throws
    -> (text: String, preferText: Bool)
  {
    var texts: [String] = []
    var links: [String] = []
    for provider in providers.items {
      if provider.registeredTypeIdentifiers.contains(UTType.pdf.identifier)
      {
        // Keep every page of a text document. Never silently turn a multi-page scan into just its cover.
        let document: String = try await loaded(until: providers.deadline(for: provider)) { done in
          provider.loadFileRepresentation(forTypeIdentifier: UTType.pdf.identifier) { url, error in
            guard let url, let pdf = PDFDocument(url: url) else { return done(nil, error) }
            guard pdf.pageCount > 1 else { return done("", nil) }
            var pages: [String] = []
            var length = 0
            for index in 0..<pdf.pageCount {
              guard let page = pdf.page(at: index)?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !page.isEmpty else {
                return done(nil, NSError(domain: "Stash", code: 0,
                  userInfo: [NSLocalizedDescriptionKey: "This PDF has scanned pages. Share them one at a time."]))
              }
              length += page.utf16.count
              guard length <= 20_000 else { return done(nil, TextTooLong()) }
              pages.append(page)
            }
            done(pages.joined(separator: "\n\n"), nil)
          }
        }
        if !document.isEmpty { return (document, true) }
      }
      if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
        do {
          let url: URL = try await loaded(until: providers.deadline(for: provider)) { done in
            provider.loadObject(ofClass: URL.self) { url, error in done(url, error) }
          }
          if !url.isFileURL { links.append(url.absoluteString) }
        } catch is ProviderFailure {
          providers.timedOut = true
        } catch { try Task.checkCancellation() }
      }
      if let type = provider.registeredTypeIdentifiers.first(where: {
        UTType($0)?.conforms(to: .plainText) == true
          || ["public.json", "public.comma-separated-values-text", "com.apple.ical.ics", "net.daringfireball.markdown"].contains($0)
      }) {
        do {
          texts.append(try await registeredText(type, from: provider, until: providers.deadline(for: provider)))
        } catch is ProviderFailure {
          providers.timedOut = true
        } catch let error as TextTooLong {
          throw error
        } catch { try Task.checkCancellation() }
      } else if provider.registeredTypeIdentifiers.contains(where: { isRichText($0) }),
        provider.canLoadObject(ofClass: NSAttributedString.self)
      {
        do {
          let rich: String = try await loaded(until: providers.deadline(for: provider)) { done in
            provider.loadObject(ofClass: NSAttributedString.self) { item, error in
              done((item as? NSAttributedString)?.string, error)
            }
          }
          texts.append(rich)
        } catch is ProviderFailure {
          providers.timedOut = true
        } catch { try Task.checkCancellation() }
      }
    }
    // Safari hands a selection over as one plain-text attachment with the same text in the item, so the item is read only without one.
    if texts.isEmpty, links.isEmpty {
      texts = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attributedContentText?.string }
    }
    let body = texts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    let extra = links.filter { link in !body.contains { $0.contains(link) } }
    return ((body + extra).joined(separator: "\n"), !links.isEmpty)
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
    var encoding = String.Encoding.utf8
    if let text = try? String(contentsOf: url, usedEncoding: &encoding) { return text }
    guard let bytes = try? Data(contentsOf: url) else { return nil }
    return String(data: bytes, encoding: .utf8) ?? String(data: bytes, encoding: .utf16)
  }

  // loadObject(ofClass: String.self) accepts only UTF-8 text, so the item is loaded by the type the provider registered,
  // as a string, an attributed string, encoded bytes or a file. loadItem has no Progress, so the cancellation is this one's.
  private static func registeredText(_ type: String, from provider: NSItemProvider, until deadline: DispatchTime)
    async throws -> String
  {
    try await loaded(until: deadline) { done in
      let progress = Progress(totalUnitCount: 1)
      progress.cancellationHandler = { done(nil, CocoaError(.userCancelled)) }
      provider.loadItem(forTypeIdentifier: type, options: nil) { item, error in
        let text: String?
        switch item {
        case let string as String: text = string
        case let string as NSAttributedString: text = string.string
        case let bytes as Data: text = String(data: bytes, encoding: .utf8) ?? String(data: bytes, encoding: .utf16)
        case let url as URL where url.isFileURL:
          do { text = try SharedText.fileText(url) } catch { return done(nil, error) }
        default: text = nil
        }
        done(text, error)
      }
      return progress
    }
  }
}

private enum SharedPhoto {
  static func jpeg(from providers: inout ShareProviders) async throws -> Data? {
    if let provider = providers.items.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }) {
      do {
        if let jpeg = try await jpeg(from: provider, until: providers.deadline(for: provider)) { return jpeg }
      } catch is CancellationError {
        throw CancellationError()
      } catch let error as ProviderFailure {
        throw error
      } catch {
        try Task.checkCancellation()
      }
      // Some ticket apps register a PDF under an image type; its first page still makes a readable save.
      if let page = try? await document(from: provider, until: providers.deadline(for: provider)) { return page }
      throw CocoaError(.fileReadCorruptFile)
    }
    if let provider = providers.items.first(where: {
      $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        || $0.registeredTypeIdentifiers.contains { UTType($0)?.conforms(to: .pdf) == true }
    }) {
      guard let page = try await document(from: provider, until: providers.deadline(for: provider)) else {
        throw CocoaError(.fileReadCorruptFile)
      }
      return page
    }
    return nil
  }

  // A full-size photo decoded at once can pass the extension's memory limit, so every photo is downsampled to 4096
  // pixels: from its file while decoding, or, for a provider that offers only an image object, by drawing it smaller.
  private static func jpeg(from provider: NSItemProvider, until deadline: DispatchTime) async throws -> Data? {
    let type =
      provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true } ?? UTType.image.identifier
    do {
      let fromFile: Data = try await loaded(until: deadline) { done in
        provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
          guard let url, let data = rasterize(url) else { return done(nil, error) }
          done(data, nil)
        }
      }
      return fromFile
    } catch let error as ProviderFailure {
      throw error
    } catch {
      try Task.checkCancellation()
    }
    guard provider.canLoadObject(ofClass: UIImage.self) else { return nil }
    return try await loaded(until: deadline) { done in
      provider.loadObject(ofClass: UIImage.self) { item, error in
        guard let image = item as? UIImage else { return done(nil, error) }
        done(resize(image), nil)
      }
    }
  }

  // A PDF ticket's first page as a JPEG, so a shared ticket keeps its code in the photo Stash already stores.
  private static func document(from provider: NSItemProvider, until deadline: DispatchTime) async throws -> Data? {
    let type =
      provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .pdf) == true } ?? UTType.pdf.identifier
    return try await loaded(until: deadline) { done in
      provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
        guard let url, let data = rasterize(url) else { return done(nil, error) }
        done(data, nil)
      }
    }
  }

  // Decode a picture off the main thread's scale, or draw a document's first page when the file is a PDF.
  private static func rasterize(_ url: URL) -> Data? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 4096,
    ]
    if let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    {
      return UIImage(cgImage: image).jpegData(compressionQuality: 0.85)
    }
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

  private static func resize(_ image: UIImage) -> Data {
    let scale = min(1, 4096 / max(image.size.width, image.size.height, 1))
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: 0.85) { _ in
      image.draw(in: CGRect(origin: .zero, size: size))
    }
  }
}
