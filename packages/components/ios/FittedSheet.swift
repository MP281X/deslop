import ExpoModulesCore
import SwiftUI

// A short list fits its rows. Until it has measured them, the sheet stands at medium.
struct FittedSheet: ViewModifier, Record {
  @State private var height: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: CGFloat.self) { geometry in
        geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom
      } action: { _, next in
        height = next.rounded(.up)
      }
      .presentationDetents([height > 0 ? .height(height) : .medium])
  }
}
