import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Tapping Trips shows the shared ticket itself while Trips reads it, then the trip it became in its place. The upload is
// a background one, so closing the sheet early loses nothing: Trips finishes the reading, and says so if it fails.
final class ShareViewController: ShareCardController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let inputs = (extensionContext?.inputItems ?? []).compactMap { $0 as? NSExtensionItem }
    let share = SharedBooking(
      providers: inputs.flatMap { $0.attachments ?? [] }, content: inputs.compactMap { $0.attributedContentText?.string })
    show(ShareSheet(share: share) { [weak self] in self?.finish(kept: $0) })
  }
}

// One share from the sheet's opening to its trip.
@MainActor @Observable
final class SharedBooking {
  private(set) var phase = SharePhase.reading(slow: false)
  // The trip it became; none until then, or when Trips has it but cannot draw it.
  private(set) var trip: TripCard?
  // The ticket as it was sent, until its trip takes its place.
  private(set) var picture: UIImage?
  // A Wallet pass says enough of itself to stand as its trip at once.
  private(set) var pass: PassPreview?
  // The codes found on the ticket, which never leave the iPhone; a tile names its own by its place.
  private(set) var codes: [TicketCodes.Found] = []

  private let providers: [NSItemProvider]
  private let content: [String]
  private var tickets: QueuedTickets?
  private var undone = false

  init(providers: [NSItemProvider], content: [String]) {
    self.providers = providers
    self.content = content
  }

  func image(_ code: String) -> UIImage? {
    Int(code).flatMap { codes.indices.contains($0) ? UIImage(data: codes[$0].png) : nil }
  }

  private var reading: Bool {
    if case .reading = phase { true } else { false }
  }

  func show() async {
    if let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier("com.apple.pkpass") }) {
      let read: PassPreview? = await within(3) { done in
        _ = provider.loadFileRepresentation(forTypeIdentifier: "com.apple.pkpass") { url, _ in
          done(url.flatMap { try? Data(contentsOf: $0, options: .mappedIfSafe) }.flatMap(PassPreview.init))
        }
      }
      if let read {
        codes = read.codes
        pass = read
        return
      }
    }
    picture = await SharedPicture.first(of: providers)
  }

  func read() async {
    do {
      let queued = try await SharedTicket.queue(providers, content: content)
      tickets = queued
      if undone { return await takeBack() }
      await land(queued)
    } catch is CancellationError {
      return
    } catch {
      phase = .failed(error.localizedDescription, again: false)
    }
  }

  func again() async {
    guard let tickets else { return }
    phase = .reading(slow: false)
    await land(tickets.resend())
  }

  private func land(_ queued: QueuedTickets) async {
    tickets = queued
    let waiting = Task {
      try await Task.sleep(for: .seconds(6))
      if reading { phase = .reading(slow: true) }
    }
    defer { waiting.cancel() }
    if pass == nil { codes = await queued.codes() }
    let answers = await queued.answers()
    guard reading, !undone else { return }
    let refused = answers.filter { !$0.accepted }
    if let first = refused.first {
      let cause = first.message.isEmpty ? "Trips could not be reached." : first.message
      phase = .failed(
        answers.count == 1 ? cause : "\(refused.count) of \(answers.count) tickets: \(cause)",
        // Only an answer that never came, or an outage, is worth asking again; the same ticket is refused the same way.
        again: refused.allSatisfy { $0.status == 0 || $0.status >= 500 })
      return
    }
    let card = await queued.card(codes.map(\.text))
    guard reading, !undone else { return }
    trip = card
    phase = .added(card?.lead.value ?? "Added to Trips", tone: card?.lead.tone)
  }

  func takeBack() async {
    undone = true
    phase = .undoing
    // Still being copied out of the app that shared it: `read` takes it back once it is.
    guard let tickets else { return }
    do {
      phase = .undone(kept: try await tickets.undo())
    } catch {
      phase = .failed(error.localizedDescription, again: false)
    }
  }

  // Whether a ticket is with Trips or on its way, so the app that shared hears of a success.
  var kept: Bool {
    switch phase {
    case .reading: tickets != nil
    case .added: true
    case .failed(_, let again): again
    case .undoing, .undone: false
    }
  }

  // Closing on a refusal already read here lets the ticket go, so Trips never tells it twice.
  func close() {
    if case .failed(_, again: false) = phase { tickets?.drop() }
  }
}

// The tickets of one share on their way, which Undo drops before their uploads take them, or asks Trips to take back
// once they may have arrived.
private struct QueuedTickets: @unchecked Sendable {
  let queue: ShareQueue
  let sent: [(body: URL, task: URLSessionUploadTask)]

  private static let foreground: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    return URLSession(configuration: configuration, delegate: ShareRedirectGuard(), delegateQueue: nil)
  }()

  func codes() async -> [TicketCodes.Found] {
    let bodies = sent.map(\.body)
    return await Task.detached(priority: .userInitiated) {
      bodies.flatMap { body -> [TicketCodes.Found] in
        guard let data = try? Data(contentsOf: body, options: .mappedIfSafe) else { return [] }
        struct Captioned: Decodable { let image: Data }
        switch body.pathExtension {
        case "pdf": return TicketCodes.read(data, pdf: true)
        case "jpg": return TicketCodes.read(data, pdf: false)
        case "captioned":
          return (try? JSONDecoder().decode(Captioned.self, from: data)).map { TicketCodes.read($0.image, pdf: false) } ?? []
        default: return []
        }
      }
    }.value
  }

  // Each upload's answer, as the background session's recorder writes it beside the body.
  func answers() async -> [ShareAnswer] {
    var answers: [ShareAnswer] = []
    for (body, _) in sent {
      while !Task.isCancelled {
        if let data = try? Data(contentsOf: ShareAnswer.file(for: body)),
          let answer = try? JSONDecoder().decode(ShareAnswer.self, from: data)
        {
          answers.append(answer)
          break
        }
        // Undone, or taken over by Trips opened beside the sheet.
        guard FileManager.default.fileExists(atPath: body.path) else { return answers }
        try? await Task.sleep(for: .milliseconds(200))
      }
    }
    return answers
  }

  // The first ticket's trip with the legs of every ticket sent along; one Trips cannot draw is only left out.
  func card(_ texts: [String]) async -> TripCard? {
    var card: TripCard?
    for (body, _) in sent {
      guard let request = try? queue.cardRequest(for: body, texts: texts),
        let (data, response) = try? await Self.foreground.data(for: request),
        (response as? HTTPURLResponse)?.statusCode == 200, let read = try? JSONDecoder().decode(TripCard.self, from: data)
      else { continue }
      let known = Set(card?.legs.map(\.id) ?? [])
      if card == nil { card = read } else { card?.legs += read.legs.filter { !known.contains($0.id) } }
    }
    return card
  }

  func resend() -> QueuedTickets {
    QueuedTickets(
      queue: queue,
      sent: sent.compactMap { body, task in
        if let data = try? Data(contentsOf: ShareAnswer.file(for: body)),
          let answer = try? JSONDecoder().decode(ShareAnswer.self, from: data), answer.accepted
        {
          return (body, task)
        }
        try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
        return SharedTicket.send(body, queue: queue).map { (body, $0) }
      })
  }

  func drop() {
    for (body, _) in sent {
      try? FileManager.default.removeItem(at: body)
      try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
    }
  }

  func undo() async throws -> String? {
    struct Undone: Decodable {
      let kept: Int
      let removed: Int
    }
    var kept = 0
    var removed = 0
    var stuck = 0
    // Every ticket is taken back before any failure is told, so one that fails never leaves the others uploading.
    for (body, task) in sent {
      let answer = ShareAnswer.file(for: body)
      let left = FileManager.default.fileExists(atPath: answer.path) || task.countOfBytesSent > 0
      try? FileManager.default.removeItem(at: body)
      task.cancel()
      try? FileManager.default.removeItem(at: answer)
      // Trips also stops a reading underway and refuses an upload that arrives later, so the request is sent even when
      // nothing seems to have left.
      do {
        let (data, response) = try await Self.foreground.data(for: queue.undoRequest(for: body))
        guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
          throw URLError(.badServerResponse)
        }
        let undone = try JSONDecoder().decode(Undone.self, from: data)
        kept += undone.kept
        removed += undone.removed
      } catch {
        // A ticket that never left the phone has nothing on the server to take back.
        if left { stuck += 1 }
      }
    }
    if stuck > 0 {
      throw SharedTicket.failure(
        sent.count == 1
          ? "Trips could not take it back. Delete it in Trips."
          : "Trips could not take back \(stuck) of \(sent.count) tickets. Delete \(stuck == 1 ? "it" : "them") in Trips.")
    }
    // Trips keeps no earlier copy of a trip a share changed, so those keep the change.
    guard kept > 0 else { return nil }
    let changed = kept == 1 ? "1 trip it changed keeps the change" : "\(kept) trips it changed keep the change"
    return removed == 0 ? changed : "\(changed) · \(removed == 1 ? "1 trip" : "\(removed) trips") removed"
  }
}

private enum SharedTicket {
  static func failure(_ text: String) -> NSError {
    NSError(domain: "Trips", code: 0, userInfo: [NSLocalizedDescriptionKey: text])
  }


  // Some senders attach a preview to the booking text. Keep the text when the preview is the only image.
  static func queue(_ providers: [NSItemProvider], content: [String]) async throws -> QueuedTickets {
    let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
    guard let app, let queue = try? ShareQueue(app: app) else { throw failure("This build of Trips can’t queue shares. Update Trips from TestFlight.") }
    let attachments = providers.filter {
      $0.hasItemConformingToTypeIdentifier("com.apple.pkpass")
        || $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
        || $0.hasItemConformingToTypeIdentifier(UTType.image.identifier)
    }
    // Every ticket is read before any is sent, so a share that fails here sends none.
    var bodies: [URL] = []
    do {
      if attachments.isEmpty {
        let text = try await text(from: providers, content: content)
        guard !text.isEmpty else { throw failure("Share booking text, a calendar event, an image, a PDF or a Wallet pass.") }
        guard text.utf16.count <= 60_000 else { throw failure("Share up to 60,000 characters.") }
        bodies.append(try queue.write(Data(text.utf8), kind: "txt"))
      }
      for provider in attachments {
        // A preview and the itinerary it accompanies are one import. A broken preview can still leave usable text.
        var caption = ""
        if attachments.count == 1, provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
          caption = (try? await text(from: providers, content: content)) ?? ""
        }
        let (data, kind) = try await read(provider, caption: caption)
        bodies.append(try queue.write(data, kind: kind))
      }
    } catch {
      for body in bodies { try? FileManager.default.removeItem(at: body) }
      throw error
    }
    return QueuedTickets(queue: queue, sent: bodies.compactMap { body in send(body, queue: queue).map { (body, $0) } })
  }

  // The task carries the body's name, so whichever process hears the answer records it beside the body.
  static func send(_ body: URL, queue: ShareQueue) -> URLSessionUploadTask? {
    guard let request = queue.request(for: body) else { return nil }
    let id = body.deletingPathExtension().lastPathComponent
    let session = URLSession(
      configuration: queue.background(id), delegate: ShareRecorder(folder: queue.folder), delegateQueue: nil)
    let task = session.uploadTask(with: request, fromFile: body)
    task.taskDescription = body.lastPathComponent
    task.resume()
    session.finishTasksAndInvalidate()
    return task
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

  // The file's size is checked before its bytes are read, and closing the sheet cancels the provider's copy.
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
