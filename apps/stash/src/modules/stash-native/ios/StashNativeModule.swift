import CryptoKit
import DeslopComponents
import ExpoModulesCore
import ExpoUI
import Foundation
import ImageIO
import Synchronization

public final class StashNativeModule: Module {
  private let pending = PendingShares()

  public func definition() -> ModuleDefinition {
    Name("StashNative")

    Function("readSession") {
      try StashServer(app: .main).secret()
    }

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
    let name = name(address)
    if let kept = try? Data(contentsOf: KeptPictures.file(name)) { return kept }
    guard address.hasPrefix("/api/"), let parts = URLComponents(string: address) else { throw URLError(.badURL) }
    try await Task.sleep(for: rest)
    try asksAgain.withLock {
      guard let at = $0 else { return }
      guard at < .now else { throw URLError(.userAuthenticationRequired) }
      $0 = .now + 9
    }
    let asked = KeptPictures.cleared
    var request = try StashServer(app: .main).request(String(parts.path.dropFirst()), method: "GET")
    request.url?.append(queryItems: parts.queryItems ?? [])
    let (data, response) = try await withTaskCancellationHandler { try await StashServer.foreground.data(for: request) } onCancel: { askNow() }
    let status = (response as? HTTPURLResponse)?.statusCode
    asksAgain.withLock { $0 = status == 401 || status == 403 ? .now + 9 : nil }
    if status == 401 || status == 403 { throw URLError(.userAuthenticationRequired) }
    if status == 502 || status == 503 || status == 504 { throw URLError(.cannotConnectToHost) }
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
    while !Task.isCancelled {
      do {
        let data = try await Self.data(address, rest: rest)
        let image = await Task.detached(priority: .userInitiated) {
          let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: longest] as CFDictionary
          return CGImageSourceCreateWithData(data as CFData, nil).flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, options) }.map { UIImage(cgImage: $0) }
        }.value
        if !Task.isCancelled { show(image) }
        return
      } catch {
        guard !Task.isCancelled else { return }
        show(nil)
        guard let error = error as? URLError, ![.badURL, .badServerResponse, .cancelled].contains(error.code) else { return }
        try? await Task.sleep(for: .seconds(1))
      }
    }
  }
}

private actor PendingShares {
  private var current: Task<[[String: String]], Error>?

  // A settle that overlaps one in flight, as a foreground during a timed resend, waits for its answer rather than
  // reporting an empty queue.
  func settle() async throws -> [[String: String]] {
    if let current { return try await current.value }
    let task = Task { try await self.scan() }
    current = task
    defer { current = nil }
    return try await task.value
  }

  // How long a share without an answer is left to its background upload. iOS can lose that upload when the extension
  // is killed, so past this it is sent again here; the server keys each save by its id, so a second send is harmless.
  private static let backgroundGrace: TimeInterval = 300

  // No answer yet means iOS may still be sending, and it is listed as sending. Accepted shares are let go; a final
  // refusal is listed with the server's reason until the person deletes it; any other failure is sent again, and is
  // listed as waiting while it still fails.
  private func scan() async throws -> [[String: String]] {
    let manager = FileManager.default
    guard let store = try ShareStore(app: .main), manager.fileExists(atPath: store.folder.path) else { return [] }
    let now = Date()
    let bodies = try manager.contentsOfDirectory(at: store.folder, includingPropertiesForKeys: [.contentModificationDateKey])
    let names = Set(bodies.map(\.lastPathComponent))
    var refused: [[String: String]] = []
    for body in bodies {
      guard let route = Self.route(for: body) else {
        // An answer whose body was already let go.
        let written = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now
        if body.pathExtension == "outcome", !names.contains(body.deletingPathExtension().lastPathComponent),
          now.timeIntervalSince(written) > Self.backgroundGrace
        {
          try? manager.removeItem(at: body)
        }
        continue
      }
      let recorded = try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: ShareAnswer.file(for: body)))
      let answer: ShareAnswer?
      if let recorded, recorded.accepted || recorded.final {
        answer = recorded
      } else {
        let queued = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now
        if recorded == nil, now.timeIntervalSince(queued) < Self.backgroundGrace {
          refused.append(Self.waiting(body, sending: true))
          continue
        }
        answer = try? await Self.send(body, route: route, store: store)
      }
      if answer?.accepted == true {
        Self.remove(body)
      } else {
        refused.append(Self.waiting(body, refusal: answer.flatMap { $0.final ? $0.refusal : nil }))
      }
    }
    // One the person deleted while another was being sent is not listed again.
    let left = Set(try manager.contentsOfDirectory(atPath: store.folder.path))
    return refused.filter { share in ["json", "jpg"].contains { left.contains("\(share["id"] ?? "").\($0)") } }
  }

  private static func send(_ body: URL, route: (path: String, type: String), store: ShareStore) async throws
    -> ShareAnswer
  {
    let (data, response) = try await StashServer.foreground.upload(
      for: store.request(route.path, type: route.type), fromFile: body)
    let answer = ShareAnswer(data: data, response: response)
    try? answer.record(for: body)
    return answer
  }

  // A share the person deleted is never sent again, whatever its answer so far; a file already gone is deleted.
  func discard(id: String) throws {
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    guard let store = try ShareStore(app: .main) else { return }
    defer { ShareFailure.settled(id) }
    for kind in ["json", "jpg"] {
      let body = store.folder.appendingPathComponent(id).appendingPathExtension(kind)
      try Self.delete(body)
      try Self.delete(ShareAnswer.file(for: body))
    }
  }

  private static func delete(_ file: URL) throws {
    do {
      try FileManager.default.removeItem(at: file)
    } catch CocoaError.fileNoSuchFile {}
  }

  private static func remove(_ body: URL) {
    try? FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
    ShareFailure.settled(body.deletingPathExtension().lastPathComponent)
  }

  private struct Queued: Decodable {
    let text: String
  }

  private static func waiting(_ body: URL, refusal: String? = nil, sending: Bool = false) -> [String: String] {
    let text =
      body.pathExtension == "json"
      ? ((try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text ?? "Shared text") : "Photo"
    let queued = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()
    var share = ["id": body.deletingPathExtension().lastPathComponent, "queuedAt": queued.ISO8601Format(), "text": text]
    if sending { share["sending"] = "true" }
    share["refusal"] = refusal
    return share
  }

  private static func route(for body: URL) -> (path: String, type: String)? {
    let id = body.deletingPathExtension().lastPathComponent
    guard UUID(uuidString: id) != nil else { return nil }
    switch body.pathExtension {
    case "json": return ("api/capture", "application/json")
    case "jpg": return ("api/files/\(id)", "image/jpeg")
    default: return nil
    }
  }
}
