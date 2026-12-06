import ExpoModulesCore
import ExpoUI
internal import React
import SwiftUI
import UIKit

public class DeslopComponentsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DeslopComponents")

    ExpoUIView(RemoteImageView.self)
    ExpoUIView(MirrorChartView.self)

    // Never unregistered: after an update reload the old module is destroyed after the new one registered, and would remove it.
    OnCreate {
      ViewModifierRegistry.register("readingOffset") { params, appContext, dispatch in
        var offset = try ReadingOffset(from: params, appContext: appContext)
        offset.dispatch = dispatch
        return offset
      }
      ViewModifierRegistry.register("readerChrome") { params, appContext, _ in
        try ReaderChrome(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("bottomBarSearch") { params, appContext, _ in
        try BottomBarSearch(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("barNeverMinimizes") { params, appContext, _ in
        try BarNeverMinimizes(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("stackedColumns") { params, appContext, _ in
        try StackedColumns(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("listColumn") { params, appContext, _ in
        try ListColumn(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("visibleSearchDrawer") { params, appContext, _ in
        try VisibleSearchDrawer(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("searchFocused") { params, appContext, eventDispatcher in
        try SearchFocused(from: params, appContext: appContext, eventDispatcher: eventDispatcher)
      }
      ViewModifierRegistry.register("keptSearch") { params, appContext, _ in
        try KeptSearch(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("keyboardDismiss") { params, appContext, _ in
        try KeyboardDismiss(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("keyboardAccessory") { params, appContext, _ in
        try KeyboardAccessory(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("duoArtwork") { params, appContext, _ in
        try DuoArtwork(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("toolbarChoices") { params, appContext, dispatch in
        var toolbar = try ToolbarChoices(from: params, appContext: appContext)
        toolbar.dispatch = dispatch
        return toolbar
      }
      ViewModifierRegistry.register("seeThrough") { params, appContext, _ in
        try SeeThrough(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("pagesIgnoreSafeArea") { params, appContext, _ in
        try PagesIgnoreSafeArea(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("backHidden") { params, appContext, _ in
        try BackHidden(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("keptScroll") { params, appContext, _ in
        try KeptScroll(from: params, appContext: appContext)
      }
      ViewModifierRegistry.register("rail") { params, appContext, dispatch in
        var rail = try Rail(from: params, appContext: appContext)
        rail.dispatch = dispatch
        return rail
      }
    }
  }
}

// The search field between the bottom bar's buttons, where iOS 26 would otherwise fold it into a button of its own. On the unfolded iPhone Duo, iOS 27 reserves 24 points above the home indicator for the bar, half its 48-point glass, so a list's last row ends behind the bar; with the keyboard up iOS reserves only the keyboard, while the field rides 8 points above it, all its glass over the content. The content's safe area grows to the glass, unless the bar stands beside the content, as in a landscape window.
struct BottomBarSearch: ViewModifier, Record {
  @State private var shortfall: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .safeAreaPadding(.bottom, shortfall)
      .onGeometryChange(for: CGFloat.self, of: { $0.safeAreaInsets.bottom }) { bottom in
        guard let window = UIApplication.shared.connectedScenes.lazy.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first else {
          return
        }
        let reserved = bottom - window.safeAreaInsets.bottom
        shortfall = switch reserved {
        case ...0: 0
        case ...48: 48 - reserved
        // More than the glass is the keyboard's.
        default: 48 + 8
        }
      }
      .toolbar {
        ToolbarSpacer(.fixed, placement: .bottomBar)
        DefaultToolbarItem(kind: .search, placement: .bottomBar)
        ToolbarSpacer(.fixed, placement: .bottomBar)
      }
  }
}

// What the list is filtered by, which the field must show: a fold or a rotation draws the field anew, empty, and in the bottom bar shrunk to a button, so it takes the query again and opens as it was left.
struct KeptSearch: ViewModifier, Record {
  @Field var query: String = ""
  // Whether an inactive field shrinks to a button, as the bottom bar's does.
  @Field var shrinks: Bool = false

  func body(content: Content) -> some View {
    content.background(KeptSearchField(query: query, shrinks: shrinks).accessibilityHidden(true))
  }
}

private struct KeptSearchField: UIViewControllerRepresentable {
  let query: String
  let shrinks: Bool

  func makeUIViewController(context: Context) -> Controller { Controller() }
  func updateUIViewController(_ controller: Controller, context: Context) {
    controller.query = query
    controller.shrinks = shrinks
  }

  final class Controller: UIViewController {
    var query = ""
    var shrinks = false

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      let search = sequence(first: self as UIViewController, next: \.parent).lazy.compactMap(\.navigationItem.searchController).first
        ?? navigationController?.topViewController?.navigationItem.searchController
      guard let search, !query.isEmpty, search.searchBar.text != query || (shrinks && !search.isActive) else { return }
      // Presented first, so the bar lays the field out where an active one stands, above the keyboard, rather than over the bar it shrank into.
      search.isActive = true
      DispatchQueue.main.async { [query] in
        let field = search.searchBar.searchTextField
        // Typing the query is what reaches the field's binding; the focus is what keeps it open.
        field.becomeFirstResponder()
        field.text = ""
        field.insertText(query)
      }
    }
  }
}

// Expo UI doesn't expose the drawer's display mode: show it with the large title, then let it scroll away.
struct VisibleSearchDrawer: ViewModifier, Record {
  @State private var atTop = true

  func body(content: Content) -> some View {
    content
      .onScrollPhaseChange { _, phase, context in
        if phase == .interacting {
          atTop = false
        } else if phase == .idle {
          atTop = context.geometry.contentOffset.y + context.geometry.contentInsets.top <= 1
        }
      }
      .background(PinnedSearchBar(atTop: atTop).accessibilityHidden(true))
  }
}

private struct PinnedSearchBar: UIViewControllerRepresentable {
  let atTop: Bool
  func makeUIViewController(context: Context) -> Controller { Controller() }
  func updateUIViewController(_ controller: Controller, context: Context) {
    controller.atTop = atTop
    controller.pin()
  }

  final class Controller: UIViewController {
    var atTop = true
    override func viewDidLayoutSubviews() {
      super.viewDidLayoutSubviews()
      pin()
    }

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      pin()
    }

    func pin() {
      guard let item = navigationController?.topViewController?.navigationItem, item.searchController != nil else { return }
      // On Back the navigation bar can restore its defaults on the same list item.
      if item.preferredSearchBarPlacement != .stacked { item.preferredSearchBarPlacement = .stacked }
      if item.hidesSearchBarWhenScrolling == atTop { item.hidesSearchBarWhenScrolling = !atTop }
    }
  }
}

// Whether the field of the `searchable` before it has focus, and so the keyboard, both ways: Expo UI's `searchable` reports only the text. Setting `focused` false ends the focus and keeps the query.
struct SearchFocused: ViewModifier, Record {
  @Field var focused: Bool = false
  var eventDispatcher: EventDispatcher?
  @FocusState private var focus: Bool

  init() {}

  init(from params: Dict, appContext: AppContext, eventDispatcher: EventDispatcher) throws {
    try self = .init(from: params, appContext: appContext)
    self.eventDispatcher = eventDispatcher
  }

  func body(content: Content) -> some View {
    content
      .searchFocused($focus)
      .onChange(of: focus) { _, focus in
        eventDispatcher?(["searchFocused": ["focused": focus]])
      }
      .onChange(of: focused) { _, focused in
        focus = focused
      }
  }
}

// Invisible and out of reach, to touch and to VoiceOver, while staying mounted, so what lies under it shows and answers. Always applied, so the view keeps its state when `through` changes.
struct SeeThrough: ViewModifier, Record {
  @Field var through: Bool = false

  func body(content: Content) -> some View {
    content
      .opacity(through ? 0 : 1)
      .allowsHitTesting(!through)
      .accessibilityHidden(through)
  }
}

// iOS calls the unfolded iPhone Duo regular in either orientation, so a split view tiles its columns half open like a laptop too, where the item stands above the list instead; a compact width stacks them as on the outer screen. Always applied, so a split view keeps its state when `stacked` changes.
struct StackedColumns: ViewModifier, Record {
  @Field var stacked: Bool = false

  func body(content: Content) -> some View {
    content.transformEnvironment(\.horizontalSizeClass) { sizeClass in
      if stacked {
        sizeClass = .compact
      }
    }
  }
}

// iOS 27 minimizes the navigation bar while content scrolls down. A screen with nothing to scroll, such as a draft that replaces a note read halfway, would keep the bar minimized, title and buttons gone, with no scroll to bring it back. Always applied, so the screen keeps its state, such as a reading place, when `never` changes.
struct BarNeverMinimizes: ViewModifier, Record {
  @Field var never: Bool = true

  func body(content: Content) -> some View {
    if #available(iOS 27.0, *) {
      content.toolbarMinimizationBehavior(never ? .never : .automatic, for: .navigationBar)
    } else {
      content
    }
  }
}

// A paging TabView laid out as if no safe area covered it. Ignoring the safe area reaches only SwiftUI: the UIKit scroll view that turns the pages still insets its ends for the area, so the first and last pages stand off by half of it, such as the Duo's 84-point sidebar beside a folded reader.
struct PagesIgnoreSafeArea: ViewModifier, Record {
  func body(content: Content) -> some View {
    content.background(PagerInsets().accessibilityHidden(true))
  }
}

private struct PagerInsets: UIViewRepresentable {
  func makeUIView(context: Context) -> PagerInsetsView { PagerInsetsView() }
  func updateUIView(_ view: PagerInsetsView, context: Context) { view.apply() }
}

final class PagerInsetsView: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    nil
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    apply()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    apply()
  }

  // The nearest paging scroll view among its ancestors' descendants, the one beside it, which SwiftUI may add after this.
  func apply() {
    let pager = sequence(first: self as UIView, next: { $0.superview }).lazy.compactMap(Self.pager(in:)).first
    guard let pager, pager.contentInsetAdjustmentBehavior != .never else { return }
    pager.contentInsetAdjustmentBehavior = .never
    // The pager may already stand where the inset put it, between two pages; settle it on the nearer one.
    let width = pager.bounds.width
    if width > 0 {
      pager.contentOffset.x = (pager.contentOffset.x / width).rounded() * width
    }
  }

  private static func pager(in view: UIView) -> UIScrollView? {
    if let scroll = view as? UIScrollView, scroll.isPagingEnabled { return scroll }
    return view.subviews.lazy.compactMap(pager(in:)).first
  }
}

// A pushed screen with nowhere to go back to, such as a board that stands above the list a Back would return to.
struct BackHidden: ViewModifier, Record {
  func body(content: Content) -> some View {
    content.navigationBarBackButtonHidden(true)
  }
}

// The list's column, `width` points beside the item, on the split view it is applied to. SwiftUI takes a column's width only from the column's own root view, which Expo UI wraps; an iPad's limits keep the list at 320 points, and its minimum for the item leaves an upright window too narrow to tile, so the list would float over the item. The split view first lays out before any view can reach it, and floating the list there reports it hidden, so it stays compact, its columns stacked, until it is set. Always applied, so the split view keeps its state when `width` changes.
struct ListColumn: ViewModifier, Record {
  @Field var width: Double = 320

  func body(content: Content) -> some View {
    content.modifier(SplitColumnSet(width: CGFloat(width)))
  }
}

struct SplitColumnSet: ViewModifier {
  let width: CGFloat
  @State private var configured = false

  func body(content: Content) -> some View {
    content
      .transformEnvironment(\.horizontalSizeClass) { sizeClass in
        if !configured {
          sizeClass = .compact
        }
      }
      // Unseen until then, so the first frame shown has its columns side by side, and its title and bars stay where they are.
      .opacity(configured ? 1 : 0)
      .background(SplitColumn(width: width, onConfigured: { configured = true }).accessibilityHidden(true))
  }
}

struct SplitColumn: UIViewRepresentable {
  let width: CGFloat
  let onConfigured: () -> Void

  func makeUIView(context: Context) -> SplitColumnView {
    SplitColumnView()
  }

  func updateUIView(_ view: SplitColumnView, context: Context) {
    view.width = width
    view.onConfigured = onConfigured
    view.apply()
  }
}

// Sets the split view beside it, and again each time SwiftUI puts back its own column widths, which it does whenever it updates the split view.
final class SplitColumnView: UIView {
  // The narrowest item beside the list, a folded phone's width.
  private static let item: CGFloat = 320
  var width: CGFloat = 320
  var onConfigured: () -> Void = {}
  private weak var split: UISplitViewController?
  private var observations: [NSKeyValueObservation] = []
  private var applying = false

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) {
    nil
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    attach()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if split == nil { attach() }
  }

  // The nearest split view under its ancestors, the one whose view answers to it, which SwiftUI may add after this.
  private func attach() {
    let found = sequence(first: self as UIView, next: { $0.superview }).lazy.compactMap(Self.split(in:)).first
    if found !== split {
      split = found
      observations = found.map { split in
        [
          split.observe(\.preferredPrimaryColumnWidth) { [weak self] _, _ in self?.apply() },
          split.observe(\.minimumPrimaryColumnWidth) { [weak self] _, _ in self?.apply() },
          split.observe(\.maximumPrimaryColumnWidth) { [weak self] _, _ in self?.apply() },
          split.observe(\.minimumSecondaryColumnWidth) { [weak self] _, _ in self?.apply() },
          split.observe(\.preferredSplitBehavior) { [weak self] _, _ in self?.apply() }
        ]
      } ?? []
    }
    apply()
    // After this update, since SwiftUI's state may not change during one.
    if split != nil {
      DispatchQueue.main.async { [onConfigured] in onConfigured() }
    }
  }

  private static func split(in view: UIView) -> UISplitViewController? {
    (view.next as? UISplitViewController) ?? view.subviews.lazy.compactMap(split(in:)).first
  }

  func apply() {
    guard let split, !applying else { return }
    let sized = [split.minimumPrimaryColumnWidth, split.maximumPrimaryColumnWidth, split.preferredPrimaryColumnWidth] == [width, width, width]
    guard split.preferredSplitBehavior != .tile || !sized || split.minimumSecondaryColumnWidth != Self.item else { return }
    applying = true
    defer { applying = false }
    split.preferredSplitBehavior = .tile
    split.minimumSecondaryColumnWidth = Self.item
    split.minimumPrimaryColumnWidth = width
    split.maximumPrimaryColumnWidth = width
    split.preferredPrimaryColumnWidth = width
    // The split view decides again whether its columns fit side by side only when asked for a display mode.
    let mode = split.preferredDisplayMode
    split.preferredDisplayMode = mode
  }
}

struct ReaderChrome: ViewModifier, Record {
  @Field var hidden: Bool = false
  @State private var claim = UUID()

  func body(content: Content) -> some View {
    content
      // ExpoRootViewController owns the status bar; the nested SwiftUI host owns the toolbars.
      .onChange(of: hidden, initial: true) { _, hidden in
        ReaderStatusBar.setHidden(hidden, for: claim)
      }
      .onDisappear {
        ReaderStatusBar.setHidden(false, for: claim)
      }
      .toolbarVisibility(hidden ? .hidden : .automatic, for: .navigationBar, .bottomBar)
  }
}

// During a fold, the new reader can appear before the old pane disappears.
@MainActor
private enum ReaderStatusBar {
  private static var hiddenBy = Set<UUID>()

  static func setHidden(_ hidden: Bool, for claim: UUID) {
    if hidden {
      guard hiddenBy.insert(claim).inserted, hiddenBy.count == 1 else { return }
    } else {
      guard hiddenBy.remove(claim) != nil, hiddenBy.isEmpty else { return }
    }
    RCTStatusBarAppearance.setHidden(hidden, with: .none)
  }
}

// A list's place, kept under `key` while a fold, an unfold, a half-open or a rotation draws the list anew or at a new width; and the row `section`/`item`, when given, scrolled to the top when the list first shows it. SwiftUI rebuilds the list's collection view when the split view moves its columns, which starts it at the top.
struct KeptScroll: ViewModifier, Record {
  @Field var key: String = ""
  @Field var section: Int = -1
  @Field var item: Int = -1

  func body(content: Content) -> some View {
    content.background(ScrollKeeper(key: key, target: section >= 0 && item >= 0 ? IndexPath(item: item, section: section) : nil).accessibilityHidden(true))
  }
}

private struct ScrollKeeper: UIViewRepresentable {
  let key: String
  let target: IndexPath?
  func makeUIView(context: Context) -> ScrollKeeperView { ScrollKeeperView() }
  func updateUIView(_ view: ScrollKeeperView, context: Context) { view.update(key: key, target: target) }
}

// The row at the top of the visible area and how far down it the edge stands, as a share of its height, so a list at another width shows the same place.
private struct ScrollPlace {
  var row: IndexPath
  var share: CGFloat
}

@MainActor
private enum KeptPlaces {
  static var places: [String: ScrollPlace] = [:]
  static var live: [String: Int] = [:]
  static var left: [String: Date] = [:]
}

final class ScrollKeeperView: UIView {
  private var key = ""
  private var target: IndexPath?
  private weak var list: UICollectionView?
  private var observations: [NSKeyValueObservation] = []
  private var pending: ScrollPlace?
  private var pendingSince = Date.distantPast
  private var width: CGFloat = 0
  private var counted = false
  private var looks = 0

  override init(frame: CGRect) {
    super.init(frame: frame)
    isUserInteractionEnabled = false
  }

  required init?(coder: NSCoder) { nil }

  func update(key: String, target: IndexPath?) {
    if key != self.key {
      leave()
      self.key = key
      self.target = nil
    }
    if target != self.target {
      self.target = target
      if let target {
        pending = ScrollPlace(row: target, share: 0)
        pendingSince = Date()
      }
    }
    attach()
    settle()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    looks = 0
    if window == nil { leave() } else { attach(); settle() }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if list == nil { attach(); settle() }
  }

  private func leave() {
    guard counted else { return }
    counted = false
    KeptPlaces.live[key, default: 1] -= 1
    KeptPlaces.left[key] = Date()
    list = nil
    observations = []
  }

  private func attach() {
    guard window != nil, !key.isEmpty, list == nil else { return }
    guard let found = ownList() else {
      // Its own list may still be sliding in: look again while it may.
      guard looks < 30 else { return }
      looks += 1
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
        guard let self, self.list == nil else { return }
        self.attach()
        self.settle()
      }
      return
    }
    looks = 0
    list = found
    width = found.bounds.width
    // The same list drawn anew while its old copy still shows, or just after it went, is a fold: it goes back to the old place, not to the row it opened at.
    let recent = (KeptPlaces.live[key] ?? 0) > 0 || KeptPlaces.left[key].map { Date().timeIntervalSince($0) < 3 } == true
    if recent, let place = KeptPlaces.places[key] { pending = place }
    counted = true
    KeptPlaces.live[key, default: 0] += 1
    observations = [
      found.observe(\.contentOffset) { [weak self] list, _ in
        MainActor.assumeIsolated {
          guard let self, list.isTracking || list.isDragging || list.isDecelerating else { return }
          self.pending = nil
          self.record()
        }
      },
      found.observe(\.contentSize) { [weak self] _, _ in MainActor.assumeIsolated { self?.settle() } },
      found.observe(\.bounds) { [weak self] list, _ in
        MainActor.assumeIsolated {
          guard let self, list.bounds.width != self.width else { return }
          self.width = list.bounds.width
          if self.pending == nil { self.pending = KeptPlaces.places[self.key] }
          self.settle()
        }
      }
    ]
  }

  // The list this keeper lies behind, the one shown at its middle: another list beside it, or under the page pushed over it, is not its own.
  private func ownList() -> UICollectionView? {
    guard let window, !bounds.isEmpty else { return nil }
    var view = window.hitTest(convert(CGPoint(x: bounds.midX, y: bounds.midY), to: window), with: nil)
    while let current = view, !(current is UICollectionView) { view = current.superview }
    guard let found = view as? UICollectionView else { return nil }
    // The list reaches under the bars, its keeper only to their edges; mid-push the middle can still show the list underneath, which it does not lie within.
    guard found.convert(found.bounds, to: window).insetBy(dx: -1, dy: -1).contains(convert(bounds, to: window)) else { return nil }
    return found
  }

  private func record() {
    guard let list else { return }
    let top = list.contentOffset.y + list.adjustedContentInset.top
    let rows = list.indexPathsForVisibleItems.sorted()
    guard let row = rows.first(where: { (list.layoutAttributesForItem(at: $0)?.frame.maxY ?? 0) > top }),
      let frame = list.layoutAttributesForItem(at: row)?.frame, frame.height > 0 else { return }
    KeptPlaces.places[key] = ScrollPlace(row: row, share: max(0, (top - frame.minY) / frame.height))
  }

  // Puts the pending place at the top once the list holds its row; twice, since rows size themselves once shown.
  private func settle() {
    guard let list, let place = pending, list.bounds.height > 0, !list.isTracking else { return }
    guard place.row.section < list.numberOfSections, place.row.item < list.numberOfItems(inSection: place.row.section) else { return }
    var short = false
    for _ in 0..<2 {
      list.layoutIfNeeded()
      guard var frame = list.layoutAttributesForItem(at: place.row)?.frame else { return }
      // A section's first row shows under its heading.
      if place.share == 0, place.row.item == 0,
        let heading = list.layoutAttributesForSupplementaryElement(ofKind: UICollectionView.elementKindSectionHeader, at: place.row)?.frame,
        heading.height > 0 {
        frame.origin.y = heading.minY
      }
      let lowest = max(-list.adjustedContentInset.top, list.contentSize.height + list.adjustedContentInset.bottom - list.bounds.height)
      let wanted = frame.minY + place.share * frame.height - list.adjustedContentInset.top
      let y = max(-list.adjustedContentInset.top, min(lowest, wanted))
      short = wanted > lowest
      list.setContentOffset(CGPoint(x: list.contentOffset.x, y: y), animated: false)
    }
    // The rows below a row opened at may still be arriving: until they have for a moment, a list too short to bring it to the top keeps the place to settle again.
    if short, Date().timeIntervalSince(pendingSince) < 1.5 { return }
    pending = nil
    KeptPlaces.places[key] = place
  }
}

// Expo's scrollPosition takes an item ID; a long app-drawn page can be one item.
struct ReadingOffset: ViewModifier, Record {
  @Field var y: Double = 0
  @Field var remember: Bool = false
  var dispatch: EventDispatcher?

  func body(content: Content) -> some View {
    if remember {
      content.modifier(RememberOffset(y: y, dispatch: dispatch))
    } else if #available(iOS 18.0, *) {
      content.modifier(RestoreOffset(y: y))
    } else {
      content
    }
  }
}

// A pane can keep its viewport size while its content is replaced or UIKit resets the offset.
// Wait for scrollable content, and don't save layout or programmatic scrolls as the reader's place.
private struct RememberOffset: ViewModifier {
  let y: Double
  let dispatch: EventDispatcher?
  @State private var position = ScrollPosition()
  @State private var dragging = false
  @State private var pending: Double?

  func body(content: Content) -> some View {
    content
      .scrollPosition($position)
      .onScrollPhaseChange { _, phase, context in
        if phase == .interacting {
          dragging = true
        } else if phase == .idle && dragging {
          let offset = max(0, context.geometry.contentOffset.y + context.geometry.contentInsets.top)
          pending = offset == y ? nil : offset
          dragging = false
          dispatch?(["readingOffset": ["y": offset]])
        }
      }
      .onChange(of: y) { _, value in
        if pending == value {
          pending = nil
        } else if pending == nil, !dragging, value > 0 {
          position.scrollTo(y: value)
        }
      }
      .onScrollGeometryChange(for: CGFloat?.self) { geometry in
        let height = geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom
        let target = min(pending ?? y, height - geometry.containerSize.height)
        let current = geometry.contentOffset.y + geometry.contentInsets.top
        guard !dragging, geometry.containerSize.height > 0, target > 0, abs(current - target) > 1 else { return nil }
        return target
      } action: { _, target in
        if let target, !dragging { position.scrollTo(y: target) }
      }
  }
}

@available(iOS 18.0, *)
private struct RestoreOffset: ViewModifier {
  let y: Double
  @State private var position = ScrollPosition()

  func body(content: Content) -> some View {
    content
      .scrollPosition($position)
      .onGeometryChange(for: CGSize.self, of: { $0.size }) { size in
        if size.height > 0 && y > 0 { position.scrollTo(y: y) }
      }
  }
}
