import ExpoModulesCore
import ExpoUI
import SwiftUI

// Set the minimum on the list. SwiftUI ignores it on the meter alone.
struct MeterRows: ViewModifier {
  func body(content: Content) -> some View {
    content.environment(\.defaultMinListRowHeight, 32)
  }
}
