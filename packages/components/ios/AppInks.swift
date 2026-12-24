import SwiftUI

extension Color {
  // What a wall's tile says is broken, and what is unlike its usual.
  public static let broken = Color(light: "#e5252a", dark: "#ff453a")
  public static let odd = Color(light: "#b45f00", dark: "#ffb52e")

  // All is well with it, for a Live Activity, which draws without the app's values.
  public static let healthy = Color(light: "#0a6b2a", dark: "#30d158")

  public init(light: String, dark: String) {
    let pair = (light: UIColor(Color(token: light) ?? .primary), dark: UIColor(Color(token: dark) ?? .primary))
    self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? pair.dark : pair.light })
  }

  // `#rrggbb` as the tokens write it.
  public init?(token: String) {
    guard token.hasPrefix("#"), token.count == 7, let value = UInt32(token.dropFirst(), radix: 16) else { return nil }
    self.init(
      red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
  }
}
