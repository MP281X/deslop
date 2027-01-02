import ImageIO
import UIKit

// The visible copies of one address share a request and its retries, not the size they draw it at.
// A page scan is different: its reader needs the first failure to repair the page itself.
@MainActor public final class PictureLoad {
  private struct Key: Hashable {
    let address: String
    let generation: Int
  }

  private static var running = [Key: PictureLoad]()
  private static var lastWake = 0
  private static var probe: ContinuousClock.Instant?
  private var listeners = [UUID: AsyncStream<Result<Data, Error>>.Continuation]()
  private var work: Task<Void, Never>?
  private var pause: Task<Void, Never>?

  // A return or a new connection cuts the wait short, never a request already under way.
  public static func wake() {
    lastWake += 1
    if probe != nil { probe = .now }
    for load in running.values { load.pause?.cancel() }
  }

  // Once the server refuses the session, let one picture test it. A wake opens that gate
  // before the waits end; a successful probe releases the others without another backoff.
  public static func authenticated(_ request: URLRequest, session: URLSession, asked: Int) async throws -> (Data, URLResponse) {
    guard asked == KeptPictures.cleared else { throw CancellationError() }
    if let next = probe {
      guard next <= .now else { throw URLError(.userAuthenticationRequired) }
      probe = .now + .seconds(9)
    }
    let began = lastWake
    let result: (Data, URLResponse)
    do {
      result = try await session.data(for: request)
    } catch {
      if Task.isCancelled, began == lastWake, probe != nil, asked == KeptPictures.cleared { wake() }
      throw error
    }
    guard asked == KeptPictures.cleared else { throw CancellationError() }
    let status = (result.1 as? HTTPURLResponse)?.statusCode
    if status == 401 || status == 403 {
      // A refusal from before a return or a new session cannot close the gate again.
      if began == lastWake { probe = .now + .seconds(9) }
      throw URLError(.userAuthenticationRequired)
    }
    if began == lastWake, probe != nil, let status, status < 500 {
      probe = nil
      wake()
    }
    return result
  }

  static func forget() {
    probe = nil
    for (key, load) in running where key.generation != KeptPictures.cleared { load.stop() }
  }

  private func stop() {
    work?.cancel()
    pause?.cancel()
    for listener in listeners.values { listener.finish() }
  }

  public static func data(
    _ address: String,
    fetch: @escaping @Sendable () async throws -> Data,
    retry: @MainActor (Error) -> Bool
  ) async -> Data? {
    let key = Key(address: address, generation: KeptPictures.cleared)
    let load = running[key] ?? PictureLoad()
    let id = UUID()
    let (answers, listener) = AsyncStream<Result<Data, Error>>.makeStream()
    load.listeners[id] = listener
    if load.work == nil {
      running[key] = load
      load.work = Task { await load.run(key, fetch: fetch) }
    }
    defer {
      load.listeners[id] = nil
      if load.listeners.isEmpty {
        load.stop()
        if running[key] === load { running[key] = nil }
      }
    }
    for await answer in answers {
      guard !Task.isCancelled, key.generation == KeptPictures.cleared else { return nil }
      switch answer {
      case .success(let data): return data
      case .failure(let error): if !retry(error) { return nil }
      }
    }
    return nil
  }

  private func run(_ key: Key, fetch: @Sendable () async throws -> Data) async {
    var seconds = 2
    while !Task.isCancelled, key.generation == KeptPictures.cleared {
      let began = Self.lastWake
      do {
        let data = try await fetch()
        for listener in listeners.values { listener.yield(.success(data)) }
        break
      } catch {
        // The probe may have succeeded while a denied peer was returning to the main actor.
        if began != Self.lastWake {
          seconds = 2
          continue
        }
        for listener in listeners.values { listener.yield(.failure(error)) }
      }
      // A server can restart without the phone changing networks.
      let wait = Task<Void, Never> { [seconds] in try? await Task.sleep(for: .seconds(seconds)) }
      pause = wait
      if Task.isCancelled { wait.cancel() }
      await wait.value
      pause = nil
      seconds = wait.isCancelled ? 2 : min(60, seconds * 2)
    }
    if Self.running[key] === self { Self.running[key] = nil }
    for listener in listeners.values { listener.finish() }
  }

  static func remote(_ url: URL, asked: Int, keep: Bool = false) async throws -> Data {
    if url.isFileURL {
      return try await Task.detached(priority: .userInitiated) {
        try Data(contentsOf: url)
      }.value
    }
    let name = keep ? KeptPictures.name(url.absoluteString) : nil
    if let name,
       let kept = await Task.detached(priority: .userInitiated, operation: { KeptPictures.read(name, asked: asked) }).value {
      return kept
    }
    let (data, response) = try await KeptPictures.data(from: url, asked: asked)
    if let status = (response as? HTTPURLResponse)?.statusCode {
      if status == 404 || status == 410 { throw PictureGone() }
      guard (200...299).contains(status) else { throw URLError(.badServerResponse) }
    }
    if let name {
      let kept = await Task.detached(priority: .userInitiated) {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              CGImageSourceGetCount(source) > 0
        else { return false }
        KeptPictures.keep(data, as: name, asked: asked)
        return true
      }.value
      guard kept else { throw URLError(.cannotDecodeContentData) }
    }
    return data
  }

  static func avatar(_ url: URL) async -> UIImage? {
    let asked = KeptPictures.cleared
    let bytes = await data(url.absoluteString, fetch: { try await remote(url, asked: asked) }) { !($0 is PictureGone) }
    guard let bytes, !Task.isCancelled, asked == KeptPictures.cleared else { return nil }
    return UIImage(data: bytes)
  }
}
