import Darwin
import ExpoModulesCore
import Foundation
import UIKit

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

    AsyncFunction("retryShare") { [pending] (id: String) in
      try await pending.retry(id)
    }

    AsyncFunction("image") { (path: String) in
      let image = try await StashPhotos.image(at: path)
      return ["data": image.data, "type": image.type]
    }

    AsyncFunction("saveImage") { (id: String, data: String) in
      try await StashPhotos.save(id: id, encoded: data)
    }

    AsyncFunction("clipboardMetadata") { (classify: Bool, answered: String?) async throws -> [String: Any] in
      try await Task { @MainActor in
        var boot = timeval()
        var size = MemoryLayout<timeval>.size
        var mib = [CTL_KERN, KERN_BOOTTIME]
        guard sysctl(&mib, 2, &boot, &size, nil, 0) == 0 else { throw CocoaError(.fileReadUnknown) }

        let board = UIPasteboard.general
        let key = "stash.clipboard.answered"
        let defaults = UserDefaults.standard
        if let answered { defaults.set(answered, forKey: key) }
        let count = board.changeCount
        let id = "\(boot.tv_sec).\(boot.tv_usec):\(count)"
        let seen = defaults.string(forKey: key) == id
        var reply: [String: Any] = ["id": id, "answered": seen]
        if classify && !seen {
          if board.hasImages {
            reply["kind"] = "image"
          } else if board.hasURLs {
            reply["kind"] = "link"
          } else if board.hasStrings {
            let link: Bool = try await withCheckedThrowingContinuation { continuation in
              board.detectPatterns(for: [\.probableWebURL]) { result in
                continuation.resume(with: result.map { $0.contains(\.probableWebURL) })
              }
            }
            if board.changeCount == count, link { reply["kind"] = "link" }
          }
        }
        return reply
      }.value
    }

    AsyncFunction("paste") { () async throws -> [String: String] in
      try await MainActor.run {
        let board = UIPasteboard.general
        if board.hasImages, let image = board.image {
          guard let jpeg = image.jpegData(compressionQuality: 0.85) else {
            throw CocoaError(.fileReadCorruptFile)
          }
          guard jpeg.count <= StashPhotos.maxBytes else {
            throw NSError(domain: "Stash", code: 413,
              userInfo: [NSLocalizedDescriptionKey: "Stash takes pasted images up to 20 MB."])
          }
          return ["image": jpeg.base64EncodedString()]
        }
        return ["text": board.url?.absoluteString ?? board.string ?? ""]
      }
    }
  }
}

private enum StashPhotos {
  static let maxBytes = 20_000_000
  private static let types: Set<String> = ["image/gif", "image/jpeg", "image/png", "image/webp"]
  static func image(at path: String) async throws -> (data: String, type: String) {
    guard let route = imageRoute(path) else { throw URLError(.badURL) }
    let request = try StashServer(app: .main).request(route, method: "GET")
    let (data, response) = try await StashServer.foreground.data(for: request)
    let answer = try successful(data, response: response)
    guard let type = answer.mimeType?.lowercased(), types.contains(type) else {
      throw URLError(.cannotDecodeContentData)
    }
    return (data.base64EncodedString(), type)
  }

  static func save(id: String, encoded: String) async throws -> Bool {
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    guard encoded.utf8.count <= ((maxBytes + 2) / 3) * 4 else {
      throw refusal("Stash takes pasted images up to 20 MB.", status: 413)
    }
    guard let bytes = Data(base64Encoded: encoded), bytes.starts(with: [0xff, 0xd8, 0xff]) else {
      throw refusal("Paste a JPEG image.", status: 422)
    }
    guard bytes.count <= maxBytes else {
      throw refusal("Stash takes pasted images up to 20 MB.", status: 413)
    }
    let request = try StashServer(app: .main).request("api/files/\(id)", method: "POST", type: "image/jpeg")
    let (data, response) = try await StashServer.foreground.upload(for: request, from: bytes)
    return try successful(data, response: response).statusCode == 201
  }

  // Rebuild the wire path from validated pieces; the web view cannot supply an origin, query or a different route.
  private static func imageRoute(_ path: String) -> String? {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 5 || parts.count == 6, parts[0].isEmpty, parts[1] == "api",
      UUID(uuidString: String(parts[3])) != nil
    else { return nil }
    if parts.count == 5, parts[2] == "images", parts[4] == "original" || isRevision(parts[4]) {
      return "api/images/\(parts[3])/\(parts[4])"
    }
    if parts.count == 6, parts[2] == "notes", parts[4] == "pictures", let index = Int(parts[5]), index >= 0 {
      return "api/notes/\(parts[3])/pictures/\(index)"
    }
    return nil
  }

  private static func isRevision(_ value: Substring) -> Bool {
    value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
  }

  private static func successful(_ data: Data, response: URLResponse) throws -> HTTPURLResponse {
    guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    guard (200..<300).contains(response.statusCode) else {
      let message = String(decoding: data.prefix(1_000), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      throw refusal(message.isEmpty ? "Stash refused the image (HTTP \(response.statusCode))." : message,
        status: response.statusCode)
    }
    return response
  }

  private static func refusal(_ message: String, status: Int) -> NSError {
    NSError(domain: "Stash", code: status, userInfo: [NSLocalizedDescriptionKey: message])
  }
}

private actor PendingShares {
  private var settling = false

  // No answer means iOS may still be sending. Accepted shares are let go; refused ones stay, with why, for Retry.
  func settle() async throws -> [[String: String]] {
    guard !settling else { return [] }
    settling = true
    defer { settling = false }

    let store = try ShareStore(app: .main)
    let manager = FileManager.default
    guard manager.fileExists(atPath: store.folder.path) else { return [] }
    let now = Date()
    let bodies = try manager.contentsOfDirectory(at: store.folder, includingPropertiesForKeys: [.contentModificationDateKey])
    var refused: [[String: String]] = []
    for body in bodies {
      guard let route = Self.route(for: body) else { continue }
      let recorded = try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: ShareAnswer.file(for: body)))
      let answer: ShareAnswer
      if let recorded, recorded.accepted || recorded.final {
        answer = recorded
      } else {
        let queued = (try? body.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? now
        if recorded == nil, now.timeIntervalSince(queued) < 86_400 { continue }
        guard let sent = try? await Self.send(body, route: route, store: store) else { continue }
        answer = sent
      }
      if answer.accepted {
        Self.remove(body)
      } else if answer.final {
        refused.append(Self.refusal(body, answer))
      }
    }
    return refused
  }

  // Sends a refused share again; a second refusal keeps it and says why.
  func retry(_ id: String) async throws {
    let store = try ShareStore(app: .main)
    guard UUID(uuidString: id) != nil,
      let body = ["json", "jpg"].map({ store.folder.appendingPathComponent("\(id).\($0)") })
        .first(where: { FileManager.default.fileExists(atPath: $0.path) }),
      let route = Self.route(for: body)
    else { return }
    let answer = try await Self.send(body, route: route, store: store)
    if answer.accepted {
      Self.remove(body)
      return
    }
    let message = answer.message.trimmingCharacters(in: .whitespacesAndNewlines)
    throw NSError(domain: "Stash", code: answer.status, userInfo: [
      NSLocalizedDescriptionKey: message.isEmpty ? "Stash refused the share (HTTP \(answer.status))." : message
    ])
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

  private static func remove(_ body: URL) {
    try? FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
  }

  private struct Queued: Decodable {
    let text: String
  }

  private static func refusal(_ body: URL, _ answer: ShareAnswer) -> [String: String] {
    let message = answer.message.trimmingCharacters(in: .whitespacesAndNewlines)
    let text =
      body.pathExtension == "json"
      ? ((try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text ?? "Shared text") : "Photo"
    return [
      "id": body.deletingPathExtension().lastPathComponent,
      "message": message.isEmpty ? "Stash refused the share (HTTP \(answer.status))." : message,
      "text": text,
    ]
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
