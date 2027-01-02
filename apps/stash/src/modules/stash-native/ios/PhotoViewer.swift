internal import DeslopComponents
internal import ExpoModulesCore
internal import ExpoUI
import SwiftUI
import UIKit

// The saves over everything, one to a page in the wall's order, a swipe turning to the next. In a bar at the foot stand where the shown one
// is from, its post, its delete and ✕, and, while it is stuck, another try. ✕ or a swipe down closes it back into its tile.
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
          SavePage(save: save, note: notes.first { $0.props.save == id }, isShown: id == shown, accent: accent, crease: crease, fold: room.fold)
          .safeAreaPadding(insets)
          .contextMenu { CopyLinkButton(save.copyLink) }
        }
      }
      .scrollDisabled(asking)
      .ignoresSafeArea()
      // From the corner: centred, a page with more room kept free below it than above would hang half of that too high.
      .frame(width: room.size.width, height: room.size.height, alignment: .topLeading)
      .overlay(alignment: .bottom) { if crease != nil || insets.strip == nil { SaveBar(save: save, buttons: buttons, again: again) } }
      .overlay { if crease == nil, insets.strip != nil { SideStrip(insets: insets, buttons: buttons, again: again) } }
    }
    .background(Color.black.ignoresSafeArea())
    .preferredColorScheme(.dark)
    .closes(close)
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
    .foregroundStyle(.white)
  }

  @ViewBuilder
  private var again: some View {
    if let save, save.retries {
      Button { act("retry", save.id) } label: { Self.round("arrow.clockwise").foregroundStyle(.black) }
        .buttonStyle(.glassProminent).buttonBorderShape(.circle).disabled(save.waits).accessibilityLabel("Retry \(save.title)")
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
          ZStack { if id == shown || abs(index - (passing ?? at)) <= 1 { page(id) } }
            .frame(width: size.width, height: size.height)
            .accessibilityHidden(id != shown)
        }
      }
      .scrollTargetLayout()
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

// Where the save is from, and its buttons in reach of a thumb, in a bar of their own that no words run under.
private struct SaveBar<Buttons: View, Again: View>: View {
  // Without what is around a button of its size.
  static var height: CGFloat { 52 }
  let save: OpenedSave?
  let buttons: Buttons
  let again: Again

  var body: some View {
    HStack(spacing: 4) {
      if let save { Origin(save: save) }
      Spacer(minLength: 8)
      again.padding(.trailing, 4)
      buttons.buttonStyle(.plain).frame(width: 44, height: 44).contentShape(.rect)
    }
    .padding(.leading, SavePack.gap)
    .padding(.trailing, 8)
    .frame(height: Self.height)
    .background { Color.black.ignoresSafeArea(edges: .bottom) }
    .overlay(alignment: .top) { Divider() }
  }
}

// Where a save is from and since when, by its site's logo.
private struct Origin: View {
  let save: OpenedSave
  // Whether the site's logo failed to load, so its name returns beside the age.
  @State private var iconMissing = false

  var body: some View {
    HStack(spacing: 8) {
      SmallPicture(address: save.icon, fill: false, onMissing: { iconMissing = $0 }) {
        Image(systemName: save.symbol).font(.footnote)
      }
      .frame(width: 20, height: 20)
      .clipShape(.icon(20))
      Text(iconMissing ? save.site.map { "\($0) · \(save.origin)" } ?? save.origin : save.origin)
        .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(save.site.map { "\($0), \(save.origin)" } ?? save.origin)
  }
}

// What a tap on a picture of the page asks for, and where the picture then grows from.
struct PictureOpening {
  let zoom: Namespace.ID
  let open: (String) -> Void
}

extension EnvironmentValues {
  // None where the save is not the one shown, whose pictures wait.
  @Entry var pictureOpening: PictureOpening?
}

// One save on black: its picture large with what it is beside it, and what it says packed around them. A tap on a picture opens it whole.
struct SavePage: View {
  let save: OpenedSave
  let note: NotePart?
  // One beside the shown one has only the picture it opens on.
  let isShown: Bool
  let accent: Color
  // Where the hinge divides the page half open on a table, and where it folds sideways, which one beside the screen could not tell.
  let crease: Crease?
  let fold: CGFloat?
  @State private var page = ScrollPosition(edge: .top)
  // The block read, and the point of it in the middle of the screen, which a fold puts back there while its lines break anew; at the top, none.
  @State private var read: (block: Int, share: CGFloat)?
  @State private var places = SavePlaces()
  // The picture opened whole.
  @State private var opened: Opened?
  @Namespace private var zoom
  // The narrowest column a line reads well in.
  @ScaledMetric(relativeTo: .subheadline) private var least: CGFloat = 272
  @Environment(\.horizontalSizeClass) private var width

  private struct Opened: Identifiable {
    let id = 0
    var picture: String
  }

  // The large one, and its width over its height: its tile has drawn it already, and one opened by an alert may come later, in the shape of most.
  private var lead: (picture: String, shape: CGFloat)? {
    guard save.pictures.indices.contains(save.opens) else { return nil }
    let picture = save.pictures[save.opens]
    let size = Thumbnails.kept(picture)?.size ?? CGSize(width: 3, height: 4)
    return (picture, min(max(save.shape.map { CGFloat($0) } ?? size.width / max(size.height, 1), 0.4), 6))
  }

  var body: some View {
    HingeStage(at: crease) {
      if let lead {
        PictureButton(picture: lead.picture, label: save.title, fill: false).padding(SavePack.gap)
      }
    } rest: {
      GeometryReader { room in
        words(SavePack.Room(size: CGSize(width: room.size.width, height: room.size.height - SaveBar<EmptyView, EmptyView>.height), least: least), lead: nil, bar: true)
      }
    } regular: {
      GeometryReader { room in
        let insets = room.safeAreaInsets
        let bar = insets.strip == nil
        words(
          SavePack.Room(
            size: CGSize(width: room.size.width, height: room.size.height - (bar ? SaveBar<EmptyView, EmptyView>.height : 0)), over: insets.top, least: least),
          lead: lead, bar: bar, bleed: insets.leading < 40 ? insets.leading : 0)
      }
    }
    .environment(\.pictureOpening, isShown ? PictureOpening(zoom: zoom) { opened = Opened(picture: $0) } : nil)
    .fullScreenCover(item: $opened) { shown in
      WholePictures(pictures: save.pictures, name: save.title, shown: shown.picture, turn: { opened?.picture = $0 }, close: { opened = nil })
        .navigationTransition(.zoom(sourceID: shown.picture, in: zoom))
    }
    // Read again while it is open, a save has its pictures under new keys: the one in the same place shows.
    .onChange(of: save.pictures) { before, now in
      guard let picture = opened?.picture, !now.contains(picture) else { return }
      opened = now.isEmpty ? nil : Opened(picture: now[min(before.firstIndex(of: picture) ?? 0, now.count - 1)])
    }
  }

  private func words(_ room: SavePack.Room, lead: (picture: String, shape: CGFloat)?, bar: Bool, bleed: CGFloat = 0) -> some View {
    ScrollView {
      SaveLayout(room: room, shape: lead?.shape, whole: !(note?.props.waits ?? false), bleed: bleed, places: places) {
        if let lead { PictureButton(picture: lead.picture, label: save.title, edge: Rectangle()).hingeSecondHalf() }
        facts(origin: !bar).hingeSecondHalf()
        note.hingeSecondHalf()
      }
      .hingePage(fold: width == .regular && crease == nil ? fold : nil)
    }
    .scrollPosition($page)
    .scrollIndicators(.hidden)
    .scrollBounceBehavior(.basedOnSize)
    .onScrollPhaseChange { before, _, context in
      if before == .interacting || before == .decelerating { reads(context.geometry) }
    }
    .onScrollGeometryChange(for: CGSize.self, of: \.contentSize) { before, now in
      if before.width != now.width { stay(room) }
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: bar ? SaveBar<EmptyView, EmptyView>.height : 0) }
  }

  // Only a finger says what is read: a page folded shorter shows less of it, and has it back when it is long again.
  private func reads(_ scroll: ScrollGeometry) {
    guard scroll.contentOffset.y + scroll.contentInsets.top > 1 else { return read = nil }
    let middle = scroll.contentOffset.y + scroll.containerSize.height / 2
    let near = places.frames.enumerated().min { abs($0.element.midY - middle) < abs($1.element.midY - middle) }
    read = near.map { ($0.offset, min(max((middle - $0.element.minY) / max($0.element.height, 1), 0), 1)) }
  }

  // New, folded or turned, once its blocks have their places.
  private func stay(_ room: SavePack.Room) {
    guard let read, places.frames.indices.contains(read.block) else { return page.scrollTo(edge: .top) }
    let block = places.frames[read.block]
    page.scrollTo(y: max(block.minY + read.share * block.height - room.size.height / 2, 0))
  }

  private func facts(origin: Bool) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      if origin { Origin(save: save) }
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
}

// A picture of the page, cut to its place from its top, or whole in it; a tap opens it.
private struct PictureButton<Edge: Shape>: View {
  let picture, label: String
  var fill = true
  // Among others in a row, its tile's copy will do.
  var small = false
  let edge: Edge
  @Environment(\.pictureOpening) private var opening
  @Namespace private var none

  init(picture: String, label: String, fill: Bool = true, small: Bool = false, edge: Edge = RoundedRectangle.picture) {
    (self.picture, self.label, self.fill, self.small, self.edge) = (picture, label, fill, small, edge)
  }

  var body: some View {
    Button { opening?.open(picture) } label: {
      SmallPicture(address: small ? "\(picture)&size=wall" : picture, fill: fill, longest: small ? 640 : 1600) { Color.clear }
        .background { if fill { Color(uiColor: .secondarySystemBackground) } }
        .clipShape(edge)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
    .accessibilityAddTraits(.isImage)
    .matchedTransitionSource(id: picture, in: opening?.zoom ?? none)
  }
}

final class PictureRowProps: UIBaseViewProps {
  // Each by its key, what it shows and its width over its height, as JSON.
  @Field var row = ""
}

// Pictures of one height that fill the width of their words; a tap opens one whole.
struct PictureRowView: ExpoSwiftUI.View {
  private struct Placed: Decodable {
    let label, picture: String
    let shape: CGFloat
  }

  @ObservedObject var props: PictureRowProps
  @Environment(\.pictureOpening) private var opening

  init(props: PictureRowProps) {
    self.props = props
  }

  var body: some View {
    let row = [Placed](prop: props.row) ?? []
    RowLayout(shapes: row.map(\.shape)) {
      ForEach(row, id: \.picture) { placed in
        // A save beside the shown one asks for none of them before it is turned to.
        if opening == nil {
          RoundedRectangle.picture.fill(Color(uiColor: .secondarySystemBackground))
        } else if row.count > 1 {
          PictureButton(picture: placed.picture, label: placed.label, small: true, edge: RoundedRectangle.small)
        } else {
          PictureButton(picture: placed.picture, label: placed.label)
        }
      }
    }
  }
}

// At one height, each as wide as its shape then asks, and a little higher or lower where it is given that.
private struct RowLayout: Layout {
  let shapes: [CGFloat]
  private static let gap: CGFloat = 4

  private func own(_ width: CGFloat) -> CGFloat {
    max(width - Self.gap * CGFloat(shapes.count - 1), 1) / max(shapes.reduce(0, +), 0.1)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 0
    let own = own(width)
    return CGSize(width: width, height: proposal.height.map { min(max($0, own * 0.75), own * 1.125) } ?? own)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var x = bounds.minX
    let own = own(bounds.width)
    for (part, shape) in zip(subviews, shapes) {
      part.place(at: CGPoint(x: x, y: bounds.minY), proposal: ProposedViewSize(width: own * shape, height: bounds.height))
      x += own * shape + Self.gap
    }
  }
}

// A save's pictures whole over the page, one at a time: a swipe turns to the next, a pinch or double tap zooms in, and ✕ or a swipe down
// leads back into the one shown.
private struct WholePictures: View {
  let pictures: [String]
  let name, shown: String
  let turn: (String) -> Void
  let close: () -> Void
  @State private var zoomed = false
  // What a fold keeps of the zoom.
  @State private var look = Look()
  @Environment(\.horizontalSizeClass) private var width

  var body: some View {
    GeometryReader { room in
      let insets = room.safeAreaInsets
      let crease = Crease.horizontal(in: room, open: width == .regular)
      let size = CGSize(
        width: room.size.width + insets.leading + insets.trailing,
        height: crease.map { $0.top + insets.top } ?? room.size.height + insets.top + insets.bottom)
      Pages(ids: pictures, shown: shown, size: size, turn: show) { picture in
        ZoomablePicture(
          picture: picture, name: name, look: look,
          zoomed: Binding(get: { picture == shown && zoomed }, set: { if picture == shown { zoomed = $0 } }))
      }
      // A zoomed picture pans under the finger; the others wait until it is whole again.
      .scrollDisabled(zoomed)
      .frame(width: size.width, height: size.height)
      .ignoresSafeArea()
      .frame(width: room.size.width, height: room.size.height, alignment: .topLeading)
      .overlay(alignment: .bottomTrailing) {
        Button(action: close) { SavePager.round("xmark") }.buttonStyle(.glass).buttonBorderShape(.circle).accessibilityLabel("Close picture").padding(8)
      }
    }
    .background(Color.black.ignoresSafeArea())
    .preferredColorScheme(.dark)
    // Pinched in, a drag pans the picture; whole, it is the system's own way back.
    .interactiveDismissDisabled(zoomed)
    .closes(onFlick: !zoomed, close)
    .onChange(of: shown) { zoomed = false }
    .accessibilityAction(.escape, close)
    .accessibilityAdjustableAction { way in
      let next = (pictures.firstIndex(of: shown) ?? 0) + (way == .increment ? 1 : -1)
      if pictures.indices.contains(next) { show(pictures[next]) }
    }
  }

  private func show(_ picture: String) {
    guard picture != shown else { return }
    turn(picture)
    AccessibilityNotification.PageScrolled("Picture \((pictures.firstIndex(of: picture) ?? 0) + 1) of \(pictures.count)").post()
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
        buttons.buttonStyle(.glass).buttonBorderShape(.circle)
        if low { again }
      }
      .frame(width: leading ? insets.leading : insets.trailing)
      .padding(.vertical, 20)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: Alignment(horizontal: leading ? .leading : .trailing, vertical: low ? .top : .bottom))
    }
    .ignoresSafeArea()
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
      .overlay(alignment: fill ? .top : .center) {
        // Its tile's copy until the whole one is there, and where that cannot come.
        if let image = image ?? (longest > 640 ? address.flatMap(Thumbnails.kept) : nil) {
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
  let picture, name: String
  let look: Look
  @Binding var zoomed: Bool
  @State private var missing = false

  var body: some View {
    ZoomScroll(picture: picture, name: name, look: look, zoomed: $zoomed, missing: $missing)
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
  let picture, name: String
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
    let image = UIImageView()
    image.contentMode = .scaleAspectFit
    image.isAccessibilityElement = true
    image.accessibilityTraits = .image
    scroll.addSubview(image)
    context.coordinator.image = image
    let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.toggle(_:)))
    doubleTap.numberOfTapsRequired = 2
    scroll.addGestureRecognizer(doubleTap)
    return scroll
  }

  func updateUIView(_ scroll: PictureScroll, context: Context) {
    let coordinator = context.coordinator
    coordinator.zoomed = $zoomed
    coordinator.missing = $missing
    coordinator.image?.accessibilityLabel = missing ? "\(name), picture unavailable" : name
    coordinator.show(picture, in: scroll)
    // A page turned away from is shown whole again.
    if !zoomed, !scroll.isZooming, scroll.zoomScale > 1 { scroll.setZoomScale(1, animated: false) }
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
      task = Task { @MainActor [weak self] in
        await Thumbnails.image(picture) { found in
          guard let self else { return }
          if let found { self.image?.image = found }
          self.missing.wrappedValue = self.image?.image == nil
        }
      }
    }

    // The picture fills the page, fitted. On a page of another size it shows as large as it was, about the same point.
    func layout(_ scroll: PictureScroll) {
      guard let image, scroll.bounds.size != .zero, scroll.bounds.size != fitted else { return }
      fitted = .zero
      scroll.zoomScale = 1
      fitted = scroll.bounds.size
      image.frame = CGRect(origin: .zero, size: fitted)
      scroll.contentSize = fitted
      guard zoomed.wrappedValue else { return }
      placing = true
      scroll.zoomScale = look.scale
      func stand(_ middle: CGFloat, _ whole: CGFloat, _ room: CGFloat) -> CGFloat { max(min(middle * whole - room / 2, whole - room), 0) }
      scroll.contentOffset = CGPoint(
        x: stand(look.middle.x, image.frame.width, fitted.width), y: stand(look.middle.y, image.frame.height, fitted.height))
      placing = false
      // Turned as it only began to grow, it stays whole.
      if look.scale == 1 { DispatchQueue.main.async { [weak self] in self?.zoomed.wrappedValue = false } }
    }

    private func keep(_ scroll: UIScrollView) {
      guard let image, !placing, scroll.bounds.size == fitted, scroll.zoomScale > 1 else { return }
      look.scale = scroll.zoomScale
      look.middle = CGPoint(x: scroll.bounds.midX / image.frame.width, y: scroll.bounds.midY / image.frame.height)
    }

    func scrollViewDidScroll(_ scroll: UIScrollView) {
      if scroll.isTracking || scroll.isDecelerating { keep(scroll) }
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { image }

    func scrollViewDidZoom(_ scroll: UIScrollView) {
      if scroll.zoomScale > 1.01, !zoomed.wrappedValue { zoomed.wrappedValue = true }
    }

    func scrollViewDidEndZooming(_ scroll: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
      // Whole again only once it has come to rest, so that it shrinks back uncut under the same fingers.
      if scale <= 1.01 { (look.scale, zoomed.wrappedValue) = (1, false) }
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
private final class PictureScroll: UIScrollView {
  var laidOut: ((PictureScroll) -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    laidOut?(self)
  }
}
