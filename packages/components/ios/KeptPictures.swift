import CryptoKit
import Foundation
import Synchronization
import UIKit

// The pictures an app fetched and keeps in the caches, where iOS may clear them. They go with a sign-out, the ones the system kept of its own requests too.
public enum KeptPictures {
  // How often they were cleared: a picture asked for before that is not kept after it.
  private static let clears = Mutex((generation: 0, session: Optional<URLSession>.none))
  private static var folder: URL { URL.cachesDirectory.appending(path: "pictures", directoryHint: .isDirectory) }

  public static var cleared: Int { clears.withLock { $0.generation } }

  public static func file(_ name: String) -> URL { folder.appending(path: name) }

  public static func name(_ address: String) -> String {
    SHA256.hash(data: Data(address.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  public static func read(_ name: String, asked: Int) -> Data? {
    guard clears.withLock({ $0.generation == asked }) else { return nil }
    guard let data = try? Data(contentsOf: file(name)) else { return nil }
    return clears.withLock { $0.generation == asked } ? data : nil
  }

  public static func drop(_ name: String) {
    clears.withLock { _ in
      try? FileManager.default.removeItem(at: file(name))
    }
  }

  // A full phone keeps none. `asked` is what `cleared` was when it was asked for.
  public static func keep(_ data: Data, as name: String, asked: Int) {
    clears.withLock { now in
      guard now.generation == asked else { return }
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try? data.write(to: file(name), options: .atomic)
    }
  }

  // Check and publish under the same lock as sign-out, always before taking the decoded cache lock.
  static func publish(_ decoded: Decoded, for url: URL, asked: Int) throws {
    try clears.withLock { now in
      guard now.generation == asked else { throw CancellationError() }
      let cost = decoded.image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
      DecodedImages.cache.withLock { $0.setObject(decoded, forKey: DecodedImages.key(url, frame: decoded.frame), cost: cost) }
    }
  }

  // URLSession's async data tasks may skip the delegate's willCacheResponse.
  // Intercept the write itself. Only the immutable generation is added to URLCache.
  private final class Writer: URLCache, @unchecked Sendable {
    let asked: Int

    init(_ asked: Int) {
      self.asked = asked
      super.init(memoryCapacity: URLCache.shared.memoryCapacity, diskCapacity: 0, diskPath: nil)
    }

    override func cachedResponse(for request: URLRequest) -> CachedURLResponse? {
      URLCache.shared.cachedResponse(for: request)
    }

    override func storeCachedResponse(_ response: CachedURLResponse, for request: URLRequest) {
      clears.withLock { now in
        if asked == now.generation { URLCache.shared.storeCachedResponse(response, for: request) }
      }
    }
  }

  static func data(from url: URL, asked: Int) async throws -> (Data, URLResponse) {
    let session = try clears.withLock { state in
      guard asked == state.generation else { throw CancellationError() }
      if let current = state.session { return current }
      let config = URLSessionConfiguration.default
      config.urlCache = Writer(asked)
      let current = URLSession(configuration: config)
      state.session = current
      return current
    }
    return try await session.data(from: url)
  }

  public static func clear() throws {
    defer { Task { @MainActor in PictureLoad.forget() } }
    try clears.withLock { now in
      now.generation += 1
      now.session?.invalidateAndCancel()
      now.session = nil
      URLCache.shared.removeAllCachedResponses()
      DecodedImages.cache.withLock { $0.removeAllObjects() }
      do {
        try FileManager.default.removeItem(at: folder)
      } catch CocoaError.fileNoSuchFile {}
    }
  }
}
