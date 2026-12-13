import CryptoKit
import ExpoModulesCore
import Foundation
import ImageIO

public final class StashNativeModule: Module {
  private let pending = PendingShares()

  public func definition() -> ModuleDefinition {
    Name("StashNative")

    Function("readSession") {
      try StashServer(app: .main).secret()
    }

    Function("writeSession") { (secret: String?) in
      try StashServer(app: .main).writeSecret(secret)
    }

    AsyncFunction("settleShares") { [pending] in
      try await pending.settle()
    }

    AsyncFunction("discardShare") { [pending] (id: String) in
      try await pending.discard(id: id)
    }

    AsyncFunction("thumbnail") { (key: String) in
      try await Thumbnails.file(key: key)
    }
  }
}

// Stash's pictures need the session, which the shared picture view never sends, so a row's picture is fetched here
// once, drawn no larger than a row needs and kept in the caches, where iOS may clear it; the row draws the file.
private enum Thumbnails {
  // A 40 pt mark at 3x, so a filled square is sharp on every iPhone.
  private static let pixels = 120
  private static let path = try! Regex(
    #"^/api/(?:images/[0-9A-Fa-f-]{36}/(?:original|[0-9a-f]{64})|notes/[0-9A-Fa-f-]{36}/pictures/[0-9]{1,4})$"#)

  private static var folder: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("thumbnails", isDirectory: true)
  }

  private static func digest(_ text: String) -> String {
    SHA256.hash(data: Data(text.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
  }

  static func file(key: String) async throws -> String {
    guard let path = URLComponents(string: key)?.path, (try? path.wholeMatch(of: Self.path)) != nil
    else { throw URLError(.badURL) }
    let manager = FileManager.default
    let picture = digest(path)
    let file = folder.appendingPathComponent("\(picture)-\(digest(key)).jpg")
    if manager.fileExists(atPath: file.path) { return file.absoluteString }
    let request = try StashServer(app: .main).request(String(path.dropFirst()), method: "GET")
    let (data, response) = try await StashServer.foreground.data(for: request)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
    let jpeg = try await Task.detached(priority: .utility) { try Thumbnails.small(data) }.value
    try manager.createDirectory(at: folder, withIntermediateDirectories: true)
    // An older copy of the same picture, kept before the note was read again, is let go.
    for old in (try? manager.contentsOfDirectory(atPath: folder.path)) ?? []
    where old.hasPrefix("\(picture)-") && old != file.lastPathComponent {
      try? manager.removeItem(at: folder.appendingPathComponent(old))
    }
    try jpeg.write(to: file, options: .atomic)
    return file.absoluteString
  }

  // ImageIO decodes the picture straight to its small size, upright, and writes it as a JPEG.
  private static func small(_ data: Data) throws -> Data {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: pixels * 2,
    ]
    let output = NSMutableData()
    guard
      let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
      let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
      let destination = CGImageDestinationCreateWithData(output, "public.jpeg" as CFString, 1, nil)
    else { throw URLError(.cannotDecodeContentData) }
    CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    guard CGImageDestinationFinalize(destination) else { throw URLError(.cannotDecodeContentData) }
    return output as Data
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
    let store = try ShareStore(app: .main)
    let manager = FileManager.default
    guard manager.fileExists(atPath: store.folder.path) else { return [] }
    let now = Date()
    let bodies = try manager.contentsOfDirectory(at: store.folder, includingPropertiesForKeys: [.contentModificationDateKey])
    let names = Set(bodies.map(\.lastPathComponent))
    var refused: [[String: String]] = []
    for body in bodies {
      guard let route = Self.route(for: body) else {
        // A background upload that answers after its resend did records an answer for a body already let go.
        if body.pathExtension == "outcome", !names.contains(body.deletingPathExtension().lastPathComponent) {
          try? manager.removeItem(at: body)
        }
        continue
      }
      let recorded = try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: ShareAnswer.file(for: body)))
      let answer: ShareAnswer
      if let recorded, recorded.accepted || recorded.final {
        answer = recorded
      } else {
        let queued = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now
        if recorded == nil, now.timeIntervalSince(queued) < Self.backgroundGrace {
          refused.append(Self.waiting(body, sending: true))
          continue
        }
        do {
          answer = try await Self.send(body, route: route, store: store)
        } catch {
          refused.append(Self.waiting(body))
          continue
        }
      }
      if answer.accepted {
        Self.remove(body)
      } else if answer.final {
        refused.append(Self.waiting(body, refusal: answer.message))
      } else {
        refused.append(Self.waiting(body))
      }
    }
    return refused
  }

  private static func send(_ body: URL, route: (path: String, type: String), store: ShareStore) async throws
    -> ShareAnswer
  {
    let (data, response) = try await StashServer.foreground.upload(
      for: store.request(route.path, type: route.type), fromFile: body)
    let answer = ShareAnswer(data: data, response: response)
    if let encoded = try? JSONEncoder().encode(answer) {
      try? encoded.write(to: ShareAnswer.file(for: body), options: .atomic)
    }
    return answer
  }

  // A share the person deleted is never sent again, whatever its answer so far; a file already gone is deleted.
  func discard(id: String) throws {
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    let store = try ShareStore(app: .main)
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
  }

  private struct Queued: Decodable {
    let text: String
  }

  private static func waiting(_ body: URL, refusal: String? = nil, sending: Bool = false) -> [String: String] {
    let text =
      body.pathExtension == "json"
      ? ((try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text ?? "Shared text") : "Photo"
    var share = ["id": body.deletingPathExtension().lastPathComponent, "text": text]
    if sending { share["sending"] = "true" }
    if let refusal {
      let reason = refusal.trimmingCharacters(in: .whitespacesAndNewlines)
      share["refusal"] = reason.isEmpty ? "Stash refused it." : reason
    }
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
