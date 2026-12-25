import Foundation

// Each app keeps its own copy and revocation markers. Only publish complete replacements.
struct Snapshot {
  static let queue = DispatchQueue(label: "deslop.snapshot", qos: .userInitiated)
  private let file: URL

  // iOS may evict Caches. Keep offline files in Documents, but never send them to a device backup.
  static func excludeFromBackup(_ url: URL) throws {
    var file = url
    var attributes = URLResourceValues()
    attributes.isExcludedFromBackup = true
    try file.setResourceValues(attributes)
  }

  static func prepare(_ folder: String) throws {
    guard !folder.isEmpty, folder.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }) else {
      throw CocoaError(.fileReadInvalidFileName)
    }
    let root = URL.documentsDirectory.appending(path: folder, directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try excludeFromBackup(root)
  }

  init(_ app: String, _ entry: String) throws {
    guard !app.isEmpty, app.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" }),
          ["copy", "epoch", "place"].contains(entry) else { throw CocoaError(.fileReadInvalidFileName) }
    file = URL.documentsDirectory.appending(path: "\(app).snapshot.\(entry)")
  }

  func read() throws -> String? {
    while true {
      do {
        return try String(contentsOf: file, encoding: .utf8)
      } catch CocoaError.fileReadNoSuchFile {
        return nil
      } catch CocoaError.fileReadNoPermission {
        // iOS started the app before the first unlock. Told of no copy, it would write over the one here.
        Thread.sleep(forTimeInterval: 0.5)
      }
    }
  }

  func write(_ value: String?) throws {
    if let value {
      try Data(value.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      try Self.excludeFromBackup(file)
    } else {
      do {
        try FileManager.default.removeItem(at: file)
      } catch CocoaError.fileNoSuchFile {}
    }
  }
}
