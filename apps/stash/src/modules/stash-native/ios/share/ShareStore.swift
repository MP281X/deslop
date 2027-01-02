import Foundation
#if canImport(DeslopShare)
  internal import DeslopComponents
  internal import DeslopShare
#endif

struct StashServer: Sendable {
  static let foreground = RedirectGuard.foreground()
  private let origin: URL
  private let session: KeychainSession

  init(app: Bundle) throws {
    guard
      let address = app.object(forInfoDictionaryKey: "DeslopServer") as? String,
      let origin = URL(string: address), origin.host != nil, origin.path.isEmpty,
      origin.user == nil, origin.password == nil, origin.query == nil, origin.fragment == nil
    else {
      throw URLError(.badURL)
    }
    #if DEBUG
    guard origin.scheme == "https" || origin.scheme == "http" else { throw URLError(.badURL) }
    #elseif targetEnvironment(simulator)
    // The scratch Simulator uses a Release bundle pointed at its own loopback server.
    let scratch = app.bundleIdentifier?.hasPrefix("xyz.mp281x.scratch.") == true
    guard origin.scheme == "https" || (scratch && origin.scheme == "http" && origin.host == "127.0.0.1")
    else { throw URLError(.badURL) }
    #else
    guard origin.scheme == "https" else { throw URLError(.badURL) }
    #endif
    self.origin = origin
    session = try KeychainSession(app: app)
  }

  func request(_ path: String, method: String, type: String? = nil) -> URLRequest {
    var request = URLRequest(url: origin.appendingPathComponent(path))
    request.httpMethod = method
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    session.sign(&request)
    return request
  }

  func request(_ path: String, method: String, type: String? = nil, secret: String?) -> URLRequest {
    var request = URLRequest(url: origin.appendingPathComponent(path))
    request.httpMethod = method
    request.httpShouldHandleCookies = false
    request.setValue(type, forHTTPHeaderField: "Content-Type")
    if let secret { KeychainSession.sign(&request, with: secret) }
    return request
  }
}

struct ShareStore: Sendable {
  let uploads: ShareUploads
  private let server: StashServer

  init?(app: Bundle) throws {
    guard let uploads = ShareUploads(app: app, folder: "uploads", answered: { body, owner, data, response, _ in
      let answer = ShareAnswer(data: data, response: response)
      try? answer.record(owner: owner, for: body)
      answer.tell(of: body, owner: owner, app: app)
    }) else { return nil }
    self.uploads = uploads
    server = try StashServer(app: app)
  }

  var folder: URL { uploads.folder }

  static func isBody(_ body: URL) -> Bool {
    UUID(uuidString: ShareUploads.id(body)) != nil && ["json", "jpg"].contains(body.pathExtension)
  }

  func request(for body: URL, confirmed: KeychainSession.Confirmed) -> URLRequest? {
    let id = ShareUploads.id(body)
    guard UUID(uuidString: id) != nil else { return nil }
    var request: URLRequest
    switch body.pathExtension {
    case "json": request = server.request("api/capture", method: "POST", type: "application/json", secret: confirmed.secret)
    case "jpg": request = server.request("api/files/\(id)", method: "POST", type: "image/jpeg", secret: confirmed.secret)
    default: return nil
    }
    request.setValue(confirmed.owner, forHTTPHeaderField: ShareUploads.ownerHeader)
    return request
  }

  static func text(_ body: URL) -> String? {
    struct Queued: Decodable { let text: String }
    return try? JSONDecoder().decode(Queued.self, from: Data(contentsOf: body)).text
  }
}

// The extension or the app's background wake records the answer alongside the body it sent, bound to the same owner.
struct ShareAnswer: Codable, Sendable {
  let message: String
  let status: Int

  init(data: Data, response: URLResponse?) {
    message = String(decoding: data.prefix(1_000), as: UTF8.self)
    status = (response as? HTTPURLResponse)?.statusCode ?? 0
  }

  func record(owner: String, for body: URL) throws {
    try ShareUploads.record(self, owner: owner, at: Self.file(for: body), for: body)
  }

  static func file(for body: URL) -> URL { body.appendingPathExtension("outcome") }

  // Why it is refused for good, in the alert and on its tile alike: a page that a proxy put in the answer's place is no reason.
  var refusal: String {
    let reason = message.trimmingCharacters(in: .whitespacesAndNewlines)
    return reason.isEmpty || reason.contains("<") ? "Stash refused it." : reason
  }

  // Tells of a save that did not land, only while the same account is confirmed. One that landed says nothing.
  func tell(of body: URL, owner: String, app: Bundle) {
    let id = ShareUploads.id(body)
    if accepted { return ShareFailure.settled(id) }
    let reason = final ? refusal : "Stash could not be reached. It is sent again when you open Stash."
    ShareFailure.tell(id, owner: owner, app: app, title: final ? "Not saved" : "Not saved yet", cause: "\(Self.item(of: body)): \(reason)") {
      FileManager.default.fileExists(atPath: body.path)
    }
  }

  private static func item(of body: URL) -> String {
    guard body.pathExtension == "json" else { return "Photo" }
    let lines = ShareStore.text(body)?.split(whereSeparator: \.isNewline) ?? []
    return lines.compactMap { URL(string: $0.trimmingCharacters(in: .whitespaces))?.host }.first ?? "Text"
  }

  var accepted: Bool { (200..<300).contains(status) || status == 410 }
  var final: Bool { ShareUploads.refused(status) }
}
