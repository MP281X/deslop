import UIKit
import UniformTypeIdentifiers

// Tapping Trips queues each shared ticket as a file the background session sends; Trips reads it, and says so if that fails.
final class ShareViewController: ShareAndForget {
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
  @MainActor static func queue(_ providers: [NSItemProvider], content: [String]) async throws {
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
        let (data, kind, name) = try await read(provider, caption: caption)
        try queue.copy(data, kind: kind, name: name, into: batch)
      }
      try Task.checkCancellation()
      bodies = try queue.add(batch)
    } catch {
      try? FileManager.default.removeItem(at: batch)
      throw error
    }
    for body in bodies { if let request = queue.request(for: body) { queue.uploads.send(request, body: body) } }
  }

  // What it holds, its kind in the queue, and its file's name; a picture's own, such as IMG_0042, says nothing.
  @MainActor private static func read(_ provider: NSItemProvider, caption: String) async throws -> (Data, String, String?) {
    for (type, kind) in [("com.apple.pkpass", "pkpass"), (UTType.pdf.identifier, "pdf")] where provider.hasItemConformingToTypeIdentifier(type) {
      let (data, name) = try await file(provider, type)
      return (data, kind, name)
    }
    struct CaptionedImage: Encodable {
      let image: Data
      let text: String
    }
    let limit = caption.isEmpty ? ShareQueue.maxBytes : 2_600_000
    var image: Data? = try? await loaded { done in
      provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
        guard let url else { return done(nil, error) }
        let data = jpeg(from: url, limit: limit) ?? archivedImage(url).flatMap { jpeg(from: $0, limit: limit) }
        done(data, error)
      }
    }
    if image == nil {
      image = try? await loaded { done in
        provider.loadObject(ofClass: UIImage.self) { item, error in
          done((item as? UIImage).flatMap { jpeg(from: $0, limit: limit) }, error)
        }
      }
    }
    guard let data = image else {
      if !caption.isEmpty && caption.utf16.count <= 60_000 { return (Data(caption.utf8), "txt", nil) }
      throw failure("This image can’t be read.")
    }
    guard !caption.isEmpty else { return (data, "jpg", nil) }
    guard caption.utf16.count <= 60_000 else { throw failure("Share up to 60,000 characters.") }
    let encoder = JSONEncoder()
    encoder.outputFormatting = .withoutEscapingSlashes
    return (try encoder.encode(CaptionedImage(image: data, text: caption)), "captioned", nil)
  }

  @MainActor private static func text(from providers: [NSItemProvider], content: [String]) async throws -> String {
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
        if type == UTType.plainText.identifier, !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
          let plain: String = try? await loaded({ done in provider.loadObject(ofClass: String.self) { done($0, $1) } })
        { append(plain); break }
        let bytes = try await file(provider, type).data
        if let text = archivedText(bytes) { append(text) }
        else if type == UTType.rtf.identifier {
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
        let url: URL = try? await loaded({ done in provider.loadObject(ofClass: URL.self) { done($0, $1) } }),
        ["http", "https"].contains(url.scheme?.lowercased() ?? "")
      { append(url.absoluteString) }
    }
    return texts.joined(separator: "\n")
  }

  // The file's size is checked before its bytes are read. Files gives its name with the file alone, not beside it.
  @MainActor private static func file(_ provider: NSItemProvider, _ identifier: String) async throws -> (data: Data, name: String) {
    try await loaded { done in
      provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
        guard let url else { return done(nil, error) }
        do {
          let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? Int.max
          guard size <= ShareQueue.maxBytes else { throw failure("Larger than 4 MB · not sent") }
          done((try Data(contentsOf: url), url.deletingPathExtension().lastPathComponent), nil)
        } catch { done(nil, error) }
      }
    }
  }

  // Every image, whatever the provider hands over, is drawn at most 4096 pixels on its long side, then smaller until
  // its JPEG fits the server's limit.
  private static func jpeg(from image: UIImage, limit: Int) -> Data? {
    jpeg(limit: limit) { side in
      let longest = max(image.size.width, image.size.height) * image.scale
      let factor = min(1, side / longest) * image.scale
      return image.preparingThumbnail(of: CGSize(width: image.size.width * factor, height: image.size.height * factor))
    }
  }

  private static func jpeg(from url: URL, limit: Int) -> Data? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return jpeg(limit: limit) { side in
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: side,
      ]
      return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary).map { UIImage(cgImage: $0) }
    }
  }

  private static func jpeg(limit: Int, render: (CGFloat) -> UIImage?) -> Data? {
    for side: CGFloat in [4096, 2048, 1024] {
      guard let data = render(side)?.jpegData(compressionQuality: 0.85) else { return nil }
      if data.count <= limit { return data }
    }
    return nil
  }
}
