internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ChapterPagerProps: UIBaseViewProps {
  @Field var keys: [String] = []
  @Field var mounted: [String] = []
  @Field var selection = ""
  @Field var renderer = 0
  @Field var placed = 0
  var onSettled = EventDispatcher()
}

private struct Placement: Equatable {
  let renderer: Int
  let placed: Int
  let selection: String
}

struct ChapterPagerView: ExpoSwiftUI.View {
  @ObservedObject var props: ChapterPagerProps
  @State private var position: String?
  @State private var gesture: Placement?
  @State private var pending: [String] = []

  init(props: ChapterPagerProps) {
    self.props = props
    _position = State(initialValue: props.selection)
  }

  private var destination: Placement {
    Placement(renderer: props.renderer, placed: props.placed, selection: props.selection)
  }

  var body: some View {
    ScrollView(.horizontal) {
      // The window includes the neighbouring turns so their images decode
      // before a swipe. All other slots are empty and keep their stable IDs.
      HStack(spacing: 0) {
        ForEach(props.keys, id: \.self) { key in
          ZStack {
            Color.clear
            artwork(key)
              .environment(\.layoutDirection, .leftToRight)
          }
          .containerRelativeFrame([.horizontal, .vertical])
          .id(key)
        }
      }
      .scrollTargetLayout()
    }
    .environment(\.layoutDirection, .rightToLeft)
    .scrollIndicators(.hidden)
    .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
    .scrollPosition(id: $position, anchor: .center)
    .onChange(of: destination, initial: true) { previous, target in
      // An acknowledgement can arrive during the following swipe.
      if previous.renderer == target.renderer, previous.placed == target.placed,
         let acknowledged = pending.lastIndex(of: target.selection) {
        pending.removeFirst(acknowledged + 1)
        return
      }
      pending.removeAll()
      gesture = nil
      position = target.selection
    }
    .onScrollPhaseChange { _, phase in
      if phase == .interacting {
        gesture = Placement(renderer: props.renderer, placed: props.placed,
                            selection: pending.last ?? props.selection)
      } else if phase == .idle {
        defer { gesture = nil }
        guard let origin = gesture, origin.renderer == props.renderer,
              origin.placed == props.placed,
              let slot = position, let page = Int(slot), props.keys.contains(slot)
        else {
          // A resize can cancel the gesture before deceleration has ended.
          let target = pending.last ?? props.selection
          if position != target { position = target }
          return
        }
        guard slot != origin.selection else { return }
        pending.append(slot)
        props.onSettled([
          "from": origin.selection, "page": page,
          "renderer": origin.renderer, "placed": origin.placed
        ])
      }
    }
  }

  @ViewBuilder
  private func artwork(_ key: String) -> some View {
    if let children = props.children,
       let index = props.mounted.firstIndex(of: key),
       children.indices.contains(index) {
      let view: any View = children[index].childView
      AnyView(view)
    }
  }
}
