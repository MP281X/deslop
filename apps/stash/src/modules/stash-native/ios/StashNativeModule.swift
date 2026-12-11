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

  // No answer means iOS may still be sending. Accepted shares are let go; a final refusal is listed with the server's
  // reason until the person deletes it; any other failure is sent again, and is listed as waiting while it still fails.
  private func scan() async throws -> [[String: String]] {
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

  private static func waiting(_ body: URL, refusal: String? = nil) -> [String: String] {
    let text =
      body.pathExtension == "json"
      ? ((try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)))?.text ?? "Shared text") : "Photo"
    var share = ["id": body.deletingPathExtension().lastPathComponent, "text": text]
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
