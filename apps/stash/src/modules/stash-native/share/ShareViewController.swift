import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    guard let context = extensionContext else { return }
    view.backgroundColor = .clear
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
  case saving
  case saved
  case queued
  case failed(String)
}

// Saved means the server accepted the note; queued means the background session will send it after the sheet closes.
private enum Outcome {
  case saved
  case queued
}

private enum Theme {
  static let app = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent())
  static let background = Color.black
  static let foreground = Color.white
  static let muted = Color(white: 0.63)
  static let tile = Color(white: 0.17)
  static let destructive = Color(uiColor: .systemRed)
  static let logo = UIImage(named: "ShareLogo", in: .main, compatibleWith: nil)
}

// The Stash mark on the neutral tile every logo sits on.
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
  @State private var phase = Phase.saving

  init(context: NSExtensionContext) {
    self.context = context
  }

  // iOS always presents the extension as a full-height sheet, ignoring overFullScreen and custom detents,
  // so the status fills the sheet's center, under the app's name as its own screens show it.
  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 10) {
        MarkTile(size: 28)
        Text("Stash").font(.headline).foregroundStyle(Theme.foreground)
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
      case .saved: .success
      case .failed: .error
      default: nil
      }
    }
    .task { await save() }
  }

  @ViewBuilder private var status: some View {
    switch phase {
    case .saving:
      VStack(spacing: 12) {
        ProgressView().controlSize(.large)
        Text("Saving…").font(.headline).foregroundStyle(Theme.foreground)
      }
      .transition(.opacity)
    case .saved:
      VStack(spacing: 12) {
        Image(systemName: "checkmark").font(.system(size: 36, weight: .semibold)).foregroundStyle(Theme.foreground)
          .frame(height: 44)
        Text("Saved").font(.headline).foregroundStyle(Theme.foreground)
      }
      .transition(.opacity)
    case .queued:
      VStack(spacing: 12) {
        ProgressView().controlSize(.large)
        Text("Sending…").font(.headline).foregroundStyle(Theme.foreground)
        Text("It shows up once the upload finishes.").font(.footnote).foregroundStyle(Theme.muted)
      }
      .transition(.opacity)
    case .failed(let message):
      ContentUnavailableView {
        Label("Not saved", systemImage: "exclamationmark.triangle").foregroundStyle(Theme.destructive)
      } description: {
        Text(message)
      } actions: {
        Button("Close") { context.completeRequest(returningItems: nil) }
          .buttonStyle(.bordered)
          .tint(Theme.foreground)
      }
      .transition(.opacity)
    }
  }

  private func save() async {
    do {
      let upload = try Upload()
      var providers = ShareProviders(context)
      let shared = try await SharedText.read(from: context, providers: &providers)
      try Task.checkCancellation()
      // A shared web page keeps its link even when it also offers an image.
      if !shared.hasLink, let outcome = try await SharedFile.send(from: &providers, with: upload) {
        await finish(outcome)
        return
      }
      if shared.text.isEmpty {
        if providers.timedOut { throw ProviderFailure.timedOut }
        phase = .failed("Share a link, text, a photo or a video.")
        return
      }
      // The server accepts at most 20,000 UTF-16 units, as JavaScript counts them.
      if shared.text.utf16.count > 20_000 {
        phase = .failed("A note holds at most 20,000 characters.")
        return
      }
      await finish(try await upload.text(shared.text, activity: shared.hasLink))
    } catch {
      phase = .failed(error.localizedDescription)
    }
  }

  private func finish(_ outcome: Outcome) async {
    switch outcome {
    case .saved:
      phase = .saved
      try? await Task.sleep(for: .milliseconds(700))
    case .queued:
      phase = .queued
      try? await Task.sleep(for: .milliseconds(1_400))
    }
    context.completeRequest(returningItems: nil)
  }
}

// A background session sends the body after the sheet closes, and it uploads only from a file in the App Group.
private struct Upload {
  let store: ShareStore

  init() throws {
    // The extension runs from the app's PlugIns/ folder, so the containing app's bundle is two levels up.
    guard let app = Theme.app else { throw CocoaError(.featureUnsupported) }
    store = try ShareStore(app: app)
    try FileManager.default.createDirectory(at: store.folder, withIntermediateDirectories: true)
  }

  func file(named name: String) -> URL {
    store.folder.appendingPathComponent(name)
  }

  private struct Capture: Encodable {
    struct Activity: Encodable {
      let bundle: String
      let token: String
    }

    let id: String
    let text: String
    let activity: Activity?
  }

  func text(_ text: String, activity: Bool) async throws -> Outcome {
    let id = UUID().uuidString.lowercased()
    let target: Capture.Activity?
    if activity, let bundle = Theme.app?.bundleIdentifier, let token = store.pushToStartToken {
      target = Capture.Activity(bundle: bundle, token: token)
    } else {
      target = nil
    }
    let payload = try JSONEncoder().encode(Capture(id: id, text: text, activity: target))
    return try await deliver(payload, named: "\(id).json", to: "api/capture", type: "application/json", id: id)
  }

  // Sent while the sheet is open, the note exists before the app opens. Offline, a timeout or a server error
  // queues it on the background session, and the server keys each save by its id, so a resend is not a duplicate.
  func deliver(_ payload: Data, named name: String, to path: String, type: String, id: String) async throws -> Outcome {
    if let answer = try? await sendNow(payload, to: path, type: type) {
      if (200..<300).contains(answer.status) { return .saved }
      if (400..<500).contains(answer.status) { throw rejection(answer.status, answer.message) }
    }
    try Task.checkCancellation()
    let body = file(named: name)
    try payload.write(to: body, options: .atomic)
    send(body, to: path, type: type, id: id)
    return .queued
  }

  // The server says why it refused a share it can never take, such as an empty text or an oversized file.
  private func rejection(_ status: Int, _ answer: String) -> NSError {
    let message: String
    switch status {
    case 401: message = "Open Stash and sign in, then share again."
    case 403: message = "This account cannot use Stash."
    case 413: message = answer.isEmpty ? "This is too large for Stash." : answer
    default: message = answer.isEmpty ? "Stash refused this share (HTTP \(status))." : answer
    }
    return NSError(domain: "Stash", code: status, userInfo: [NSLocalizedDescriptionKey: message])
  }

  private func sendNow(_ payload: Data, to path: String, type: String) async throws -> ShareAnswer {
    var request = store.request(path, type: type)
    request.timeoutInterval = 10
    let (body, response) = try await StashServer.foreground.upload(for: request, from: payload)
    return ShareAnswer(data: body, response: response)
  }

  // The task carries the body's name, so whichever process hears the answer records it beside the body.
  func send(_ body: URL, to path: String, type: String, id: String) {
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

private enum SharedFile {
  // The server takes at most 1 GiB; a larger video is refused before it is copied.
  static let maxVideoBytes = 1 << 30

  // A video goes as it is, because the server reads MP4 and QuickTime; a photo goes as a JPEG.
  static func send(from providers: inout ShareProviders, with upload: Upload) async throws -> Outcome? {
    let items = providers.items
    let id = UUID().uuidString.lowercased()
    if let provider = items.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.movie.identifier) }) {
      let mp4 = provider.hasItemConformingToTypeIdentifier(UTType.mpeg4Movie.identifier)
      let target = upload.file(named: "\(id).\(mp4 ? "mp4" : "mov")")
      // The system deletes the loaded file when the handler returns, so the size check and the copy happen inside it.
      let staged: URL = try await loaded(until: providers.deadline(for: provider), discard: removeStaged) { done in
        provider.loadFileRepresentation(forTypeIdentifier: mp4 ? UTType.mpeg4Movie.identifier : UTType.movie.identifier) {
          url, error in
          guard let url else { return done(nil, error) }
          let staging = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
          do {
            let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            if size > maxVideoBytes {
              return done(
                nil,
                NSError(
                  domain: "Stash", code: 413,
                  userInfo: [NSLocalizedDescriptionKey: "Stash takes videos up to 1 GB."]))
            }
            try FileManager.default.copyItem(at: url, to: staging)
            done(staging, nil)
          } catch {
            removeStaged(staging)
            done(nil, error)
          }
        }
      }
      defer { removeStaged(staged) }
      try Task.checkCancellation()
      try FileManager.default.moveItem(at: staged, to: target)
      // A video can take minutes to upload, longer than the sheet stays open.
      upload.send(target, to: "api/files/\(id)", type: mp4 ? "video/mp4" : "video/quicktime", id: id)
      return .queued
    }
    if let provider = items.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }) {
      guard let jpeg = try await jpeg(from: provider, until: providers.deadline(for: provider)) else {
        throw CocoaError(.fileReadCorruptFile)
      }
      try Task.checkCancellation()
      return try await upload.deliver(jpeg, named: "\(id).jpg", to: "api/files/\(id)", type: "image/jpeg", id: id)
    }
    return nil
  }

  private static func removeStaged(_ file: URL) {
    try? FileManager.default.removeItem(at: file)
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
