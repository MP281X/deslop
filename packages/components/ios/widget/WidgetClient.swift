import CryptoKit
import Foundation
import ImageIO
import SwiftUI
import WidgetKit

// What one app's widget draws in every size, as its server sends it.
protocol WidgetScene: Codable, Sendable {
  // Stands in the gallery and while iOS has nothing else to show.
  static var sample: Self { get }
  // What stands on the Lock Screen.
  var glance: WidgetGlance { get }
  // The addresses of the pictures it draws at a size, on the app's own server.
  func paths(_ family: WidgetFamily) -> [String]
  // The part of a widget this large whose top right corner takes the stamp of an old answer.
  func free(_ family: WidgetFamily, in size: CGSize) -> CGRect
}

extension WidgetScene {
  func paths(_ family: WidgetFamily) -> [String] { [] }
  func free(_ family: WidgetFamily, in size: CGSize) -> CGRect { CGRect(origin: .zero, size: size) }
}

struct WidgetGlance: Codable, Sendable {
  // For the round one, the longest first, of which it takes the first that fits.
  let briefs: [String]
  let title: String
  // Under the title, unless the day's beats stand there.
  var detail: String?
  var beats: [WidgetBeat] = []
}

struct WidgetBeat: Codable, Sendable { let health: String; let much: Double }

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

  // The app's icon on its own 64 by 64 pixels, as iOS refuses a widget with a picture as large as the file, and what comes alive drawn into them.
  // Its floors stand `step` pixels above each other in one picture, as a tinted Home Screen adds up pictures that overlap.
  static func icon(floors: Int, step: Int, _ over: (CGContext, Int) -> Void) -> UIImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64 + step * (floors - 1)), format: format).image { image in
      let context = image.cgContext
      context.interpolationQuality = .none
      context.setShouldAntialias(false)
      let icon = UIImage(named: "icon.png")
      context.translateBy(x: 0, y: CGFloat(step * floors))
      for floor in 0..<floors {
        context.translateBy(x: 0, y: -CGFloat(step))
        icon?.draw(in: CGRect(x: 0, y: 0, width: 64, height: 64))
        over(context, floor)
      }
    }
  }

  // The session the app keeps. The apps save its account as Data or as a String. None on the tailnet, which needs none.
  // Fails while the Keychain can't be read, as before the first unlock, which says nothing about who is signed in.
  static func secret() throws -> String? {
    guard let group = text("DeslopKeychainGroup"), let service = text("DeslopSessionService"), let account = text("DeslopSessionAccount")
    else { return nil }
    return try [KeychainSession(group: group, service: service, account: Data(account.utf8)), KeychainSession(group: group, service: service, account: account)]
      .compactMap { try $0.secret() }.first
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

  // Named for the app, as Simulator builds without entitlements share one folder.
  private static var file: URL { .applicationSupportDirectory.appending(path: "\(Bundle.main.bundleIdentifier ?? "widget").json") }

  private static func owner(_ secret: String?) -> String? {
    guard let secret else { return nil }
    return SHA256.hash(data: Data(secret.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  static func read() throws -> Self? {
    let owner = owner(try WidgetApp.secret())
    guard let data = try? Data(contentsOf: file) else { return nil }
    guard let kept = try? JSONDecoder().decode(Self.self, from: data), kept.owner == owner else {
      forget()
      return nil
    }
    return kept
  }

  private static func forget() { try? FileManager.default.removeItem(at: file) }

  // The server's answer now, else the one kept. None when this phone isn't let in, or was never answered.
  static func refresh(_ family: WidgetFamily) async throws -> Self? {
    let secret = try WidgetApp.secret()
    try await WidgetTurn.shared.take(owner(secret)) { isFirst in
      if isFirst { try await ask(with: secret) }
      try await draw(family, with: secret)
    }
    // Whoever signed out or in meanwhile leaves the answer unread.
    return try read()
  }

  private static func ask(with secret: String?) async throws {
    let before = try read()
    let owner = owner(secret)
    guard let (data, status) = await load("/api/widget", secret) else { return }
    // As in the app: without a session it is only outside the tailnet, and the last answer stays.
    if status == 403 || (status == 401 && owner != nil) { return forget() }
    guard status == 200, let answer = try? JSONDecoder().decode(WidgetAnswer<Scene>.self, from: data) else { return }
    // A picture's address changes with it.
    let paths = answer.scene.paths(.systemExtraLargePortrait)
    save(Self(answer: answer, at: .now, owner: owner, pictures: before?.pictures.filter { paths.contains($0.key) } ?? [:]))
  }

  // Loads what a size draws and none of the others has yet.
  private static func draw(_ family: WidgetFamily, with secret: String?) async throws {
    guard let kept = try read(), kept.owner == owner(secret) else { return }
    var pictures = kept.pictures
    // Saved one by one, so a slow network goes on from here the next time.
    for path in kept.answer.scene.paths(family) where pictures[path] == nil {
      guard let (data, status) = await load(path, secret), status == 200 else { continue }
      pictures[path] = autoreleasepool { small(data) }
      save(Self(answer: kept.answer, at: kept.at, owner: kept.owner, pictures: pictures))
    }
  }

  private static func save(_ kept: Self) {
    try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
    try? JSONEncoder().encode(kept).keep(at: file)
  }

  private static func load(_ path: String, _ secret: String?) async -> (Data, Int)? {
    guard let server = WidgetApp.server, let url = URL(string: path, relativeTo: server)?.absoluteURL,
      (url.scheme, url.host(), url.port) == (server.scheme, server.host(), server.port)
    else { return nil }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 10)
    if let secret { KeychainSession.sign(&request, with: secret) }
    // Nobody asked for this one, so it doesn't count as using the session.
    request.setValue("1", forHTTPHeaderField: "x-deslop-widget")
    let loader = URLSession(configuration: .ephemeral, delegate: RedirectGuard(), delegateQueue: nil)
    defer { loader.finishTasksAndInvalidate() }
    guard let (data, response) = try? await loader.data(for: request), let status = (response as? HTTPURLResponse)?.statusCode else { return nil }
    return (data, status)
  }

  // As large as a whole small widget draws it, and no size draws one larger: iOS gives an extension 30 MB for everything.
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

// iOS asks for each size a person placed, all at once: they take turns, and one request answers them all.
private actor WidgetTurn {
  static let shared = WidgetTurn()
  // Sizes placed together ask within this many seconds. Leaving the app later than that asks anew.
  private let together: TimeInterval = 10
  private var last: Task<Void, any Error>?
  private var answered: (owner: String?, at: Date)?

  func take(_ owner: String?, _ work: @escaping @Sendable (Bool) async throws -> Void) async throws {
    let before = last
    let turn = Task {
      _ = await before?.result
      let isFirst = answered.map { $0.owner != owner || Date.now.timeIntervalSince($0.at) > together } ?? true
      try await work(isFirst)
      if isFirst { answered = (owner, .now) }
    }
    last = turn
    try await turn.value
  }
}
