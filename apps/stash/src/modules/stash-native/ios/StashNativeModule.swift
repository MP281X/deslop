import CryptoKit
internal import DeslopComponents
internal import ExpoModulesCore
internal import ExpoUI
import Foundation
import ImageIO
import Synchronization

// Expo’s Module superclass is not Sendable. What changes here does so as JavaScript starts and stops listening, one after the other.
final class StashNativeModule: Module, @unchecked Sendable {
  private let pending = PendingShares()
  private var watched: (any DispatchSourceFileSystemObject)?

  func definition() -> ModuleDefinition {
    Name("StashNative")

    Function("readSession") { try StashServer(app: .main).secret() }

    Function("writeSession") { (secret: String?) in
      try StashServer(app: .main).writeSecret(secret)
      Thumbnails.asksAgain.withLock { $0 = nil }
      // Again, for a picture asked for between the first clearing and this: from here on Stash sends none.
      if secret == nil { try? KeptPictures.clear() }
    }

    OnAppBecomesActive { Thumbnails.askNow() }

    AsyncFunction("settleShares") { [pending] in
      ShareFailure.ask()
      return try await pending.settle()
    }

    AsyncFunction("discardShare") { [pending] (id: String) in
      try await pending.discard(id: id)
    }

    // The queue changed: a share came, was answered or went.
    Events("shares")
    OnStartObserving("shares") { [weak self] in
      self?.watched = try? ShareStore(app: .main)?.uploads.watch { [weak self] in self?.sendEvent("shares") }
    }
    OnStopObserving("shares") { [weak self] in self?.watched?.cancel() }

    ExpoUIView(SavesView.self)
    ExpoUIView(NotePartView.self)
    ExpoUIView(NotePictureView.self)
  }
}

// Stash's pictures need the session, which the shared picture view never sends, so they are fetched here once and kept as Stash sent them in the caches, where iOS may clear them. An address names its content, so a kept one never changes; what stands in until Stash has made the small one is not kept.
enum Thumbnails {
  // The viewer's longer side: a full screen at 3x, zoomed in.
  private static let viewer = 2880
  // Once Stash lets this iPhone in no more, as outside the tailnet, one picture at a time asks whether it does again.
  static let asksAgain = Synchronization.Mutex<Date?>(nil)

  static func askNow() { asksAgain.withLock { if $0 != nil { $0 = .now } } }

  private static func name(_ address: String) -> String {
    SHA256.hash(data: Data(address.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  // `rest` is how long one not kept yet waits, so that one a scroll only passes is never fetched.
  static func data(_ address: String, rest: Duration = .zero) async throws -> Data {
    let asked = KeptPictures.cleared
    let name = name(address)
    if let kept = try? Data(contentsOf: KeptPictures.file(name)) { return kept }
    guard address.hasPrefix("/api/"), let parts = URLComponents(string: address) else { throw URLError(.badURL) }
    try await Task.sleep(for: rest)
    try asksAgain.withLock {
      guard let at = $0 else { return }
      guard at < .now else { throw URLError(.userAuthenticationRequired) }
      $0 = .now + 9
    }
    guard asked == KeptPictures.cleared else { throw CancellationError() }
    var request = try StashServer(app: .main).request(String(parts.path.dropFirst()), method: "GET")
    request.url?.append(queryItems: parts.queryItems ?? [])
    let (data, response) = try await withTaskCancellationHandler { try await StashServer.foreground.data(for: request) } onCancel: { askNow() }
    let status = (response as? HTTPURLResponse)?.statusCode
    asksAgain.withLock { $0 = status == 401 || status == 403 ? .now + 9 : nil }
    if status == 401 || status == 403 { throw URLError(.userAuthenticationRequired) }
    if let status, (500...599).contains(status) { throw URLError(.cannotConnectToHost) }
    guard let answer = response as? HTTPURLResponse, status == 200, UIImage(data: data) != nil else { throw URLError(.badServerResponse) }
    guard answer.value(forHTTPHeaderField: "cache-control")?.contains("immutable") == true else { return data }
    KeptPictures.keep(data, as: name, asked: asked)
    return data
  }

  // The small one a tile drew, read at once so the viewer grows out of it.
  static func kept(_ key: String) -> UIImage? {
    UIImage(contentsOfFile: KeptPictures.file(name("\(key)&size=wall")).path)
  }

  // A picture for the viewer, decoded away from the screen's own thread.
  @MainActor static func image(_ address: String, longest: Int = viewer, rest: Duration = .zero, show: (UIImage?) -> Void) async {
    // Keep the fallback while a restart breaks the connection. Stop on a missing or unreadable file.
    let asked = KeptPictures.cleared
    let data = await PictureLoad.data(address, fetch: { try await Self.data(address, rest: rest) }) { error in
      show(nil)
      guard let error = error as? URLError else { return false }
      return ![.badURL, .badServerResponse, .cancelled].contains(error.code)
    }
    guard let data else { return }
    let image = await Task.detached(priority: .userInitiated) {
      CGImageSourceCreateWithData(data as CFData, nil)?.thumbnail(CGFloat(longest), decode: true).map { UIImage(cgImage: $0) }
    }.value
    if !Task.isCancelled, asked == KeptPictures.cleared { show(image) }
  }
}

private actor PendingShares {
  // Those being sent again now, each on its own, so one that hangs delays no other.
  private var sending: [String: Task<Void, Never>] = [:]

  // How long a share without an answer is left to its background upload. iOS can lose that upload when the extension
  // is killed, so past this it is sent again here; the server keys each save by its id, so a second send is harmless.
  private static let backgroundGrace: TimeInterval = 300

  // What waits, at once. No answer yet means iOS may still be sending, and it is listed as sending. Accepted shares are
  // let go; a final refusal is listed with the server's reason until the person deletes it; any other is listed as
  // waiting and sent again, the oldest first.
  func settle() throws -> [[String: String]] {
    let manager = FileManager.default
    guard let store = try ShareStore(app: .main), manager.fileExists(atPath: store.folder.path) else { return [] }
    let now = Date()
    let files = try manager.contentsOfDirectory(at: store.folder, includingPropertiesForKeys: [.contentModificationDateKey])
      .map { (file: $0, written: (try? $0.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now) }
      .sorted { $0.written < $1.written }
    let names = Set(files.map(\.file.lastPathComponent))
    var shares: [[String: String]] = []
    for (body, queued) in files {
      let isLate = now.timeIntervalSince(queued) > Self.backgroundGrace
      guard let request = store.request(for: body) else {
        // An answer whose body was already let go.
        if body.pathExtension == "outcome", !names.contains(body.deletingPathExtension().lastPathComponent), isLate {
          try? manager.removeItem(at: body)
        }
        continue
      }
      let answer = try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: ShareAnswer.file(for: body)))
      if answer?.accepted == true {
        try? store.uploads.drop(body, answer: ShareAnswer.file(for: body))
        continue
      }
      let id = ShareUploads.id(body)
      let text = body.pathExtension == "json" ? ShareStore.text(body) ?? "Shared text" : "Photo"
      var share = ["id": id, "queuedAt": queued.ISO8601Format(), "text": text]
      if let answer, answer.final {
        share["refusal"] = answer.refusal
      } else if answer == nil, !isLate {
        share["sending"] = "true"
      } else if sending[id] == nil {
        sending[id] = Task { await send(body, request: request(), uploads: store.uploads) }
      }
      shares.append(share)
    }
    return shares
  }

  // Only an answer that settles it changes the queue. Any other leaves the share as it was, for the next look.
  private func send(_ body: URL, request: URLRequest, uploads: ShareUploads) async {
    defer { sending[ShareUploads.id(body)] = nil }
    guard let (data, response) = try? await StashServer.foreground.upload(for: request, fromFile: body) else { return }
    let answer = ShareAnswer(data: data, response: response)
    if answer.accepted {
      try? uploads.drop(body, answer: ShareAnswer.file(for: body))
    } else if answer.final {
      try? answer.record(for: body)
    }
  }

  // A share the person deleted is never sent again, whatever its answer so far; a file already gone is deleted.
  func discard(id: String) throws {
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    guard let store = try ShareStore(app: .main) else { return }
    sending[id]?.cancel()
    for kind in ["json", "jpg"] {
      let body = store.folder.appendingPathComponent(id).appendingPathExtension(kind)
      if FileManager.default.fileExists(atPath: body.path) { try store.uploads.drop(body, answer: ShareAnswer.file(for: body)) }
    }
  }
}
