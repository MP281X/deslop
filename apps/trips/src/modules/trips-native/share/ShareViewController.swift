import UIKit
import UniformTypeIdentifiers

// Tapping Trips queues each shared ticket as a file the background session sends; Trips reads it, and says so if that fails.
final class ShareViewController: ShareAndForgetController {
  override var failure: String { "Not added to Trips" }

  override func queue(_ context: NSExtensionContext) async throws {
    let inputs = context.inputItems.compactMap { $0 as? NSExtensionItem }
    try await SharedTicket.queue(
      inputs.flatMap { $0.attachments ?? [] }, content: inputs.compactMap { $0.attributedContentText?.string })
  }
}

private enum SharedTicket {
  static func failure(_ text: String) -> NSError {
    NSError(domain: "Trips", code: 0, userInfo: [NSLocalizedDescriptionKey: text])
  }

  // Some senders attach a preview to the booking text. Keep the text when the preview is the only image.
  static func queue(_ providers: [NSItemProvider], content: [String]) async throws {
    let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
    guard let app, let queue = try? ShareQueue(app: app) else { throw failure("This build of Trips can’t queue shares. Update Trips from TestFlight.") }
    let attachments = providers.filter {
      $0.hasItemConformingToTypeIdentifier("com.apple.pkpass")
        || $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        || $0.hasItemConformingToTypeIdentifier(UTType.image.identifier)
    }
    // An image takes the words beside it as its own, and does without a message's it cannot read. Beside any other ticket, a calendar event or a file is one more; the words of a message are not.
    // One that also offers a pass or a PDF is read as that.
    let captioned = attachments.count == 1
      && !["com.apple.pkpass", UTType.pdf.identifier].contains { attachments[0].hasItemConformingToTypeIdentifier($0) }
    let files = providers.filter { provider in
      !attachments.contains { $0 === provider }
        && [UTType.calendarEvent, .fileURL].contains { provider.hasItemConformingToTypeIdentifier($0.identifier) }
    }
    // Every ticket is read before any is queued, so a share that fails here leaves none behind.
    let batch = try queue.batch()
    let bodies: [URL]
    do {
      var written: [String] = []
      for provider in files {
        let text = try await text(from: [provider], content: [])
        guard !text.isEmpty else { throw failure("One of the files can’t be read.") }
        written.append(text)
      }
      let message = providers.filter { one in !files.contains { $0 === one } }
      if attachments.isEmpty {
        let words = try await text(from: message, content: content)
        // The words of a file can come beside it a second time.
        written = [([words] + written.filter { !words.contains($0) }).filter { !$0.isEmpty }.joined(separator: "\n")]
        guard written != [""] else { throw failure("Share booking text, a calendar event, an image, a PDF or a Wallet pass.") }
      }
      if !captioned {
        for text in written {
          guard text.utf16.count <= 60_000 else { throw failure("Share up to 60,000 characters.") }
          try queue.copy(Data(text.utf8), kind: "txt", into: batch)
        }
      }
      for provider in attachments {
        // A preview and the itinerary it accompanies are one import. A broken preview can still leave usable text.
        var caption = ""
        if captioned {
          let words = (try? await text(from: message, content: content)) ?? ""
          caption = ([words] + written).filter { !$0.isEmpty }.joined(separator: "\n")
        }
        let (data, kind) = try await read(provider, caption: caption)
        try queue.copy(data, kind: kind, into: batch)
      }
      try Task.checkCancellation()
      bodies = try queue.add(batch)
    } catch {
      try? FileManager.default.removeItem(at: batch)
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

  private static func read(_ provider: NSItemProvider, caption: String) async throws -> (Data, String) {
    if provider.hasItemConformingToTypeIdentifier("com.apple.pkpass") {
      return (try await file(provider, "com.apple.pkpass"), "pkpass")
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
      return (try await file(provider, UTType.pdf.identifier), "pdf")
    }
    struct CaptionedImage: Encodable {
      let image: Data
      let text: String
    }
    guard let item = try? await provider.loadItem(forTypeIdentifier: UTType.image.identifier, options: nil),
      let data = jpeg(from: item, limit: caption.isEmpty ? ShareQueue.maxBytes : 2_600_000)
    else {
      if !caption.isEmpty && caption.utf16.count <= 60_000 { return (Data(caption.utf8), "txt") }
      throw failure("This image can’t be read.")
    }
    guard !caption.isEmpty else { return (data, "jpg") }
    guard caption.utf16.count <= 60_000 else { throw failure("Share up to 60,000 characters.") }
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    return (try encoder.encode(CaptionedImage(image: data, text: caption)), "captioned")
  }

  private static func text(from providers: [NSItemProvider], content: [String]) async throws -> String {
    var texts: [String] = []
    func append(_ value: String) {
      let line = value.trimmingCharacters(in: .whitespacesAndNewlines)
      if !line.isEmpty, !texts.contains(where: { $0.contains(line) }) { texts.append(line) }
    }
    content.forEach(append)
    for provider in providers {
      for type in [UTType.plainText.identifier, "public.comma-separated-values-text", "net.daringfireball.markdown",
                   "com.apple.ical.ics", UTType.rtf.identifier, UTType.json.identifier,
                   UTType.html.identifier, UTType.text.identifier]
      where provider.hasItemConformingToTypeIdentifier(type) {
        let item = try? await provider.loadItem(forTypeIdentifier: type, options: nil)
        if let string = item as? String { append(string); break }
        if let rich = item as? NSAttributedString { append(rich.string); break }
        // Files gives a temporary URL. Read the bounded file representation while the provider still owns it.
        let bytes: Data
        if let data = item as? Data { bytes = data } else { bytes = try await file(provider, type) }
        guard bytes.count <= ShareQueue.maxBytes else { throw failure("Larger than 4 MB · not sent") }
        if type == UTType.rtf.identifier {
          append(try NSAttributedString(data: bytes, options: [.documentType: NSAttributedString.DocumentType.rtf],
                                        documentAttributes: nil).string)
        } else {
          let encoding: String.Encoding = bytes.starts(with: [0xff, 0xfe]) || bytes.starts(with: [0xfe, 0xff]) ? .utf16 : .utf8
          guard let line = String(data: bytes, encoding: encoding) else { throw failure("This text file can’t be read.") }
          append(line)
        }
        break
      }
      if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
        let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) as? URL,
        ["http", "https"].contains(url.scheme?.lowercased() ?? "")
      { append(url.absoluteString) }
    }
    return texts.joined(separator: "\n")
  }

  // The file's size is checked before its bytes are read.
  private static func file(_ provider: NSItemProvider, _ identifier: String) async throws -> Data {
    let progress = Progress(totalUnitCount: 1)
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
  private static func jpeg(from item: NSSecureCoding, limit: Int) -> Data? {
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
      if data.count <= limit { return data }
    }
    return nil
  }
}
