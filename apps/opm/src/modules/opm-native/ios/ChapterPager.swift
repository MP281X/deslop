internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI

final class ChapterPagerProps: UIBaseViewProps {
  @Field var accent = ""
  @Field var keys: [String] = []
  // Each child's slot and the shape of its page, in reading order: a spread's right page, then its left.
  @Field var mounted: [String] = []
  @Field var aspects: [Double] = []
  @Field var selection = ""
  @Field var renderer = 0
  @Field var placed = 0
  @Field var page = 0
  @Field var pageCount = 0
  // What the transient chrome over the pages says: the chapter, where the reader stands in it, and where Back leads.
  @Field var title = ""
  @Field var line = ""
  @Field var back = ""
  var onSettled = EventDispatcher()
  var onBack = EventDispatcher()
  var onScrub = EventDispatcher()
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
  // The transient chrome shows briefly as the chapter opens and on a middle tap, then disappears completely.
  @State private var chrome = false
  @State private var hiding: Task<Void, Never>?
  @State private var scrubbing = false
  @State private var scrubPage: Double = 1
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

  init(props: ChapterPagerProps) {
    self.props = props
    _position = State(initialValue: props.selection)
    _scrubPage = State(initialValue: Double(max(1, props.page)))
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

  // The app's muted earthy accent on active progress controls, or white fallback.
  private var accentColor: Color {
    let hex = props.accent.hasPrefix("#") ? String(props.accent.dropFirst()) : props.accent
    guard hex.count == 6, let value = UInt32(hex, radix: 16) else { return .white }
    return Color(
      red: Double((value >> 16) & 0xFF) / 255,
      green: Double((value >> 8) & 0xFF) / 255,
      blue: Double(value & 0xFF) / 255
    )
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
    // The chrome keeps to the safe area while the pages own the whole screen, so a page sits centred between the top edge and the home indicator rather than flush to the top.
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
          // A tap on either outer third turns the page within a thumb's reach: pages read right to left, so the left goes forward. The middle third toggles transient chrome.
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
      .ignoresSafeArea(.container, edges: .vertical)
    }
    .overlay(alignment: .top) {
      if chrome {
        bar.safeAreaPadding(.top).transition(.opacity)
      }
    }
    .overlay(alignment: .bottom) {
      if chrome && props.pageCount >= 2 {
        scrubberBar.safeAreaPadding(.bottom).transition(.opacity)
      }
    }
    // Fill the entire horizontal display width for both artwork and transient overlays, ignoring the hidden Duo right-edge rail safe area.
    .ignoresSafeArea(.container, edges: .horizontal)
    .environment(\.colorScheme, .dark)
    .accessibilityAction(named: "Show chapter and page") { showChrome() }
    // Each chapter shows the bar briefly as it opens, also when reading flows on into the next one; a fold or a return to the app keeps the chapter, so the bar stays as it was.
    .onChange(of: props.title, initial: true) { showChrome() }
    .onChange(of: props.page, initial: true) { _, next in
      if !scrubbing, next > 0 { scrubPage = Double(next) }
    }
    .onChange(of: props.placed) {
      if !scrubbing, props.page > 0 { scrubPage = Double(props.page) }
    }
  }

  // Back, the chapter and where the reader stands in it, on Liquid Glass over the top of the pages.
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
      Color.clear.glassEffect(.regular.tint(.black.opacity(0.45)), in: .rect(cornerRadius: 24))
    }
    .padding(.horizontal, 12)
  }

  // Transient right-to-left page scrubber in OPM's earthy accent, matching the web reader's scrubber.
  private var scrubberBar: some View {
    HStack(spacing: 12) {
      Text("\(props.pageCount)")
        .font(.footnote)
        .monospacedDigit()
        .foregroundStyle(.secondary)
      Slider(
        value: $scrubPage,
        in: 1...Double(max(2, props.pageCount)),
        step: 1
      ) { editing in
        scrubbing = editing
        if editing {
          hiding?.cancel()
        } else {
          let chosen = Int(scrubPage.rounded())
          if chosen != props.page {
            let currentSlot = resolved(target)
            let chapterStart = (currentSlot.flatMap(Int.init) ?? 0) - max(0, props.page - 1)
            let slotForChosen = resolved("\(max(0, chapterStart + chosen - 1))")
            if slotForChosen == currentSlot {
              // Scrubbing within the spread already on screen snaps the thumb back to the spread's anchor page.
              scrubPage = Double(max(1, props.page))
            } else {
              zoom = 1
              pan = .zero
              props.onScrub(["value": "\(chosen)"])
            }
          }
          scheduleHide()
        }
      }
      .environment(\.layoutDirection, .rightToLeft)
      .tint(accentColor)
      Text("1")
        .font(.footnote)
        .monospacedDigit()
        .foregroundStyle(.secondary)
    }
    // VoiceOver hears the scrubber as one adjustable control: a swipe up or down never ends an edit, so it turns a page or spread itself, as the web scrubber's arrows do.
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text("Page"))
    .accessibilityValue(Text("Page \(Int(scrubPage.rounded())) of \(props.pageCount)"))
    .accessibilityAdjustableAction { direction in
      switch direction {
      case .increment: step(by: 1)
      case .decrement: step(by: -1)
      @unknown default: break
      }
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 10)
    .background {
      Color.clear.glassEffect(.regular.tint(.black.opacity(0.45)), in: .capsule)
    }
    .padding(.horizontal, 16)
    .padding(.bottom, 12)
  }

  // The scrubber turns to the slot beside the last one asked for, within the chapter: its first page is the page it reports. Quick steps chain from the one still on its way, not from the page the screen last confirmed.
  private func step(by offset: Int) {
    guard let origin = resolved(target), let index = props.keys.firstIndex(of: origin),
          let shown = resolved(props.selection).flatMap(Int.init) else { return }
    let next = index + offset
    guard props.keys.indices.contains(next), let slot = Int(props.keys[next]) else { return }
    let chosen = slot - (shown - max(0, props.page - 1)) + 1
    guard chosen >= 1, chosen <= props.pageCount else { return }
    zoom = 1
    pan = .zero
    pending.append(props.keys[next])
    scrubPage = Double(chosen)
    props.onScrub(["value": "\(chosen)"])
  }

  private func showChrome() {
    hiding?.cancel()
    withAnimation(reduceMotion ? nil : .snappy) { chrome = true }
    scheduleHide()
  }

  private func scheduleHide() {
    hiding?.cancel()
    // With VoiceOver or while scrubbing, the chrome stays until dismissed or released.
    guard !voiceOver, !scrubbing else { return }
    hiding = Task { @MainActor in
      try? await Task.sleep(for: .seconds(2))
      guard !Task.isCancelled, !scrubbing else { return }
      withAnimation(reduceMotion ? nil : .snappy) { chrome = false }
    }
  }

  private func hideChrome() {
    hiding?.cancel()
    withAnimation(reduceMotion ? nil : .snappy) { chrome = false }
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
