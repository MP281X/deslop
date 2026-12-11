import ImageIO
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
    if !shared.hasLink, let jpeg = try await SharedPhoto.jpeg(from: &providers) {
      try upload.queue(jpeg, named: "\(id).jpg", to: "api/files/\(id)", type: "image/jpeg", id: id)
      return
    }
    guard !shared.text.isEmpty else {
      if providers.timedOut { throw ProviderFailure.timedOut }
      throw NSError(domain: "Stash", code: 0, userInfo: [NSLocalizedDescriptionKey: "Share a link, text or a photo."])
    }
    let payload = try JSONEncoder().encode(Capture(id: id, text: shared.text))
    try upload.queue(payload, named: "\(id).json", to: "api/capture", type: "application/json", id: id)
  }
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
  // TikTok and X share a link, Safari a link and its title or a selection, other apps plain text.
  static func read(from context: NSExtensionContext, providers: inout ShareProviders) async throws
    -> (text: String, hasLink: Bool)
  {
    var texts: [String] = []
    var links: [String] = []
    for provider in providers.items {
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
      if let type = provider.registeredTypeIdentifiers.first(where: { UTType($0)?.conforms(to: .plainText) == true }) {
        do {
          texts.append(try await registeredText(type, from: provider, until: providers.deadline(for: provider)))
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

  // loadObject(ofClass: String.self) accepts only UTF-8 text, so the item is loaded by the type the provider registered,
  // as a string, an attributed string or encoded bytes. loadItem has no Progress, so the cancellation is this one's.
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
    guard let provider = providers.items.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) })
    else { return nil }
    guard let jpeg = try await jpeg(from: provider, until: providers.deadline(for: provider)) else {
      throw CocoaError(.fileReadCorruptFile)
    }
    return jpeg
  }

  // A full-size photo decoded at once can pass the extension's memory limit, so every photo is downsampled to 4096
  // pixels: from its file while decoding, or, for a provider that offers only an image object, by drawing it smaller.
  private static func jpeg(from provider: NSItemProvider, until deadline: DispatchTime) async throws -> Data? {
    let type =
      provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true } ?? UTType.image.identifier
    do {
      let fromFile: Data = try await loaded(until: deadline) { done in
        provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
          let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 4096,
          ]
          guard let url, let source = CGImageSourceCreateWithURL(url as CFURL, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
          else { return done(nil, error) }
          done(UIImage(cgImage: image).jpegData(compressionQuality: 0.85), nil)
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
