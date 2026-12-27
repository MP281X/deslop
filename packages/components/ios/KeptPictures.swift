import Foundation
import Synchronization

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

  public static func clear() throws {
    URLCache.shared.removeAllCachedResponses()
    try clears.withLock { now in
      now += 1
      DecodedImages.cache.withLock { $0.removeAllObjects() }
      do {
        try FileManager.default.removeItem(at: folder)
      } catch CocoaError.fileNoSuchFile {}
    }
  }
}
