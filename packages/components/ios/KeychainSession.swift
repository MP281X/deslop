import CryptoKit
import Foundation
import ImageIO
import Security

// The session an app saved in the Keychain it shares with its extension, paired with the Gateway-confirmed account id for that exact credential.
public struct KeychainSession: Sendable {
  public static let changedNotification = Notification.Name("deslop.share.accountChanged")

  // A Gateway-confirmed account paired with the exact session secret (or nil on the tailnet) that confirmed it.
  public struct Confirmed: Sendable, Equatable {
    public let owner: String
    public let secret: String?

    public init(owner: String, secret: String?) {
      self.owner = owner
      self.secret = secret
    }
  }

  private struct OwnerRecord: Codable, Equatable {
    let owner: String
    let secret: String?
  }

  private let item: [String: any Sendable]
  private let ownerItem: [String: any Sendable]

  public init(app: Bundle) throws {
    guard let group = app.object(forInfoDictionaryKey: "DeslopKeychainGroup") as? String else {
      throw CocoaError(.featureUnsupported)
    }
    item = [
      kSecClass as String: kSecClassGenericPassword as String, kSecAttrService as String: "Deslop",
      kSecAttrAccount as String: "auth.session", kSecAttrAccessGroup as String: group,
    ]
    ownerItem = [
      kSecClass as String: kSecClassGenericPassword as String, kSecAttrService as String: "Deslop",
      kSecAttrAccount as String: "auth.owner", kSecAttrAccessGroup as String: group,
    ]
  }

  public func secret() throws -> String? {
    try readData(from: item).flatMap { String(data: $0, encoding: .utf8) }
  }

  // Only returns an account when Gateway confirmed it for the credential currently in the Keychain.
  public func confirmed() throws -> Confirmed? {
    let current = try secret()
    guard let data = try readData(from: ownerItem), let record = try? JSONDecoder().decode(OwnerRecord.self, from: data) else {
      return nil
    }
    guard !record.owner.isEmpty, record.secret == Self.digest(current) else { return nil }
    return Confirmed(owner: record.owner, secret: current)
  }

  public func write(_ secret: String?) throws {
    let before = try? self.secret()
    try writeData(secret.map { Data($0.utf8) }, to: item)
    if secret == nil || before != secret {
      try? writeData(nil, to: ownerItem)
      NotificationCenter.default.post(name: Self.changedNotification, object: nil)
    }
  }

  // Binds `owner` only if the Keychain still holds the exact `secret` that Gateway confirmed.
  public func confirm(owner: String, for secret: String?) throws {
    guard !owner.isEmpty else { return }
    let current = try self.secret()
    guard current == secret else { return }
    let next = OwnerRecord(owner: owner, secret: Self.digest(secret))
    if let data = try? readData(from: ownerItem),
      let existing = try? JSONDecoder().decode(OwnerRecord.self, from: data),
      existing == next
    {
      return
    }
    try writeData(try JSONEncoder().encode(next), to: ownerItem)
    NotificationCenter.default.post(name: Self.changedNotification, object: nil)
  }

  // Gateway names the caller from the session's cookie; a device on the tailnet has none and needs none.
  public func sign(_ request: inout URLRequest) {
    request.httpShouldHandleCookies = false
    if let secret = try? secret() { Self.sign(&request, with: secret) }
  }

  public static func sign(_ request: inout URLRequest, with secret: String) {
    request.httpShouldHandleCookies = false
    guard request.url?.scheme == "https", !secret.isEmpty else { return }
    request.setValue("__Secure-deslop-session=\(secret)", forHTTPHeaderField: "Cookie")
  }

  private static func digest(_ secret: String?) -> String? {
    guard let secret, !secret.isEmpty else { return nil }
    return SHA256.hash(data: Data(secret.utf8)).map { String(format: "%02x", $0) }.joined()
  }

  private func readData(from base: [String: any Sendable]) throws -> Data? {
    let query = base.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne as String]) { $1 }
    var value: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    return value as? Data
  }

  private func writeData(_ data: Data?, to base: [String: any Sendable]) throws {
    if let data {
      let status = SecItemUpdate(base as CFDictionary, [kSecValueData as String: data] as CFDictionary)
      if status == errSecItemNotFound {
        var entry = base
        entry[kSecValueData as String] = data
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String
        let added = SecItemAdd(entry as CFDictionary, nil)
        guard added == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(added)) }
      } else if status != errSecSuccess {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
      }
    } else {
      let removed = SecItemDelete(base as CFDictionary)
      guard removed == errSecSuccess || removed == errSecItemNotFound else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(removed))
      }
    }
  }
}

// Do not send an authenticated request to an endpoint other than the one the app configured.
public final class RedirectGuard: NSObject, URLSessionTaskDelegate {
  public func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }

  // Only silence ends a request, for `patience` long: a big upload on a slow line takes the time it needs.
  public static func foreground(patience: TimeInterval = 60) -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    configuration.timeoutIntervalForRequest = patience
    return URLSession(configuration: configuration, delegate: RedirectGuard(), delegateQueue: nil)
  }
}

extension Bundle {
  // Both share sheets and widgets live in the app’s PlugIns folder.
  public static var containingApp: Bundle? { Bundle(url: main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()) }
}

extension CGImageSource {
  public func thumbnail(_ pixels: CGFloat, decode: Bool = false) -> CGImage? {
    CGImageSourceCreateThumbnailAtIndex(self, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: decode, kCGImageSourceThumbnailMaxPixelSize: pixels
    ] as CFDictionary)
  }
}

extension URL {
  public func leaveOutOfBackup() throws {
    var file = self
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try file.setResourceValues(values)
  }
}

extension Data {
  // Whole or not at all, unreadable until the first unlock and in no backup.
  public func keep(at file: URL) throws {
    try write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    try file.leaveOutOfBackup()
  }
}
