internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ChapterPagerProps: UIBaseViewProps {
  @Field var keys: [String] = []
  // Each child's slot and the shape of its page, in reading order: a spread's right page, then its left.
  @Field var mounted: [String] = []
  @Field var aspects: [Double] = []
  @Field var selection = ""
  @Field var renderer = 0
  @Field var placed = 0
  // What the bar over the pages says: the chapter, where the reader stands in it, and where Back leads.
  @Field var title = ""
  @Field var line = ""
  @Field var back = ""
  var onSettled = EventDispatcher()
  var onBack = EventDispatcher()
}

private struct Leaf {
  let aspect: CGFloat
  let view: AnyView
}

private struct Placement: Equatable {
  let renderer: Int
  let placed: Int
  let selection: String
}

struct ChapterPagerView: ExpoSwiftUI.View {
  @ObservedObject var props: ChapterPagerProps
  @State private var position: String?
  @State private var activation = 0
  @State private var zoom: CGFloat = 1
  @State private var pan: CGSize = .zero
  @GestureState private var pinch: MagnifyGesture.Value?
  @GestureState private var drag: CGSize = .zero
  @State private var gesture: Placement?
  @State private var pending: [String] = []
  // The bar over the pages shows for a moment as the chapter opens and on a tap in the middle of the page, then hides.
  @State private var chrome = false
  @State private var hiding: Task<Void, Never>?
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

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

  // A slot is named by its first page. When a wide page reflows the slots, a name that no longer exists falls to the slot now holding that page.
  private func resolved(_ slot: String) -> String? {
    if props.keys.contains(slot) { return slot }
    guard let page = Int(slot) else { return nil }
    return props.keys.last { key in Int(key).map { $0 <= page } ?? false }
  }

  var body: some View {
    // Capture the current child views in the observed body. An unchanged
    // slot geometry must not keep the placeholder from an earlier render.
    let pages = leaves()
    GeometryReader { frame in
      let size = frame.size
      let scale = min(5, max(1, zoom * (pinch?.magnification ?? 1)))
      let offset = translation(in: size, scale: scale, anchor: pinch?.startAnchor ?? .center, drag: drag)
      ScrollViewReader { proxy in
        ScrollView(.horizontal) {
          // The window includes the neighbouring turns so their images decode
          // before a swipe. All other slots keep their stable IDs and show a spinner.
          HStack(spacing: 0) {
            ForEach(props.keys, id: \.self) { key in
              ZStack {
                Color.clear
                artwork(pages[key] ?? [], in: size)
                  .scaleEffect(key == target ? scale : 1)
                  .offset(key == target ? offset : .zero)
                  .clipped()
                  .environment(\.layoutDirection, .leftToRight)
              }
              .frame(width: size.width, height: size.height)
              .id(key)
            }
          }
          .scrollTargetLayout()
        }
        .environment(\.layoutDirection, .rightToLeft)
        .scrollDisabled(scale > 1)
        .simultaneousGesture(MagnifyGesture()
          .updating($pinch) { value, state, _ in state = value }
          .onEnded { value in
            let next = min(5, max(1, zoom * value.magnification))
            pan = translation(in: size, scale: next, anchor: value.startAnchor, drag: .zero)
            zoom = next
          })
        .highPriorityGesture(DragGesture()
          .updating($drag) { value, state, _ in state = value.translation }
          .onEnded { value in
            pan = translation(in: size, scale: zoom, anchor: .center, drag: value.translation)
          }, isEnabled: zoom > 1)
        .onChange(of: frame.size) { old, new in
          if old.width > 0, old.height > 0 {
            pan = CGSize(width: pan.width * new.width / old.width, height: pan.height * new.height / old.height)
          }
          if gesture == nil { place(proxy, force: true) }
        }
        // A tap on either outer third turns the page within a thumb's reach: pages read right to left, so the left goes forward. The middle third shows the chapter, its page and Back for a moment, or hides them.
        .onTapGesture(coordinateSpace: .local) { location in
          let width = frame.size.width
          guard width > 0, scale == 1, pinch == nil else { return }
          if location.x <= width / 3 {
            turn(proxy, by: 1)
          } else if location.x >= width * 2 / 3 {
            turn(proxy, by: -1)
          } else if chrome {
            hideChrome()
          } else {
            showChrome()
          }
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
        .scrollPosition(id: $position, anchor: .center)
        // Give the scroll container fresh slot geometry on a fold. The outer
        // pager retains the selection and zoom independently of this layout.
        .contentMargins(.all, 0, for: .scrollContent)
        .frame(width: size.width, height: size.height)
        .clipped()
        .onAppear { place(proxy, force: true) }
        .id(frame.size)
        .id(activation)
        // The system can suspend a slot while it is measuring or decoding.
        // Recreate its layout from the same page, retaining zoom and pan.
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
          guard gesture == nil else { return }
          position = resolved(target)
          activation += 1
        }
        // The page follows the appearance on the same grouped canvas as the reader's loading and edge states, so nothing flashes as pages arrive.
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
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
              gesture = Placement(renderer: props.renderer, placed: props.placed, selection: resolved(target) ?? target)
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
    .overlay(alignment: .top) {
      if chrome {
        bar.transition(.opacity)
      }
    }
    .accessibilityAction(named: "Show chapter and page") { showChrome() }
    // Each chapter shows the bar as it opens, also when reading flows on into the next one; a fold or a return to the app keeps the chapter, so the bar stays as it was.
    .onChange(of: props.title, initial: true) { showChrome() }
  }

  // Back, the chapter and where the reader stands in it, on the system's glass over the top of the pages.
  private var bar: some View {
    HStack(spacing: 12) {
      Button {
        props.onBack([:])
      } label: {
        Label(props.back, systemImage: "chevron.backward")
          .labelStyle(.iconOnly)
      }
      .buttonStyle(.glass)
      .buttonBorderShape(.circle)
      .tint(.primary)
      VStack(alignment: .leading, spacing: 2) {
        Text(props.title)
          .font(.headline)
        Text(props.line)
          .font(.subheadline)
          .monospacedDigit()
          .foregroundStyle(.secondary)
      }
      .accessibilityElement(children: .combine)
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 8)
    .background {
      Color.clear.glassEffect(.regular, in: .rect(cornerRadius: 24))
    }
    .padding(.horizontal, 12)
  }

  private func showChrome() {
    hiding?.cancel()
    withAnimation(reduceMotion ? nil : .snappy) { chrome = true }
    // With VoiceOver the bar stays until the middle is tapped again, so its Back is never pulled from under the reader's focus.
    guard !voiceOver else { return }
    hiding = Task { @MainActor in
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled else { return }
      withAnimation(reduceMotion ? nil : .snappy) { chrome = false }
    }
  }

  private func hideChrome() {
    hiding?.cancel()
    withAnimation(reduceMotion ? nil : .snappy) { chrome = false }
  }

  // Pinch around the fingers and keep the page inside the current slot.
  private func translation(in size: CGSize, scale: CGFloat, anchor: UnitPoint, drag: CGSize) -> CGSize {
    func bounded(_ old: CGFloat, _ length: CGFloat, _ point: CGFloat, _ travel: CGFloat) -> CGFloat {
      let limit = length * (scale - 1) / 2
      let next = old + (old + length * (0.5 - point)) * (scale / zoom - 1) + travel
      return min(limit, max(-limit, next))
    }
    return CGSize(width: bounded(pan.width, size.width, anchor.x, drag.width),
                  height: bounded(pan.height, size.height, anchor.y, drag.height))
  }

  // A tapped turn settles as a swipe does: it reports the page it lands on, unless that is the next chapter's edge or the strip's end.
  private func turn(_ proxy: ScrollViewProxy, by step: Int) {
    guard gesture == nil, let origin = resolved(target), let index = props.keys.firstIndex(of: origin) else { return }
    let next = index + step
    guard props.keys.indices.contains(next), let page = Int(props.keys[next]) else { return }
    let slot = props.keys[next]
    zoom = 1
    pan = .zero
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
    guard let slot = resolved(target), force || position != slot else { return }
    position = slot
    proxy.scrollTo(slot, anchor: .center)
  }

  // The pages mounted in a slot, in reading order. Children and their slots arrive apart; until they agree, the slot shows the spinner rather than another slot's page.
  private func leaves() -> [String: [Leaf]] {
    guard let children = props.children, children.count == props.mounted.count,
          props.aspects.count == props.mounted.count
    else { return [:] }
    var pages: [String: [Leaf]] = [:]
    for index in props.mounted.indices {
      let view: any View = children[index].childView
      pages[props.mounted[index], default: []].append(
        Leaf(aspect: CGFloat(props.aspects[index]), view: AnyView(view))
      )
    }
    return pages
  }

  // A page alone fills its slot. A spread's two pages share one height, as large as the slot allows, and meet at the spine in its middle: the left page first, as the slot reads left to right.
  @ViewBuilder
  private func artwork(_ found: [Leaf], in size: CGSize) -> some View {
    if found.count == 2, found.allSatisfy({ $0.aspect > 0 }), size.width > 0, size.height > 0 {
      let right = found[0]
      let left = found[1]
      let height = min(size.height, size.width / (left.aspect + right.aspect))
      HStack(spacing: 0) {
        left.view.frame(width: height * left.aspect, height: height, alignment: .trailing)
        right.view.frame(width: height * right.aspect, height: height, alignment: .leading)
      }
      .frame(width: size.width, height: size.height)
    } else if found.count == 1, let page = found.first {
      page.view.frame(width: size.width, height: size.height)
    } else {
      // A slot the screen has not mounted yet, as after a run of quick swipes, waits visibly where its pages will stand.
      ProgressView()
        .accessibilityLabel("Loading page")
        .frame(width: size.width, height: size.height)
    }
  }
}
