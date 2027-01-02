import CryptoKit
internal import DeslopComponents
internal import DeslopShare
internal import ExpoModulesCore
internal import ExpoUI
import Foundation
import ImageIO

// Expo’s Module superclass is not Sendable. What changes here does so as JavaScript starts and stops listening, one after the other.
final class StashNativeModule: Module, @unchecked Sendable {
  private let pending = SharePending(policy: StashSharePolicy())
  private var watchTask: Task<Void, Never>?

  func definition() -> ModuleDefinition {
    Name("StashNative")

    AsyncFunction("settleShares") { [pending] in
      for _ in 0..<3 {
        do {
          let snapshot = try await pending.settle()
          if snapshot.owner != nil { ShareFailure.ask() }
          return snapshot.items
        } catch is CancellationError {
          continue
        }
      }
      return []
    }

    AsyncFunction("discardShare") { [pending] (id: String) in
      try await pending.discard(id)
    }

    // The queue changed: a share came, was answered, its account changed or its next retry deadline arrived.
    Events("shares")
    OnStartObserving("shares") { [weak self] in
      guard let self else { return }
      self.watchTask?.cancel()
      self.watchTask = Task { [weak self, pending] in
        for await _ in await pending.watch() {
          guard !Task.isCancelled else { return }
          self?.sendEvent("shares")
        }
      }
    }
    OnStopObserving("shares") { [weak self] in
      self?.watchTask?.cancel()
      self?.watchTask = nil
    }
    OnDestroy { [weak self] in
      self?.watchTask?.cancel()
      self?.watchTask = nil
    }

    ExpoUIView(SavesView.self)
    ExpoUIView(NotePartView.self)
    ExpoUIView(NotePictureView.self)
  }
}

// Stash's pictures need the session, which the shared picture view never sends, so they are fetched here once and kept as Stash sent them in the caches, where iOS may clear them. An address names its content, so a kept one never changes; what stands in until Stash has made the small one is not kept.
enum Thumbnails {
  // The viewer's longer side: a full screen at 3x, zoomed in.
  private static let viewer = 2880

  private static func name(_ address: String) -> String {
    SHA256.hash(data: Data(address.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  // `rest` is how long one not kept yet waits, so that one a scroll only passes is never fetched.
  static func data(_ address: String, rest: Duration = .zero) async throws -> Data {
    let asked = KeptPictures.cleared
    let name = name(address)
    if let kept = try? Data(contentsOf: KeptPictures.file(name)) { return kept }
    guard address.hasPrefix("/api/"), let parts = URLComponents(string: address) else { throw URLError(.badURL) }
    try await Task.sleep(for: rest)
    guard asked == KeptPictures.cleared else { throw CancellationError() }
    var request = try StashServer(app: .main).request(String(parts.path.dropFirst()), method: "GET")
    request.url?.append(queryItems: parts.queryItems ?? [])
    let (data, response) = try await PictureLoad.authenticated(request, session: StashServer.foreground, asked: asked)
    let status = (response as? HTTPURLResponse)?.statusCode
    if let status, (500...599).contains(status) { throw URLError(.cannotConnectToHost) }
    guard let answer = response as? HTTPURLResponse, status == 200, UIImage(data: data) != nil else { throw URLError(.badServerResponse) }
    guard answer.value(forHTTPHeaderField: "cache-control")?.contains("immutable") == true else { return data }
    KeptPictures.keep(data, as: name, asked: asked)
    return data
  }

  // The small one a tile drew, read at once so the viewer grows out of it.
  static func kept(_ key: String) -> UIImage? {
    UIImage(contentsOfFile: KeptPictures.file(name("\(key)&size=wall")).path)
  }

  // A picture for the viewer, decoded away from the screen's own thread.
  @MainActor static func image(_ address: String, longest: Int = viewer, rest: Duration = .zero, show: (UIImage?) -> Void) async {
    // Keep the fallback while a restart breaks the connection. Stop on a missing or unreadable file.
    let asked = KeptPictures.cleared
    let data = await PictureLoad.data(address, fetch: { try await Self.data(address, rest: rest) }) { error in
      show(nil)
      guard let error = error as? URLError else { return false }
      return ![.badURL, .badServerResponse, .cancelled].contains(error.code)
    }
    guard let data else { return }
    let image = await Task.detached(priority: .userInitiated) {
      CGImageSourceCreateWithData(data as CFData, nil)?.thumbnail(CGFloat(longest), decode: true).map { UIImage(cgImage: $0) }
    }.value
    if !Task.isCancelled, asked == KeptPictures.cleared { show(image) }
  }
}

private struct StashSharePolicy: SharePolicy {
  typealias Answer = ShareAnswer
  typealias Item = [String: String]

  let patience: TimeInterval = 60
  // Leave a fresh upload to iOS's background session for five minutes before retrying in the foreground.
  let handoffGrace: TimeInterval = 300
  let retryPause: TimeInterval = 60
  let checkBackgroundUpload = false
  let minimumAttempt: Duration = .zero
  let newestFirst = false
  let dropOnAccept = true
  let recordTransientFailure = false

  func uploads() throws -> ShareUploads? { try ShareStore(app: .main)?.uploads }
  func isBody(_ url: URL) -> Bool { ShareStore.isBody(url) }
  func isAnswer(_ url: URL) -> Bool { url.pathExtension == "outcome" }
  func answerFile(for body: URL) -> URL { ShareAnswer.file(for: body) }

  func request(for body: URL, confirmed: KeychainSession.Confirmed) -> URLRequest? {
    try? ShareStore(app: .main)?.request(for: body, confirmed: confirmed)
  }

  func makeAnswer(data: Data, response: URLResponse?, error: Error?) -> ShareAnswer {
    ShareAnswer(data: data, response: response)
  }

  func isAccepted(_ answer: ShareAnswer) -> Bool { answer.accepted }
  func isFinal(_ answer: ShareAnswer) -> Bool { answer.final }

  func record(_ answer: ShareAnswer, owner: String, for body: URL) throws {
    try answer.record(owner: owner, for: body)
  }

  func item(for body: URL, queued: Date, state: SharePendingState<ShareAnswer>) -> [String: String]? {
    let text = body.pathExtension == "json" ? ShareStore.text(body) ?? "Shared text" : "Photo"
    var share = ["id": ShareUploads.id(body), "queuedAt": queued.ISO8601Format(), "text": text]
    switch state {
    case .refused(let answer):
      share["refusal"] = answer.refusal
    case .handoff, .uploading:
      share["sending"] = "true"
    case .retrying, .waiting, .accepted:
      break
    }
    return share
  }

  func shouldDropDuplicate(item: [String: String], existing: [[String: String]]) -> Bool { false }
}
