import ImageIO
import PDFKit
import UIKit
import UniformTypeIdentifiers

// Tapping Stash queues the share in the App Group as a file the background session sends, and the card shows the post
// with Undo before it closes; Stash sends it again until the server takes or refuses it. A share that cannot be queued
// stays, to say why.
final class ShareViewController: ShareCardController {
  override func viewDidLoad() {
    super.viewDidLoad()
    guard let context = extensionContext else { return }
    let post = SharedPost(
      preview: preview(context), detail: { [unowned self] show in await self.detail(context, show) },
      queue: { [unowned self] in try await self.queue(context) })
    show(ShareSheet(post: post) { [weak self] in self?.finish(kept: $0) })
  }

  private func preview(_ context: NSExtensionContext) -> SharePreview {
    let items = context.inputItems.compactMap { $0 as? NSExtensionItem }
    let providers = items.flatMap { $0.attachments ?? [] }
    func text(_ shared: NSAttributedString?) -> String? {
      guard let text = shared?.string.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
      return text
    }
    let title = items.lazy.compactMap { text($0.attributedContentText) ?? text($0.attributedTitle) }.first
      ?? providers.lazy.compactMap(\.suggestedName).first
    let kind = SharedKind(providers)
    return SharePreview(title: title ?? kind.name, source: title == nil ? "" : kind.name, picture: nil, symbol: kind.symbol)
  }

  // The post itself: what the sharing app hands over, then what its site says of it.
  private func detail(_ context: NSExtensionContext, _ show: @MainActor (SharePreview) -> Void) async {
    var read = preview(context)
    let providers = context.inputItems.compactMap { ($0 as? NSExtensionItem)?.attachments }.flatMap { $0 }
    // Text that only its attachment holds.
    if read.source.isEmpty, let words = await SharedText.words(of: providers) {
      read.source = read.title
      read.title = words
      show(read)
    }
    let hasPicture = providers.contains {
      $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) || $0.hasItemConformingToTypeIdentifier(UTType.pdf.identifier)
    }
    let link: URL? = await link(of: providers, title: read.source.isEmpty ? nil : read.title)
    guard let link else {
      read.picture = await SharedPicture.first(of: providers)
      return show(read)
    }
    // An app such as TikTok shares its link as the text itself, which names nothing.
    let named = !read.source.isEmpty && !read.title.contains("://")
    if !named { read.title = SharedLink.words(link) }
    read.source = SharedLink.source(link)
    show(read)
    let post = await SharedLink.post(link)
    // The post's own words, over the page's title a browser shares it with.
    if let title = post.title, post.own || !named { read.title = title }
    // A short link names its site and author only once it is followed.
    read.source = SharedLink.source(post.address ?? link)
    show(read)
    if !hasPicture { read.picture = await SharedLink.picture(post.picture) }
    if read.picture == nil { read.picture = await SharedPicture.first(of: providers) }
    show(read)
  }

  private func link(of providers: [NSItemProvider], title: String?) async -> URL? {
    if let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) }),
      let url: URL = await within(3, { done in _ = provider.loadObject(ofClass: URL.self) { url, _ in done(url) } }), !url.isFileURL
    {
      return url
    }
    // Text that is a link, or ends in one, is read as that link, as Stash reads it.
    guard let title, let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
    let url = detector.firstMatch(in: title, range: NSRange(title.startIndex..., in: title))?.url
    return url?.scheme?.hasPrefix("http") == true ? url : nil
  }

  private func queue(_ context: NSExtensionContext) async throws -> ShareUndo {
    let upload = try Upload()
    var providers = ShareProviders(context)
    let shared = try await SharedText.read(from: context, providers: &providers)
    let id = UUID().uuidString.lowercased()
    // A shared web page keeps its link even when it also offers an image.
    if !shared.preferText, let jpeg = try await SharedPhoto.jpeg(from: &providers) {
      try Task.checkCancellation()
      let queued = try upload.queue(jpeg, named: "\(id).jpg", to: "api/files/\(id)", type: "image/jpeg", id: id)
      return { try await queued.undo() }
    }
    guard !shared.text.isEmpty else {
      if providers.timedOut { throw ProviderFailure.timedOut }
      throw NSError(
        domain: "Stash", code: 0,
        userInfo: [NSLocalizedDescriptionKey: "Share a link, text, a text or RTF file, a photo or a PDF."])
    }
    // The server keeps a capture of at most 20,000 UTF-16 units, as JavaScript counts a string.
    guard shared.text.utf16.count <= 20_000 else { throw TextTooLong() }
    // Undone meanwhile: nothing is queued. Nothing waits between this and the queue, so the two cannot cross.
    try Task.checkCancellation()
    let payload = try JSONEncoder().encode(Capture(id: id, text: shared.text))
    let queued = try upload.queue(payload, named: "\(id).json", to: "api/capture", type: "application/json", id: id)
    return { try await queued.undo() }
  }
}

// What the card names a share by before it is read, and where a link comes from.
private struct SharedKind {
  let name: String
  let symbol: String

  init(_ providers: [NSItemProvider]) {
    func has(_ type: UTType) -> Bool { providers.contains { $0.hasItemConformingToTypeIdentifier(type.identifier) } }
    let kind =
      if has(.url) && !has(.fileURL) { ("Link", "link") }
      else if has(.pdf) { ("PDF", "doc.richtext") }
      else if has(.image) { ("Photo", "photo") }
      else { ("Text", "text.alignleft") }
    name = kind.0
    symbol = kind.1
  }
}

// How a link reads on the card, as Stash's own note page says it.
private enum SharedLink {
  private static let sites = [
    "tiktok.com": "TikTok", "x.com": "X", "twitter.com": "X", "youtube.com": "YouTube", "youtu.be": "YouTube",
    "instagram.com": "Instagram", "threads.net": "Threads", "threads.com": "Threads", "reddit.com": "Reddit", "github.com": "GitHub",
  ]

  // `mira on X` where the address names who posted it, else its site.
  static func source(_ url: URL) -> String {
    let host = host(url)
    guard let site = sites[host] else { return host }
    let path = url.pathComponents.filter { $0 != "/" }
    let author =
      path.first { $0.hasPrefix("@") && $0.count > 1 }?.dropFirst()
      ?? (site == "X" && path.count > 2 && path[1] == "status" && path[0] != "i" ? path[0][...] : nil)
    return author.map { "\($0) on \(site)" } ?? site
  }

  // The address without what says nothing, while its title is still on its way.
  static func words(_ url: URL) -> String {
    let path = url.path()
    return host(url) + (path == "/" ? "" : path)
  }

  // What a link's page says of itself. `own` marks the post's own words, not a page's title.
  struct Post {
    var title: String?
    var picture: URL?
    var own = false
    var address: URL?
  }

  // The title and the picture a page names in its head, read no further than that. Every site that lets its links be previewed in a chat answers this at once, X and TikTok too, which show a browser without an account only their sign-in page.
  static func post(_ link: URL) async -> Post {
    if sites[host(link)] == "YouTube" { return await video(link) }
    var request = URLRequest(url: link)
    request.setValue("Mozilla/5.0 (compatible; Stash) facebookexternalhit/1.1 Facebot Twitterbot/1.0", forHTTPHeaderField: "User-Agent")
    guard let (bytes, response) = try? await session.bytes(for: request), response.mimeType == "text/html" else { return Post() }
    var head = Data()
    do {
      for try await byte in bytes {
        head.append(byte)
        if byte == UInt8(ascii: ">"), head.suffix(7) == Data("</head>".utf8) || head.count > 600_000 { break }
      }
    } catch { return Post(address: response.url) }
    let html = String(decoding: head, as: UTF8.self)
    let tags = html.matches(of: #/<meta\s[^>]*>/#.ignoresCase()).map(\.output)
    func named(_ name: String) -> String? {
      tags.first { $0.contains("\"\(name)\"") || $0.contains("'\(name)'") }?
        .firstMatch(of: #/content\s*=\s*(?:"([^"]*)"|'([^']*)')/#.ignoresCase())
        .flatMap { $0.output.1 ?? $0.output.2 }.map(plain).flatMap { $0.isEmpty ? nil : $0 }
    }
    let address = response.url ?? link
    let title = named("og:title") ?? html.firstMatch(of: #/<title[^>]*>([^<]+)</#.ignoresCase()).map { plain($0.output.1) }
    var post = Post(
      title: title, picture: named("og:image").flatMap { URL(string: $0, relativeTo: address)?.absoluteURL }, address: address)
    switch sites[host(address)] {
    case "X":
      // The first line of what it says, without the link that ends it. A post without a picture names its author's instead.
      let words = named("og:description")?.replacing(#/\s*https:\/\/t\.co\/\S+\s*$/#, with: "")
      post.title = words?.split(whereSeparator: \.isNewline).first.map(String.init) ?? post.title
      post.own = words != nil
      if post.picture?.path().contains("/profile_images/") == true { post.picture = nil }
    case "TikTok":
      // `Watch the full video now! TikTok · Alex` names only who made it.
      post.title = title?.split(separator: " · ").last.map(String.init)
      post.own = true
    default: break
    }
    return post
  }

  // YouTube names a video only in its public answer about a link.
  private static func video(_ link: URL) async -> Post {
    struct Answer: Decodable { let title: String, thumbnail_url: String? }
    var feed = URLComponents(string: "https://www.youtube.com/oembed")
    feed?.queryItems = [URLQueryItem(name: "format", value: "json"), URLQueryItem(name: "url", value: link.absoluteString)]
    guard let url = feed?.url, let (data, _) = try? await session.data(from: url),
      let answer = try? JSONDecoder().decode(Answer.self, from: data)
    else { return Post() }
    return Post(title: answer.title, picture: answer.thumbnail_url.flatMap(URL.init), own: true, address: link)
  }

  private static func plain(_ text: Substring) -> String {
    [("&quot;", "\""), ("&#39;", "'"), ("&#x27;", "'"), ("&apos;", "'"), ("&lt;", "<"), ("&gt;", ">"), ("&nbsp;", " "), ("&amp;", "&")]
      .reduce(String(text)) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForResource = 5
    return URLSession(configuration: configuration)
  }()

  static func picture(_ url: URL?) async -> UIImage? {
    guard let url, url.scheme == "https", let (data, _) = try? await session.data(from: url), data.count < 12_000_000
    else { return nil }
    let picture = await SharedPicture.first(of: [NSItemProvider(item: data as NSData, typeIdentifier: UTType.image.identifier)])
    // An icon in the picture's place says nothing at the card's width.
    return picture.flatMap { $0.size.width * $0.scale >= 300 ? $0 : nil }
  }

  private static func host(_ url: URL) -> String {
    guard var host = url.host()?.lowercased() else { return url.absoluteString }
    for prefix in ["www.", "m.", "mobile.", "vm.", "vt."] where host.hasPrefix(prefix) { host.removeFirst(prefix.count) }
    return host
  }
}

// Why Undo could not take the share back.
private struct UndoFailed: LocalizedError {
  var errorDescription: String? { "Stash could not take it back. Delete it in Stash." }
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
    guard let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()),
      let store = try? ShareStore(app: app)
    else {
      throw NSError(
        domain: "Stash", code: 0,
        userInfo: [NSLocalizedDescriptionKey: "This build of Stash can’t queue shares. Update Stash from TestFlight."])
    }
    self.store = store
    try FileManager.default.createDirectory(at: store.folder, withIntermediateDirectories: true)
  }

  // The task carries the body's name, so whichever process hears the answer records it beside the body; the server
  // keys each save by its id, so a resend is not a duplicate.
  func queue(_ payload: Data, named name: String, to path: String, type: String, id: String) throws -> QueuedUpload {
    let body = store.folder.appendingPathComponent(name)
    try payload.write(to: body, options: .atomic)
    let configuration = store.backgroundConfiguration("\(store.group).share.\(id)")
    let session = URLSession(
      configuration: configuration, delegate: ShareUploadRecorder(folder: store.folder), delegateQueue: nil)
    let task = session.uploadTask(with: store.request(path, type: type), fromFile: body)
    task.taskDescription = body.lastPathComponent
    task.resume()
    session.finishTasksAndInvalidate()
    return QueuedUpload(store: store, id: id, body: body, task: task)
  }
}

// A share on its way, which Undo drops before the upload takes it, or asks Stash to take back once it may have arrived.
private struct QueuedUpload: @unchecked Sendable {
  let store: ShareStore
  let id: String
  let body: URL
  let task: URLSessionUploadTask

  func undo() async throws {
    let manager = FileManager.default
    let outcome = ShareAnswer.file(for: body)
    // None once the app has sent it and let it go.
    let payload = try? Data(contentsOf: body)
    try? manager.removeItem(at: body)
    // Its file would be sent again, so it is not taken back while that stands.
    if manager.fileExists(atPath: body.path) { throw UndoFailed() }
    task.cancel()
    // How much was sent is known only once the upload has ended.
    for _ in 0..<40 where task.state != .completed { try? await Task.sleep(for: .milliseconds(50)) }
    let answer = try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: outcome))
    try? manager.removeItem(at: outcome)
    let refused = answer?.final == true
    let arrived = payload == nil || answer?.accepted == true || (!refused && task.countOfBytesSent > 0)
    // Stash also refuses the upload if it arrives later, so the request is sent even when nothing seems to have left.
    do {
      let (_, response) = try await StashServer.foreground.data(for: store.undoRequest(id))
      guard let status = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(status) else {
        throw UndoFailed()
      }
    } catch {
      // A share that never left the phone has nothing on the server to take back.
      guard arrived else { return }
      // Whether Stash has it is not known, so it is sent again: what the card says is then true.
      if let payload {
        try? JSONEncoder().encode(ShareAnswer(data: Data(), response: nil)).write(to: outcome, options: .atomic)
        try? payload.write(to: body, options: .atomic)
      }
      throw UndoFailed()
    }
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
      if let type = plainType(of: provider) {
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

  // What the card names plain text by when only its attachment holds it.
  static func words(of providers: [NSItemProvider]) async -> String? {
    guard let provider = providers.first, let type = plainType(of: provider),
      let text = try? await registeredText(type, from: provider, until: .now() + 3)
    else { return nil }
    let words = text.prefix(400).trimmingCharacters(in: .whitespacesAndNewlines)
    return words.isEmpty ? nil : words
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
