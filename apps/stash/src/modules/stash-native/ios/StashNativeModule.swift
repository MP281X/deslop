import ExpoModulesCore
import Foundation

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
          refused.append(Self.waiting(body))
          continue
        }
      }
      if answer.accepted || answer.final {
        Self.remove(body)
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

  // A share the person deleted is never sent again, whatever its answer so far.
  func discard(id: String) throws {
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    let store = try ShareStore(app: .main)
    for kind in ["json", "jpg"] {
      Self.remove(store.folder.appendingPathComponent(id).appendingPathExtension(kind))
    }
  }

  private static func remove(_ body: URL) {
    try? FileManager.default.removeItem(at: body)
    try? FileManager.default.removeItem(at: ShareAnswer.file(for: body))
  }

  private struct Queued: Decodable {
    let text: String
  }

  private static func waiting(_ body: URL) -> [String: String] {
    let text =
      body.pathExtension == "json"
      ? ((try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text ?? "Shared text") : "Photo"
    return ["id": body.deletingPathExtension().lastPathComponent, "text": text]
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
