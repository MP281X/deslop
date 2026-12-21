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
  @Field var place = ""
  var onSettled = EventDispatcher()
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
  @State private var zoom: CGFloat = 1
  @State private var pan: CGSize = .zero
  @GestureState private var pinch: MagnifyGesture.Value?
  @GestureState private var drag: CGSize = .zero
  @State private var gesture: Placement?
  @State private var pending: [String] = []
  // Guards against spurious scroll-phase events while a fold or resize re-anchors the live ScrollView.
  @State private var resizing = false
  @State private var settleTask: Task<Void, Never>?
  // Tracks whether the active slot was single (0), right (+1) or left (-1) of a spread so zoom pan stays on the same page across folds.
  @State private var lastSide = 0
  @State private var showingPlace = false
  @State private var hiding: Task<Void, Never>?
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

  // Side of the active reading page within its slot: 0 when single, +1 when on the right half of a spread, -1 when on the left.
  private func activeSide(in pages: [String: [Leaf]]) -> Int {
    guard let slot = resolved(target), let found = pages[slot], found.count == 2 else { return 0 }
    return 1
  }

  // A slot is named by its first page. When a wide page or fold reflows the slots, a name that no longer exists falls to the slot now holding that page.
  private func resolved(_ slot: String) -> String? {
    if props.keys.contains(slot) { return slot }
    guard let page = Int(slot) else { return nil }
    return props.keys.last { key in Int(key).map { $0 <= page } ?? false }
  }

  var body: some View {
    // Capture the current child views in the observed body. An unchanged
    // slot geometry must not keep the placeholder from an earlier render.
    let pages = leaves()
    let side = activeSide(in: pages)
    Color.clear.overlay {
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
          // Re-anchor in place across folds and rotations without rebuilding the ScrollView, preserving page, zoom and pan focal point.
          .onChange(of: frame.size) { old, new in
            guard new.width > 0, new.height > 0 else { return }
            if old.width > 0, old.height > 0 {
              let unshifted = pan.width + CGFloat(lastSide) * old.width * 0.25 * zoom
              let scaledX = unshifted * new.width / old.width - CGFloat(side) * new.width * 0.25 * zoom
              let scaledY = pan.height * new.height / old.height
              pan = clampPan(CGSize(width: scaledX, height: scaledY), in: new, scale: zoom)
            }
            lastSide = side
            reanchor(proxy)
          }
          .onChange(of: side) { oldSide, newSide in
            guard oldSide != newSide, size.width > 0 else { return }
            if zoom > 1 {
              let unshifted = pan.width + CGFloat(oldSide) * size.width * 0.25 * zoom
              let shifted = unshifted - CGFloat(newSide) * size.width * 0.25 * zoom
              pan = clampPan(CGSize(width: shifted, height: pan.height), in: size, scale: zoom)
            }
            lastSide = newSide
          }
          .onTapGesture {
            guard pinch == nil else { return }
            hiding?.cancel()
            showingPlace.toggle()
            if showingPlace {
              hiding = Task { @MainActor in
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled else { return }
                showingPlace = false
              }
            }
          }
          .scrollIndicators(.hidden)
          .scrollTargetBehavior(.viewAligned(limitBehavior: .alwaysByOne))
          .scrollPosition(id: $position, anchor: .center)
          .contentMargins(.all, 0, for: .scrollContent)
          .frame(width: size.width, height: size.height)
          .clipped()
          .onAppear {
            lastSide = side
            place(proxy, force: true)
          }
          .onDisappear {
            hiding?.cancel()
            settleTask?.cancel()
          }
          // Re-anchor quietly when returning to the foreground without tearing down the pager.
          .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            guard gesture == nil else { return }
            reanchor(proxy)
          }
          // Pure #000 chrome-free reading canvas where artwork owns the entire screen.
          .background(Color.black.ignoresSafeArea())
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
            // Slots that appear or reflow on fold/unfold keep the exact reading page in view without a jump.
            if gesture == nil { reanchor(proxy) }
          }
          .onScrollPhaseChange { _, phase in
            if phase == .interacting {
              resizing = false
              settleTask?.cancel()
              // Catching a swipe that is still settling keeps the turn it started from.
              if gesture == nil {
                gesture = Placement(renderer: props.renderer, placed: props.placed, selection: resolved(target) ?? target)
              }
            } else if phase == .idle {
              let origin = gesture
              gesture = nil
              // If a fold or resize overlapped the end of a swipe, clear the gesture so re-anchoring and taps are never stranded.
              if resizing {
                place(proxy, force: true)
                return
              }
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
      .ignoresSafeArea(.container, edges: .all)
    }
    .background(Color.black.ignoresSafeArea())
    .overlay {
      if showingPlace && !props.place.isEmpty {
        // Only the counter follows the safe area. Keep clear of the rounded corner
        // even when the full-screen host reports no inset on that edge.
        GeometryReader { frame in
          Text(props.place)
            .font(.caption.monospacedDigit())
            .foregroundStyle(.white)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(.black.opacity(0.75), in: Capsule())
            .padding(.trailing, max(32, frame.safeAreaInsets.trailing + 16))
            .padding(.bottom, max(32, frame.safeAreaInsets.bottom + 16))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
        }
        .allowsHitTesting(false)
        .transition(.opacity)
      }
    }
    .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: showingPlace)
    .environment(\.colorScheme, .dark)
  }

  private func clampPan(_ proposed: CGSize, in size: CGSize, scale: CGFloat) -> CGSize {
    let limitX = size.width * (scale - 1) / 2
    let limitY = size.height * (scale - 1) / 2
    return CGSize(
      width: min(limitX, max(-limitX, proposed.width)),
      height: min(limitY, max(-limitY, proposed.height))
    )
  }

  // Pinch around the fingers and keep the page inside the current slot.
  private func translation(in size: CGSize, scale: CGFloat, anchor: UnitPoint, drag: CGSize) -> CGSize {
    let proposed = CGSize(
      width: pan.width + (pan.width + size.width * (0.5 - anchor.x)) * (scale / zoom - 1) + drag.width,
      height: pan.height + (pan.height + size.height * (0.5 - anchor.y)) * (scale / zoom - 1) + drag.height
    )
    return clampPan(proposed, in: size, scale: scale)
  }

  private func place(_ proxy: ScrollViewProxy, force: Bool) {
    guard let slot = resolved(target), force || position != slot else { return }
    var transaction = Transaction()
    transaction.disablesAnimations = true
    withTransaction(transaction) {
      position = slot
      proxy.scrollTo(slot, anchor: .center)
    }
  }

  // Re-anchor across layout changes (fold, unfold, rotation, spread reflow) once the updated slot frames settle.
  private func reanchor(_ proxy: ScrollViewProxy) {
    resizing = true
    settleTask?.cancel()
    if gesture == nil { place(proxy, force: true) }
    settleTask = Task { @MainActor in
      await Task.yield()
      guard !Task.isCancelled else { return }
      if gesture == nil { place(proxy, force: true) }
      try? await Task.sleep(for: .milliseconds(120))
      guard !Task.isCancelled else { return }
      if gesture == nil { place(proxy, force: true) }
      resizing = false
    }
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
