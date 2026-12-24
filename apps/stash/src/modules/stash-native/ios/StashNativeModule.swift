import CryptoKit
import DeslopComponents
import ExpoModulesCore
import ExpoUI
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
      // An icon crosses as inline data, which every tile from its site shares.
      key.hasPrefix("/api/icons/")
        ? "data:image/png;base64,\(try await Thumbnails.icon(key: key).base64EncodedString())"
        : try await Thumbnails.file(key: key)
    }

    ExpoUIView(SavesView.self)
  }
}

// Says in Scope why a picture is missing.
private struct PictureRefused: LocalizedError {
  let status: Int
  var errorDescription: String? { "Stash answered the picture with status \(status)." }
}

// Stash's pictures need the session, which the shared picture view never sends, so a tile's picture is fetched here
// once, sized for the wall and kept in the caches, where iOS may clear it; the tile draws the file. The viewer asks
// for a larger rendition of the same picture, kept beside it, so a zoomed picture stays sharp.
enum Thumbnails {
  // What a tile draws, its longer side: Stash sends it at most 640 on the shorter one, sharp at 213 pt at 3x up to 3:2 and at 180 pt at 9:16.
  static let tile = 960
  // The viewer's rendition: a full screen at 3x, zoomed in.
  static let viewer = 2880
  private static let pictureKey = try! Regex(
    #"^/api/(?:icons/[a-z0-9.-]+\?v=[0-9a-f]{64}|notes/[0-9A-Fa-f-]{36}/pictures/[0-9]{1,4}\?v=(?:\.read-[a-zA-Z0-9]+|[0-9A-Fa-f-]{36}))$"#)

  private static var folder: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("thumbnails", isDirectory: true)
  }

  private static func digest(_ text: String) -> String {
    SHA256.hash(data: Data(text.utf8)).prefix(16).map { String(format: "%02x", $0) }.joined()
  }

  // What Stash answers for one of its own pictures, asked with the session.
  private static func fetched(_ components: URLComponents) async throws -> Data {
    var request = try StashServer(app: .main).request(String(components.path.dropFirst()), method: "GET")
    if let revision = components.queryItems { request.url?.append(queryItems: revision) }
    let (data, response) = try await StashServer.foreground.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard status == 200 else { throw PictureRefused(status: status) }
    return data
  }

  private static func named(_ key: String) throws -> URLComponents {
    guard let components = URLComponents(string: key), (try? key.wholeMatch(of: pictureKey)) != nil
    else { throw URLError(.badURL) }
    return components
  }

  // A site's icon: a few kilobytes that every note from there shares.
  static func icon(key: String) async throws -> Data {
    let components = try named(key)
    let file = folder.appendingPathComponent("\(digest(key)).png")
    let kept = try? Data(contentsOf: file)
    let png: Data
    if let kept { png = kept } else { png = try await fetched(components) }
    guard UIImage(data: png) != nil else { throw URLError(.cannotDecodeContentData) }
    if kept == nil {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try png.write(to: file, options: .atomic)
    }
    return png
  }

  private static func place(of key: String, pixels: Int) throws -> (picture: String, file: URL) {
    let picture = digest(try named(key).path)
    return (picture, folder.appendingPathComponent("\(picture)-\(digest(key))-\(pixels).jpg"))
  }

  // The rendition a tile drew, read at once so the viewer grows out of it.
  static func kept(_ key: String) -> UIImage? {
    (try? place(of: key, pixels: tile)).flatMap { UIImage(contentsOfFile: $0.file.path) }
  }

  // A picture decoded away from the screen's own thread.
  static func image(key: String, pixels: Int) async -> UIImage? {
    guard let file = try? await file(key: key, pixels: pixels), let url = URL(string: file) else { return nil }
    return await Task.detached(priority: .userInitiated) { UIImage(contentsOfFile: url.path)?.preparingForDisplay() }.value
  }

  static func file(key: String, pixels: Int = tile) async throws -> String {
    let components = try named(key)
    let manager = FileManager.default
    let (picture, file) = try place(of: key, pixels: pixels)
    if manager.fileExists(atPath: file.path), let cached = CGImageSourceCreateWithURL(file as CFURL, nil),
      CGImageSourceCopyPropertiesAtIndex(cached, 0, nil) != nil
    { return file.absoluteString }
    // A previous read can finish after this one. Only retire files that predate this request.
    let prior = (try? manager.contentsOfDirectory(atPath: folder.path)) ?? []
    // The wall asks for the small copy Stash keeps; the address stays the picture's own.
    var asked = components
    if pixels == tile { asked.queryItems = (asked.queryItems ?? []) + [URLQueryItem(name: "size", value: "wall")] }
    let data = try await fetched(asked)
    let jpeg = try await Task.detached(priority: .utility) { try Thumbnails.small(data, pixels: pixels) }.value
    try manager.createDirectory(at: folder, withIntermediateDirectories: true)
    try jpeg.write(to: file, options: .atomic)
    // A rendition of another size stays: the wall and the viewer keep one each.
    for old in prior
    where old.hasPrefix("\(picture)-") && old.hasSuffix("-\(pixels).jpg") && old != file.lastPathComponent {
      try? manager.removeItem(at: folder.appendingPathComponent(old))
    }
    return file.absoluteString
  }

  // ImageIO decodes the picture straight to its small size, upright, and writes it as a JPEG.
  private static func small(_ data: Data, pixels: Int) throws -> Data {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: pixels,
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
    let store = try ShareStore(app: .main)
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
