import Foundation
import Synchronization
import UIKit

// The pictures an app fetched and keeps in the caches, where iOS may clear them. They go with a sign-out, the ones the system kept of its own requests too.
public enum KeptPictures {
  // How often they were cleared: a picture asked for before that is not kept after it.
  private static let clears = Mutex(0)
  private static var folder: URL { URL.cachesDirectory.appending(path: "pictures", directoryHint: .isDirectory) }

  public static var cleared: Int { clears.withLock { $0 } }

  public static func file(_ name: String) -> URL { folder.appending(path: name) }

  // A full phone keeps none. `asked` is what `cleared` was when it was asked for.
  public static func keep(_ data: Data, as name: String, asked: Int) {
    clears.withLock { now in
      guard now == asked else { return }
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try? data.write(to: file(name), options: .atomic)
    }
  }

  // Check and publish under the same lock as sign-out, always before taking the decoded cache lock.
  static func publish(_ decoded: Decoded, for url: URL, asked: Int) throws {
    try clears.withLock { now in
      guard now == asked else { throw CancellationError() }
      let cost = decoded.image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
      DecodedImages.cache.withLock { $0.setObject(decoded, forKey: DecodedImages.key(url, frame: decoded.frame), cost: cost) }
    }
  }

  // URLSession still decides which responses are cacheable. Commit them ourselves so an
  // old request cannot refill the disk cache between sign-out and the next sign-in.
  private final class Writer: NSObject, URLSessionDataDelegate {
    let asked: Int
    init(_ asked: Int) { self.asked = asked }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, willCacheResponse proposed: CachedURLResponse,
                    completionHandler: @escaping @Sendable (CachedURLResponse?) -> Void) {
      clears.withLock { now in
        if asked == now { URLCache.shared.storeCachedResponse(proposed, for: dataTask) }
      }
      completionHandler(nil)
    }
  }

  static func data(from url: URL, asked: Int) async throws -> (Data, URLResponse) {
    try await URLSession.shared.data(from: url, delegate: Writer(asked))
  }

  public static func clear() throws {
    try clears.withLock { now in
      now += 1
      URLCache.shared.removeAllCachedResponses()
      DecodedImages.cache.withLock { $0.removeAllObjects() }
      do {
        try FileManager.default.removeItem(at: folder)
      } catch CocoaError.fileNoSuchFile {}
    }
  }
}
