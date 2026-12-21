import SwiftUI
#if canImport(DeslopComponents)
  import DeslopComponents
#endif

extension AppInks {
  // Trips' own tint, for the share sheet and the Live Activity, which draw without the app's values.
  static let trips = AppInks(accent: Color(light: "#3c6a4d", dark: "#8fb39b"))
}
