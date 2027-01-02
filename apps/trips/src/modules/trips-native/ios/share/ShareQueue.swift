import Foundation
#if canImport(DeslopShare)
  internal import DeslopComponents
  internal import DeslopShare
#endif

// The bookings the share sheet queued in the App Group, each a body file named by its id and tagged with the Gateway-confirmed account that made it;
// the app and the extension both read it, so a share sent from the sheet is answered and resent by the app.
struct ShareQueue: Sendable {
  // The server's limit for one ticket; a larger one is refused before it is queued.
  static let maxBytes = 4_000_000
  static let patience: TimeInterval = 240
  // How long a sheet has to put its tickets in the queue and hand each to iOS.
  static let busy: TimeInterval = 2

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

  init?(app: Bundle) throws {
    guard
      let address = app.object(forInfoDictionaryKey: "DeslopServer") as? String,
      let server = URL(string: address), server.host != nil
    else {
      throw CocoaError(.featureUnsupported)
    }
    // Extraction takes up to three and a half minutes, during which the server sends nothing, so the request waits four.
    guard let uploads = ShareUploads(app: app, folder: "shares", patience: Self.patience, answered: { body, owner, data, response, error in
      let answer = ShareAnswer(data: data, response: response, error: error)
      try? answer.record(owner: owner, for: body)
      answer.tell(of: body, owner: owner, app: app)
    }) else { return nil }
    self.uploads = uploads
    self.server = server
  }

  var folder: URL { uploads.folder }

  static func isBody(_ url: URL) -> Bool {
    UUID(uuidString: ShareUploads.id(url)) != nil && types[url.pathExtension] != nil
  }

  // The tickets of one share, gathered in staging under its owner until all of them are in.
  func batch(owner: String) throws -> URL {
    try uploads.batch(owner: owner)
  }

  // `name` is the one the ticket's file came under.
  func copy(_ data: Data, kind: String, name: String? = nil, owner: String, into batch: URL) throws {
    let attributes = name.map { [Self.named: Data($0.utf8)] } ?? [:]
    try uploads.copy(data, named: "\(UUID().uuidString.lowercased()).\(kind)", owner: owner, attributes: attributes, into: batch)
  }

  // Kept on the body itself, so it moves and goes with it.
  private static let named = "xyz.mp281x.trips.name"

  static func file(of body: URL) -> String? {
    var name = [UInt8](repeating: 0, count: 1_024)
    let count = getxattr(body.path, named, &name, name.count, 0, 0)
    return count > 0 ? String(decoding: name.prefix(count), as: UTF8.self) : nil
  }

  // What tells one ticket from another inside the app: its file's name, or how its words begin.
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

  // Generic kind only for Lock Screen notifications: never put a booking filename or text there.
  static func lockScreenKind(of body: URL) -> String {
    switch body.pathExtension {
    case "pdf": return "PDF"
    case "pkpass": return "Wallet pass"
    case "txt": return "Text"
    default: return "Picture"
    }
  }

  // One move brings the whole share into the queue, so a sheet cut short leaves every ticket there or none.
  func add(_ batch: URL) throws -> [URL] {
    try uploads.commit(batch)
  }

  func request(for body: URL, confirmed: KeychainSession.Confirmed) -> URLRequest? {
    guard let type = Self.types[body.pathExtension] else { return nil }
    var request = URLRequest(url: server.appendingPathComponent("share"))
    request.httpMethod = "POST"
    request.timeoutInterval = Self.patience
    request.httpShouldHandleCookies = false
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    request.setValue(ShareUploads.id(body), forHTTPHeaderField: "Idempotency-Key")
    request.setValue(confirmed.owner, forHTTPHeaderField: ShareUploads.ownerHeader)
    if let secret = confirmed.secret { KeychainSession.sign(&request, with: secret) }
    return request
  }
}

// The server's answer to a body, recorded beside it by whichever process heard it. Only what the server said for a
// person is kept: its JSON or plain-text refusal, else why no answer arrived.
struct ShareAnswer: Codable, Sendable {
  // A ride the booking became, as the server names it.
  struct Ride: Codable, Equatable, Identifiable, Sendable {
    let id, mode, place, title: String
  }

  let message: String
  // The soonest first; none while it is not in Trips.
  let rides: [Ride]?
  // 0 when no answer from the configured server arrived.
  let status: Int

  init(data: Data, response: URLResponse?, error: Error?) {
    let http = response as? HTTPURLResponse
    status = http?.statusCode ?? 0
    struct Refusal: Decodable { let message: String }
    struct Saved: Decodable { let rides: [Ride] }
    rides = error == nil ? (try? JSONDecoder().decode(Saved.self, from: data))?.rides : nil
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

  static func file(for body: URL) -> URL { body.appendingPathExtension("answer") }

  // One try may get through where another fails, and that stands.
  func record(owner: String, for body: URL) throws {
    guard accepted || !Self.landed(body, owner: owner) else { return }
    try ShareUploads.record(self, owner: owner, at: Self.file(for: body), for: body)
    if accepted { ShareFailure.settled(ShareUploads.id(body)) }
  }

  static func landed(_ body: URL, owner: String) -> Bool { read(for: body, owner: owner)?.accepted == true }

  static func read(for body: URL, owner: String) -> ShareAnswer? {
    ShareUploads.readAnswer(ShareAnswer.self, at: file(for: body), for: body, owner: owner)
  }

  var accepted: Bool { (200..<300).contains(status) && rides != nil }

  // Why it is not in Trips, in the alert and in Trips alike.
  var cause: String {
    // Without an answer the words are the phone's, not the server's; nor are a page's that a proxy or a sign-in put in the server's place.
    let said = status == 0 || message.isEmpty || message.contains("<") ? nil : message
    if status == 401 { return "Sign in to Trips first." }
    return said ?? (passing ? "Trips can’t be reached." : "Trips can’t read it.")
  }

  func tell(of body: URL, owner: String, app: Bundle) {
    if Self.landed(body, owner: owner) { return }
    // Neither booking words nor filenames reach the Lock Screen.
    let item = ShareQueue.lockScreenKind(of: body)
    let reason = passing ? "\(cause) It is sent again when you open Trips." : cause
    ShareFailure.tell(ShareUploads.id(body), owner: owner, app: app, title: "Not in Trips", cause: "\(item): \(reason)") {
      FileManager.default.fileExists(atPath: body.path) && !Self.landed(body, owner: owner)
    }
  }

  // Whether asking again may help: no answer of the server's, a session that ran out, a wait or an outage. A ticket Trips refused is refused again.
  var passing: Bool { !accepted && !ShareUploads.refused(status) }
}
