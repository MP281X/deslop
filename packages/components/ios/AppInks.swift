import SwiftUI

// An app's own inks, from its tokens, so a state reads the same in a Swift view as on every other surface.
public struct AppInks: Equatable, Sendable {
  public let accent: Color
  public let error: Color
  public let healthy: Color
  public let warning: Color

  // The states' inks are the tokens' own, for a share sheet or a Live Activity, which draw without the app's values.
  public init(
    accent: Color, error: Color = Color(light: "#b40012", dark: "#ff827a"),
    healthy: Color = Color(light: "#0a6b2a", dark: "#30d158"), warning: Color = Color(light: "#a62a00", dark: "#ff9f0a")
  ) {
    self.accent = accent
    self.error = error
    self.healthy = healthy
    self.warning = warning
  }

  public func style(_ tone: String?, else rest: HierarchicalShapeStyle = .primary) -> AnyShapeStyle {
    switch tone {
    case "error": AnyShapeStyle(error)
    case "warning": AnyShapeStyle(warning)
    case "healthy": AnyShapeStyle(healthy)
    case "new": AnyShapeStyle(accent)
    case "scheduled": AnyShapeStyle(Color(light: "#005f5f", dark: "#66e0d5"))
    case "inactive": AnyShapeStyle(.secondary)
    default: AnyShapeStyle(rest)
    }
  }
}

extension Color {
  // What a wall's tile says is broken, and what is unlike its usual.
  public static let broken = Color(light: "#e5252a", dark: "#ff453a")
  public static let odd = Color(light: "#b45f00", dark: "#ffb52e")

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
