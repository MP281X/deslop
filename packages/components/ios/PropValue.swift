import Foundation

public extension Decodable {
  // What the app's JavaScript sent as JSON in one prop; none where it was cut short or sent nothing.
  init?(prop: String) {
    guard let sent = try? JSONDecoder().decode(Self.self, from: Data(prop.utf8)) else { return nil }
    self = sent
  }
}
