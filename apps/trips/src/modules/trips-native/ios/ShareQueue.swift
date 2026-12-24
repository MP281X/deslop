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

  init(app: Bundle) throws {
    guard
      let address = app.object(forInfoDictionaryKey: "DeslopServer") as? String,
      let server = URL(string: address), server.host != nil
    else {
      throw CocoaError(.featureUnsupported)
    }
    // Extraction takes up to three and a half minutes, during which the server sends nothing, so the request waits four.
    uploads = try ShareUploads(app: app, folder: "shares", patience: Self.patience) { body, data, response, error in
      let answer = ShareAnswer(data: data, response: response, error: error)
      try? answer.record(for: body)
      answer.tell(of: body)
    }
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

  func copy(_ data: Data, kind: String, into batch: URL) throws {
    try data.write(to: batch.appendingPathComponent("\(UUID().uuidString.lowercased()).\(kind)"), options: .atomic)
  }

  // One move brings the whole share into the queue, so a sheet cut short leaves every ticket there or none.
  func add(_ batch: URL) throws -> [URL] {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let queued = folder.appendingPathComponent(batch.lastPathComponent)
    try FileManager.default.moveItem(at: batch, to: queued)
    return bodies(from: queued)
  }

  // Takes apart the shares a sheet was cut short in, and names the ones it may still be busy with.
  func finish(before: Date) -> [String] {
    let queued = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])
    return (queued ?? []).filter { $0.pathExtension == "batch" }.compactMap { batch in
      let changed = (try? batch.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
      if changed >= before { return ShareUploads.id(batch) }
      _ = bodies(from: batch)
      return nil
    }
  }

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
// person is kept: its JSON or plain-text refusal, else why no answer arrived. Trips turns it into the cause it shows.
struct ShareAnswer: Codable {
  let message: String
  // 0 when no answer from the configured server arrived.
  let status: Int
  // The cancellations a taken share held that matched no reservation, so they changed nothing.
  let unmatched: Int?

  init(data: Data, response: URLResponse?, error: Error?) {
    let http = response as? HTTPURLResponse
    status = http?.statusCode ?? 0
    struct Refusal: Decodable { let message: String }
    struct Receipt: Decodable { let unmatchedCancellations: Int }
    unmatched = (try? JSONDecoder().decode(Receipt.self, from: data))?.unmatchedCancellations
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

  func record(for body: URL) throws {
    try JSONEncoder().encode(self).write(to: Self.file(for: body), options: .atomic)
  }

  static func read(for body: URL) -> ShareAnswer? {
    try? JSONDecoder().decode(ShareAnswer.self, from: Data(contentsOf: file(for: body)))
  }

  var accepted: Bool { (200..<300).contains(status) }

  // Tells of a booking that did not land. One that landed says nothing.
  func tell(of body: URL) {
    let id = ShareUploads.id(body)
    let waits: @Sendable () -> Bool = { FileManager.default.fileExists(atPath: body.path) }
    if accepted {
      guard let unmatched, unmatched > 0 else { return ShareFailure.settled(id) }
      ShareFailure.tell(id, title: "Cancellation not applied", cause: "No reservation in Trips matches it.", waits: waits)
    } else if passing {
      ShareFailure.tell(id, title: "Booking not added yet", cause: "Trips could not be reached. It is sent again when you open Trips.", waits: waits)
    } else {
      ShareFailure.tell(id, title: "Booking not added", cause: message.isEmpty || message.contains("<") ? "Trips could not read it." : message, waits: waits)
    }
  }

  // Whether asking again may help: no answer, a session that ran out, a wait or an outage. A ticket Trips refused is refused again.
  var passing: Bool { status == 0 || status >= 500 || [401, 403, 408, 429].contains(status) }
}
