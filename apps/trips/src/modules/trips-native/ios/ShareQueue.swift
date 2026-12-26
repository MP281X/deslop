import Foundation
#if canImport(DeslopComponents)
  import DeslopComponents
#endif

// The bookings the share sheet queued in the App Group, each a body file named by its id; the app and the extension
// both read it, so a share sent from the sheet is answered and resent by the app.
struct ShareQueue: Sendable {
  // The server's limit for one ticket; a larger one is refused before it is queued.
  static let maxBytes = 4_000_000
  static let patience: TimeInterval = 240

  // Each body's kind by its file extension, as the server's /share route reads it.
  static let types = [
    "pdf": "application/pdf",
    "jpg": "image/jpeg",
    "captioned": "application/json",
    "pkpass": "application/vnd.apple.pkpass",
    "txt": "text/plain; charset=utf-8",
  ]

  let uploads: ShareUploads
  private let server: URL
  private let session: KeychainSession?

  init?(app: Bundle) throws {
    guard
      let address = app.object(forInfoDictionaryKey: "DeslopServer") as? String,
      let server = URL(string: address), server.host != nil
    else {
      throw CocoaError(.featureUnsupported)
    }
    // Extraction takes up to three and a half minutes, during which the server sends nothing, so the request waits four.
    guard let uploads = ShareUploads(app: app, folder: "shares", patience: Self.patience, answered: { body, data, response, error in
      let answer = ShareAnswer(data: data, response: response, error: error)
      try? answer.record(for: body)
      answer.tell(of: body)
    }) else { return nil }
    self.uploads = uploads
    self.server = server
    let saved = ["DeslopKeychainGroup", "DeslopSessionService", "DeslopSessionAccount"].compactMap { app.object(forInfoDictionaryKey: $0) as? String }
    session = saved.count == 3 ? KeychainSession(group: saved[0], service: saved[1], account: Data(saved[2].utf8)) : nil
  }

  var folder: URL { uploads.folder }

  // The tickets of one share, gathered outside the queue until all of them are in.
  func batch() throws -> URL {
    let batch = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString.lowercased()).batch")
    try FileManager.default.createDirectory(at: batch, withIntermediateDirectories: true)
    return batch
  }

  // `name` is the one the ticket's file came under.
  func copy(_ data: Data, kind: String, name: String? = nil, into batch: URL) throws {
    let body = batch.appendingPathComponent("\(UUID().uuidString.lowercased()).\(kind)")
    try data.write(to: body, options: .atomic)
    if let name = name.map({ Array($0.utf8) }) { setxattr(body.path, Self.named, name, name.count, 0, 0) }
  }

  // Kept on the body itself, so it moves and goes with it.
  private static let named = "xyz.mp281x.trips.name"

  static func file(of body: URL) -> String? {
    var name = [UInt8](repeating: 0, count: 1_024)
    let count = getxattr(body.path, named, &name, name.count, 0, 0)
    return count > 0 ? String(decoding: name.prefix(count), as: UTF8.self) : nil
  }

  // What tells one ticket from another: its file's name, or how its words begin.
  static func name(of body: URL) -> String {
    if let file = file(of: body) { return file }
    switch body.pathExtension {
    case "txt":
      let lines = (try? String(contentsOf: body, encoding: .utf8))?.split(whereSeparator: \.isNewline) ?? []
      // A calendar event begins with its format and names itself further down.
      let event = lines.first { $0.hasPrefix("SUMMARY") }?.split(separator: ":", maxSplits: 1).last
      return (event ?? lines.first).map { String($0.prefix(80)) } ?? "Text"
    case "pdf": return "PDF"
    case "pkpass": return "Wallet pass"
    default: return "Picture"
    }
  }

  // One move brings the whole share into the queue, so a sheet cut short leaves every ticket there or none.
  func add(_ batch: URL) throws -> [URL] {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let queued = folder.appendingPathComponent(batch.lastPathComponent)
    try FileManager.default.moveItem(at: batch, to: queued)
    return bodies(from: queued)
  }

  // Every ticket that waits, oldest first, with those of a sheet cut short taken apart; one still busy is left to it.
  func waiting(now: Date) throws -> [(body: URL, queued: Date)] {
    func dated() throws -> [(body: URL, queued: Date)] {
      try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]).map {
        ($0, (try? $0.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast)
      }
    }
    for batch in try dated() where batch.body.pathExtension == "batch" && now.timeIntervalSince(batch.queued) > Self.busy { _ = bodies(from: batch.body) }
    return try dated().filter { Self.types[$0.body.pathExtension] != nil }.sorted { $0.queued < $1.queued }
  }

  // How long a sheet has to put its tickets in the queue and hand each to iOS. One slower than this is sent a second time, which adds nothing.
  static let busy: TimeInterval = 2

  // Each ticket as a body of its own, dated now, since Trips gives one just queued the time to be sent.
  private func bodies(from batch: URL) -> [URL] {
    let copies = (try? FileManager.default.contentsOfDirectory(at: batch, includingPropertiesForKeys: nil)) ?? []
    let bodies = copies.compactMap { copy -> URL? in
      let body = folder.appendingPathComponent(copy.lastPathComponent)
      try? FileManager.default.setAttributes([.modificationDate: Date.now], ofItemAtPath: copy.path)
      return (try? FileManager.default.moveItem(at: copy, to: body)).map { body }
    }
    // Goes only once it is empty.
    rmdir(batch.path)
    return bodies
  }

  func request(for body: URL) -> URLRequest? {
    guard let type = Self.types[body.pathExtension] else { return nil }
    var request = URLRequest(url: server.appendingPathComponent("share"))
    request.httpMethod = "POST"
    request.timeoutInterval = Self.patience
    request.httpShouldHandleCookies = false
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    request.setValue(ShareUploads.id(body), forHTTPHeaderField: "Idempotency-Key")
    session?.sign(&request)
    return request
  }
}

// The server's answer to a body, recorded beside it by whichever process heard it. Only what the server said for a
// person is kept: its JSON or plain-text refusal, else why no answer arrived.
struct ShareAnswer: Codable {
  // A ride the booking became, as the server names it.
  struct Ride: Codable, Equatable, Identifiable {
    let id: String
    let mode: String
    let place: String
    let title: String
  }

  let message: String
  // The soonest first; none while it is not in Trips.
  var rides: [Ride] = []
  // 0 when no answer from the configured server arrived.
  let status: Int

  init(data: Data, response: URLResponse?, error: Error?) {
    let http = response as? HTTPURLResponse
    status = http?.statusCode ?? 0
    struct Refusal: Decodable { let message: String }
    struct Saved: Decodable { let rides: [Ride] }
    if let saved = try? JSONDecoder().decode(Saved.self, from: data) { rides = saved.rides }
    if let error {
      message = error.localizedDescription
    } else if http == nil {
      message = "The upload was redirected away from Trips."
    } else if let refusal = try? JSONDecoder().decode(Refusal.self, from: data) {
      message = refusal.message
    } else if http?.mimeType == "text/plain" {
      message = String(decoding: data.prefix(1_000), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    } else {
      message = ""
    }
  }

  static func file(for body: URL) -> URL {
    body.appendingPathExtension("answer")
  }

  // One try may get through where another fails, and that stands.
  func record(for body: URL) throws {
    guard accepted || !Self.landed(body) else { return }
    try JSONEncoder().encode(self).write(to: Self.file(for: body), options: .atomic)
    if accepted { ShareFailure.settled(ShareUploads.id(body)) }
  }

  static func landed(_ body: URL) -> Bool { read(for: body)?.accepted == true }

  static func read(for body: URL) -> ShareAnswer? {
    try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: file(for: body)))
  }

  var accepted: Bool { (200..<300).contains(status) }

  // Why it is not in Trips, in the alert and in Trips alike.
  var cause: String {
    // Without an answer the words are the phone's, not the server's; nor are a page's that a proxy or a sign-in put in the server's place.
    let said = status == 0 || message.isEmpty || message.contains("<") ? nil : message
    if status == 401 { return "Sign in to Trips first." }
    return said ?? (passing ? "Trips can’t be reached." : "Trips can’t read it.")
  }

  func tell(of body: URL) {
    if Self.landed(body) { return }
    // A booking's own words stay off the Lock Screen.
    let item = ShareQueue.file(of: body) ?? (body.pathExtension == "txt" ? "Text" : ShareQueue.name(of: body))
    let reason = passing ? "\(cause) It is sent again when you open Trips." : cause
    ShareFailure.tell(ShareUploads.id(body), title: "Not in Trips", cause: "\(item): \(reason)") {
      FileManager.default.fileExists(atPath: body.path) && !Self.landed(body)
    }
  }

  // Whether asking again may help: no answer of the server's, a session that ran out, a wait or an outage. A ticket Trips refused is refused again.
  var passing: Bool { !accepted && !ShareUploads.refused(status) }
}
