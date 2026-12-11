import ExpoModulesCore
import SwiftUI

// A sheet as tall as its list: the list measures its rows and bars, and the sheet takes that height as its detent. A sheet that reads long, such as logs, may also be dragged to the full height. Until the list has measured, the sheet stands at medium.
struct FittedSheet: ViewModifier, Record {
  @Field var large: Bool = false
  @State private var height: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: CGFloat.self) { geometry in
        geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom
      } action: { _, next in
        height = next.rounded(.up)
      }
      .presentationDetents(detents)
  }

  private var detents: Set<PresentationDetent> {
    var detents: Set<PresentationDetent> = [height > 0 ? .height(height) : .medium]
    if large { detents.insert(.large) }
    return detents
  }
}

internal enum WriteFeedback: String, Enumerable {
  case success
  case error
}

// One haptic as a write completes: the system's success or error, played each time `count` changes.
struct WriteHaptic: ViewModifier, Record {
  @Field var count: Int = 0
  @Field var feedback: WriteFeedback = .success

  func body(content: Content) -> some View {
    content.sensoryFeedback(trigger: count) { _, _ in
      feedback == .success ? .success : .error
    }
  }
}
