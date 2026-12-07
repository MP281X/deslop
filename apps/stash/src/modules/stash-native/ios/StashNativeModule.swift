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

  // No answer means iOS may still be sending. Accepted shares and final refusals are let go; any other failure is sent
  // again, and is listed as waiting while it still fails.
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
        do {
          answer = try await Self.send(body, route: route, store: store)
        } catch {
          refused.append(Self.waiting(body, message: ShareAnswer.unreachable))
          continue
        }
      }
      if answer.accepted || answer.final {
        Self.remove(body)
      } else {
        refused.append(Self.waiting(body, message: answer.reason))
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

  private static func remove(_ body: URL) {
    try? FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
  }

  private struct Queued: Decodable {
    let text: String
  }

  private static func waiting(_ body: URL, message: String) -> [String: String] {
    let text =
      body.pathExtension == "json"
      ? ((try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text ?? "Shared text") : "Photo"
    return ["id": body.deletingPathExtension().lastPathComponent, "message": message, "text": text]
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
