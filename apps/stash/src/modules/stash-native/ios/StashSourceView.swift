import ExpoModulesCore
import SwiftUI

final class StashSourceProps: ExpoSwiftUI.ViewProps {
  @Field var reading = false
  let onBack = EventDispatcher()
}

// Keep the rules list mounted underneath the article. The router owns
// selection, so replacing the navigation stack on a fold cannot pop the note.
struct StashSourceView: ExpoSwiftUI.View {
  @ObservedObject var props: StashSourceProps

  init(props: StashSourceProps) {
    self.props = props
  }

  var body: some View {
    ZStack {
      child(0)
        .opacity(props.reading ? 0 : 1)
        .accessibilityHidden(props.reading)
        .allowsHitTesting(!props.reading)
      if props.reading { child(1) }
    }
    .navigationBarBackButtonHidden(props.reading)
    .toolbar {
      if props.reading {
        ToolbarItem(placement: .topBarLeading) {
          Button("Back to rules", systemImage: "chevron.backward") {
            props.onBack([:])
          }.labelStyle(.iconOnly)
        }
        ToolbarItem(placement: .topBarTrailing) { child(2) }
      }
    }
  }

  @ViewBuilder
  private func child(_ index: Int) -> some View {
    if let children = props.children, children.indices.contains(index) {
      let view: any View = children[index].childView
      AnyView(view)
    }
  }
}
