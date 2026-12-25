import CryptoKit
import Foundation
import ImageIO
import SwiftUI

// What one app's widget draws, as its server sends it.
protocol WidgetScene: Codable, Sendable {
  // Stands in the gallery and while iOS has nothing else to show.
  static var sample: Self { get }
  // The addresses of the pictures it draws, on the app's own server.
  var paths: [String] { get }
}

extension WidgetScene {
  var paths: [String] { [] }
}

struct WidgetAnswer<Scene: WidgetScene>: Codable, Sendable {
  let link: String
  let scene: Scene
  let spoken: String
}

// The app around the widget, whose settings the extension reads as its share sheet does: two folders up from PlugIns/.
enum WidgetApp {
  static let bundle = Bundle(url: Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()) ?? .main
  static let name = text("CFBundleDisplayName") ?? ""
  static let server = text("DeslopServer").flatMap(URL.init(string:))

  static let tint: Color = {
    guard let tint = bundle.object(forInfoDictionaryKey: "DeslopTint") as? [String: String], let light = tint["light"], let dark = tint["dark"]
    else { return .primary }
    return Color(light: light, dark: dark)
  }()

  // The app's icon on its own pixels: iOS refuses a widget with a picture as large as the file.
  static let icon: UIImage = {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64), format: format).image { context in
      context.cgContext.interpolationQuality = .none
      UIImage(named: "icon.png")?.draw(in: CGRect(x: 0, y: 0, width: 64, height: 64))
    }
  }()

  // The session the app keeps. The apps save its account as Data or as a String. None on the tailnet, which needs none.
  static var session: KeychainSession? {
    guard let group = text("DeslopKeychainGroup"), let service = text("DeslopSessionService"), let account = text("DeslopSessionAccount")
    else { return nil }
    return [KeychainSession(group: group, service: service, account: Data(account.utf8)), KeychainSession(group: group, service: service, account: account)]
      .first { (try? $0.secret()) ?? nil != nil }
  }

  static func link(_ path: String) -> URL? {
    let types = bundle.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
    return (types?.first?["CFBundleURLSchemes"] as? [String])?.first.flatMap { URL(string: "\($0)://\(path)") }
  }

  private static func text(_ key: String) -> String? { bundle.object(forInfoDictionaryKey: key) as? String }
}

// The last answer and its pictures, in the extension's own folder.
struct WidgetKept<Scene: WidgetScene>: Codable, Sendable {
  let answer: WidgetAnswer<Scene>
  let at: Date
  // Whose session it was read with, as a digest. A sign-out or another person's sign-in leaves it unread, also offline.
  let owner: String?
  let pictures: [String: Data]

  private static var file: URL { .applicationSupportDirectory.appending(path: "widget.json") }

  private static func owner(_ session: KeychainSession?) -> String? {
    guard let secret = (try? session?.secret()) ?? nil else { return nil }
    return SHA256.hash(data: Data(secret.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  static func read() -> Self? {
    guard let data = try? Data(contentsOf: file) else { return nil }
    guard let kept = try? JSONDecoder().decode(Self.self, from: data), kept.owner == owner(WidgetApp.session) else {
      forget()
      return nil
    }
    return kept
  }

  private static func forget() { try? FileManager.default.removeItem(at: file) }

  // The server's answer now, else the one kept. None when this phone isn't let in, or was never answered.
  static func refresh() async -> Self? {
    let before = read()
    let session = WidgetApp.session
    guard let (data, status) = await load("/api/widget", session) else { return before }
    if status == 401 || status == 403 {
      forget()
      return nil
    }
    guard status == 200, let answer = try? JSONDecoder().decode(WidgetAnswer<Scene>.self, from: data) else { return before }
    var pictures: [String: Data] = [:]
    // A picture's address changes with it.
    for path in answer.scene.paths {
      if let had = before?.pictures[path] {
        pictures[path] = had
      } else if let (data, status) = await load(path, session), status == 200 {
        pictures[path] = small(data)
      }
    }
    let now = Self(answer: answer, at: .now, owner: owner(session), pictures: pictures)
    try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
    try? JSONEncoder().encode(now).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    var kept = file
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? kept.setResourceValues(values)
    return now
  }

  private static func load(_ path: String, _ session: KeychainSession?) async -> (Data, Int)? {
    guard let server = WidgetApp.server, let url = URL(string: path, relativeTo: server), url.host() == server.host() else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 10)
    session?.sign(&request)
    let loader = URLSession(configuration: .ephemeral, delegate: RedirectGuard(), delegateQueue: nil)
    defer { loader.finishTasksAndInvalidate() }
    guard let (data, response) = try? await loader.data(for: request), let status = (response as? HTTPURLResponse)?.statusCode else { return nil }
    return (data, status)
  }

  // As large as a whole small widget draws it: iOS gives an extension 30 MB for everything.
  private static func small(_ data: Data) -> Data? {
    let options = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 500,
    ] as CFDictionary
    return CGImageSourceCreateWithData(data as CFData, nil)
      .flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, options) }
      .flatMap { UIImage(cgImage: $0).jpegData(compressionQuality: 0.85) }
  }
}
