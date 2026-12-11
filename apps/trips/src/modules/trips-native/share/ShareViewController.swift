import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Tapping Trips queues each ticket in the App Group for a background upload and closes the sheet at once; Trips
// shows the booking being read and lands it in its day. Only a share that cannot be queued keeps the sheet, to say why.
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
  private let items: [NSItemProvider]
  @State private var phase: ShareStatus.Phase

  init(context: NSExtensionContext) {
    self.context = context
    items = context.inputItems.compactMap { $0 as? NSExtensionItem }.flatMap { $0.attachments ?? [] }
    _phase = State(initialValue: .sending("Sending \(SharedTicket.name(in: items))"))
  }

  var body: some View {
    ShareStatus(phase: phase) { context.completeRequest(returningItems: nil) }
      .task {
        do {
          try await SharedTicket.queue(items)
          context.completeRequest(returningItems: nil)
        } catch is CancellationError {
          return
        } catch {
          phase = .failed(error.localizedDescription)
        }
      }
  }
}

private enum SharedTicket {
  static func failure(_ text: String) -> NSError {
    NSError(domain: "Trips", code: 0, userInfo: [NSLocalizedDescriptionKey: text])
  }

  // What the status line names while the share is queued: the file's own name, else the booking.
  static func name(in providers: [NSItemProvider]) -> String {
    providers.lazy.compactMap(\.suggestedName).first ?? "booking"
  }

  // Every attached pass, PDF or image is a ticket, each queued on its own; text and links count only when nothing else was shared.
  static func queue(_ providers: [NSItemProvider]) async throws {
    let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
    guard let app, let queue = try? ShareQueue(app: app) else { throw failure("Open Trips once, then share again.") }
    let tickets = providers.filter {
      $0.hasItemConformingToTypeIdentifier("com.apple.pkpass")
        || $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        || $0.hasItemConformingToTypeIdentifier(UTType.image.identifier)
    }
    // Every ticket is read before any is sent, so a share that fails here sends none.
    var bodies: [URL] = []
    do {
      if tickets.isEmpty {
        bodies.append(try queue.write(Data(try await text(from: providers).utf8), kind: "txt"))
      }
      for provider in tickets {
        let (data, kind) = try await read(provider)
        bodies.append(try queue.write(data, kind: kind))
      }
    } catch {
      for body in bodies { try? FileManager.default.removeItem(at: body) }
      throw error
    }
    for body in bodies { send(body, queue: queue) }
  }

  // The task carries the body's name, so whichever process hears the answer records it beside the body.
  private static func send(_ body: URL, queue: ShareQueue) {
    guard let request = queue.request(for: body) else { return }
    let id = body.deletingPathExtension().lastPathComponent
    let session = URLSession(
      configuration: queue.background(id), delegate: ShareRecorder(folder: queue.folder), delegateQueue: nil)
    let task = session.uploadTask(with: request, fromFile: body)
    task.taskDescription = body.lastPathComponent
    task.resume()
    session.finishTasksAndInvalidate()
  }

  private static func read(_ provider: NSItemProvider) async throws -> (Data, String) {
    if provider.hasItemConformingToTypeIdentifier("com.apple.pkpass") {
      return (try await file(provider, "com.apple.pkpass"), "pkpass")
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
      return (try await file(provider, UTType.pdf.identifier), "pdf")
    }
    let item = try await provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil)
    guard let data = jpeg(from: item) else { throw failure("This image can’t be read.") }
    return (data, "jpg")
  }

  private static func text(from providers: [NSItemProvider]) async throws -> String {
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
    guard !text.isEmpty else { throw failure("Share booking text, an image, a PDF or a Wallet pass.") }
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
              guard size <= ShareQueue.maxBytes else { throw failure("Larger than 4 MB · not sent") }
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
      if data.count <= ShareQueue.maxBytes { return data }
    }
    return nil
  }
}
