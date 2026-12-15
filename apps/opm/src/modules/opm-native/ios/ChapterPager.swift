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
  @Environment(\.accessibilityReduceMotion) private var reduceMotion

  init(props: ChapterPagerProps) {
    self.props = props
    _position = State(initialValue: props.selection)
  }

  private var destination: Placement {
    Placement(renderer: props.renderer, placed: props.placed, selection: props.selection)
  }

  // Where the pager belongs: the last turn it reported, or the one the screen shows.
  private var target: String {
    pending.last ?? props.selection
  }

  var body: some View {
    GeometryReader { frame in
      ScrollViewReader { proxy in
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
        // A tap on either outer third turns the page within a thumb's reach: pages read right to left, so the left goes forward. The middle third does nothing.
        .onTapGesture(coordinateSpace: .local) { location in
          let width = frame.size.width
          guard width > 0 else { return }
          if location.x <= width / 3 {
            turn(proxy, by: 1)
          } else if location.x >= width * 2 / 3 {
            turn(proxy, by: -1)
          }
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
        .scrollPosition(id: $position, anchor: .center)
        // Each slot is the whole screen: a scroll view inset by the safe area would size and snap its slots off the screen's centre.
        .ignoresSafeArea()
        .onChange(of: destination) { previous, next in
          // An acknowledgement can arrive during the following swipe.
          if previous.renderer == next.renderer, previous.placed == next.placed,
             let acknowledged = pending.lastIndex(of: next.selection) {
            pending.removeFirst(acknowledged + 1)
            return
          }
          pending.removeAll()
          // A swipe under way is never pulled back mid-gesture; it returns to the turn shown once it rests.
          if gesture == nil { place(proxy, force: false) }
        }
        .onChange(of: props.keys, initial: true) {
          // Slots that appear or reflow keep the turn shown in view, rather than whichever slot now lies under the scroll offset.
          if gesture == nil { place(proxy, force: true) }
        }
        .onScrollPhaseChange { _, phase in
          if phase == .interacting {
            // Catching a swipe that is still settling keeps the turn it started from.
            if gesture == nil {
              gesture = Placement(renderer: props.renderer, placed: props.placed, selection: target)
            }
          } else if phase == .idle {
            let origin = gesture
            gesture = nil
            // A swipe that came back, or one the slots moved under, as on a fold, returns to the turn shown.
            guard let origin, origin.renderer == props.renderer, origin.placed == props.placed,
                  let slot = position, let page = Int(slot), props.keys.contains(slot),
                  slot != origin.selection
            else {
              place(proxy, force: false)
              return
            }
            pending.append(slot)
            props.onSettled([
              "from": origin.selection, "page": page,
              "renderer": origin.renderer, "placed": origin.placed
            ])
          }
        }
      }
    }
  }

  // A tapped turn settles as a swipe does: it reports the page it lands on, unless that is the next chapter's edge or the strip's end.
  private func turn(_ proxy: ScrollViewProxy, by step: Int) {
    guard gesture == nil, let index = props.keys.firstIndex(of: target) else { return }
    let next = index + step
    guard props.keys.indices.contains(next), let page = Int(props.keys[next]) else { return }
    let origin = target
    let slot = props.keys[next]
    pending.append(slot)
    withAnimation(reduceMotion ? nil : .default) {
      position = slot
      proxy.scrollTo(slot, anchor: .center)
    }
    props.onSettled([
      "from": origin, "page": page,
      "renderer": props.renderer, "placed": props.placed
    ])
  }

  private func place(_ proxy: ScrollViewProxy, force: Bool) {
    let slot = target
    guard props.keys.contains(slot), force || position != slot else { return }
    position = slot
    proxy.scrollTo(slot, anchor: .center)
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
