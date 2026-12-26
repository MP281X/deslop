import DeslopComponents
import ExpoModulesCore
import ExpoUI
import SwiftUI
import UIKit

// The saves over everything, one to a page in the wall's order. A swipe past a save's last picture, or anywhere else on it, turns to the
// next. At the foot stand the shown one's post, its delete and ✕, and, while it is stuck, another try. ✕ or a swipe down closes it back
// into its tile.
struct SavePager: View {
  let shown: String
  // Every save on the wall, and those about the one shown by their id.
  let order: [String]
  let saves: [String: OpenedSave]
  // What those say.
  let notes: [NotePart]
  let accent: Color
  let zoom: Namespace.ID
  let turn: (String) -> Void
  let act: (_ act: String, _ save: String) -> Void
  let close: () -> Void
  @State private var zoomed = false
  @State private var asking = false
  // The one asked about, whichever is shown by the time of the answer.
  @State private var asked: OpenedSave?
  @Environment(\.horizontalSizeClass) private var width

  private var save: OpenedSave? { saves[shown] }
  // One opened by an alert may stand on no wall.
  private var pages: [String] { order.contains(shown) ? order : [shown] }

  var body: some View {
    GeometryReader { room in
      let insets = room.safeAreaInsets
      let crease = Crease.horizontal(in: room, open: width == .regular)
      let screen = CGSize(width: room.size.width + insets.leading + insets.trailing, height: room.size.height + insets.top + insets.bottom)
      Pages(ids: pages, shown: shown, size: screen, turn: show) { id in
        if let save = saves[id] {
          PhotoViewer(
            save: save, note: notes.first { $0.props.save == id }, isShown: id == shown, accent: accent, crease: crease, fold: room.fold,
            zoomed: Binding(get: { id == shown && zoomed }, set: { if id == shown { zoomed = $0 } })
          )
          .safeAreaPadding(insets)
          .contextMenu { CopyLinkButton(save.copyLink) }
        }
      }
      .scrollDisabled(zoomed || asking)
      .ignoresSafeArea()
      // From the corner: centred, a page with more room kept free below it than above would hang half of that too high.
      .frame(width: room.size.width, height: room.size.height, alignment: .topLeading)
      .overlay(alignment: .bottom) { if crease != nil || insets.strip == nil { SaveBar(buttons: buttons, again: again) } }
      .overlay { if crease == nil, insets.strip != nil { SideStrip(insets: insets, buttons: buttons, again: again) } }
    }
    .background(Color.black.ignoresSafeArea())
    .preferredColorScheme(.dark)
    // Pinched in, a drag pans the picture; whole, it is the system's own way back.
    .interactiveDismissDisabled(zoomed)
    .closes(onFlick: !zoomed, close)
    .onChange(of: shown) { zoomed = false }
    .navigationTransition(.zoom(sourceID: shown, in: zoom))
    .accessibilityAction(.escape, close)
    .accessibilityActions {
      let at = pages.firstIndex(of: shown) ?? 0
      if at > 0 { Button("Previous save") { show(pages[at - 1]) } }
      if at + 1 < pages.count { Button("Next save") { show(pages[at + 1]) } }
    }
    .alert(asked?.question ?? "", isPresented: $asking, presenting: asked) { save in
      Button("Cancel", role: .cancel) {}
      Button("Delete", role: .destructive) { act("delete", save.id) }
    }
    // The question too stands on the dark page, where the page's own tint is unreadable by day.
    .tint(accent)
  }

  private func show(_ id: String) {
    turn(id)
    AccessibilityNotification.PageScrolled(saves[id]?.title ?? "").post()
  }

  private var buttons: some View {
    Group {
      if let link = save?.link.flatMap(URL.init(string:)) {
        Link(destination: link) { Self.round("arrow.up.right") }.accessibilityLabel("Open post")
      }
      if let save, save.deletes {
        Button { (asked, asking) = (save, true) } label: { Self.round("trash").opacity(save.waits ? 0.35 : 1) }.disabled(save.waits).accessibilityLabel("Delete")
      }
      Button(action: close) { Self.round("xmark") }.accessibilityLabel("Close")
    }
    .buttonStyle(.glass)
    .buttonBorderShape(.circle)
    .foregroundStyle(.white)
  }

  @ViewBuilder
  private var again: some View {
    if let save, save.retries {
      Button { act("retry", save.id) } label: { Self.round("arrow.clockwise").foregroundStyle(.black) }
        .buttonStyle(.glassProminent).buttonBorderShape(.circle).disabled(save.waits).accessibilityLabel("Try again")
    }
  }

  static func round(_ symbol: String) -> some View {
    // Any larger and it leaves its circle.
    Image(systemName: symbol).font(.body.weight(.semibold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: 34, height: 34)
  }
}

// Pages side by side, turned by a swipe that comes to rest. While the phone folds or turns, or pages come and go, it goes back to the one
// shown.
private struct Pages<Page: View>: View {
  let ids: [String]
  let shown: String
  let size: CGSize
  // How many on each side are there already.
  var ready = 1
  // Whether they lie within other pages, which a swipe past the last of these turns.
  var within = false
  let turn: (String) -> Void
  @ViewBuilder let page: (String) -> Page
  @State private var place = ScrollPosition(idType: String.self)
  // Whether the swipe under way may still turn the page: one the fold or a changed list cut short may not.
  @State private var turning = false
  // The page passing by: it, those beside it and the one shown are there, one further off lets go of what it holds.
  @State private var passing: Int?

  private var at: Int { ids.firstIndex(of: shown) ?? 0 }

  var body: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 0) {
        ForEach(Array(ids.enumerated()), id: \.element) { index, id in
          ZStack { if id == shown || abs(index - (passing ?? at)) <= ready { page(id) } }
            .frame(width: size.width, height: size.height)
            .accessibilityHidden(id != shown)
        }
      }
      .scrollTargetLayout()
      .background { if within { PastEnd() } }
    }
    .pagesByFinger()
    .scrollPosition($place)
    // It starts at the one shown, which stays in it as the page changes its size.
    .defaultScrollAnchor(UnitPoint(x: CGFloat(at) / CGFloat(max(ids.count - 1, 1)), y: 0), for: .initialOffset)
    .defaultScrollAnchor(UnitPoint(x: CGFloat(at) / CGFloat(max(ids.count - 1, 1)), y: 0), for: .sizeChanges)
    .scrollIndicators(.hidden)
    // One alone hands a swipe on.
    .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
    .onScrollPhaseChange { before, phase, context in
      if before == .idle || phase == .interacting { turning = true }
      guard phase == .idle else { return }
      let landed = index(context.geometry)
      guard turning, context.geometry.containerSize.width == size.width, let landed, ids.indices.contains(landed) else { return stay() }
      turning = false
      if ids[landed] != shown { turn(ids[landed]) }
    }
    .onScrollGeometryChange(for: Int?.self, of: index) { passing = $1 }
    .onScrollGeometryChange(for: CGFloat.self) { $0.contentSize.width } action: { _, _ in stay() }
    .onChange(of: ids, stay)
    .onChange(of: shown, stay)
    .onAppear(perform: stay)
  }

  private func index(_ scroll: ScrollGeometry) -> Int? {
    let width = scroll.containerSize.width
    return width > 0 ? Int((scroll.contentOffset.x / width).rounded()) : nil
  }

  private func stay() {
    turning = false
    place.scrollTo(id: shown)
  }
}

// A scroll view keeps a swipe past its end from the pages it lies in, where another scroll view stands between them. This takes that one first, and turns the pages with it.
private struct PastEnd: UIViewRepresentable {
  final class Probe: UIView, UIGestureRecognizerDelegate {
    private lazy var past = UIPanGestureRecognizer(target: self, action: #selector(moved))
    // The pages around, and where they stood.
    private weak var pages: UIScrollView?
    private var from: CGFloat = 0
    private var room = CGSize.zero
    private var forward = false

    private var around: [UIScrollView] { sequence(first: self as UIView, next: \.superview).compactMap { $0 as? UIScrollView } }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      guard past.view == nil, let own = around.first else { return }
      past.delegate = self
      own.addGestureRecognizer(past)
      own.panGestureRecognizer.require(toFail: past)
    }

    // A fold may take these pictures away under the finger.
    override func willMove(toWindow window: UIWindow?) {
      super.willMove(toWindow: window)
      if window == nil, [.began, .changed].contains(past.state) { pages?.contentOffset.x = from }
    }

    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
      // One picture alone hands its swipe on by itself.
      guard gesture == past, let own = past.view as? UIScrollView, own.isScrollEnabled, own.contentSize.width > own.bounds.width else { return false }
      pages = around.dropFirst().first { $0.contentSize.width > $0.bounds.width }
      let way = past.translation(in: own)
      guard abs(way.x) > abs(way.y) else { return false }
      forward = way.x < 0
      return way.x > 0 ? own.contentOffset.x < 1 : own.contentOffset.x > own.contentSize.width - own.bounds.width - 1
    }

    @objc private func moved() {
      guard let pages else { return }
      let width = pages.bounds.width
      let now = CGSize(width: width, height: pages.contentSize.width)
      if past.state == .began { (from, room) = (pages.contentOffset.x, now) }
      // Folded or with other pages, they went back to the one shown, and this swipe is over.
      guard now == room else {
        if past.state == .changed {
          past.isEnabled = false
          past.isEnabled = true
        }
        return
      }
      let end = pages.contentSize.width - width
      // Taken back past its start it stays here, where the pictures go on.
      let way = past.translation(in: pages).x
      let to = from - (forward ? min(way, 0) : max(way, 0))
      switch past.state {
      case .began, .changed:
        // Past the first and the last page it gives a little.
        let kept = min(max(to, 0), end)
        pages.contentOffset.x = kept + (to - kept) / 3
      default:
        let speed = past.velocity(in: pages).x
        let page = (past.state == .ended ? to : from) / width
        let next = page.rounded(abs(speed) < 300 ? .toNearestOrAwayFromZero : speed > 0 ? .down : .up)
        pages.setContentOffset(CGPoint(x: min(max(next * width, 0), end), y: 0), animated: true)
      }
    }
  }

  func makeUIView(context: Context) -> Probe { Probe() }

  func updateUIView(_ view: Probe, context: Context) {}
}

// The buttons at the foot of the page.
private struct SaveBar<Buttons: View, Again: View>: View {
  let buttons: Buttons
  let again: Again

  var body: some View {
    HStack(spacing: 12) {
      again
      buttons
      // As much at its other end, so that another try moves none of the rest.
      again.hidden()
    }
    .padding(.vertical, 8)
  }
}

// One save: its pictures one at a time on black, a swipe turning to the next and a pinch or double tap zooming in, with what it is beside
// or under them and every picture small, the shown one marked.
struct PhotoViewer: View {
  let save: OpenedSave
  let note: NotePart?
  // One beside the shown one has only the picture it opens on.
  let isShown: Bool
  let accent: Color
  // Where the hinge divides the page half open on a table, and where it folds sideways, which one beside the screen could not tell.
  let crease: Crease?
  let fold: CGFloat?
  @Binding var zoomed: Bool
  // What a fold keeps of the zoom, also where the hinge makes the picture's view anew.
  @State private var look = Look()
  // Width over height of the picture it opens on, which its place on the page keeps, so that no other picture moves the page.
  @State private var shape: CGFloat?
  // The key of the picture shown. Only a swipe that settles or a tap on a small one changes it; when the phone folds or turns, or
  // the save gains or loses another picture, the strip goes back to it.
  @State private var shown: String
  // How much of its facts and note is above the screen, which a fold keeps while their lines break anew; at its top, nothing.
  @State private var page = ScrollPosition(edge: .top)
  @State private var read = -CGFloat.infinity
  // How high the facts and the whole page are, along which a picture beside them stays in sight.
  @State private var high = (facts: CGFloat.zero, page: CGFloat.zero)
  // Whether the site's logo failed to load, so its name returns beside the age.
  @State private var iconMissing = false
  @Environment(\.dynamicTypeSize) private var text
  @Environment(\.horizontalSizeClass) private var widthClass

  init(save: OpenedSave, note: NotePart?, isShown: Bool, accent: Color, crease: Crease?, fold: CGFloat?, zoomed: Binding<Bool>) {
    self.save = save
    self.note = note
    self.isShown = isShown
    self.accent = accent
    self.crease = crease
    self.fold = fold
    _zoomed = zoomed
    let first = save.pictures.indices.contains(save.opens) ? save.pictures[save.opens] : ""
    _shape = State(initialValue: first.isEmpty ? nil : save.shape.map { Self.within($0) } ?? Self.shape(first))
    _shown = State(initialValue: first)
  }

  // Its tile has drawn the picture already; one opened by an alert may come later, and takes the shape of most.
  private static func shape(_ picture: String) -> CGFloat? {
    let size = Thumbnails.kept(picture)?.size ?? CGSize(width: 3, height: 4)
    return picture.isEmpty ? nil : within(size.width / max(size.height, 1))
  }

  private static func within(_ shape: CGFloat) -> CGFloat { min(max(shape, 0.46), 2.2) }

  private var pictures: [String] { save.pictures }
  private var at: Int { pictures.firstIndex(of: shown) ?? 0 }

  var body: some View {
    HingeStage(at: crease) {
      GeometryReader { room in
        if !pictures.isEmpty {
          strip(SaveStand(table: room.size, shape: shape ?? 1), above: room.frame(in: .global).maxY)
            .frame(width: room.size.width, height: room.size.height)
        }
      }
    } rest: {
      GeometryReader { room in
        ScrollView {
          VStack(alignment: .leading, spacing: SaveStand.margin) {
            let stand = SaveStand(table: room.size, shape: nil)
            facts
            words(stand)
          }
          .padding(SaveStand.margin)
          .frame(maxWidth: .infinity, alignment: .topLeading)
        }
        .scrollPosition($page)
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .onScrollPhaseChange { before, _, context in reads(before, context.geometry) }
        .onScrollGeometryChange(for: CGSize.self, of: \.contentSize) { stay($0, $1) }
        .safeAreaInset(edge: .bottom, spacing: 0) { foot }
      }
    } regular: {
      regularBody
    }
    .animation(Motion.swap, value: zoomed)
    // Read again while it is open, a save has its pictures under new keys: the one in the same place shows.
    .onChange(of: pictures) { before, now in
      guard !now.contains(shown) else { return }
      zoomed = false
      if !now.isEmpty {
        shown = now[min(before.firstIndex(of: shown) ?? save.opens, now.count - 1)]
        if before.isEmpty { shape = Self.shape(shown) }
      }
    }
  }

  private var regularBody: some View {
    GeometryReader { room in
      let stand = SaveStand(room, shape: shape, fold: fold, large: text.isAccessibilitySize)
      ScrollView {
        SaveLayout(stand: stand) {
          if pictures.isEmpty { Color.clear } else { strip(stand) }
          let sliding = widthClass == .regular && stand.kind == .beside
          facts.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { high.facts = $0 }
            .opacity(zoomed ? 0 : 1).allowsHitTesting(!zoomed)
            .hingeSlide(active: sliding)
          words(stand).opacity(zoomed ? 0 : 1).allowsHitTesting(!zoomed)
            .hingeSlide(active: sliding)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { high.page = $0 }
      }
      .scrollPosition($page)
      .scrollIndicators(.hidden)
      .scrollBounceBehavior(.basedOnSize)
      .scrollClipDisabled(zoomed)
      .scrollDisabled(zoomed)
      .onScrollPhaseChange { before, _, context in reads(before, context.geometry, from: stand.start) }
      .onScrollGeometryChange(for: CGSize.self, of: \.contentSize) { stay($0, $1, from: stand.start) }
      // The buttons float over a page that runs to the edge; the inset lets its last line scroll clear of them at every text size.
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if !stand.strip { foot }
      }
    }
  }

  // Only a finger says how far it is read: a page folded shorter shows less of it, and has it back when it is long again.
  private func reads(_ before: ScrollPhase, _ scroll: ScrollGeometry, from start: CGFloat = 0) {
    guard before == .interacting || before == .decelerating else { return }
    let y = scroll.contentOffset.y
    read = y > 0 ? (y - start) / max(scroll.contentSize.height - start, 1) : -.infinity
  }

  // New, folded or turned, once the page has its size; one that only grows stays where it is.
  private func stay(_ before: CGSize, _ now: CGSize, from start: CGFloat = 0) {
    guard before.width != now.width || before == now else { return }
    page.scrollTo(y: max(start + read * max(now.height - start, 1), 0))
  }

  // As high as the buttons that stand there over every page.
  private var foot: some View {
    Button {} label: { SavePager.round("xmark") }.buttonStyle(.glass).buttonBorderShape(.circle).padding(.vertical, 8).hidden()
  }

  private func strip(_ stand: SaveStand, above hinge: CGFloat? = nil) -> some View {
    Pages(ids: pictures, shown: shown, size: stand.picture, ready: isShown ? 1 : 0, within: true, turn: show) { picture in
      ZoomablePicture(
        picture: picture, name: save.title, hinge: hinge, look: look,
        zoomed: Binding(get: { picture == shown && zoomed }, set: { if picture == shown { zoomed = $0 } })
      )
      // Zoomed, a picture reaches over the whole page, where those beside it would show.
      .opacity(zoomed && picture != shown ? 0 : 1)
    }
    .frame(width: stand.picture.width, height: stand.picture.height)
    .scrollClipDisabled()
    // A zoomed picture pans under the finger; the strip waits until it is whole again.
    .scrollDisabled(zoomed)
    .clipShape(PictureEdge(open: zoomed))
    // Beside facts longer than itself it stays in sight as they pass.
    .visualEffect { [slack = max((stand.kind == .across ? high.facts : high.page - SaveStand.margin) - stand.picture.height, 0), kind = stand.kind] picture, here in
      picture.offset(y: kind == .under ? 0 : min(max(SaveStand.margin - here.frame(in: .scrollView(axis: .vertical)).minY, 0), slack))
    }
    .zIndex(1)
  }

  // A small picture tapped shows large.
  private func enlarge(_ picture: String, _ stand: SaveStand) {
    show(picture)
    // Beside the words the large one is in sight already.
    guard stand.kind != .beside else { return }
    read = -.infinity
    Motion.change(moves: true) { page.scrollTo(edge: .top) }
  }

  private func show(_ key: String) {
    guard key != shown else { return }
    zoomed = false
    shown = key
    AccessibilityNotification.PageScrolled("Picture \(at + 1) of \(pictures.count)").post()
  }

  private var facts: some View {
    VStack(alignment: .leading, spacing: 10) {
      let origin = iconMissing ? save.site.map { "\($0) · \(save.origin)" } ?? save.origin : save.origin
      HStack(spacing: 8) {
        SmallPicture(address: save.icon, fill: false, onMissing: { iconMissing = $0 }) {
          Image(systemName: save.symbol).font(.footnote)
        }
        .frame(width: 20, height: 20)
        .clipShape(.icon(20))
        Text(origin).font(.subheadline).foregroundStyle(.secondary)
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(save.site.map { "\($0), \(save.origin)" } ?? save.origin)
      Text(save.title).font(.title3.weight(.semibold)).accessibilityAddTraits(.isHeader)
      if let reason = save.reason { Text(reason).font(.subheadline.weight(.medium)) }
      if !save.summary.isEmpty { Text(save.summary).font(.subheadline).foregroundStyle(.secondary) }
      if !save.tags.isEmpty {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) { tags }
          VStack(alignment: .leading, spacing: 6) { tags }
        }
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var tags: some View {
    ForEach(save.tags, id: \.self) { tag in
      Text(tag).font(.footnote.weight(.medium)).lineLimit(1).foregroundStyle(accent)
        .padding(.horizontal, 10).padding(.vertical, 4)
        .background(Color(uiColor: .secondarySystemBackground), in: .capsule)
    }
  }

  // Every picture small, smaller where there are many.
  private func frames(_ stand: SaveStand) -> some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: pictures.count > 12 ? 44 : 60), spacing: 4)], spacing: 4) {
      ForEach(pictures, id: \.self) { picture in
        Button {
          enlarge(picture, stand)
        } label: {
          SmallPicture(address: "\(picture)&size=wall", fill: true) { Color.clear }
            .aspectRatio((shape ?? 1) > 1.2 ? 4 / 3 : 3 / 4, contentMode: .fit)
            .background(Color(uiColor: .secondarySystemBackground))
            .clipShape(.small)
            .overlay { RoundedRectangle.small.strokeBorder(accent, lineWidth: picture == shown ? 2 : 0) }
        }
        .buttonStyle(.plain)
      }
    }
    // One stop for VoiceOver, however many there are, where a swipe up or down turns the picture.
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("Picture")
    .accessibilityValue("\(at + 1) of \(pictures.count)")
    .accessibilityAdjustableAction { way in
      let next = at + (way == .increment ? 1 : -1)
      guard pictures.indices.contains(next) else { return }
      show(pictures[next])
    }
  }

  // What it says, then every picture small.
  private func words(_ stand: SaveStand) -> some View {
    VStack(alignment: .leading, spacing: SaveStand.margin) {
      note
      if pictures.count > 1 { frames(stand) }
    }
    .environment(\.wordsWidth, stand.words)
    // Those beside the shown one ask for no picture before they are turned to.
    .environment(\.placedPicture, isShown ? PlacedPicture { enlarge($0, stand) } : nil)
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

// How a save lies on the page it has: its facts under the picture on a narrow page or under a wide picture, else beside it, with what it
// says under both where the page is tall.
private struct SaveStand: Equatable {
  enum Kind { case across, beside, under }

  static let margin: CGFloat = 16
  // How high the floating buttons stand, kept free when sizing the picture so facts stay in sight.
  static let foot: CGFloat = 64

  let kind: Kind
  // Whether the screen keeps a strip beside the page for its clock, which then takes the buttons too.
  let strip: Bool
  let picture: CGSize
  // How wide the picture's side is, at the end of which it stands.
  let side: CGFloat
  // How wide the facts are, and what it says.
  let column: CGFloat
  let words: CGFloat

  init(_ page: GeometryProxy, shape: CGFloat?, fold: CGFloat?, large: Bool) {
    strip = page.safeAreaInsets.strip != nil
    let room = CGSize(width: page.size.width, height: page.size.height - (strip ? 0 : Self.foot))
    let inner = room.width - 2 * Self.margin
    guard let shape else {
      kind = .under
      picture = .zero
      side = 0
      column = min(inner, 640)
      words = column
      return
    }
    let sideways = room.width > room.height
    guard !large, sideways || (room.width > 560 && shape < 1.2) else {
      kind = .under
      picture = Self.whole(shape, in: CGSize(width: inner, height: room.height * 0.55))
      side = picture.width
      column = inner
      words = inner
      return
    }
    kind = sideways ? .beside : .across
    // Sideways the margin between the two lies on the fold.
    let half = sideways ? fold.map { $0 - 1.5 * Self.margin } : nil
    picture = Self.whole(shape, in: CGSize(width: half ?? inner * 0.53, height: sideways ? room.height - Self.margin : room.height * 0.72))
    side = half ?? picture.width
    column = inner - side - Self.margin
    words = sideways ? column : inner
  }

  // Half open on a table: the picture takes the half above the hinge, the facts the one below.
  init(table half: CGSize, shape: CGFloat?) {
    kind = shape == nil ? .beside : .under
    strip = false
    column = half.width - 2 * Self.margin
    words = column
    picture = shape.map { Self.whole($0, in: CGSize(width: half.width - 2 * Self.margin, height: half.height - 2 * Self.margin)) } ?? .zero
    side = picture.width
  }

  // As large as fits, in whole points, as the strip is laid out, whose turns are counted in pages of this width.
  private static func whole(_ shape: CGFloat, in room: CGSize) -> CGSize {
    let height = min(room.width / shape, room.height)
    return CGSize(width: (height * shape).rounded(), height: height.rounded())
  }

  // Where the facts start.
  var start: CGFloat { kind == .under && picture != .zero ? picture.height + Self.margin : 0 }
}

// The picture, the facts and what the save says, in this order.
private struct SaveLayout: Layout {
  let stand: SaveStand

  private func frames(_ width: CGFloat, _ parts: Subviews) -> [CGRect] {
    let gap = SaveStand.margin
    func height(_ part: Int, _ width: CGFloat) -> CGFloat { parts[part].sizeThatFits(ProposedViewSize(width: width, height: nil)).height }
    let under = stand.kind == .under
    let picture = CGRect(origin: CGPoint(x: under ? (width - stand.picture.width) / 2 : gap + stand.side - stand.picture.width, y: gap), size: stand.picture)
    let x = under ? (width - stand.column) / 2 : gap + stand.side + gap
    let y = under && stand.picture != .zero ? picture.maxY + gap : gap
    let facts = CGRect(x: x, y: y, width: stand.column, height: height(1, stand.column))
    let across = stand.kind == .across
    return [
      picture, facts,
      CGRect(
        x: across ? gap : x, y: (across ? max(picture.maxY, facts.maxY) : facts.maxY) + gap, width: stand.words, height: height(2, stand.words))
    ]
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions().width
    let frames = frames(width, subviews)
    return CGSize(width: width, height: max(frames[0].maxY, frames[2].maxY + SaveStand.margin))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (part, frame) in zip(subviews, frames(bounds.width, subviews)) {
      part.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
    }
  }
}

// The buttons one over the other in the strip the screen keeps for its clock, at whichever end the clock leaves free; another try stands
// furthest from that end, where it moves none of the rest.
private struct SideStrip<Buttons: View, Again: View>: View {
  let insets: EdgeInsets
  let buttons: Buttons
  let again: Again

  var body: some View {
    let leading = insets.leading > insets.trailing
    // Only a view that reaches under the clock is told where it is.
    GeometryReader { screen in
      let low = screen.reservedRegions(kind: .occlusion).contains { $0.frame.midY > screen.size.height / 2 }
      VStack(spacing: 12) {
        if !low { again }
        buttons
        if low { again }
      }
      .frame(width: leading ? insets.leading : insets.trailing)
      .padding(.vertical, 20)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: Alignment(horizontal: leading ? .leading : .trailing, vertical: low ? .top : .bottom))
    }
    .ignoresSafeArea()
  }
}

// A picture's own corners, or none while it is zoomed over the whole page.
private struct PictureEdge: Shape {
  let open: Bool

  func path(in rect: CGRect) -> Path {
    open ? Path(rect.insetBy(dx: -4000, dy: -4000)) : RoundedRectangle.picture.path(in: rect)
  }
}

struct PlacedPicture { let show: (String) -> Void }

extension EnvironmentValues {
  // Shows a picture placed among the words large; none where the save is not the one shown.
  @Entry var placedPicture: PlacedPicture?
}

final class NotePictureProps: UIBaseViewProps {
  // Its key, width over height and what it shows.
  @Field var picture = ""
  @Field var shape = 1.0
  @Field var label = ""
  // Beside its words; else as wide as they are.
  @Field var small = false
}

// A picture where the words place it, whole; a tap shows it large above them.
struct NotePictureView: ExpoSwiftUI.View {
  @ObservedObject var props: NotePictureProps
  @Environment(\.placedPicture) private var enlarge
  @Environment(\.wordsWidth) private var width

  init(props: NotePictureProps) {
    self.props = props
  }

  var body: some View {
    let shape = max(props.shape, 0.2)
    let room = props.small ? CGSize(width: 72, height: 120) : CGSize(width: width, height: 360)
    let height = min(room.width / shape, room.height)
    Button { enlarge?.show(props.picture) } label: {
      SmallPicture(address: props.small ? "\(props.picture)&size=wall" : enlarge.map { _ in props.picture }, fill: props.small, longest: props.small ? 320 : 1600) { Color.clear }
        .frame(width: props.small ? room.width : height * shape, height: height)
        .background(Color(uiColor: .secondarySystemBackground))
        .clipShape(props.small ? .small : .picture)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(props.label)
  }
}

// A picture small, once it is there; without an address, or while it is missing, what stands for it.
private struct SmallPicture<Rest: View>: View {
  let address: String?
  let fill: Bool
  var longest = 320
  var onMissing: ((Bool) -> Void)? = nil
  @ViewBuilder let rest: Rest
  @State private var image: UIImage?
  @State private var missing = false

  var body: some View {
    Color.clear
      .overlay {
        if let image {
          Image(uiImage: image).resizable().aspectRatio(contentMode: fill ? .fill : .fit).allowsHitTesting(false)
        } else if missing || address == nil {
          rest
        }
      }
      .clipped()
      .contentShape(.rect)
      .task(id: address) {
        missing = false
        onMissing?(false)
        guard let address else { return }
        await Thumbnails.image(address, longest: longest, rest: .milliseconds(200)) { loaded in
          image = loaded
          missing = loaded == nil
          onMissing?(missing)
        }
      }
  }
}

// One picture, fitted whole, that a pinch or double tap zooms and a drag then pans: the rendition its tile
// drew shows at once, then the viewer's sharper one takes its place.
private struct ZoomablePicture: View {
  let picture: String
  let name: String
  // How far down the screen the hinge is, on a half-open table.
  let hinge: CGFloat?
  let look: Look
  @Binding var zoomed: Bool
  @State private var missing = false

  var body: some View {
    ZoomScroll(picture: picture, name: name, hinge: hinge, look: look, zoomed: $zoomed, missing: $missing)
      .overlay {
        if missing { Text("Picture unavailable").foregroundStyle(.white.opacity(0.7)).accessibilityHidden(true) }
      }
  }
}

// How far the picture shown is zoomed, and the point of it, in shares of its page, in the middle of the screen.
@MainActor
private final class Look {
  var scale: CGFloat = 1
  var middle = CGPoint(x: 0.5, y: 0.5)
}

private struct ZoomScroll: UIViewRepresentable {
  let picture: String
  let name: String
  let hinge: CGFloat?
  let look: Look
  @Binding var zoomed: Bool
  @Binding var missing: Bool

  func makeCoordinator() -> Coordinator {
    Coordinator(look: look, zoomed: $zoomed, missing: $missing)
  }

  func makeUIView(context: Context) -> PictureScroll {
    let scroll = PictureScroll()
    // Each change of the page's size, as the phone folds or turns, fits the picture again.
    scroll.laidOut = { [weak coordinator = context.coordinator] scroll in coordinator?.layout(scroll) }
    scroll.delegate = context.coordinator
    scroll.minimumZoomScale = 1
    scroll.maximumZoomScale = 4
    scroll.bouncesZoom = true
    scroll.showsVerticalScrollIndicator = false
    scroll.showsHorizontalScrollIndicator = false
    scroll.contentInsetAdjustmentBehavior = .never
    scroll.backgroundColor = .clear
    // Zoomed, it reaches over the whole page.
    scroll.clipsToBounds = false
    let image = UIImageView()
    image.contentMode = .scaleAspectFit
    image.isAccessibilityElement = true
    image.accessibilityTraits = .image
    scroll.addSubview(image)
    context.coordinator.image = image
    let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.toggle(_:)))
    doubleTap.numberOfTapsRequired = 2
    doubleTap.delegate = scroll
    scroll.addGestureRecognizer(doubleTap)
    scroll.touches = [scroll.panGestureRecognizer, scroll.pinchGestureRecognizer, doubleTap].compactMap(\.self)
    return scroll
  }

  func updateUIView(_ scroll: PictureScroll, context: Context) {
    let coordinator = context.coordinator
    coordinator.zoomed = $zoomed
    coordinator.missing = $missing
    scroll.hinge = hinge
    coordinator.image?.accessibilityLabel = missing ? "\(name), picture unavailable" : name
    coordinator.show(picture, in: scroll)
    // A page turned away from is shown whole again.
    if !zoomed, !scroll.isZooming {
      if scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
      scroll.reach(false)
    }
  }

  final class Coordinator: NSObject, UIScrollViewDelegate {
    var zoomed: Binding<Bool>
    var missing: Binding<Bool>
    private let look: Look
    weak var image: UIImageView?
    private var picture: String?
    private var fitted = CGSize.zero
    // Whether the page puts the picture back to where it was looked at, which is no new place.
    private var placing = false
    private var task: Task<Void, Never>?

    init(look: Look, zoomed: Binding<Bool>, missing: Binding<Bool>) {
      self.look = look
      self.zoomed = zoomed
      self.missing = missing
    }

    deinit { task?.cancel() }

    func show(_ picture: String, in scroll: PictureScroll) {
      defer { layout(scroll) }
      guard picture != self.picture else { return }
      self.picture = picture
      task?.cancel()
      image?.image = Thumbnails.kept(picture)
      task = Task { @MainActor [weak self, weak scroll] in
        await Thumbnails.image(picture) { found in
          guard let self else { return }
          if let found {
            self.image?.image = found
            if let scroll { self.layout(scroll) }
          }
          self.missing.wrappedValue = self.image?.image == nil
        }
      }
    }

    // The picture fills the page, fitted; zoomed, it stays centred while smaller than the page.
    func layout(_ scroll: PictureScroll) {
      guard let image, scroll.bounds.size != .zero else { return }
      if scroll.bounds.size != fitted {
        fitted = .zero
        scroll.zoomScale = 1
        fitted = scroll.bounds.size
        image.frame = CGRect(origin: .zero, size: fitted)
        scroll.contentSize = fitted
        if zoomed.wrappedValue {
          placing = true
          look(again: scroll)
          // The page around it takes its place on the screen only after.
          DispatchQueue.main.async { [weak self, weak scroll] in
            guard let self, let scroll else { return }
            if self.zoomed.wrappedValue { self.look(again: scroll) }
            self.placing = false
            // Turned as it only began to grow, it stays whole.
            if self.look.scale == 1 { self.zoomed.wrappedValue = false }
          }
        }
      }
      center(scroll)
      image.layer.mask = zoomed.wrappedValue ? nil : corners(image)
    }

    // One of another shape than the page keeps is smaller than its view, and has its corners where it ends itself.
    private func corners(_ view: UIImageView) -> CALayer? {
      guard let size = view.image?.size, size.width > 0, size.height > 0 else { return nil }
      let scale = min(view.bounds.width / size.width, view.bounds.height / size.height)
      let whole = view.bounds.insetBy(dx: (view.bounds.width - size.width * scale) / 2, dy: (view.bounds.height - size.height * scale) / 2)
      let mask = CAShapeLayer()
      mask.path = RoundedRectangle.picture.path(in: whole).cgPath
      return mask
    }

    // On a page of another size it shows as large as it was, about the same point.
    private func look(again scroll: PictureScroll) {
      guard let image else { return }
      scroll.zoomScale = look.scale
      scroll.reach(true)
      center(scroll)
      let (now, room) = (middle(of: scroll), scroll.contentInset)
      func stand(_ at: CGFloat, _ low: CGFloat, _ high: CGFloat) -> CGFloat { max(min(at, high), low) }
      scroll.contentOffset = CGPoint(
        x: stand(scroll.contentOffset.x + look.middle.x * image.frame.width - now.x, -room.left, image.frame.width + room.right - scroll.bounds.width),
        y: stand(scroll.contentOffset.y + look.middle.y * image.frame.height - now.y, -room.top, image.frame.height + room.bottom - scroll.bounds.height))
    }

    // What shows the zoomed picture: the screen, or the half above the hinge.
    private func screen(_ scroll: UIScrollView) -> CGSize? {
      scroll.window.map { CGSize(width: $0.bounds.width, height: (scroll as? PictureScroll)?.hinge ?? $0.bounds.height) }
    }

    // Where on the zoomed picture the middle of that is.
    private func middle(of scroll: UIScrollView) -> CGPoint {
      screen(scroll).map { scroll.convert(CGPoint(x: $0.width / 2, y: $0.height / 2), from: nil) } ?? .zero
    }

    private func keep(_ scroll: UIScrollView) {
      guard let image, !placing, scroll.window != nil, scroll.bounds.size == fitted, scroll.zoomScale > 1 else { return }
      let middle = middle(of: scroll)
      look.scale = scroll.zoomScale
      look.middle = CGPoint(x: middle.x / image.frame.width, y: middle.y / image.frame.height)
    }

    func scrollViewDidScroll(_ scroll: UIScrollView) {
      if scroll.isTracking || scroll.isDecelerating { keep(scroll) }
    }

    // As it grows, a picture moves from its place on the page to the middle of the screen, and pans no further than the screen's edges.
    private func center(_ scroll: UIScrollView) {
      guard let image, let screen = screen(scroll) else { return }
      let place = scroll.convert(scroll.bounds, to: nil)
      // What the edges of one side give way: all of it once the picture fills the screen or is twice its size.
      func edges(_ grown: CGFloat, _ from: ClosedRange<CGFloat>, _ to: CGFloat) -> (CGFloat, CGFloat) {
        let size = from.upperBound - from.lowerBound
        let way = min(to - size, size)
        let share = way > 0 ? min(max((grown - size) / way, 0), 1) : 0
        let spare = max(to - grown, 0) / 2
        return ((spare - from.lowerBound) * share, (from.upperBound - to + spare) * share)
      }
      let across = edges(image.frame.width, place.minX...place.maxX, screen.width)
      let down = edges(image.frame.height, place.minY...place.maxY, screen.height)
      scroll.contentInset = UIEdgeInsets(top: down.0, left: across.0, bottom: down.1, right: across.1)
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

    func scrollViewDidZoom(_ scroll: UIScrollView) {
      center(scroll)
      if scroll.zoomScale > 1.01, !zoomed.wrappedValue { zoomed.wrappedValue = true }
    }

    func scrollViewDidEndZooming(_ scroll: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
      // Whole again only once it has come to rest, so that it shrinks back uncut under the same fingers.
      if scale <= 1.01 { (look.scale, zoomed.wrappedValue) = (1, false) }
      (scroll as? PictureScroll)?.reach(scale > 1.01)
      // Once it is back within its edges.
      DispatchQueue.main.async { [weak self, weak scroll] in
        if let scroll { self?.keep(scroll) }
      }
    }

    // A double tap zooms to where it landed, or back to the whole picture.
    @objc func toggle(_ gesture: UITapGestureRecognizer) {
      guard let image, let scroll = image.superview as? UIScrollView else { return }
      // Without an animation iOS never says that it ended.
      defer { if Motion.still { scrollViewDidEndZooming(scroll, with: image, atScale: scroll.zoomScale) } }
      if scroll.zoomScale > 1 {
        scroll.setZoomScale(1, animated: !Motion.still)
        return
      }
      let point = gesture.location(in: image)
      let scale: CGFloat = 2.5
      let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
      scroll.zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: !Motion.still)
    }
  }
}

// A picture's scroll view, which says when it is laid out, so that the picture fits a page that only now has its size.
private final class PictureScroll: UIScrollView, UIGestureRecognizerDelegate {
  // How far down the screen the hinge is, on a half-open table; what is below it keeps its own touches.
  var hinge: CGFloat?
  var laidOut: ((PictureScroll) -> Void)?
  var touches: [UIGestureRecognizer] = []

  override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
    gesture.location(in: nil).y < hinge ?? .infinity && super.gestureRecognizerShouldBegin(gesture)
  }

  // Zoomed over the whole screen, it is touched anywhere on it.
  func reach(_ whole: Bool) {
    guard let place = whole ? window : self, touches.first?.view != place else { return }
    touches.forEach(place.addGestureRecognizer)
  }

  override func willMove(toWindow window: UIWindow?) {
    super.willMove(toWindow: window)
    if window == nil { reach(false) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    laidOut?(self)
  }
}
